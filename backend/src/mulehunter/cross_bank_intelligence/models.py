"""Typed data models for the Cross-Bank Blockchain Intelligence module.

Synthetic data only. Scores flag anomalous cross-bank patterns for human review,
never guilt; nothing is frozen or reported automatically.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(frozen=True)
class RiskWeights:
    """Configurable collaborative risk weights (sum normalized to 1.0)."""

    payment_behaviour: float = 0.30
    withdrawal_behaviour: float = 0.30
    graph_relationship_risk: float = 0.40

    def normalized(self) -> "RiskWeights":
        total = self.payment_behaviour + self.withdrawal_behaviour + self.graph_relationship_risk
        if total <= 0:
            return RiskWeights()
        return RiskWeights(
            payment_behaviour=self.payment_behaviour / total,
            withdrawal_behaviour=self.withdrawal_behaviour / total,
            graph_relationship_risk=self.graph_relationship_risk / total,
        )


@dataclass
class CustomHop:
    """User-selected transaction hop from the interactive CLI or API."""

    from_node: str
    to_node: str
    channel: str
    amount_inr: float = 25000.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class BankTransaction:
    """Single synthetic transaction inside an isolated bank enclave (no raw PAN)."""

    tx_id: str
    bank_id: str
    channel: str
    direction: str  # INCOMING | OUTGOING | INTERNAL | WITHDRAWAL | DEPOSIT
    source_account: str
    destination_account: str
    amount_inr: float
    timestamp: str
    counterparty_bank: str | None = None
    channel_ref: str = ""
    local_flag: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class BankSnapshot:
    """Sanitized per-bank metrics exposed after ingestion (never includes raw PANs)."""

    bank_id: str
    bank_name: str
    channels: list[str]
    status: str
    transaction_count: int
    incoming_count: int
    outgoing_count: int
    channel_counts: dict[str, int]
    total_volume_inr: float
    local_identity_count: int
    local_account_count: int
    local_risk_indicators: list[str]
    risk_contribution: float
    last_sync: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class IdentityMatch:
    """Pseudonymous cross-bank identity reference produced via PSI/OPRF."""

    pseudo_id: str
    banks_matched: list[str]
    accounts_by_bank: dict[str, list[str]]
    protocol: str
    cryptographic_tag: str
    match_confidence: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class SequenceHop:
    """Single hop inside a multi-channel money movement sequence."""

    step: int
    bank_id: str
    channel: str
    relation_type: str  # OBSERVED | INFERRED
    source: str
    target: str
    amount_inr: float | None
    timestamp: str
    tx_id: str | None = None
    evidence_note: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class DetectedPattern:
    """Detected multi-channel suspicious pattern."""

    pattern_id: str
    pattern_type: str
    title: str
    severity: str
    pseudo_ids: list[str]
    banks_involved: list[str]
    channels_involved: list[str]
    sequence_label: str
    observed_count: int
    inferred_count: int
    total_amount_inr: float
    summary: str
    hops: list[SequenceHop] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["hops"] = [h.to_dict() for h in self.hops]
        return d


@dataclass
class PhaseEvent:
    """Execution record for a single investigation phase."""

    phase: int
    key: str
    title: str
    status: str
    duration_ms: float
    summary: str
    data: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
