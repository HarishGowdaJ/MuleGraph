"""Comprehensive tests for Cross-Bank Blockchain Intelligence & Multi-Channel Mule Detection."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from mulehunter.api.app import app
from mulehunter.config import get_settings
from mulehunter.cross_bank_intelligence.bank_simulator import SHARED_SYNTHETIC_PANS, simulate_three_banks
from mulehunter.cross_bank_intelligence.blockchain_engine import LocalHashChainLedger
from mulehunter.cross_bank_intelligence.demo_runner import prompt_bank_upi_ids, run_terminal_demo, validate_upi_id
from mulehunter.cross_bank_intelligence.models import RiskWeights
from mulehunter.cross_bank_intelligence.multi_channel_detector import detect_multi_channel_patterns
from mulehunter.cross_bank_intelligence.oprf_engine import DHOPRFParty
from mulehunter.cross_bank_intelligence.pan_matching import run_privacy_preserving_matching
from mulehunter.cross_bank_intelligence.risk_engine import compute_collaborative_risk
from mulehunter.cross_bank_intelligence.service import CrossBankService, reset_cross_bank_service
from mulehunter.cross_bank_intelligence.transaction_ingestion import ingest_bank_transactions


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("MULEHUNTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("MULEHUNTER_BACKEND_TOKEN", "test-cross-bank-token")
    get_settings.cache_clear()
    reset_cross_bank_service()
    yield tmp_path
    reset_cross_bank_service()
    get_settings.cache_clear()


def test_dh_oprf_blinding_and_three_bank_psi():
    # 1. Verify mathematical DH-OPRF blinding/unblinding equivalence
    client = DHOPRFParty("CLIENT")
    server = DHOPRFParty("SERVER")
    q = client.blind("SYNTHPAN001A")
    ev = server.evaluate_blinded(q.blinded_element)
    unblinded = client.unblind(q, ev)
    assert unblinded == server.direct_evaluate("SYNTHPAN001A")
    assert unblinded != server.direct_evaluate("SYNTHPAN_OTHER")

    # 2. Verify 3-bank PSI matching recovers the 3 shared synthetic PANs without exposing raw PANs
    enclaves = simulate_three_banks(seed=42)
    matches, acct_map, stats = run_privacy_preserving_matching(enclaves)
    assert stats["raw_pan_exchange"] == "DISABLED"
    assert stats["raw_pan_exposed"] is False
    assert stats["oprf_blinding_self_check"] == "PASSED"
    assert len(matches) == len(SHARED_SYNTHETIC_PANS) == 3
    assert [m.pseudo_id for m in matches] == ["MH-ID-001", "MH-ID-002", "MH-ID-003"]
    assert "A-UPI-101" in acct_map and "B-SAV-201" in acct_map and "C-WAL-303" in acct_map

    # Ensure raw PAN strings never appear in serialized matches or stats
    serialized = json.dumps({"matches": [m.to_dict() for m in matches], "stats": stats})
    assert "SYNTHPAN" not in serialized


def test_ingestion_detection_graph_and_risk(isolated_env: Path):
    enclaves = simulate_three_banks(seed=42)
    snapshots, txs, summary = ingest_bank_transactions(enclaves)
    assert summary["banks_ingested"] == 3
    assert summary["total_transactions"] == len(txs) > 100
    assert set(snapshots.keys()) == {"BANK_A", "BANK_B", "BANK_C"}

    matches, acct_map, _ = run_privacy_preserving_matching(enclaves)
    detection = detect_multi_channel_patterns(txs, matches, acct_map)
    assert detection["pattern_count"] >= 4
    assert detection["observed_links_count"] > 0
    assert detection["inferred_links_count"] > 0
    assert detection["primary_sequence"] == "UPI → ATM → CASH DEPOSIT → IMPS → WALLET"

    from mulehunter.cross_bank_intelligence.graph_engine import build_cross_bank_graph

    graph_report = build_cross_bank_graph(txs, matches, acct_map, detection)
    gm = graph_report["metrics"]
    assert gm["nodes_detected"] > 20
    assert gm["edges_detected"] > 40
    assert gm["suspicious_clusters_count"] >= 1

    risk_default = compute_collaborative_risk(snapshots, txs, matches, detection, graph_report)
    assert 0.0 <= risk_default["combined_score"] <= 100.0
    assert risk_default["weights"] == {
        "payment_behaviour": 0.3,
        "withdrawal_behaviour": 0.3,
        "graph_relationship_risk": 0.4,
    }
    risk_custom = compute_collaborative_risk(
        snapshots,
        txs,
        matches,
        detection,
        graph_report,
        weights=RiskWeights(0.8, 0.1, 0.1),
    )
    assert risk_custom["combined_score"] != risk_default["combined_score"]


def test_blockchain_authorization_privacy_and_tamper_detection(tmp_path: Path):
    ledger = LocalHashChainLedger(storage_path=tmp_path / "ledger.json")
    ledger.register_bank("BANK_A", "Bank A", "BankAMSP")
    ledger.register_bank("BANK_B", "Bank B", "BankBMSP")

    # Privacy guard blocks raw PAN in on-chain request/metadata, and evidence hashing never stores raw PAN on-chain
    with pytest.raises(ValueError, match="Privacy violation"):
        ledger.createInformationRequest("BANK_A", "BANK_B", "Check SYNTHPAN001A", ["MH-ID-001"], "CBK-TEST")

    ev_reg = ledger.registerEvidenceHash("CBK-TEST", "BANK_A", "OFFCHAIN_REF", {"pan": "SYNTHPAN001A"})
    assert len(ev_reg["evidence_hash"]) == 64
    assert "SYNTHPAN" not in json.dumps(ledger.blocks)

    req = ledger.createInformationRequest(
        requesting_bank="BANK_A",
        receiving_bank="BANK_B",
        purpose="Check ATM withdrawal linkage",
        identity_refs=["MH-ID-001"],
        case_id="CBK-TEST-01",
    )
    assert req["status"] == "PENDING_APPROVAL"

    approved = ledger.approveInformationRequest(req["request_id"], "BANK_B", actor="officer_b")
    assert approved["status"] == "APPROVED"

    req2 = ledger.createInformationRequest("BANK_A", "BANK_C", "Verify wallet exit", ["MH-ID-003"], "CBK-TEST-01")
    rejected = ledger.rejectInformationRequest(req2["request_id"], "BANK_C", reason="Scope too broad")
    assert rejected["status"] == "REJECTED"

    v_ok = ledger.verifyAuditRecord(approved["tx_hash"])
    assert v_ok["found"] is True and v_ok["valid"] is True
    assert ledger.verify_chain()["valid"] is True

    # Tamper with block 2 metadata and ensure verification fails immediately
    ledger.blocks[2]["metadata"]["purpose"] = "TAMPERED_PURPOSE"
    tamper_check = ledger.verify_chain()
    assert tamper_check["valid"] is False
    assert tamper_check["tampered_block"] == 2


def test_api_endpoints_and_terminal_shared_engine(isolated_env: Path):
    headers = {"Authorization": "Bearer test-cross-bank-token"}
    client = TestClient(app)

    # Existing health endpoint unaffected
    assert client.get("/healthz").status_code == 200

    # Auth required on cross-bank endpoints
    assert client.get("/api/v1/cross-bank/overview").status_code == 401
    assert client.get("/api/cross-bank/overview").status_code == 401

    # Run full investigation via API
    r = client.post("/api/v1/cross-bank/run-investigation", json={"seed": 42, "use_llm": False}, headers=headers)
    assert r.status_code == 200
    payload = r.json()
    assert payload["has_run"] is True
    assert payload["overview"]["participating_banks"] == 3
    assert payload["overview"]["cross_bank_identity_matches"] == 3
    assert "SYNTHPAN" not in json.dumps(payload)

    # All GET endpoints reflect the executed investigation via both /api/v1/cross-bank and /api/cross-bank
    for prefix in ("/api/v1/cross-bank", "/api/cross-bank"):
        ov = client.get(f"{prefix}/overview", headers=headers)
        assert ov.status_code == 200 and ov.json()["transactions_analysed"] == payload["overview"]["transactions_analysed"]
        assert client.get(f"{prefix}/banks", headers=headers).status_code == 200
        assert len(client.get(f"{prefix}/matches", headers=headers).json()["items"]) == 3
        assert client.get(f"{prefix}/transaction-graph", headers=headers).json()["metrics"]["nodes_detected"] > 20
        assert client.get(f"{prefix}/risk-assessment", headers=headers).json()["assessment"]["combined_score"] > 0
        assert client.get(f"{prefix}/blockchain/audit", headers=headers).json()["integrity"]["valid"] is True
        rep = client.get(f"{prefix}/investigation-report", headers=headers).json()
        assert rep["report"]["human_review_status"] == "PENDING_HUMAN_REVIEW"

    # Manual authorization request -> reject flow
    req_resp = client.post(
        "/api/cross-bank/authorization/request",
        json={"requesting_bank": "BANK_B", "receiving_bank": "BANK_C", "purpose": "Verify IMPS beneficiary wallet"},
        headers=headers,
    )
    assert req_resp.status_code == 200
    req_id = req_resp.json()["request"]["request_id"]
    rej_resp = client.post(
        "/api/cross-bank/authorization/reject",
        json={"request_id": req_id, "bank_id": "BANK_C", "notes": "Need supervisory sign-off"},
        headers=headers,
    )
    assert rej_resp.status_code == 200 and rej_resp.json()["request"]["status"] == "REJECTED"

    # SSE stream emits 8 phases + complete
    stream_resp = client.get("/api/v1/cross-bank/run-stream?seed=42&use_llm=false", headers=headers)
    assert stream_resp.status_code == 200
    assert "event: phase" in stream_resp.text and "event: complete" in stream_resp.text

    # Terminal runner prompts/validates UPI IDs and runs the exact same shared engine
    assert validate_upi_id("") is None
    assert validate_upi_id("not-a-upi") is None
    assert validate_upi_id("user a@okaxis") is None
    assert validate_upi_id("userA@okaxis") == "userA@okaxis"

    answers = iter(["", "bad_upi", "alice@okaxis", "bob@ybl", "carol@oksbi"])
    collected = prompt_bank_upi_ids(input_fn=lambda _p: next(answers))
    assert collected == {"BANK_A": "alice@okaxis", "BANK_B": "bob@ybl", "BANK_C": "carol@oksbi"}

    enclaves_with_upi = simulate_three_banks(seed=42, bank_upi_ids=collected)
    assert any("alice@okaxis" in t.channel_ref for t in enclaves_with_upi["BANK_A"].get_sanitized_transactions())
    assert any("bob@ybl" in t.channel_ref for t in enclaves_with_upi["BANK_B"].get_sanitized_transactions())
    assert any("carol@oksbi" in t.channel_ref for t in enclaves_with_upi["BANK_C"].get_sanitized_transactions())

    cli_state = run_terminal_demo(seed=42, delay=0.0, use_llm=False, bank_upi_ids=collected)
    assert cli_state["bank_upi_ids"] == collected
    assert cli_state["overview"]["transactions_analysed"] == payload["overview"]["transactions_analysed"]
    assert Path(cli_state["report"]["saved_files"]["json"]).exists()
    assert Path(cli_state["report"]["saved_files"]["markdown"]).exists()
