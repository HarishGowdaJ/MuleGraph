"""Explainable collaborative risk scoring engine across Bank A, Bank B, and Bank C.

Risk Score = w1 * Payment Behaviour + w2 * Withdrawal Behaviour + w3 * Graph Relationship Risk
Default weights: 0.30 / 0.30 / 0.40 (configurable via RiskWeights).

This score is a synthetic investigative prioritization metric for human analysts,
never a determination of guilt or criminal activity.
"""
from __future__ import annotations

from typing import Any

from .models import BankSnapshot, BankTransaction, IdentityMatch, RiskWeights


def _clamp(val: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, val))


def compute_collaborative_risk(
    snapshots: dict[str, BankSnapshot],
    transactions: list[BankTransaction],
    matches: list[IdentityMatch],
    detection: dict[str, Any],
    graph_report: dict[str, Any],
    weights: RiskWeights | None = None,
) -> dict[str, Any]:
    """Compute explainable component scores, bank contributions, and combined score."""
    w = (weights or RiskWeights()).normalized()

    flagged_ids = set(detection.get("flagged_tx_ids", []))
    tx_by_bank: dict[str, list[BankTransaction]] = {"BANK_A": [], "BANK_B": [], "BANK_C": []}
    for tx in transactions:
        tx_by_bank.setdefault(tx.bank_id, []).append(tx)

    # 1. Payment behaviour score (UPI fan-in/split in Bank A + IMPS/Wallet layering in Bank C)
    bank_a_flagged = [t for t in tx_by_bank["BANK_A"] if t.tx_id in flagged_ids or t.local_flag]
    bank_c_flagged = [t for t in tx_by_bank["BANK_C"] if t.tx_id in flagged_ids or t.local_flag]
    a_ratio = len(bank_a_flagged) / max(len(tx_by_bank["BANK_A"]), 1)
    c_ratio = len(bank_c_flagged) / max(len(tx_by_bank["BANK_C"]), 1)
    repeated_bonus = 18.0 if any(p["pattern_type"] == "REPEATED_CONNECTED_TRANSFERS" for p in detection.get("patterns", [])) else 0.0
    payment_behaviour = _clamp(32.0 + (a_ratio * 165.0) + (c_ratio * 155.0) + repeated_bonus)

    # 2. Withdrawal & cash conversion behaviour (ATM rapid split + structured cash deposits in Bank B)
    bank_b_flagged = [t for t in tx_by_bank["BANK_B"] if t.tx_id in flagged_ids or t.local_flag]
    atm_flagged = [t for t in bank_b_flagged if t.channel == "ATM"]
    cash_flagged = [t for t in bank_b_flagged if t.channel == "CASH_DEPOSIT"]
    b_ratio = len(bank_b_flagged) / max(len(tx_by_bank["BANK_B"]), 1)
    cash_coverage = min(len(atm_flagged), 4) * 8.5 + min(len(cash_flagged), 3) * 10.5
    withdrawal_behaviour = _clamp(20.0 + (b_ratio * 140.0) + cash_coverage)

    # 3. Graph relationship risk (cross-bank PSI matches, multi-channel sequence, cluster span)
    g_metrics = graph_report.get("metrics", {})
    cross_bank_clusters = sum(1 for c in graph_report.get("suspicious_clusters", []) if c.get("cross_bank"))
    multi_bank_matches = sum(1 for m in matches if len(m.banks_matched) >= 2)
    three_bank_matches = sum(1 for m in matches if len(m.banks_matched) >= 3)
    observed_hops = detection.get("observed_links_count", 0)
    inferred_hops = detection.get("inferred_links_count", 0)
    graph_relationship_risk = _clamp(
        18.0
        + multi_bank_matches * 12.0
        + three_bank_matches * 10.0
        + cross_bank_clusters * 15.0
        + min(observed_hops, 18) * 1.4
        + min(inferred_hops, 6) * 3.5
    )

    combined_score = round(
        w.payment_behaviour * payment_behaviour
        + w.withdrawal_behaviour * withdrawal_behaviour
        + w.graph_relationship_risk * graph_relationship_risk,
        2,
    )

    # Per-bank individual risk scores & relative contributions
    bank_a_score = round(_clamp(25.0 + a_ratio * 240.0 + min(len(bank_a_flagged), 10) * 2.5), 2)
    bank_b_score = round(_clamp(22.0 + b_ratio * 210.0 + cash_coverage), 2)
    bank_c_score = round(_clamp(24.0 + c_ratio * 230.0 + min(len(bank_c_flagged), 8) * 3.0), 2)

    bank_sum = max(bank_a_score + bank_b_score + bank_c_score, 1.0)
    bank_contributions = {
        "BANK_A": {
            "bank_name": "Bank A",
            "local_score": bank_a_score,
            "share_pct": round((bank_a_score / bank_sum) * 100.0, 1),
            "weighted_contribution": round((bank_a_score / bank_sum) * combined_score, 2),
            "flagged_events": len(bank_a_flagged),
            "drivers": snapshots["BANK_A"].local_risk_indicators or ["UPI burst velocity"],
        },
        "BANK_B": {
            "bank_name": "Bank B",
            "local_score": bank_b_score,
            "share_pct": round((bank_b_score / bank_sum) * 100.0, 1),
            "weighted_contribution": round((bank_b_score / bank_sum) * combined_score, 2),
            "flagged_events": len(bank_b_flagged),
            "drivers": snapshots["BANK_B"].local_risk_indicators or ["ATM / cash velocity"],
        },
        "BANK_C": {
            "bank_name": "Bank C",
            "local_score": bank_c_score,
            "share_pct": round((bank_c_score / bank_sum) * 100.0, 1),
            "weighted_contribution": round((bank_c_score / bank_sum) * combined_score, 2),
            "flagged_events": len(bank_c_flagged),
            "drivers": snapshots["BANK_C"].local_risk_indicators or ["IMPS / wallet layering"],
        },
    }

    # Update BankSnapshot.risk_contribution for consistency across endpoints
    for bid, bc in bank_contributions.items():
        if bid in snapshots:
            snapshots[bid].risk_contribution = bc["weighted_contribution"]

    band = "HIGH" if combined_score >= 75.0 else ("MEDIUM" if combined_score >= 45.0 else "LOW")

    indicators = [
        f"Payment Behaviour ({payment_behaviour:.1f}/100): {len(bank_a_flagged)} flagged UPI events + {len(bank_c_flagged)} IMPS/wallet layering events",
        f"Withdrawal Behaviour ({withdrawal_behaviour:.1f}/100): {len(atm_flagged)} rapid ATM withdrawals followed by {len(cash_flagged)} structured cash deposits",
        f"Graph Relationship Risk ({graph_relationship_risk:.1f}/100): {len(matches)} PSI identity matches across {g_metrics.get('cross_bank_relationships', 0)} cross-bank relationships",
    ]

    explanation = (
        f"Combined prioritization score {combined_score:.2f}/100 ({band}) computed from "
        f"{w.payment_behaviour:.2f}×Payment ({payment_behaviour:.1f}) + "
        f"{w.withdrawal_behaviour:.2f}×Withdrawal ({withdrawal_behaviour:.1f}) + "
        f"{w.graph_relationship_risk:.2f}×Graph ({graph_relationship_risk:.1f}). "
        f"This score prioritizes cross-bank patterns for human review and is not evidence of guilt."
    )

    return {
        "combined_score": combined_score,
        "normalized_score": round(combined_score / 100.0, 4),
        "risk_band": band,
        "weights": {
            "payment_behaviour": round(w.payment_behaviour, 4),
            "withdrawal_behaviour": round(w.withdrawal_behaviour, 4),
            "graph_relationship_risk": round(w.graph_relationship_risk, 4),
        },
        "components": {
            "payment_behaviour": round(payment_behaviour, 2),
            "withdrawal_behaviour": round(withdrawal_behaviour, 2),
            "graph_relationship_risk": round(graph_relationship_risk, 2),
        },
        "bank_contributions": bank_contributions,
        "detection_indicators": indicators,
        "risk_explanation": explanation,
        "disclaimer": "Synthetic investigative prioritization score only — never proof of criminal activity.",
    }
