"""Authorization workflow and permissioned audit coordinator.

Wraps the modular LedgerBackend (currently LocalHashChainLedger simulator,
with Hyperledger Fabric adapter slot) for cross-bank requests, approvals,
rejections, and audit snapshots.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .blockchain_engine import LocalHashChainLedger


class AuthorizationManager:
    """Manages cross-bank intelligence sharing requests and blockchain audit history."""

    def __init__(self, ledger_path: Path | None = None) -> None:
        self.ledger = LocalHashChainLedger(storage_path=ledger_path)
        self.ensure_consortium_banks()

    def ensure_consortium_banks(self) -> None:
        self.ledger.register_bank("BANK_A", "Bank A", "BankAMSP")
        self.ledger.register_bank("BANK_B", "Bank B", "BankBMSP")
        self.ledger.register_bank("BANK_C", "Bank C", "BankCMSP")

    def create_request(
        self,
        requesting_bank: str,
        receiving_bank: str,
        purpose: str,
        identity_refs: list[str],
        case_id: str,
    ) -> dict[str, Any]:
        return self.ledger.createInformationRequest(
            requesting_bank=requesting_bank,
            receiving_bank=receiving_bank,
            purpose=purpose,
            identity_refs=identity_refs,
            case_id=case_id,
        )

    def approve_request(
        self,
        request_id: str,
        approver_bank: str,
        actor: str = "compliance_officer",
        notes: str = "Authorized for cross-bank mule pattern verification.",
    ) -> dict[str, Any]:
        return self.ledger.approveInformationRequest(
            request_id=request_id,
            approver_bank=approver_bank,
            actor=actor,
            notes=notes,
        )

    def reject_request(
        self,
        request_id: str,
        rejecter_bank: str,
        actor: str = "compliance_officer",
        reason: str = "Insufficient necessity scope.",
    ) -> dict[str, Any]:
        return self.ledger.rejectInformationRequest(
            request_id=request_id,
            rejecter_bank=rejecter_bank,
            actor=actor,
            reason=reason,
        )

    def register_evidence(
        self,
        case_id: str,
        bank_id: str,
        evidence_type: str,
        evidence_payload: Any,
    ) -> dict[str, Any]:
        return self.ledger.registerEvidenceHash(
            case_id=case_id,
            bank_id=bank_id,
            evidence_type=evidence_type,
            evidence_payload=evidence_payload,
        )

    def audit_snapshot(self) -> dict[str, Any]:
        integrity = self.ledger.verify_chain()
        requests = sorted(self.ledger.requests.values(), key=lambda r: r["created_at"], reverse=True)
        events = [
            {
                "block_index": b["index"],
                "tx_type": b["tx_type"],
                "actor_bank": b["actor_bank"],
                "tx_hash": b["tx_hash"],
                "evidence_hash": b["evidence_hash"],
                "block_hash": b["block_hash"],
                "timestamp": b["timestamp"],
                "metadata": b["metadata"],
            }
            for b in reversed(self.ledger.blocks)
        ]
        return {
            "network_status": "ACTIVE (SIMULATED_LOCAL_LEDGER)",
            "fabric_status": "NOT_DEPLOYED_LOCALLY — Hyperledger Fabric interface adapter active",
            "mode_label": self.ledger.mode_label,
            "integrity": integrity,
            "registered_banks": list(self.ledger.registered_banks.values()),
            "requests": requests,
            "audit_events": events,
            "event_count": len(events),
            "on_chain_privacy": "HASH_ONLY (no raw PANs, names, or account histories stored on-chain)",
        }
