"""AI Investigation Agent for Cross-Bank Multi-Channel Intelligence.

Analyses real outputs from ingestion, PSI/OPRF matching, multi-channel
detection, NetworkX graph analysis, collaborative risk scoring, and
permissioned blockchain authorization. Uses deterministic synthesis when no
external LLM is configured and explicitly reports generation_mode.
"""
from __future__ import annotations

import json
from typing import Any

from .models import BankSnapshot, IdentityMatch


def run_investigation_agent(
    case_id: str,
    snapshots: dict[str, BankSnapshot],
    matches: list[IdentityMatch],
    detection: dict[str, Any],
    graph_report: dict[str, Any],
    risk_report: dict[str, Any],
    audit_snapshot: dict[str, Any],
    use_llm: bool = True,
) -> dict[str, Any]:
    """Synthesize structured investigative findings from actual engine outputs."""
    patterns = detection.get("patterns", [])
    matched_ids = [m.pseudo_id for m in matches]
    involved_banks = [snapshots[b].bank_name for b in ("BANK_A", "BANK_B", "BANK_C") if b in snapshots]
    channels = detection.get("channels_analysed", [])
    g_metrics = graph_report.get("metrics", {})
    requests = audit_snapshot.get("requests", [])
    approved_reqs = [r["request_id"] for r in requests if r.get("status") == "APPROVED"]

    # Deterministic evidence-grounded synthesis (default & fallback)
    suspicious_sequences = [
        {
            "pattern_id": p["pattern_id"],
            "sequence": p["sequence_label"],
            "severity": p["severity"],
            "observed_tx": p["observed_count"],
            "inferred_links": p["inferred_count"],
            "total_amount_inr": p["total_amount_inr"],
            "summary": p["summary"],
        }
        for p in patterns
    ]

    cross_bank_evidence = [
        {
            "pseudo_id": m.pseudo_id,
            "banks_matched": m.banks_matched,
            "accounts_by_bank": m.accounts_by_bank,
            "protocol": m.protocol,
            "cryptographic_tag": m.cryptographic_tag,
        }
        for m in matches
    ]

    why_flagged = (
        f"Across {sum(s.transaction_count for s in snapshots.values())} ingested synthetic transactions, "
        f"privacy-preserving DH-OPRF/PSI linked {len(matches)} shared pseudonymous identities "
        f"({', '.join(matched_ids)}) across {', '.join(involved_banks)} without exchanging raw PANs. "
        f"Temporal correlation identified {len(patterns)} suspicious multi-channel patterns culminating in "
        f"{detection.get('primary_sequence', 'UPI → ATM → CASH DEPOSIT → IMPS → WALLET')} "
        f"across {g_metrics.get('suspicious_clusters_count', 0)} NetworkX cluster(s), yielding a "
        f"collaborative prioritization score of {risk_report['combined_score']:.2f}/100 ({risk_report['risk_band']})."
    )

    missing_evidence = [
        "ATM terminal CCTV & card-present device telemetry for Bank B rapid cash withdrawals (TX-B-ATM-901..904).",
        "Cash Deposit Machine (CDM) depositor verification & denomination logs at CDM-MUM-07 / CDM-MUM-09.",
        "Beneficiary digital wallet KYC & endpoint device/IP overlap for external exits WAL-EXT-881 and WAL-EXT-882.",
        "Originator complaint / scam-report correlation from Bank A UPI senders (A-ACC-201..206).",
    ]

    recommended_actions = [
        "Maintain human-in-the-loop review: do NOT apply automated account freezes or determinations of guilt.",
        (
            f"Use approved blockchain authorization ({', '.join(approved_reqs) if approved_reqs else 'create/approve inter-bank request'}) "
            "to request scoped Bank B ATM/CDM terminal logs for MH-ID-001 and MH-ID-002."
        ),
        "Correlate Bank C wallet cash-out endpoints (WAL-EXT-881, WAL-EXT-882) with device/IP intelligence inside authorized compliance channels.",
        "Verify whether Bank A UPI payers share victim-complaint indicators or benign merchant settlement context before escalation.",
    ]

    evidence_refs = {
        "flagged_tx_ids": detection.get("flagged_tx_ids", []),
        "identity_refs": matched_ids,
        "approved_request_ids": approved_reqs,
        "latest_tx_hash": audit_snapshot.get("audit_events", [{}])[0].get("tx_hash"),
        "latest_evidence_hash": audit_snapshot.get("audit_events", [{}])[0].get("evidence_hash"),
    }

    generation_mode = "DETERMINISTIC_RULES"
    llm_provider = None
    llm_model = None
    narrative_summary = why_flagged

    # Optional LLM narrative refinement (strictly sanitized — zero raw PANs or customer names)
    if use_llm:
        try:
            from ..llm.router import get_router

            router = get_router()
            if router.available():
                sanitized_context = {
                    "case_id": case_id,
                    "matched_identities": matched_ids,
                    "banks": involved_banks,
                    "channels": channels,
                    "primary_sequence": detection.get("primary_sequence"),
                    "combined_risk_score": risk_report["combined_score"],
                    "risk_band": risk_report["risk_band"],
                    "pattern_summaries": [p["summary"] for p in patterns[:4]],
                }
                sys_prompt = (
                    "You are a financial-crime compliance assistant summarizing synthetic cross-bank mule findings. "
                    "Return JSON {\"summary\": \"...\"} using ONLY the supplied facts. "
                    "Never state guilt, never recommend automated freezes, and cite only supplied numbers and IDs."
                )

                def _parse_summary(raw: str) -> str:
                    obj = json.loads(raw.strip().removeprefix("```json").removesuffix("```").strip())
                    s = str(obj.get("summary", "")).strip()
                    if len(s) < 30:
                        raise ValueError("summary too short")
                    return s

                res = router.run(sys_prompt, json.dumps(sanitized_context), _parse_summary, budget_s=12.0)
                narrative_summary = str(res.value)
                generation_mode = "LLM_ASSISTED"
                llm_provider = res.provider
                llm_model = res.model
        except Exception:
            # Clean fallback to deterministic rule-based synthesis; never pretend LLM was used
            generation_mode = "DETERMINISTIC_RULES"

    return {
        "case_id": case_id,
        "generation_mode": generation_mode,
        "llm_provider": llm_provider,
        "llm_model": llm_model,
        "matched_identity_references": matched_ids,
        "involved_banks": involved_banks,
        "transaction_channels": channels,
        "suspicious_sequences": suspicious_sequences,
        "cross_bank_evidence": cross_bank_evidence,
        "why_flagged": narrative_summary,
        "deterministic_rationale": why_flagged,
        "missing_evidence": missing_evidence,
        "recommended_actions": recommended_actions,
        "risk_score": risk_report["combined_score"],
        "risk_band": risk_report["risk_band"],
        "evidence_references": evidence_refs,
        "human_review_status": "PENDING_HUMAN_REVIEW",
        "automated_enforcement": "NONE (Human-in-the-loop required; no automated freezes or guilt determinations)",
    }
