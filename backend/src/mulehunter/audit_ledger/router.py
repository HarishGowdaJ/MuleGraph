"""FastAPI router for Tamper-Proof Regulatory Audit Ledger (/api/v1/audit-ledger)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database.models import RegulatoryAuditEvent
from ..database.session import get_db
from .service import get_audit_ledger_service

router = APIRouter(prefix="/api/v1/audit-ledger", tags=["audit-ledger"])


class RecordEventBody(BaseModel):
    case_id: str = Field(..., min_length=2, max_length=64)
    event_type: str = Field(..., min_length=3, max_length=48)
    actor: str = Field("system", min_length=2, max_length=64)
    payload: dict = Field(default_factory=dict)
    auto_anchor: bool = True


@router.post("/events")
def record_audit_event(body: RecordEventBody, db: Session = Depends(get_db)) -> dict:
    return get_audit_ledger_service().record_event(
        db,
        case_id=body.case_id,
        event_type=body.event_type,
        actor=body.actor,
        payload=body.payload,
        auto_anchor=body.auto_anchor,
    )


@router.post("/flush")
def flush_unbatched(db: Session = Depends(get_db)) -> dict:
    anchor = get_audit_ledger_service().flush_batch(db)
    return {"anchored": anchor is not None, "anchor": anchor}


@router.get("/events/{event_id}/proof")
def inclusion_proof(event_id: str, db: Session = Depends(get_db)) -> dict:
    try:
        return get_audit_ledger_service().get_inclusion_proof(db, event_id)
    except KeyError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@router.get("/verify")
def verify_ledger(db: Session = Depends(get_db)) -> dict:
    return get_audit_ledger_service().verify_all(db)


@router.get("/verify/{event_id}")
def verify_single_event(event_id: str, db: Session = Depends(get_db)) -> dict:
    return get_audit_ledger_service().verify_event(db, event_id)


@router.get("/anchors")
def list_anchors() -> dict:
    svc = get_audit_ledger_service()
    return {
        "network_mode": svc.anchor_store.network_mode,
        "public_keys": svc.keystore.public_keys_hex(),
        "anchors": svc.anchor_store.list_anchors(),
        "chain_check": svc.anchor_store.verify_anchor_chain(),
    }


@router.get("/events")
def list_events(limit: int = 50, db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(
        select(RegulatoryAuditEvent).order_by(RegulatoryAuditEvent.sequence_no.desc()).limit(max(1, min(limit, 200)))
    ).all()
    return {
        "items": [
            {
                "event_id": r.event_id,
                "sequence_no": r.sequence_no,
                "case_id": r.case_id,
                "event_type": r.event_type,
                "actor": r.actor,
                "timestamp": r.timestamp,
                "payload_hash": r.payload_hash,
                "event_hash": r.event_hash,
                "key_id": r.key_id,
                "batch_id": r.batch_id,
            }
            for r in rows
        ]
    }


@router.post("/tamper-demo")
def tamper_demo(db: Session = Depends(get_db)) -> dict:
    return get_audit_ledger_service().run_tamper_demo(db)
