"""Consortium Registry with Bloom Filter screening, access control, and replay protection."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from .attestation import RiskAttestation, verify_signed_attestation
from .bloom import ConsortiumBloomFilter
from .key_manager import ConsortiumKeyManager

AUTHORIZED_BANKS = {"BANK_A", "BANK_B", "BANK_C"}


class ConsortiumRegistry:
    """Authoritative privacy-preserving consortium registry."""

    def __init__(self, key_manager: ConsortiumKeyManager, bloom_capacity: int = 10_000, fp_rate: float = 0.005) -> None:
        self.key_manager = key_manager
        self.bloom = ConsortiumBloomFilter(expected_items=bloom_capacity, false_positive_rate=fp_rate)
        self._attestations_by_token: dict[str, list[RiskAttestation]] = {}
        self._seen_nonces: set[str] = set()
        self.audit_log: list[dict[str, Any]] = []

    def _require_bank(self, bank_id: str) -> None:
        if bank_id not in AUTHORIZED_BANKS:
            raise PermissionError(f"Bank {bank_id!r} is not an authorized consortium member")

    def register_attestation(self, att: RiskAttestation, caller_bank: str) -> dict[str, Any]:
        self._require_bank(caller_bank)
        if caller_bank != att.issuing_bank:
            raise PermissionError("Caller bank must match attestation issuing_bank")

        check = verify_signed_attestation(att, self.key_manager, seen_nonces=self._seen_nonces)
        if not check["valid"]:
            raise ValueError(f"Attestation rejected: {check['reason']}")

        self._seen_nonces.add(att.nonce)
        self.bloom.add(att.token)
        self._attestations_by_token.setdefault(att.token, []).append(att)

        entry = {
            "event": "REGISTER_ATTESTATION",
            "attestation_id": att.attestation_id,
            "issuing_bank": att.issuing_bank,
            "token_prefix": att.token[:16] + "...",
            "key_version": att.key_version,
            "risk_category": att.risk_category,
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        self.audit_log.append(entry)
        return {"registered": True, "attestation_id": att.attestation_id, "bloom_stats": self.bloom.stats()}

    def lookup_token(self, token: str, querying_bank: str, now: datetime | None = None) -> dict[str, Any]:
        """Screen via Bloom Filter first, then verify against authoritative registry."""
        self._require_bank(querying_bank)
        bloom_hit, latency_ms = self.bloom.might_contain(token)

        if not bloom_hit:
            self.audit_log.append(
                {
                    "event": "TOKEN_LOOKUP_MISS",
                    "querying_bank": querying_bank,
                    "bloom_hit": False,
                    "latency_ms": latency_ms,
                }
            )
            return {
                "bloom_hit": False,
                "bloom_latency_ms": latency_ms,
                "authoritative_match": False,
                "false_positive": False,
                "attestations": [],
            }

        # Mandatory authoritative verification after Bloom Filter hit
        stored = self._attestations_by_token.get(token, [])
        if not stored:
            # Genuine Bloom Filter false positive
            self.audit_log.append(
                {
                    "event": "BLOOM_FALSE_POSITIVE",
                    "querying_bank": querying_bank,
                    "bloom_hit": True,
                    "latency_ms": latency_ms,
                }
            )
            return {
                "bloom_hit": True,
                "bloom_latency_ms": latency_ms,
                "authoritative_match": False,
                "false_positive": True,
                "attestations": [],
            }

        verified_list: list[dict[str, Any]] = []
        for att in stored:
            v = verify_signed_attestation(att, self.key_manager, seen_nonces=None, now=now)
            verified_list.append({"attestation": att.to_dict(), "verification": v})

        self.audit_log.append(
            {
                "event": "TOKEN_LOOKUP_HIT",
                "querying_bank": querying_bank,
                "bloom_hit": True,
                "authoritative_match": True,
                "latency_ms": latency_ms,
                "attestation_count": len(verified_list),
            }
        )
        return {
            "bloom_hit": True,
            "bloom_latency_ms": latency_ms,
            "authoritative_match": True,
            "false_positive": False,
            "attestations": verified_list,
        }

    def snapshot(self) -> dict[str, Any]:
        return {
            "authorized_banks": sorted(AUTHORIZED_BANKS),
            "registered_tokens_count": len(self._attestations_by_token),
            "bloom": self.bloom.stats(),
            "keyring": self.key_manager.public_keyring(),
            "audit_log_count": len(self.audit_log),
            "recent_audit_events": self.audit_log[-10:],
            "trust_notice": (
                "HMAC-SHA256 tokens are pseudonymous and linkable within consortium scope; "
                "signed attestations are Ed25519-authenticated (not zero-knowledge proofs)."
            ),
        }
