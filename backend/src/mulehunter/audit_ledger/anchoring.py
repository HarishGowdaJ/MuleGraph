"""Separate append-only Merkle Root Anchor Store.

Stores trusted Merkle root checkpoints outside the mutable SQLite database
in a hash-linked append-only JSONL ledger (`anchors.jsonl`).

Note: This is a local append-only anchor ledger — NOT a live Ethereum blockchain.
Only Merkle roots and non-sensitive batch metadata are stored in anchor records.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from pathlib import Path
import json
from typing import Any

from .signing import sha256_hex


class MerkleAnchorBackend(ABC):
    """Modular anchoring interface (local append-only ledger or future Ethereum/Hardhat contract)."""

    @property
    @abstractmethod
    def network_mode(self) -> str: ...

    @abstractmethod
    def anchor_root(
        self,
        batch_id: str,
        merkle_root: str,
        event_count: int,
        first_seq: int,
        last_seq: int,
    ) -> dict[str, Any]: ...

    @abstractmethod
    def get_anchor(self, batch_id: str) -> dict[str, Any] | None: ...

    @abstractmethod
    def list_anchors(self) -> list[dict[str, Any]]: ...

    @abstractmethod
    def verify_anchor_chain(self) -> dict[str, Any]: ...


class LocalAppendOnlyAnchorStore(MerkleAnchorBackend):
    """Hash-linked append-only anchor checkpoint store external to SQLite."""

    def __init__(self, anchor_file: Path) -> None:
        self.anchor_file = anchor_file
        self.anchor_file.parent.mkdir(parents=True, exist_ok=True)
        self._records: list[dict[str, Any]] = self._load()

    @property
    def network_mode(self) -> str:
        return "LOCAL_APPEND_ONLY_ANCHOR_LEDGER (not a live Ethereum blockchain)"

    def _load(self) -> list[dict[str, Any]]:
        if not self.anchor_file.exists():
            return []
        lines = [ln.strip() for ln in self.anchor_file.read_text(encoding="utf-8").splitlines() if ln.strip()]
        return [json.loads(ln) for ln in lines]

    def anchor_root(
        self,
        batch_id: str,
        merkle_root: str,
        event_count: int,
        first_seq: int,
        last_seq: int,
    ) -> dict[str, Any]:
        prev_hash = self._records[-1]["anchor_hash"] if self._records else ("0" * 64)
        ts = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        core = {
            "batch_id": batch_id,
            "merkle_root": merkle_root,
            "event_count": event_count,
            "first_sequence": first_seq,
            "last_sequence": last_seq,
            "timestamp": ts,
            "prev_anchor_hash": prev_hash,
            "network_mode": self.network_mode,
        }
        anchor_hash = sha256_hex(core)
        record = {
            **core,
            "anchor_hash": anchor_hash,
            "anchor_tx_ref": f"ANCHOR-BLK-{len(self._records) + 1:04d}-{anchor_hash[:12]}",
            "verification_status": "ANCHORED",
        }
        with self.anchor_file.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record, separators=(",", ":")) + "\n")
        self._records.append(record)
        return record

    def get_anchor(self, batch_id: str) -> dict[str, Any] | None:
        for r in self._records:
            if r["batch_id"] == batch_id:
                return r
        return None

    def list_anchors(self) -> list[dict[str, Any]]:
        return list(self._records)

    def verify_anchor_chain(self) -> dict[str, Any]:
        for idx, rec in enumerate(self._records):
            expected_prev = self._records[idx - 1]["anchor_hash"] if idx > 0 else ("0" * 64)
            if rec.get("prev_anchor_hash") != expected_prev:
                return {"valid": False, "anchors_checked": idx + 1, "reason": f"prev_anchor_hash mismatch at {idx}"}
            core = {
                "batch_id": rec["batch_id"],
                "merkle_root": rec["merkle_root"],
                "event_count": rec["event_count"],
                "first_sequence": rec["first_sequence"],
                "last_sequence": rec["last_sequence"],
                "timestamp": rec["timestamp"],
                "prev_anchor_hash": rec["prev_anchor_hash"],
                "network_mode": rec["network_mode"],
            }
            if sha256_hex(core) != rec.get("anchor_hash"):
                return {"valid": False, "anchors_checked": idx + 1, "reason": f"anchor_hash mismatch at {idx}"}
        return {"valid": True, "anchors_checked": len(self._records), "reason": "all anchor checkpoints intact"}
