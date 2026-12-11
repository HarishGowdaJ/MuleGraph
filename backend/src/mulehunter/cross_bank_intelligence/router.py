"""FastAPI router for Cross-Bank Blockchain Intelligence.

Mounted at both /api/v1/cross-bank (following MuleHunter's Worker proxy convention)
and /api/cross-bank (direct API compatibility).
"""
from __future__ import annotations

import json
from typing import Iterator

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .models import RiskWeights
from .service import get_cross_bank_service

router = APIRouter()


class CustomHopBody(BaseModel):
    from_node: str = Field(..., min_length=1, max_length=24)
    to_node: str = Field(..., min_length=1, max_length=24)
    channel: str = Field(..., min_length=2, max_length=20)
    amount_inr: float = Field(25000.0, gt=0, le=10_000_000)


class RunInvestigationBody(BaseModel):
    seed: int = Field(42, ge=0, le=1_000_000)
    auto_approve: bool = True
    use_llm: bool = True
    payment_weight: float = Field(0.30, ge=0.0, le=1.0)
    withdrawal_weight: float = Field(0.30, ge=0.0, le=1.0)
    graph_weight: float = Field(0.40, ge=0.0, le=1.0)
    custom_hops: list[CustomHopBody] | None = None
    auth_decision: str | None = Field(None, pattern="^(approve|reject|pending)$")


class AuthRequestBody(BaseModel):
    requesting_bank: str = Field(..., pattern="^(BANK_A|BANK_B|BANK_C)$")
    receiving_bank: str = Field(..., pattern="^(BANK_A|BANK_B|BANK_C)$")
    purpose: str = Field(..., min_length=5, max_length=300)
    identity_refs: list[str] | None = None
    case_id: str | None = Field(None, max_length=64)


class AuthDecisionBody(BaseModel):
    request_id: str = Field(..., pattern=r"^REQ-[A-Z0-9]{6,16}$")
    bank_id: str = Field(..., pattern="^(BANK_A|BANK_B|BANK_C)$")
    actor: str = Field("compliance_officer", min_length=2, max_length=64)
    notes: str = Field("", max_length=400)


@router.post("/run-investigation")
def run_investigation(body: RunInvestigationBody | None = None) -> dict:
    b = body or RunInvestigationBody()
    svc = get_cross_bank_service()
    weights = RiskWeights(b.payment_weight, b.withdrawal_weight, b.graph_weight)
    hops = [h.model_dump() for h in b.custom_hops] if b.custom_hops else None
    return svc.run_investigation(
        seed=b.seed,
        auto_approve=b.auto_approve,
        weights=weights,
        use_llm=b.use_llm,
        custom_hops=hops,
        auth_decision=b.auth_decision,
    )


@router.get("/run-stream")
def run_investigation_stream(seed: int = 42, auto_approve: bool = True, use_llm: bool = True) -> StreamingResponse:
    """Server-Sent Events stream emitting each real backend phase result as it finishes."""
    svc = get_cross_bank_service()

    def _events() -> Iterator[str]:
        for ev, final_state in svc.iter_investigation(seed=seed, auto_approve=auto_approve, use_llm=use_llm):
            yield f"event: phase\ndata: {json.dumps(ev.to_dict())}\n\n"
            if final_state is not None:
                yield f"event: complete\ndata: {json.dumps(final_state)}\n\n"

    return StreamingResponse(_events(), media_type="text/event-stream", headers={"cache-control": "no-store"})


@router.get("/overview")
def overview() -> dict:
    return get_cross_bank_service().get_state()["overview"]


@router.get("/banks")
def banks() -> dict:
    st = get_cross_bank_service().get_state()
    return {"has_run": st["has_run"], "items": st["banks"]}


@router.get("/matches")
def matches() -> dict:
    st = get_cross_bank_service().get_state()
    return {"has_run": st["has_run"], **st["matches"]}


@router.get("/transaction-graph")
def transaction_graph() -> dict:
    st = get_cross_bank_service().get_state()
    return {"has_run": st["has_run"], "detection": st["detection"], **st["transaction_graph"]}


@router.get("/risk-assessment")
def risk_assessment() -> dict:
    st = get_cross_bank_service().get_state()
    return {"has_run": st["has_run"], "assessment": st["risk_assessment"]}


@router.post("/authorization/request")
def create_auth_request(body: AuthRequestBody) -> dict:
    try:
        return get_cross_bank_service().create_authorization_request(
            requesting_bank=body.requesting_bank,
            receiving_bank=body.receiving_bank,
            purpose=body.purpose,
            identity_refs=body.identity_refs,
            case_id=body.case_id,
        )
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@router.post("/authorization/approve")
def approve_auth_request(body: AuthDecisionBody) -> dict:
    try:
        return get_cross_bank_service().approve_authorization_request(
            request_id=body.request_id,
            approver_bank=body.bank_id,
            actor=body.actor,
            notes=body.notes or "Approved via Cross-Bank Blockchain Trust console.",
        )
    except KeyError as e:
        raise HTTPException(404, str(e)) from e
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@router.post("/authorization/reject")
def reject_auth_request(body: AuthDecisionBody) -> dict:
    try:
        return get_cross_bank_service().reject_authorization_request(
            request_id=body.request_id,
            rejecter_bank=body.bank_id,
            actor=body.actor,
            reason=body.notes or "Rejected via Cross-Bank Blockchain Trust console.",
        )
    except KeyError as e:
        raise HTTPException(404, str(e)) from e
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@router.get("/blockchain/audit")
def blockchain_audit() -> dict:
    return get_cross_bank_service().get_state()["blockchain_audit"]


@router.get("/investigation-report")
def investigation_report() -> dict:
    st = get_cross_bank_service().get_state()
    return {
        "has_run": st["has_run"],
        "agent_output": st["agent_output"],
        "report": st["report"],
    }
