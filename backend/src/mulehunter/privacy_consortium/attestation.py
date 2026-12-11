"""Digitally signed cross-bank risk attestations (Ed25519).

A signed attestation is NOT a zero-knowledge proof; it is an authenticated,
expiring, replay-protected statement issued by a consortium bank over a
pseudonymous consortium token.
"""
from __future__ import annotations

import json
import re
import secrets
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from .key_manager import ConsortiumKeyManager

_PII_KEYS = {"pan", "raw_pan", "customer_name", "name", "account_number", "balance", "transactions"}
_PAN_RE = re.compile(r"(SYNTHPAN[A-Z0-9_]*|\b[A-Z]{5}\d{4}[A-Z]\b)")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat().replace("+00:00", "Z")


@dataclass
class RiskAttestation:
    attestation_id: str
    token: str
    key_version: str
    risk_score: float
    risk_category: str
    risk_threshold: float
    issuing_bank: str
    issued_at: str
    expires_at: str
    model_version: str
    nonce: str
    signer_key_id: str
    signature_hex: str
    attestation_type: str = "SIGNED_RISK_ATTESTATION_ED25519"

    def signing_payload(self) -> dict[str, Any]:
        return {
            "attestation_id": self.attestation_id,
            "token": self.token,
            "key_version": self.key_version,
            "risk_score": round(float(self.risk_score), 4),
            "risk_category": self.risk_category,
            "risk_threshold": round(float(self.risk_threshold), 4),
            "issuing_bank": self.issuing_bank,
            "issued_at": self.issued_at,
            "expires_at": self.expires_at,
            "model_version": self.model_version,
            "nonce": self.nonce,
            "signer_key_id": self.signer_key_id,
        }

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def assert_no_pii_in_attestation(data: dict[str, Any]) -> None:
    for k, v in data.items():
        if k.lower() in _PII_KEYS:
            raise ValueError(f"Privacy violation: disallowed key {k!r} in attestation")
        if isinstance(v, str) and _PAN_RE.search(v):
            raise ValueError("Privacy violation: raw PAN pattern in attestation")


def create_signed_attestation(
    token: str,
    key_version: str,
    risk_score: float,
    risk_threshold: float,
    issuing_bank: str,
    key_manager: ConsortiumKeyManager,
    model_version: str = "E1-consortium-v1",
    ttl_seconds: int = 3600,
    issued_at: datetime | None = None,
) -> RiskAttestation:
    """Create and Ed25519-sign a privacy-preserving risk attestation."""
    if not (0.0 <= risk_score <= 1.0) or not (0.0 <= risk_threshold <= 1.0):
        raise ValueError("risk_score and risk_threshold must be in [0.0, 1.0]")
    if issuing_bank not in {"BANK_A", "BANK_B", "BANK_C"}:
        raise ValueError(f"Unauthorized issuing bank: {issuing_bank}")

    now = issued_at or _utc_now()
    exp = now + timedelta(seconds=ttl_seconds)
    category = "HIGH" if risk_score >= 0.80 else ("MEDIUM" if risk_score >= risk_threshold else "LOW")

    att = RiskAttestation(
        attestation_id=f"ATT-{uuid.uuid4().hex[:10].upper()}",
        token=token,
        key_version=key_version,
        risk_score=round(float(risk_score), 4),
        risk_category=category,
        risk_threshold=round(float(risk_threshold), 4),
        issuing_bank=issuing_bank,
        issued_at=_iso(now),
        expires_at=_iso(exp),
        model_version=model_version,
        nonce=secrets.token_hex(16),
        signer_key_id="",
        signature_hex="",
    )
    assert_no_pii_in_attestation(att.signing_payload())
    # Set signer_key_id before signing canonical payload
    key_id, _ = key_manager.sign_with_bank_key(issuing_bank, b"probe")
    att.signer_key_id = key_id
    canonical = json.dumps(att.signing_payload(), sort_keys=True, separators=(",", ":")).encode("utf-8")
    key_id, sig_hex = key_manager.sign_with_bank_key(issuing_bank, canonical)
    att.signer_key_id = key_id
    att.signature_hex = sig_hex
    return att


def verify_signed_attestation(
    att: RiskAttestation,
    key_manager: ConsortiumKeyManager,
    seen_nonces: set[str] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Verify Ed25519 signature, expiration, and optional replay nonce."""
    try:
        assert_no_pii_in_attestation(att.signing_payload())
    except ValueError as e:
        return {"valid": False, "reason": str(e)}

    canonical = json.dumps(att.signing_payload(), sort_keys=True, separators=(",", ":")).encode("utf-8")
    sig_ok = key_manager.verify_bank_signature(
        att.issuing_bank, att.signer_key_id, canonical, att.signature_hex
    )
    if not sig_ok:
        return {"valid": False, "reason": "invalid Ed25519 signature"}

    cur = now or _utc_now()
    exp = datetime.fromisoformat(att.expires_at.replace("Z", "+00:00"))
    if cur >= exp:
        return {"valid": False, "reason": "attestation expired"}

    if seen_nonces is not None and att.nonce in seen_nonces:
        return {"valid": False, "reason": "replay detected (duplicate nonce)"}

    return {
        "valid": True,
        "reason": "Ed25519 signature valid and attestation active",
        "above_threshold": att.risk_score >= att.risk_threshold,
    }
