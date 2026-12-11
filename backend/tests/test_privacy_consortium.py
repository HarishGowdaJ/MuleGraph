"""Tests for Cross-Bank Privacy Consortium (HMAC-SHA256, Bloom Filter, Ed25519 Attestations, ZK interface)."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from mulehunter.api.app import app
from mulehunter.config import get_settings
from mulehunter.privacy_consortium.attestation import create_signed_attestation, verify_signed_attestation
from mulehunter.privacy_consortium.bloom import ConsortiumBloomFilter
from mulehunter.privacy_consortium.key_manager import ConsortiumKeyManager
from mulehunter.privacy_consortium.registry import ConsortiumRegistry
from mulehunter.privacy_consortium.tokens import generate_consortium_token
from mulehunter.privacy_consortium.workflow import ConsortiumService, reset_consortium_service
from mulehunter.privacy_consortium.zk_proof import NotImplementedZKProofBackend, ThresholdProofStatement, ThresholdProofWitness


@pytest.fixture()
def consortium_env(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("MULEHUNTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("MULEHUNTER_BACKEND_TOKEN", "test-consortium-token")
    monkeypatch.setenv("MULEHUNTER_CONSORTIUM_SECRET", "unit-test-consortium-secret-v1")
    get_settings.cache_clear()
    reset_consortium_service()
    yield tmp_path
    reset_consortium_service()
    get_settings.cache_clear()


def test_hmac_token_consistency_and_rotation(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("MULEHUNTER_CONSORTIUM_SECRET", "unit-test-secret-123")
    km = ConsortiumKeyManager(key_dir=tmp_path / "keys")

    t1 = generate_consortium_token("synthpan_001a", km)
    t2 = generate_consortium_token(" SYNTHPAN-001A ", km)
    assert t1.token == t2.token and t1.key_version == "v1"

    # Isolation: rotated v2 produces a distinct token while v1 remains verifiable
    v2 = km.rotate_hmac_key()
    assert v2 == "v2"
    t3 = generate_consortium_token("SYNTHPAN001A", km)
    assert t3.key_version == "v2" and t3.token != t1.token
    assert generate_consortium_token("SYNTHPAN001A", km, key_version="v1").token == t1.token


def test_bloom_filter_and_false_positive_handling(tmp_path: Path):
    km = ConsortiumKeyManager(key_dir=tmp_path / "keys")
    reg = ConsortiumRegistry(km, bloom_capacity=100, fp_rate=0.01)

    tok = generate_consortium_token("SYNTHPAN_BLOOM_1", km)
    att = create_signed_attestation(tok.token, tok.key_version, 0.85, 0.70, "BANK_A", km)
    reg.register_attestation(att, "BANK_A")

    hit = reg.lookup_token(tok.token, "BANK_B")
    assert hit["bloom_hit"] is True and hit["authoritative_match"] is True
    assert hit["bloom_latency_ms"] >= 0.0

    # Simulate a Bloom false positive: token added to Bloom filter only, absent in authoritative dict
    ghost_tok = generate_consortium_token("SYNTHPAN_GHOST", km).token
    reg.bloom.add(ghost_tok)
    fp_res = reg.lookup_token(ghost_tok, "BANK_B")
    assert fp_res["bloom_hit"] is True
    assert fp_res["authoritative_match"] is False
    assert fp_res["false_positive"] is True

    # Small standalone Bloom sanity
    bf = ConsortiumBloomFilter(expected_items=50, false_positive_rate=0.01)
    bf.add("abc")
    present, lat = bf.might_contain("abc")
    assert present is True and lat >= 0.0


def test_attestation_signing_expiry_replay_and_zk_honesty(tmp_path: Path):
    km = ConsortiumKeyManager(key_dir=tmp_path / "keys")
    reg = ConsortiumRegistry(km)
    tok = generate_consortium_token("SYNTHPAN_ATT_1", km)

    att = create_signed_attestation(tok.token, tok.key_version, 0.91, 0.70, "BANK_A", km, ttl_seconds=120)
    assert verify_signed_attestation(att, km)["valid"] is True

    # Tamper risk score -> signature fails
    bad_sig = create_signed_attestation(tok.token, tok.key_version, 0.91, 0.70, "BANK_A", km)
    bad_sig.risk_score = 0.10
    assert verify_signed_attestation(bad_sig, km)["valid"] is False

    # Expired attestation fails
    past = datetime.now(timezone.utc) - timedelta(hours=2)
    expired = create_signed_attestation(tok.token, tok.key_version, 0.88, 0.70, "BANK_A", km, ttl_seconds=60, issued_at=past)
    assert verify_signed_attestation(expired, km)["valid"] is False
    with pytest.raises(ValueError, match="expired"):
        reg.register_attestation(expired, "BANK_A")

    # Replay protection rejects duplicate attestation nonce
    reg.register_attestation(att, "BANK_A")
    with pytest.raises(ValueError, match="replay"):
        reg.register_attestation(att, "BANK_A")

    # ZK proof interface honestly reports NOT_IMPLEMENTED
    zk = NotImplementedZKProofBackend()
    stmt = ThresholdProofStatement(commitment="c1", token_ref=tok.token, threshold=0.70)
    proof = zk.prove(stmt, ThresholdProofWitness(risk_score=0.91, blinding_factor="r1"))
    res = zk.verify(stmt, proof)
    assert res.implemented is False and res.verified is False and res.status == "NOT_IMPLEMENTED"


def test_consortium_workflow_and_api_no_pan_leak(consortium_env: Path):
    svc = ConsortiumService(base_dir=consortium_env / "pc")
    out = svc.run_bank_to_bank_workflow(seed=42)
    assert out["tokens_matched"] is True
    assert out["consortium_alert"] is not None
    assert out["consortium_alert"]["signature_verified"] is True
    assert out["zk_proof"]["status"] == "NOT_IMPLEMENTED"
    assert out["graph_relationship"]["source_bank"] == "BANK_A"
    assert out["graph_relationship"]["target_bank"] == "BANK_B"
    assert "SYNTHPAN" not in json.dumps(out)

    client = TestClient(app)
    headers = {"Authorization": "Bearer test-consortium-token"}
    r = client.post("/api/v1/consortium/run-workflow", json={"seed": 42}, headers=headers)
    assert r.status_code == 200
    assert r.json()["raw_pan_exposed"] is False
    assert "SYNTHPAN" not in r.text

    reg_r = client.get("/api/v1/consortium/registry", headers=headers)
    assert reg_r.status_code == 200
    assert "private" not in json.dumps(reg_r.json()).lower()
