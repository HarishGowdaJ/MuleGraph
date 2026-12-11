"""Permissioned Blockchain Engine & Local Hash-Linked Ledger Simulator.

Provides a modular LedgerBackend interface so Hyperledger Fabric can be attached
when a Fabric network is available locally. When Fabric is absent, runs a
clearly labelled LocalHashChainLedger with SHA-256 hash-linked blocks,
Ed25519 block signatures, and strict on-chain privacy filtering.
"""
from __future__ import annotations

import hashlib
import json
import re
import uuid
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

DISALLOWED_ONCHAIN_KEYS = {
    "pan",
    "raw_pan",
    "customer_name",
    "account_number",
    "account_numbers",
    "kyc",
    "kyc_records",
    "transactions",
    "transaction_history",
}
PAN_PATTERN = re.compile(r"(SYNTHPAN[A-Z0-9_]*|\b[A-Z]{5}\d{4}[A-Z]\b)")


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(obj: Any) -> str:
    raw = obj if isinstance(obj, (bytes, bytearray)) else canonical_json(obj).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def assert_onchain_privacy(payload: Any) -> None:
    """Reject any raw PAN, account number list, KYC, or raw transaction payload before ledger write."""
    if isinstance(payload, dict):
        for k, v in payload.items():
            if str(k).lower() in DISALLOWED_ONCHAIN_KEYS:
                raise ValueError(f"Privacy violation: disallowed on-chain key {k!r}")
            assert_onchain_privacy(v)
    elif isinstance(payload, list):
        for item in payload:
            assert_onchain_privacy(item)
    elif isinstance(payload, str):
        if PAN_PATTERN.search(payload):
            raise ValueError("Privacy violation: raw PAN pattern detected in on-chain payload")


class LedgerBackend(ABC):
    """Abstract smart-contract ledger interface (Hyperledger Fabric compatible)."""

    @property
    @abstractmethod
    def mode_label(self) -> str: ...

    @abstractmethod
    def register_bank(self, bank_id: str, bank_name: str, msp_id: str) -> dict[str, Any]: ...

    @abstractmethod
    def createInformationRequest(
        self,
        requesting_bank: str,
        receiving_bank: str,
        purpose: str,
        identity_refs: list[str],
        case_id: str,
    ) -> dict[str, Any]: ...

    @abstractmethod
    def approveInformationRequest(
        self,
        request_id: str,
        approver_bank: str,
        actor: str = "bank_compliance_node",
        notes: str = "",
    ) -> dict[str, Any]: ...

    @abstractmethod
    def rejectInformationRequest(
        self,
        request_id: str,
        rejecter_bank: str,
        actor: str = "bank_compliance_node",
        reason: str = "",
    ) -> dict[str, Any]: ...

    @abstractmethod
    def registerEvidenceHash(
        self,
        case_id: str,
        bank_id: str,
        evidence_type: str,
        evidence_payload: Any,
    ) -> dict[str, Any]: ...

    @abstractmethod
    def verifyAuditRecord(self, identifier: str) -> dict[str, Any]: ...

    @abstractmethod
    def verify_chain(self) -> dict[str, Any]: ...


