"""Tamper-Proof Regulatory Audit Service.

Combines:
  - Ed25519 digital signatures on canonical audit events
  - Additive SQLite storage (`RegulatoryAuditEvent`)
  - RFC-6962-style Merkle batching (configurable batch_size; flushable on demand)
  - Separate append-only Merkle anchor store (`anchors.jsonl`)
  - End-to-end tamper detection & synthetic CASE-001 demonstration
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database.models import RegulatoryAuditEvent
from .anchoring import LocalAppendOnlyAnchorStore
from .merkle import build_merkle_tree, generate_inclusion_proof, verify_inclusion_proof
from .signing import AuditKeyStore, canonical_bytes, sha256_hex

SUPPORTED_EVENT_TYPES = {
    "CASE_CREATED",
    "RISK_ASSESSMENT_COMPLETED",
    "INVESTIGATION_REPORT_GENERATED",
    "CONSORTIUM_ATTESTATION_CREATED",
    "HUMAN_ANALYST_ESCALATION",
    "HUMAN_REVIEW_DECISION",
    "SYNTHETIC_TRANSACTION_RECORDED",
}


def _canonical_event_obj(
    event_id: str,
    sequence_no: int,
    case_id: str,
    event_type: str,
    actor: str,
    timestamp: str,
    schema_version: str,
    payload: dict[str, Any],
    payload_hash: str,
    prev_event_hash: str,
) -> dict[str, Any]:
    return {
        "event_id": event_id,
        "sequence_no": sequence_no,
        "case_id": case_id,
        "event_type": event_type,
        "actor": actor,
        "timestamp": timestamp,
        "schema_version": schema_version,
        "payload": payload,
        "payload_hash": payload_hash,
        "prev_event_hash": prev_event_hash,
    }


def _row_canonical_bytes(row: RegulatoryAuditEvent) -> bytes:
    return canonical_bytes(
        _canonical_event_obj(
            event_id=row.event_id,
            sequence_no=row.sequence_no,
            case_id=row.case_id,
            event_type=row.event_type,
            actor=row.actor,
            timestamp=row.timestamp,
            schema_version=row.schema_version,
            payload=row.payload,
            payload_hash=row.payload_hash,
            prev_event_hash=row.prev_event_hash,
        )
    )


class RegulatoryAuditService:
    """Service for recording, batching, anchoring, and verifying regulatory audit events."""

    def __init__(self, base_dir: Path | None = None, batch_size: int = 10) -> None:
        self.base_dir = base_dir or (get_settings().data_dir / "audit_ledger")
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.batch_size = max(1, batch_size)
        self.keystore = AuditKeyStore(key_dir=self.base_dir / "keys")
        self.anchor_store = LocalAppendOnlyAnchorStore(anchor_file=self.base_dir / "anchors.jsonl")

    def record_event(
        self,
        db: Session,
        case_id: str,
        event_type: str,
        actor: str,
        payload: dict[str, Any],
        auto_anchor: bool = True,
    ) -> dict[str, Any]:
        """Sign and persist a regulatory audit event; anchor batch if batch_size is reached."""
        max_seq = db.scalar(select(func.max(RegulatoryAuditEvent.sequence_no))) or 0
        seq = int(max_seq) + 1
        prev_row = db.scalar(
            select(RegulatoryAuditEvent).where(RegulatoryAuditEvent.sequence_no == max_seq)
        ) if max_seq > 0 else None
        prev_hash = prev_row.event_hash if prev_row else ("0" * 64)

        event_id = f"AUD-{uuid.uuid4().hex[:10].upper()}"
        ts = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        schema_ver = "1.0"
        p_hash = sha256_hex(payload)

        c_bytes = canonical_bytes(
            _canonical_event_obj(
                event_id=event_id,
                sequence_no=seq,
                case_id=case_id,
                event_type=event_type,
                actor=actor,
                timestamp=ts,
                schema_version=schema_ver,
                payload=payload,
                payload_hash=p_hash,
                prev_event_hash=prev_hash,
            )
        )
        ev_hash = sha256_hex(c_bytes)
        key_id, sig_hex = self.keystore.sign(c_bytes)
        if not self.keystore.verify(key_id, c_bytes, sig_hex):
            raise RuntimeError("Ed25519 self-verification failed after signing")

        row = RegulatoryAuditEvent(
            event_id=event_id,
            sequence_no=seq,
            case_id=case_id,
            event_type=event_type,
            actor=actor,
            timestamp=ts,
            schema_version=schema_ver,
            payload=payload,
            payload_hash=p_hash,
            prev_event_hash=prev_hash,
            event_hash=ev_hash,
            key_id=key_id,
            signature_hex=sig_hex,
            batch_id=None,
        )
        db.add(row)
        db.commit()

        anchor = None
        if auto_anchor:
            unbatched = db.scalars(
                select(RegulatoryAuditEvent)
                .where(RegulatoryAuditEvent.batch_id.is_(None))
                .order_by(RegulatoryAuditEvent.sequence_no.asc())
            ).all()
            if len(unbatched) >= self.batch_size:
                anchor = self.flush_batch(db)

        return {
            "event_id": event_id,
            "sequence_no": seq,
            "case_id": case_id,
            "event_type": event_type,
            "event_hash": ev_hash,
            "key_id": key_id,
            "signed": True,
            "anchored_batch": anchor,
        }

    def flush_batch(self, db: Session) -> dict[str, Any] | None:
        """Anchor all currently unbatched events into an RFC-6962 Merkle batch."""
        unbatched = db.scalars(
            select(RegulatoryAuditEvent)
            .where(RegulatoryAuditEvent.batch_id.is_(None))
            .order_by(RegulatoryAuditEvent.sequence_no.asc())
        ).all()
        if not unbatched:
            return None

        leaves = [_row_canonical_bytes(r) for r in unbatched]
        root_hex, _levels = build_merkle_tree(leaves)
        batch_id = f"BATCH-{uuid.uuid4().hex[:8].upper()}"
        anchor = self.anchor_store.anchor_root(
            batch_id=batch_id,
            merkle_root=root_hex,
            event_count=len(unbatched),
            first_seq=unbatched[0].sequence_no,
            last_seq=unbatched[-1].sequence_no,
        )
        for r in unbatched:
            r.batch_id = batch_id
        db.commit()
        return anchor

    def get_inclusion_proof(self, db: Session, event_id: str) -> dict[str, Any]:
        row = db.get(RegulatoryAuditEvent, event_id)
        if not row:
            raise KeyError(f"Unknown audit event: {event_id}")
        if not row.batch_id:
            raise ValueError(f"Event {event_id} is not yet anchored in a Merkle batch")
        batch_rows = db.scalars(
            select(RegulatoryAuditEvent)
            .where(RegulatoryAuditEvent.batch_id == row.batch_id)
            .order_by(RegulatoryAuditEvent.sequence_no.asc())
        ).all()
        leaves = [_row_canonical_bytes(r) for r in batch_rows]
        idx = next(i for i, r in enumerate(batch_rows) if r.event_id == event_id)
        proof = generate_inclusion_proof(leaves, idx)
        anchor = self.anchor_store.get_anchor(row.batch_id)
        return {"event_id": event_id, "batch_id": row.batch_id, "proof": proof, "anchor": anchor}

    def verify_event(self, db: Session, event_id: str) -> dict[str, Any]:
        """Verify payload hash, Ed25519 signature, and anchored Merkle inclusion proof."""
        row = db.get(RegulatoryAuditEvent, event_id)
        if not row:
            return {"event_id": event_id, "valid": False, "failures": ["EVENT_NOT_FOUND"]}

        failures: list[str] = []
        if sha256_hex(row.payload) != row.payload_hash:
            failures.append("PAYLOAD_TAMPERED")

        c_bytes = _row_canonical_bytes(row)
        if sha256_hex(c_bytes) != row.event_hash:
            failures.append("EVENT_HASH_MISMATCH")

        if not self.keystore.verify(row.key_id, c_bytes, row.signature_hex):
            failures.append("INVALID_SIGNATURE")

        if row.batch_id:
            anchor = self.anchor_store.get_anchor(row.batch_id)
            if not anchor:
                failures.append("ANCHOR_MISSING")
            else:
                batch_rows = db.scalars(
                    select(RegulatoryAuditEvent)
                    .where(RegulatoryAuditEvent.batch_id == row.batch_id)
                    .order_by(RegulatoryAuditEvent.sequence_no.asc())
                ).all()
                if len(batch_rows) != anchor["event_count"]:
                    failures.append("BATCH_EVENT_COUNT_MISMATCH_OR_DELETED")
                else:
                    leaves = [_row_canonical_bytes(r) for r in batch_rows]
                    root_hex, _ = build_merkle_tree(leaves)
                    if root_hex != anchor["merkle_root"]:
                        failures.append("MERKLE_ROOT_MISMATCH")
                    idx = next(i for i, r in enumerate(batch_rows) if r.event_id == event_id)
                    proof = generate_inclusion_proof(leaves, idx)
                    if not verify_inclusion_proof(c_bytes, proof, anchor["merkle_root"]):
                        failures.append("MERKLE_PROOF_INVALID")

        return {
            "event_id": event_id,
            "case_id": row.case_id,
            "batch_id": row.batch_id,
            "valid": len(failures) == 0,
            "failures": failures,
        }

    def verify_all(self, db: Session) -> dict[str, Any]:
        """Verify all audit events, sequence continuity, deletions, reorderings, and anchor checkpoints."""
        rows = db.scalars(
            select(RegulatoryAuditEvent).order_by(RegulatoryAuditEvent.sequence_no.asc())
        ).all()
        anchor_check = self.anchor_store.verify_anchor_chain()
        failures: list[dict[str, Any]] = []

        expected_seq = 1
        expected_prev = "0" * 64
        for r in rows:
            ev_failures: list[str] = []
            if r.sequence_no != expected_seq:
                ev_failures.append(f"SEQUENCE_GAP_OR_DELETED (expected {expected_seq}, got {r.sequence_no})")
            if r.prev_event_hash != expected_prev:
                ev_failures.append("PREV_EVENT_HASH_MISMATCH_OR_REORDERED")

            res = self.verify_event(db, r.event_id)
            ev_failures.extend(res["failures"])
            if ev_failures:
                failures.append({"event_id": r.event_id, "sequence_no": r.sequence_no, "failures": ev_failures})
            expected_seq = r.sequence_no + 1
            expected_prev = r.event_hash

        # Also verify every anchored batch still has all expected events in DB
        for anc in self.anchor_store.list_anchors():
            cnt = db.scalar(
                select(func.count())
                .select_from(RegulatoryAuditEvent)
                .where(RegulatoryAuditEvent.batch_id == anc["batch_id"])
            ) or 0
            if int(cnt) != anc["event_count"]:
                failures.append(
                    {
                        "batch_id": anc["batch_id"],
                        "failures": [f"DELETED_OR_MISSING_EVENTS_IN_BATCH (anchored {anc['event_count']}, db {cnt})"],
                    }
                )

        return {
            "valid": len(failures) == 0 and anchor_check["valid"],
            "events_checked": len(rows),
            "anchors_checked": anchor_check["anchors_checked"],
            "anchor_chain_valid": anchor_check["valid"],
            "failures": failures,
        }

    def run_tamper_demo(self, db: Session) -> dict[str, Any]:
        """Synthetic CASE-001 (₹42,000 -> ₹4,200) tamper-detection demonstration."""
        rec = self.record_event(
            db,
            case_id="CASE-001",
            event_type="SYNTHETIC_TRANSACTION_RECORDED",
            actor="mulehunter_demo_auditor",
            payload={"case_id": "CASE-001", "amount_inr": 42000, "currency": "INR", "synthetic": True},
            auto_anchor=False,
        )
        anchor = self.flush_batch(db)
        before = self.verify_event(db, rec["event_id"])
        proof_bundle = self.get_inclusion_proof(db, rec["event_id"])

        # Controlled tampering: alter DB payload amount from 42000 -> 4200
        row = db.get(RegulatoryAuditEvent, rec["event_id"])
        assert row is not None
        row.payload = {**row.payload, "amount_inr": 4200}
        db.commit()

        after = self.verify_event(db, rec["event_id"])
        # Restore original synthetic amount so DB remains consistent if inspected later
        row.payload = {**row.payload, "amount_inr": 42000}
        db.commit()

        return {
            "case_id": "CASE-001",
            "event_id": rec["event_id"],
            "original_amount_inr": 42000,
            "tampered_amount_inr": 4200,
            "anchor": anchor,
            "proof_before_tamper": proof_bundle["proof"],
            "verification_before_tamper": before,
            "verification_after_tamper": after,
            "tampering_detected": not after["valid"],
        }


_AUDIT_SERVICE: RegulatoryAuditService | None = None


def get_audit_ledger_service() -> RegulatoryAuditService:
    global _AUDIT_SERVICE
    if _AUDIT_SERVICE is None:
        _AUDIT_SERVICE = RegulatoryAuditService()
    return _AUDIT_SERVICE


def reset_audit_ledger_service() -> None:
    global _AUDIT_SERVICE
    _AUDIT_SERVICE = None
