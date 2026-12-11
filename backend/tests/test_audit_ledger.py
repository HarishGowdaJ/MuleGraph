"""Tests for Tamper-Proof Regulatory Audit Ledger (Ed25519, RFC-6962 Merkle, External Anchor, Tamper Detection)."""
from __future__ import annotations

import os
import stat
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from mulehunter.api.app import app
from mulehunter.audit_ledger.merkle import build_merkle_tree, generate_inclusion_proof, verify_inclusion_proof
from mulehunter.audit_ledger.service import RegulatoryAuditService, reset_audit_ledger_service
from mulehunter.config import get_settings
from mulehunter.database.models import RegulatoryAuditEvent
from mulehunter.database.session import get_db, reset_for_tests


@pytest.fixture()
def audit_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("MULEHUNTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("MULEHUNTER_DATABASE_URL", f"sqlite:///{tmp_path / 'audit_test.db'}")
    monkeypatch.setenv("MULEHUNTER_BACKEND_TOKEN", "test-audit-token")
    get_settings.cache_clear()
    reset_for_tests()
    reset_audit_ledger_service()
    yield tmp_path
    reset_audit_ledger_service()
    reset_for_tests()
    get_settings.cache_clear()


def test_merkle_tree_odd_and_even_and_invalid_proofs():
    for count in (1, 2, 3, 4, 5, 7, 8, 10):
        leaves = [f"leaf-{i}".encode("utf-8") for i in range(count)]
        root, _ = build_merkle_tree(leaves)
        for idx in range(count):
            proof = generate_inclusion_proof(leaves, idx)
            assert verify_inclusion_proof(leaves[idx], proof, root) is True
            assert verify_inclusion_proof(b"tampered-leaf", proof, root) is False
            assert verify_inclusion_proof(leaves[idx], proof, "0" * 64) is False


def test_ed25519_key_protection_rotation_and_batching(audit_env: Path):
    svc = RegulatoryAuditService(base_dir=audit_env / "audit_ledger", batch_size=3)
    # Private key file must be protected with 0600 permissions
    priv_files = list((audit_env / "audit_ledger" / "keys").glob("*.pem"))
    priv_pem = [p for p in priv_files if not p.name.endswith(".pub.pem")][0]
    mode = stat.S_IMODE(os.stat(priv_pem).st_mode)
    assert mode == 0o600

    with next(get_db()) as db:
        e1 = svc.record_event(db, "CASE-10", "CASE_CREATED", "analyst_1", {"amount": 100})
        e2 = svc.record_event(db, "CASE-10", "RISK_ASSESSMENT_COMPLETED", "engine", {"score": 0.9})
        assert e1["anchored_batch"] is None and e2["anchored_batch"] is None

        # Rotate signing key before 3rd event (auto-triggers batch of 3)
        k2 = svc.keystore.rotate_key()
        assert k2 == "AUDIT-ED25519-K2"
        e3 = svc.record_event(db, "CASE-10", "HUMAN_REVIEW_DECISION", "analyst_1", {"decision": "escalate"})
        assert e3["anchored_batch"] is not None
        assert svc.verify_all(db)["valid"] is True


def test_tamper_detection_amount_delete_reorder_and_anchor(audit_env: Path):
    svc = RegulatoryAuditService(base_dir=audit_env / "audit_ledger", batch_size=10)
    with next(get_db()) as db:
        # 1. CASE-001 ₹42,000 -> ₹4,200 demonstration
        demo = svc.run_tamper_demo(db)
        assert demo["verification_before_tamper"]["valid"] is True
        assert demo["tampering_detected"] is True
        assert "PAYLOAD_TAMPERED" in demo["verification_after_tamper"]["failures"]
        assert "INVALID_SIGNATURE" in demo["verification_after_tamper"]["failures"]

        # 2. Record two more events and anchor
        r2 = svc.record_event(db, "CASE-002", "CASE_CREATED", "sys", {"n": 2}, auto_anchor=False)
        r3 = svc.record_event(db, "CASE-002", "HUMAN_ANALYST_ESCALATION", "sys", {"n": 3}, auto_anchor=False)
        svc.flush_batch(db)
        assert svc.verify_all(db)["valid"] is True

        # 3. Reorder / corrupt prev_event_hash detection
        row3 = db.get(RegulatoryAuditEvent, r3["event_id"])
        assert row3 is not None
        orig_prev = row3.prev_event_hash
        row3.prev_event_hash = "f" * 64
        db.commit()
        reordered = svc.verify_all(db)
        assert reordered["valid"] is False
        row3.prev_event_hash = orig_prev
        db.commit()

        # 4. Deleted event detection
        row2 = db.get(RegulatoryAuditEvent, r2["event_id"])
        db.delete(row2)
        db.commit()
        deleted = svc.verify_all(db)
        assert deleted["valid"] is False


def test_audit_ledger_api_endpoints(audit_env: Path):
    client = TestClient(app)
    headers = {"Authorization": "Bearer test-audit-token"}

    r = client.post(
        "/api/v1/audit-ledger/events",
        json={"case_id": "CASE-API-1", "event_type": "CASE_CREATED", "actor": "api_test", "payload": {"amount_inr": 42000}},
        headers=headers,
    )
    assert r.status_code == 200
    ev_id = r.json()["event_id"]

    fl = client.post("/api/v1/audit-ledger/flush", headers=headers)
    assert fl.status_code == 200 and fl.json()["anchored"] is True

    pr = client.get(f"/api/v1/audit-ledger/events/{ev_id}/proof", headers=headers)
    assert pr.status_code == 200 and pr.json()["proof"]["merkle_root"]

    td = client.post("/api/v1/audit-ledger/tamper-demo", headers=headers)
    assert td.status_code == 200 and td.json()["tampering_detected"] is True
    assert td.json()["original_amount_inr"] == 42000 and td.json()["tampered_amount_inr"] == 4200
