"""FastAPI router for Cross-Bank Privacy Consortium (/api/v1/consortium)."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .attestation import RiskAttestation, create_signed_attestation, verify_signed_attestation
from .tokens import generate_consortium_token
from .workflow import get_consortium_service

router = APIRouter(prefix="/api/v1/consortium", tags=["privacy-consortium"])


class WorkflowBody(BaseModel):
    seed: int = Field(42, ge=0, le=1_000_000)
    risk_score: float = Field(0.89, ge=0.0, le=1.0)
    risk_threshold: float = Field(0.70, ge=0.0, le=1.0)


class LookupBody(BaseModel):
    token: str = Field(..., min_length=16, max_length=128)
    querying_bank: str = Field(..., pattern="^(BANK_A|BANK_B|BANK_C)$")


class CreateAttestationBody(BaseModel):
    identifier: str = Field(..., min_length=4, max_length=64)
    issuing_bank: str = Field(..., pattern="^(BANK_A|BANK_B|BANK_C)$")
    risk_score: float = Field(..., ge=0.0, le=1.0)
    risk_threshold: float = Field(0.70, ge=0.0, le=1.0)
    ttl_seconds: int = Field(3600, ge=60, le=86400)


@router.post("/run-workflow")
def run_workflow(body: WorkflowBody | None = None) -> dict:
    b = body or WorkflowBody()
    return get_consortium_service().run_bank_to_bank_workflow(
        seed=b.seed, risk_score=b.risk_score, risk_threshold=b.risk_threshold
    )


@router.post("/tokens/lookup")
def lookup_token(body: LookupBody) -> dict:
    try:
        return get_consortium_service().registry.lookup_token(body.token, body.querying_bank)
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e


@router.post("/attestations")
def issue_attestation(body: CreateAttestationBody) -> dict:
    svc = get_consortium_service()
    tok = generate_consortium_token(body.identifier, svc.key_manager)
    att = create_signed_attestation(
        token=tok.token,
        key_version=tok.key_version,
        risk_score=body.risk_score,
        risk_threshold=body.risk_threshold,
        issuing_bank=body.issuing_bank,
        key_manager=svc.key_manager,
        ttl_seconds=body.ttl_seconds,
    )
    reg = svc.registry.register_attestation(att, caller_bank=body.issuing_bank)
    return {"attestation": att.to_dict(), "registration": reg}


@router.post("/attestations/verify")
def verify_attestation_endpoint(att: dict) -> dict:
    svc = get_consortium_service()
    try:
        obj = RiskAttestation(**att)
    except TypeError as e:
        raise HTTPException(422, f"Invalid attestation payload: {e}") from e
    return verify_signed_attestation(obj, svc.key_manager)


@router.get("/registry")
def registry_snapshot() -> dict:
    return get_consortium_service().registry.snapshot()
