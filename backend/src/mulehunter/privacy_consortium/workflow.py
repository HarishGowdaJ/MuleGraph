"""Bank-to-Bank Cross-Bank Privacy Consortium Workflow & Service."""
from __future__ import annotations

import hashlib
import random
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..config import get_settings
from .attestation import RiskAttestation, create_signed_attestation, verify_signed_attestation
from .key_manager import ConsortiumKeyManager
from .registry import ConsortiumRegistry
from .tokens import generate_consortium_token
from .zk_proof import NotImplementedZKProofBackend, ThresholdProofStatement, ThresholdProofWitness


class SyntheticBankNode:
    """Isolated synthetic bank node holding its own local customer and transaction records."""

    def __init__(self, bank_id: str, bank_name: str, customers: dict[str, str], transactions: list[dict[str, Any]]) -> None:
        self.bank_id = bank_id
        self.bank_name = bank_name
        self._customers = customers  # local customer_id -> synthetic identifier (never shared raw)
        self._transactions = transactions

    def local_summary(self) -> dict[str, Any]:
        return {
            "bank_id": self.bank_id,
            "bank_name": self.bank_name,
            "customer_count": len(self._customers),
            "transaction_count": len(self._transactions),
            "raw_identifiers_exposed": False,
        }


def _build_three_bank_nodes(seed: int = 42) -> dict[str, SyntheticBankNode]:
    rng = random.Random(seed)
    shared_synth_id = "SYNTHPAN_CONSORTIUM_001"
    return {
        "BANK_A": SyntheticBankNode(
            "BANK_A",
            "Bank A",
            {"A-CUST-01": shared_synth_id, "A-CUST-02": "SYNTHPAN_A_LOCAL_02"},
            [
                {"tx_id": f"CA-{i}", "channel": "UPI", "amount_inr": round(rng.uniform(500, 25000), 2), "customer": "A-CUST-01" if i == 1 else "A-CUST-02"}
                for i in range(1, 15)
            ],
        ),
        "BANK_B": SyntheticBankNode(
            "BANK_B",
            "Bank B",
            {"B-CUST-01": shared_synth_id, "B-CUST-02": "SYNTHPAN_B_LOCAL_02"},
            [
                {"tx_id": "CB-UPI-IN-901", "channel": "UPI", "direction": "INCOMING", "amount_inr": 42000.0, "customer": "B-CUST-01"}
            ]
            + [
                {"tx_id": f"CB-{i}", "channel": "ATM", "amount_inr": round(rng.uniform(1000, 15000), 2), "customer": "B-CUST-02"}
                for i in range(1, 12)
            ],
        ),
        "BANK_C": SyntheticBankNode(
            "BANK_C",
            "Bank C",
            {"C-CUST-01": "SYNTHPAN_C_LOCAL_01"},
            [
                {"tx_id": f"CC-{i}", "channel": "IMPS", "amount_inr": round(rng.uniform(800, 18000), 2), "customer": "C-CUST-01"}
                for i in range(1, 12)
            ],
        ),
    }


class ConsortiumService:
    """Stateful orchestrator for the Cross-Bank Privacy Consortium."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self.base_dir = base_dir or (get_settings().data_dir / "privacy_consortium")
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.key_manager = ConsortiumKeyManager(key_dir=self.base_dir / "keys")
        self.registry = ConsortiumRegistry(self.key_manager)
        self.zk_backend = NotImplementedZKProofBackend()

    def run_bank_to_bank_workflow(self, seed: int = 42, risk_score: float = 0.89, risk_threshold: float = 0.70) -> dict[str, Any]:
        """Execute the 12-step Bank A -> Consortium -> Bank B privacy-preserving workflow."""
        nodes = _build_three_bank_nodes(seed=seed)

        # 1-2. Bank A identifies suspicious synthetic account and creates HMAC-SHA256 consortium token
        bank_a_raw_id = nodes["BANK_A"]._customers["A-CUST-01"]
        token_a = generate_consortium_token(bank_a_raw_id, self.key_manager)

        # 3-4. Bank A creates and Ed25519-signs a risk attestation; registry stores token & attestation
        att = create_signed_attestation(
            token=token_a.token,
            key_version=token_a.key_version,
            risk_score=risk_score,
            risk_threshold=risk_threshold,
            issuing_bank="BANK_A",
            key_manager=self.key_manager,
        )
        reg_res = self.registry.register_attestation(att, caller_bank="BANK_A")

        # 5-6. Bank B receives incoming UPI tx and generates its own local privacy-preserving token
        incoming_upi_tx = nodes["BANK_B"]._transactions[0]
        bank_b_raw_id = nodes["BANK_B"]._customers[incoming_upi_tx["customer"]]
        token_b = generate_consortium_token(bank_b_raw_id, self.key_manager)

        # 7-9. Bank B checks Bloom Filter -> Authoritative Registry -> Ed25519 Signature
        lookup = self.registry.lookup_token(token_b.token, querying_bank="BANK_B")
        matched_att = lookup["attestations"][0] if lookup["attestations"] else None
        sig_verified = bool(matched_att and matched_att["verification"]["valid"])

        # 10. Check isolated ZK threshold proof interface (honestly reports NOT_IMPLEMENTED)
        commitment = hashlib.sha256(f"{risk_score}|consortium-commit".encode("utf-8")).hexdigest()
        stmt = ThresholdProofStatement(commitment=commitment, token_ref=token_b.token, threshold=risk_threshold)
        zk_prove = self.zk_backend.prove(stmt, ThresholdProofWitness(risk_score=risk_score, blinding_factor="local"))
        zk_verify = self.zk_backend.verify(stmt, zk_prove).to_dict()

        # 11-12. Raise consortium alert for Bank B & emit auditable cross-bank graph relationship
        alert = None
        graph_link = None
        if lookup["authoritative_match"] and sig_verified:
            alert = {
                "alert_id": f"CONS-ALT-{uuid.uuid4().hex[:8].upper()}",
                "receiving_bank": "BANK_B",
                "trigger_tx_id": incoming_upi_tx["tx_id"],
                "channel": incoming_upi_tx["channel"],
                "consortium_token": token_b.token,
                "key_version": token_b.key_version,
                "issuing_bank": att.issuing_bank,
                "risk_score": att.risk_score,
                "risk_category": att.risk_category,
                "signature_verified": True,
                "zk_proof_status": zk_verify["status"],
                "action_policy": "HUMAN_ANALYST_REVIEW_REQUIRED (no automated freeze)",
                "created_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            }
            graph_link = {
                "edge_id": f"CBL-{uuid.uuid4().hex[:8].upper()}",
                "source_bank": "BANK_A",
                "target_bank": "BANK_B",
                "relation": "CONSORTIUM_TOKEN_MATCH",
                "consortium_token": token_b.token,
                "attestation_id": att.attestation_id,
                "trigger_tx_id": incoming_upi_tx["tx_id"],
                "auditable": True,
            }

        return {
            "status": "COMPLETED",
            "banks": [n.local_summary() for n in nodes.values()],
            "tokens_matched": token_a.token == token_b.token,
            "key_version": token_a.key_version,
            "registration": reg_res,
            "lookup": lookup,
            "zk_proof": zk_verify,
            "consortium_alert": alert,
            "graph_relationship": graph_link,
            "raw_pan_exposed": False,
        }


_SERVICE: ConsortiumService | None = None


def get_consortium_service() -> ConsortiumService:
    global _SERVICE
    if _SERVICE is None:
        _SERVICE = ConsortiumService()
    return _SERVICE


def reset_consortium_service() -> None:
    global _SERVICE
    _SERVICE = None
