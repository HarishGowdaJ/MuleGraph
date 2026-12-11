"""Shared Cross-Bank Intelligence orchestrator used by both FastAPI and the Rich CLI.

Both the web frontend and the terminal demonstration execute this exact engine
and share persisted investigation state, blockchain ledger records, and reports.
"""
from __future__ import annotations

import json
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from ..config import get_settings
from .authorization import AuthorizationManager
from .bank_simulator import simulate_three_banks
from .graph_engine import build_cross_bank_graph
from .investigation_agent import run_investigation_agent
from .models import PhaseEvent, RiskWeights
from .multi_channel_detector import detect_multi_channel_patterns
from .pan_matching import run_privacy_preserving_matching
from .report_generator import build_investigation_report
from .risk_engine import compute_collaborative_risk
from .transaction_ingestion import ingest_bank_transactions


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class CrossBankService:
    """Unified stateful service for Cross-Bank Blockchain Intelligence."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self.base_dir = base_dir or (get_settings().data_dir / "cross_bank")
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.state_path = self.base_dir / "latest_state.json"
        self.ledger_path = self.base_dir / "ledger.json"
        self.reports_dir = self.base_dir / "reports"
        self.auth = AuthorizationManager(ledger_path=self.ledger_path)
        self._state_mtime: float = 0.0
        self._ledger_mtime: float = self.ledger_path.stat().st_mtime if self.ledger_path.exists() else 0.0
        self._state: dict[str, Any] | None = self._load_state()

    def _load_state(self) -> dict[str, Any] | None:
        if self.state_path.exists():
            try:
                self._state_mtime = self.state_path.stat().st_mtime
                return json.loads(self.state_path.read_text(encoding="utf-8"))
            except Exception:
                return None
        return None

    def _save_state(self, state: dict[str, Any]) -> None:
        self._state = state
        self.state_path.write_text(json.dumps(state, indent=2), encoding="utf-8")
        self._state_mtime = self.state_path.stat().st_mtime
        if self.ledger_path.exists():
            self._ledger_mtime = self.ledger_path.stat().st_mtime

    def _sync_from_disk(self) -> None:
        """Reload state/ledger if another process (e.g. CLI demo_runner) updated disk files."""
        if self.ledger_path.exists():
            lm = self.ledger_path.stat().st_mtime
            if lm != self._ledger_mtime:
                self.auth = AuthorizationManager(ledger_path=self.ledger_path)
                self._ledger_mtime = lm
        if self.state_path.exists():
            sm = self.state_path.stat().st_mtime
            if sm != self._state_mtime:
                self._state = self._load_state()

    def has_run(self) -> bool:
        self._sync_from_disk()
        return self._state is not None

    def get_state(self) -> dict[str, Any]:
        self._sync_from_disk()
        if self._state is None:
            audit = self.auth.audit_snapshot()
            return {
                "has_run": False,
                "case_id": None,
                "overview": {
                    "has_run": False,
                    "participating_banks": 3,
                    "transactions_analysed": 0,
                    "cross_bank_identity_matches": 0,
                    "suspicious_transaction_patterns": 0,
                    "active_investigation_cases": 0,
                    "blockchain_audit_events": audit["event_count"],
                    "combined_risk_score": 0.0,
                    "human_review_status": "AWAITING_INVESTIGATION",
                },
                "banks": [],
                "matches": {"items": [], "stats": {"raw_pan_exchange": "DISABLED", "completion_status": "IDLE"}},
                "detection": {"patterns": [], "channel_summary": {}},
                "transaction_graph": {"metrics": {}, "suspicious_clusters": [], "related_sequences": [], "graph": {"nodes": [], "edges": []}},
                "risk_assessment": None,
                "blockchain_audit": audit,
                "agent_output": None,
                "report": None,
                "phases": [],
            }
        # Refresh live ledger snapshot so approvals/rejections reflect immediately
        audit = self.auth.audit_snapshot()
        self._state["blockchain_audit"] = audit
        self._state["overview"]["blockchain_audit_events"] = audit["event_count"]
        return self._state

    def iter_investigation(
        self,
        seed: int = 42,
        auto_approve: bool = True,
        weights: RiskWeights | None = None,
        use_llm: bool = True,
        custom_hops: list[dict[str, Any]] | None = None,
        auth_decision: str | None = None,
        bank_upi_ids: dict[str, str] | None = None,
    ) -> Iterator[tuple[PhaseEvent, dict[str, Any] | None]]:
        """Execute all 8 phases in order, yielding real PhaseEvent updates after each step."""
        case_id = f"CBK-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
        phases: list[dict[str, Any]] = []
        decision = (auth_decision or ("approve" if auto_approve else "pending")).lower()

        # PHASE 1 — Bank Initialization
        t0 = time.perf_counter()
        enclaves = simulate_three_banks(seed=seed, custom_hops=custom_hops, bank_upi_ids=bank_upi_ids)
        ev1 = PhaseEvent(
            phase=1,
            key="bank_initialization",
            title="Bank Initialization",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary="Initialized 3 isolated bank enclaves (Bank A: UPI, Bank B: ATM/CASH, Bank C: IMPS/WALLET).",
            data={"banks": {bid: e.metadata() for bid, e in enclaves.items()}},
        )
        phases.append(ev1.to_dict())
        yield ev1, None

        # PHASE 2 — Transaction Ingestion
        t0 = time.perf_counter()
        snapshots, transactions, ingestion_summary = ingest_bank_transactions(enclaves)
        ev2 = PhaseEvent(
            phase=2,
            key="transaction_ingestion",
            title="Transaction Ingestion",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary=f"Ingested {ingestion_summary['total_transactions']} sanitized transactions across 3 banks.",
            data={"summary": ingestion_summary, "banks": [s.to_dict() for s in snapshots.values()]},
        )
        phases.append(ev2.to_dict())
        yield ev2, None

        # PHASE 3 — Privacy-Preserving PAN Matching (DH-OPRF / Commutative PSI)
        t0 = time.perf_counter()
        matches, account_to_pseudo, matching_stats = run_privacy_preserving_matching(enclaves)
        ev3 = PhaseEvent(
            phase=3,
            key="privacy_matching",
            title="Privacy-Preserving PAN Matching",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary=(
                f"DH-OPRF/PSI matched {len(matches)} shared pseudonymous identities across "
                f"{matching_stats['identities_processed']} local records (raw PAN exchange disabled)."
            ),
            data={"matches": [m.to_dict() for m in matches], "stats": matching_stats},
        )
        phases.append(ev3.to_dict())
        yield ev3, None

        # PHASE 4 — Multi-Channel Detection
        t0 = time.perf_counter()
        detection = detect_multi_channel_patterns(transactions, matches, account_to_pseudo)
        ev4 = PhaseEvent(
            phase=4,
            key="multi_channel_detection",
            title="Multi-Channel Detection",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary=(
                f"Detected {detection['pattern_count']} multi-channel patterns including "
                f"{detection['primary_sequence']}."
            ),
            data={
                "pattern_count": detection["pattern_count"],
                "primary_sequence": detection["primary_sequence"],
                "observed_links_count": detection["observed_links_count"],
                "inferred_links_count": detection["inferred_links_count"],
                "channels_analysed": detection["channels_analysed"],
            },
        )
        phases.append(ev4.to_dict())
        yield ev4, None

        # PHASE 5 — Transaction Graph Engine
        t0 = time.perf_counter()
        graph_report = build_cross_bank_graph(transactions, matches, account_to_pseudo, detection)
        ev5 = PhaseEvent(
            phase=5,
            key="transaction_graph",
            title="Transaction Graph Analysis",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary=(
                f"Built NetworkX graph with {graph_report['metrics']['nodes_detected']} nodes, "
                f"{graph_report['metrics']['edges_detected']} edges, and "
                f"{graph_report['metrics']['suspicious_clusters_count']} suspicious cluster(s)."
            ),
            data={"metrics": graph_report["metrics"], "clusters": graph_report["suspicious_clusters"]},
        )
        phases.append(ev5.to_dict())
        yield ev5, None

        # PHASE 6 — Collaborative Risk Scoring
        t0 = time.perf_counter()
        risk_report = compute_collaborative_risk(
            snapshots=snapshots,
            transactions=transactions,
            matches=matches,
            detection=detection,
            graph_report=graph_report,
            weights=weights,
        )
        ev6 = PhaseEvent(
            phase=6,
            key="collaborative_risk",
            title="Collaborative Risk Scoring",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary=(
                f"Combined investigative score {risk_report['combined_score']:.2f}/100 "
                f"({risk_report['risk_band']})."
            ),
            data=risk_report,
        )
        phases.append(ev6.to_dict())
        yield ev6, None

        # PHASE 7 — Blockchain Authorization & Audit Trail
        t0 = time.perf_counter()
        pseudo_refs = [m.pseudo_id for m in matches]
        req = self.auth.create_request(
            requesting_bank="BANK_A",
            receiving_bank="BANK_B",
            purpose="Verify ATM & cash-deposit correlation for matched cross-bank identities",
            identity_refs=pseudo_refs,
            case_id=case_id,
        )
        ev_reg = self.auth.register_evidence(
            case_id=case_id,
            bank_id="CONSORTIUM",
            evidence_type="CROSS_BANK_RISK_AND_GRAPH_SUMMARY",
            evidence_payload={
                "case_id": case_id,
                "pseudo_ids": pseudo_refs,
                "combined_score": risk_report["combined_score"],
                "pattern_ids": [p["pattern_id"] for p in detection["patterns"]],
                "graph_metrics": graph_report["metrics"],
            },
        )
        if decision == "approve":
            req = self.auth.approve_request(
                request_id=req["request_id"],
                approver_bank="BANK_B",
                actor="bank_b_compliance_node",
                notes="Approved scoped metadata correlation under cross-bank AML SOP.",
            )
        elif decision == "reject":
            req = self.auth.reject_request(
                request_id=req["request_id"],
                rejecter_bank="BANK_B",
                actor="bank_b_compliance_node",
                reason="Rejected during interactive compliance review.",
            )
        verify_res = self.auth.ledger.verifyAuditRecord(req["tx_hash"])
        audit_snapshot = self.auth.audit_snapshot()
        ev7 = PhaseEvent(
            phase=7,
            key="blockchain_authorization",
            title="Blockchain Authorization & Audit",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary=(
                f"Request {req['request_id']} ({req['status']}) recorded on ledger "
                f"and integrity check={'PASSED' if verify_res['valid'] else 'FAILED'}."
            ),
            data={
                "request": req,
                "evidence_registration": ev_reg,
                "verification": verify_res,
                "mode_label": audit_snapshot["mode_label"],
            },
        )
        phases.append(ev7.to_dict())
        yield ev7, None

        # PHASE 8 — AI Investigation Agent & Final Report
        t0 = time.perf_counter()
        agent_output = run_investigation_agent(
            case_id=case_id,
            snapshots=snapshots,
            matches=matches,
            detection=detection,
            graph_report=graph_report,
            risk_report=risk_report,
            audit_snapshot=audit_snapshot,
            use_llm=use_llm,
        )
        report = build_investigation_report(
            case_id=case_id,
            snapshots=snapshots,
            matches=matches,
            detection=detection,
            graph_report=graph_report,
            risk_report=risk_report,
            audit_snapshot=audit_snapshot,
            agent_output=agent_output,
            output_dir=self.reports_dir,
        )
        ev8 = PhaseEvent(
            phase=8,
            key="investigation_agent",
            title="AI Investigation Agent & Report",
            status="COMPLETED",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            summary=(
                f"Generated report {case_id} ({agent_output['generation_mode']}); "
                f"status={report['human_review_status']}."
            ),
            data={"case_id": case_id, "saved_files": report["saved_files"], "generation_mode": agent_output["generation_mode"]},
        )
        phases.append(ev8.to_dict())

        full_state = {
            "has_run": True,
            "case_id": case_id,
            "seed": seed,
            "custom_hops": custom_hops or [],
            "bank_upi_ids": bank_upi_ids or {},
            "executed_at": _utc_now(),
            "overview": {
                "has_run": True,
                "case_id": case_id,
                "participating_banks": len(snapshots),
                "transactions_analysed": ingestion_summary["total_transactions"],
                "cross_bank_identity_matches": len(matches),
                "suspicious_transaction_patterns": detection["pattern_count"],
                "active_investigation_cases": 1,
                "blockchain_audit_events": audit_snapshot["event_count"],
                "combined_risk_score": risk_report["combined_score"],
                "risk_band": risk_report["risk_band"],
                "human_review_status": report["human_review_status"],
            },
            "banks": [s.to_dict() for s in snapshots.values()],
            "matches": {
                "items": [m.to_dict() for m in matches],
                "stats": matching_stats,
            },
            "detection": detection,
            "transaction_graph": graph_report,
            "risk_assessment": risk_report,
            "blockchain_audit": audit_snapshot,
            "agent_output": agent_output,
            "report": report,
            "phases": phases,
        }
        self._save_state(full_state)
        yield ev8, full_state

    def run_investigation(
        self,
        seed: int = 42,
        auto_approve: bool = True,
        weights: RiskWeights | None = None,
        use_llm: bool = True,
        custom_hops: list[dict[str, Any]] | None = None,
        auth_decision: str | None = None,
        bank_upi_ids: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        """Run all 8 phases synchronously and return the complete persisted state."""
        final_state: dict[str, Any] | None = None
        for _ev, state in self.iter_investigation(
            seed=seed,
            auto_approve=auto_approve,
            weights=weights,
            use_llm=use_llm,
            custom_hops=custom_hops,
            auth_decision=auth_decision,
            bank_upi_ids=bank_upi_ids,
        ):
            if state is not None:
                final_state = state
        assert final_state is not None
        return final_state

    def create_authorization_request(
        self,
        requesting_bank: str,
        receiving_bank: str,
        purpose: str,
        identity_refs: list[str] | None = None,
        case_id: str | None = None,
    ) -> dict[str, Any]:
        st = self.get_state()
        cid = case_id or st.get("case_id") or "CBK-MANUAL-001"
        refs = identity_refs or [m["pseudo_id"] for m in st.get("matches", {}).get("items", [])] or ["MH-ID-001"]
        req = self.auth.create_request(
            requesting_bank=requesting_bank,
            receiving_bank=receiving_bank,
            purpose=purpose,
            identity_refs=refs,
            case_id=cid,
        )
        audit = self.auth.audit_snapshot()
        if self._state:
            self._state["blockchain_audit"] = audit
            self._state["overview"]["blockchain_audit_events"] = audit["event_count"]
            self._save_state(self._state)
        return {"request": req, "audit": audit}

    def approve_authorization_request(
        self, request_id: str, approver_bank: str, actor: str = "bank_analyst", notes: str = ""
    ) -> dict[str, Any]:
        req = self.auth.approve_request(request_id, approver_bank, actor=actor, notes=notes)
        audit = self.auth.audit_snapshot()
        if self._state:
            self._state["blockchain_audit"] = audit
            self._state["overview"]["blockchain_audit_events"] = audit["event_count"]
            self._save_state(self._state)
        return {"request": req, "audit": audit}

    def reject_authorization_request(
        self, request_id: str, rejecter_bank: str, actor: str = "bank_analyst", reason: str = ""
    ) -> dict[str, Any]:
        req = self.auth.reject_request(request_id, rejecter_bank, actor=actor, reason=reason)
        audit = self.auth.audit_snapshot()
        if self._state:
            self._state["blockchain_audit"] = audit
            self._state["overview"]["blockchain_audit_events"] = audit["event_count"]
            self._save_state(self._state)
        return {"request": req, "audit": audit}


_SERVICE: CrossBankService | None = None


def get_cross_bank_service() -> CrossBankService:
    global _SERVICE
    if _SERVICE is None:
        _SERVICE = CrossBankService()
    return _SERVICE


def reset_cross_bank_service() -> None:
    global _SERVICE
    _SERVICE = None