class LocalHashChainLedger(LedgerBackend):
    """Clearly labelled local permissioned ledger simulator (SHA-256 hash-linked + Ed25519)."""

    def __init__(self, storage_path: Path | None = None) -> None:
        self.storage_path = storage_path
        self.blocks: list[dict[str, Any]] = []
        self.requests: dict[str, dict[str, Any]] = {}
        self.registered_banks: dict[str, dict[str, Any]] = {}
        self._priv_key: Ed25519PrivateKey
        self._pub_key_hex: str

        if self.storage_path and self.storage_path.exists():
            self._load()
        else:
            self._priv_key = Ed25519PrivateKey.generate()
            self._pub_key_hex = self._priv_key.public_key().public_bytes(
                encoding=serialization.Encoding.Raw,
                format=serialization.PublicFormat.Raw,
            ).hex()
            self._append_block(
                tx_type="GENESIS",
                actor_bank="CONSORTIUM",
                metadata={"network": "MULEHUNTER_PERMISSIONED_SIMULATOR", "protocol": "SHA256+Ed25519"},
                evidence_hash=sha256_hex({"genesis": True}),
            )

    @property
    def mode_label(self) -> str:
        return "SIMULATED_LOCAL_LEDGER (SHA-256 Hash-Linked + Ed25519; Fabric-Compatible Interface)"

    def _save(self) -> None:
        if not self.storage_path:
            return
        self.storage_path.parent.mkdir(parents=True, exist_ok=True)
        priv_hex = self._priv_key.private_bytes(
            encoding=serialization.Encoding.Raw,
            format=serialization.PrivateFormat.Raw,
            encryption_algorithm=serialization.NoEncryption(),
        ).hex()
        state = {
            "mode": self.mode_label,
            "public_key_hex": self._pub_key_hex,
            "private_key_hex": priv_hex,
            "registered_banks": self.registered_banks,
            "requests": self.requests,
            "blocks": self.blocks,
        }
        self.storage_path.write_text(json.dumps(state, indent=2), encoding="utf-8")

    def _load(self) -> None:
        raw = json.loads(self.storage_path.read_text(encoding="utf-8"))  # type: ignore[union-attr]
        self._priv_key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(raw["private_key_hex"]))
        self._pub_key_hex = raw["public_key_hex"]
        self.registered_banks = raw.get("registered_banks", {})
        self.requests = raw.get("requests", {})
        self.blocks = raw.get("blocks", [])

    def _append_block(
        self,
        tx_type: str,
        actor_bank: str,
        metadata: dict[str, Any],
        evidence_hash: str,
    ) -> dict[str, Any]:
        assert_onchain_privacy(metadata)
        index = len(self.blocks)
        prev_hash = self.blocks[-1]["block_hash"] if self.blocks else ("0" * 64)
        timestamp = _utc_now()
        tx_hash = sha256_hex(
            {
                "index": index,
                "tx_type": tx_type,
                "actor_bank": actor_bank,
                "evidence_hash": evidence_hash,
                "metadata": metadata,
                "timestamp": timestamp,
            }
        )
        block_core = {
            "index": index,
            "tx_hash": tx_hash,
            "prev_hash": prev_hash,
            "tx_type": tx_type,
            "actor_bank": actor_bank,
            "evidence_hash": evidence_hash,
            "metadata": metadata,
            "timestamp": timestamp,
        }
        block_hash = sha256_hex(block_core)
        signature = self._priv_key.sign(block_hash.encode("utf-8")).hex()
        block = {**block_core, "block_hash": block_hash, "signature": signature}
        self.blocks.append(block)
        self._save()
        return block

    def register_bank(self, bank_id: str, bank_name: str, msp_id: str) -> dict[str, Any]:
        if bank_id in self.registered_banks:
            return self.registered_banks[bank_id]
        meta = {"bank_id": bank_id, "bank_name": bank_name, "msp_id": msp_id}
        blk = self._append_block(
            tx_type="REGISTER_BANK",
            actor_bank=bank_id,
            metadata=meta,
            evidence_hash=sha256_hex(meta),
        )
        rec = {**meta, "tx_hash": blk["tx_hash"], "registered_at": blk["timestamp"]}
        self.registered_banks[bank_id] = rec
        self._save()
        return rec

    def createInformationRequest(
        self,
        requesting_bank: str,
        receiving_bank: str,
        purpose: str,
        identity_refs: list[str],
        case_id: str,
    ) -> dict[str, Any]:
        if requesting_bank == receiving_bank:
            raise ValueError("Requesting bank and receiving bank must differ")
        req_id = f"REQ-{uuid.uuid4().hex[:8].upper()}"
        ev_hash = sha256_hex({"case_id": case_id, "identity_refs": sorted(identity_refs), "purpose": purpose})
        meta = {
            "request_id": req_id,
            "case_id": case_id,
            "requesting_bank": requesting_bank,
            "receiving_bank": receiving_bank,
            "purpose": purpose,
            "identity_refs": sorted(identity_refs),
            "status": "PENDING_APPROVAL",
        }
        blk = self._append_block(
            tx_type="CREATE_INFO_REQUEST",
            actor_bank=requesting_bank,
            metadata=meta,
            evidence_hash=ev_hash,
        )
        req_record = {
            **meta,
            "tx_hash": blk["tx_hash"],
            "evidence_hash": ev_hash,
            "block_index": blk["index"],
            "created_at": blk["timestamp"],
            "updated_at": blk["timestamp"],
            "decision_by": None,
            "decision_notes": "",
        }
        self.requests[req_id] = req_record
        self._save()
        return req_record

    def approveInformationRequest(
        self,
        request_id: str,
        approver_bank: str,
        actor: str = "bank_compliance_node",
        notes: str = "",
    ) -> dict[str, Any]:
        req = self.requests.get(request_id)
        if not req:
            raise KeyError(f"Unknown request_id: {request_id}")
        if req["receiving_bank"] != approver_bank:
            raise PermissionError(f"Only {req['receiving_bank']} may approve {request_id}")
        if req["status"] != "PENDING_APPROVAL":
            raise ValueError(f"Request {request_id} already {req['status']}")

        ev_hash = sha256_hex({"request_id": request_id, "decision": "APPROVED", "actor": actor, "notes": notes})
        meta = {
            "request_id": request_id,
            "case_id": req["case_id"],
            "requesting_bank": req["requesting_bank"],
            "receiving_bank": req["receiving_bank"],
            "status": "APPROVED",
            "actor": actor,
            "notes": notes,
        }
        blk = self._append_block(
            tx_type="APPROVE_INFO_REQUEST",
            actor_bank=approver_bank,
            metadata=meta,
            evidence_hash=ev_hash,
        )
        req["status"] = "APPROVED"
        req["decision_by"] = f"{approver_bank}:{actor}"
        req["decision_notes"] = notes
        req["tx_hash"] = blk["tx_hash"]
        req["evidence_hash"] = ev_hash
        req["updated_at"] = blk["timestamp"]
        self._save()
        return dict(req)

    def rejectInformationRequest(
        self,
        request_id: str,
        rejecter_bank: str,
        actor: str = "bank_compliance_node",
        reason: str = "",
    ) -> dict[str, Any]:
        req = self.requests.get(request_id)
        if not req:
            raise KeyError(f"Unknown request_id: {request_id}")
        if req["receiving_bank"] != rejecter_bank:
            raise PermissionError(f"Only {req['receiving_bank']} may reject {request_id}")
        if req["status"] != "PENDING_APPROVAL":
            raise ValueError(f"Request {request_id} already {req['status']}")

        ev_hash = sha256_hex({"request_id": request_id, "decision": "REJECTED", "actor": actor, "reason": reason})
        meta = {
            "request_id": request_id,
            "case_id": req["case_id"],
            "requesting_bank": req["requesting_bank"],
            "receiving_bank": req["receiving_bank"],
            "status": "REJECTED",
            "actor": actor,
            "reason": reason,
        }
        blk = self._append_block(
            tx_type="REJECT_INFO_REQUEST",
            actor_bank=rejecter_bank,
            metadata=meta,
            evidence_hash=ev_hash,
        )
        req["status"] = "REJECTED"
        req["decision_by"] = f"{rejecter_bank}:{actor}"
        req["decision_notes"] = reason
        req["tx_hash"] = blk["tx_hash"]
        req["evidence_hash"] = ev_hash
        req["updated_at"] = blk["timestamp"]
        self._save()
        return dict(req)

    def registerEvidenceHash(
        self,
        case_id: str,
        bank_id: str,
        evidence_type: str,
        evidence_payload: Any,
    ) -> dict[str, Any]:
        """Compute canonical SHA-256 of off-chain evidence and anchor ONLY hash + safe metadata."""
        ev_hash = sha256_hex(evidence_payload)
        meta = {
            "case_id": case_id,
            "evidence_type": evidence_type,
            "bank_id": bank_id,
            "storage_policy": "HASH_ONLY_NO_RAW_PII",
        }
        blk = self._append_block(
            tx_type="REGISTER_EVIDENCE_HASH",
            actor_bank=bank_id,
            metadata=meta,
            evidence_hash=ev_hash,
        )
        return {
            "case_id": case_id,
            "evidence_type": evidence_type,
            "bank_id": bank_id,
            "evidence_hash": ev_hash,
            "tx_hash": blk["tx_hash"],
            "block_index": blk["index"],
            "timestamp": blk["timestamp"],
        }

    def verifyAuditRecord(self, identifier: str) -> dict[str, Any]:
        """Verify a block by tx_hash, block_hash, or request_id against full chain integrity."""
        chain_check = self.verify_chain()
        matched_block = None
        for b in self.blocks:
            if (
                b["tx_hash"] == identifier
                or b["block_hash"] == identifier
                or b["metadata"].get("request_id") == identifier
            ):
                matched_block = b
                break
        if not matched_block:
            return {"found": False, "valid": False, "chain_valid": chain_check["valid"], "error": "record not found"}
        return {
            "found": True,
            "valid": chain_check["valid"],
            "chain_valid": chain_check["valid"],
            "block_index": matched_block["index"],
            "tx_hash": matched_block["tx_hash"],
            "block_hash": matched_block["block_hash"],
            "evidence_hash": matched_block["evidence_hash"],
            "tx_type": matched_block["tx_type"],
            "timestamp": matched_block["timestamp"],
        }

    def verify_chain(self) -> dict[str, Any]:
        """Recompute all hashes, prev_hash links, and Ed25519 signatures to detect tampering."""
        pub = Ed25519PublicKey.from_public_bytes(bytes.fromhex(self._pub_key_hex))
        for i, b in enumerate(self.blocks):
            expected_prev = self.blocks[i - 1]["block_hash"] if i > 0 else ("0" * 64)
            if b["prev_hash"] != expected_prev:
                return {"valid": False, "blocks_checked": i + 1, "tampered_block": i, "reason": "prev_hash mismatch"}
            core = {
                "index": b["index"],
                "tx_hash": b["tx_hash"],
                "prev_hash": b["prev_hash"],
                "tx_type": b["tx_type"],
                "actor_bank": b["actor_bank"],
                "evidence_hash": b["evidence_hash"],
                "metadata": b["metadata"],
                "timestamp": b["timestamp"],
            }
            if sha256_hex(core) != b["block_hash"]:
                return {"valid": False, "blocks_checked": i + 1, "tampered_block": i, "reason": "block_hash mismatch"}
            try:
                pub.verify(bytes.fromhex(b["signature"]), b["block_hash"].encode("utf-8"))
            except Exception:
                return {"valid": False, "blocks_checked": i + 1, "tampered_block": i, "reason": "signature invalid"}
        return {
            "valid": True,
            "blocks_checked": len(self.blocks),
            "tampered_block": None,
            "reason": "all hashes, links, and Ed25519 signatures verified",
        }
