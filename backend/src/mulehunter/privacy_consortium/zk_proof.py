"""Isolated Zero-Knowledge Threshold Proof Interface.

Statement:
    "The committed risk score for this registered token is greater than the agreed threshold."

Public inputs:
    - commitment: binding commitment to (risk_score, blinding)
    - token_ref: pseudonymous consortium token
    - threshold: agreed risk threshold

Private witness:
    - risk_score
    - blinding_factor

Honest status:
    Neither Circom/snarkjs nor a Python zk-SNARK prover is installed in this
    environment. Therefore `NotImplementedZKProofBackend` explicitly reports
    `implemented=False, verified=False` and never claims "ZK proof verified".
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ThresholdProofStatement:
    commitment: str
    token_ref: str
    threshold: float


@dataclass(frozen=True)
class ThresholdProofWitness:
    risk_score: float
    blinding_factor: str


@dataclass(frozen=True)
class ThresholdProofResult:
    implemented: bool
    verified: bool
    status: str
    statement: ThresholdProofStatement
    proof_system: str
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "implemented": self.implemented,
            "verified": self.verified,
            "status": self.status,
            "proof_system": self.proof_system,
            "detail": self.detail,
            "statement": {
                "commitment": self.statement.commitment,
                "token_ref": self.statement.token_ref,
                "threshold": self.statement.threshold,
            },
        }


class ThresholdProofBackend(ABC):
    """Pluggable interface for a genuine zero-knowledge threshold proof system."""

    @abstractmethod
    def prove(self, statement: ThresholdProofStatement, witness: ThresholdProofWitness) -> dict[str, Any]: ...

    @abstractmethod
    def verify(self, statement: ThresholdProofStatement, proof: dict[str, Any] | None) -> ThresholdProofResult: ...


class NotImplementedZKProofBackend(ThresholdProofBackend):
    """Explicit placeholder when Circom/snarkjs or a SNARK prover is unavailable."""

    def prove(self, statement: ThresholdProofStatement, witness: ThresholdProofWitness) -> dict[str, Any]:
        return {
            "implemented": False,
            "status": "NOT_IMPLEMENTED",
            "proof_system": "Circom/snarkjs (not installed)",
            "detail": "Zero-knowledge range/threshold prover is not installed; use Ed25519 signed attestation.",
        }

    def verify(self, statement: ThresholdProofStatement, proof: dict[str, Any] | None) -> ThresholdProofResult:
        return ThresholdProofResult(
            implemented=False,
            verified=False,
            status="NOT_IMPLEMENTED",
            statement=statement,
            proof_system="Circom/snarkjs (not installed)",
            detail="ZK proof verification is not yet implemented in this environment; never treated as verified.",
        )
