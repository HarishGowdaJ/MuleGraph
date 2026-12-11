"""Final MULEHUNTER Cross-Bank Investigation Report generator and exporter."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .models import BankSnapshot, IdentityMatch


def build_investigation_report(
    case_id: str,
    snapshots: dict[str, BankSnapshot],
    matches: list[IdentityMatch],
    detection: dict[str, Any],
    graph_report: dict[str, Any],
    risk_report: dict[str, Any],
    audit_snapshot: dict[str, Any],
    agent_output: dict[str, Any],
    output_dir: Path | None = None,
) -> dict[str, Any]:
    """Assemble and optionally persist the final investigation report (JSON + Markdown)."""
    inv_date = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    total_tx = sum(s.transaction_count for s in snapshots.values())

    report = {
        "title": "MULEHUNTER INVESTIGATION REPORT",
        "case_id": case_id,
        "investigation_date": inv_date,
        "participating_banks": [
            {
                "bank_id": s.bank_id,
                "bank_name": s.bank_name,
                "channels": s.channels,
                "transactions": s.transaction_count,
                "risk_contribution": s.risk_contribution,
            }
            for s in snapshots.values()
        ],
        "matched_identity_references": [m.to_dict() for m in matches],
        "transactions_analysed": total_tx,
        "channels_involved": detection.get("channels_analysed", []),
        "suspicious_transaction_patterns": detection.get("patterns", []),
        "graph_summary": graph_report.get("metrics", {}),
        "risk_assessment": risk_report,
        "blockchain_audit_references": {
            "mode_label": audit_snapshot.get("mode_label"),
            "integrity": audit_snapshot.get("integrity"),
            "requests": audit_snapshot.get("requests", []),
            "recent_events": audit_snapshot.get("audit_events", [])[:8],
        },
        "ai_investigation_summary": {
            "generation_mode": agent_output.get("generation_mode"),
            "llm_provider": agent_output.get("llm_provider"),
            "llm_model": agent_output.get("llm_model"),
            "why_flagged": agent_output.get("why_flagged"),
            "missing_evidence": agent_output.get("missing_evidence", []),
            "evidence_references": agent_output.get("evidence_references", {}),
        },
        "recommended_next_actions": agent_output.get("recommended_actions", []),
        "human_review_status": "PENDING_HUMAN_REVIEW",
        "disclaimer": "Synthetic data only. Investigative prioritization score; human review required before any action.",
        "saved_files": {},
    }

    markdown = render_markdown_report(report)
    report["markdown"] = markdown

    if output_dir is not None:
        output_dir.mkdir(parents=True, exist_ok=True)
        json_path = output_dir / f"{case_id}.json"
        md_path = output_dir / f"{case_id}.md"
        json_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        md_path.write_text(markdown, encoding="utf-8")
        report["saved_files"] = {"json": str(json_path), "markdown": str(md_path)}

    return report


def render_markdown_report(report: dict[str, Any]) -> str:
    """Format the investigation report as clean human-readable Markdown."""
    risk = report["risk_assessment"]
    ai = report["ai_investigation_summary"]
    bc = report["blockchain_audit_references"]
    lines = [
        f"# {report['title']}",
        "",
        f"- **Case ID:** `{report['case_id']}`",
        f"- **Investigation Date:** {report['investigation_date']}",
        f"- **Human Review Status:** `{report['human_review_status']}`",
        f"- **Transactions Analysed:** {report['transactions_analysed']}",
        f"- **Channels Involved:** {', '.join(report['channels_involved'])}",
        f"- **Combined Risk Score:** {risk['combined_score']:.2f}/100 ({risk['risk_band']})",
        "",
        "## Participating Banks",
    ]
    for b in report["participating_banks"]:
        lines.append(
            f"- **{b['bank_name']}** ({', '.join(b['channels'])}): {b['transactions']} transactions, "
            f"risk contribution {b['risk_contribution']:.2f}"
        )
    lines.extend(["", "## Matched Identity References (PSI/OPRF — No Raw PAN Shared)"])
    for m in report["matched_identity_references"]:
        lines.append(f"- `{m['pseudo_id']}` across {', '.join(m['banks_matched'])} (tag `{m['cryptographic_tag']}`)")
    lines.extend(["", "## Suspicious Transaction Patterns"])
    for p in report["suspicious_transaction_patterns"]:
        lines.append(
            f"- **{p['pattern_id']} — {p['title']}** (`{p['severity']}`): {p['sequence_label']} "
            f"[{p['observed_count']} observed, {p['inferred_count']} inferred] — {p['summary']}"
        )
    lines.extend(
        [
            "",
            "## AI Investigation Summary",
            f"- **Generation Mode:** `{ai['generation_mode']}`",
            "",
            ai["why_flagged"],
            "",
            "### Missing Evidence",
        ]
    )
    for item in ai["missing_evidence"]:
        lines.append(f"- {item}")
    lines.extend(["", "## Blockchain Audit References"])
    lines.append(f"- **Ledger Mode:** {bc.get('mode_label')}")
    lines.append(f"- **Chain Integrity Valid:** {bc.get('integrity', {}).get('valid')}")
    for r in bc.get("requests", []):
        lines.append(
            f"- Request `{r['request_id']}` ({r['requesting_bank']} → {r['receiving_bank']}): "
            f"`{r['status']}` | tx `{r['tx_hash'][:16]}...`"
        )
    lines.extend(["", "## Recommended Next Actions"])
    for act in report["recommended_next_actions"]:
        lines.append(f"- {act}")
    lines.extend(["", f"> {report['disclaimer']}"])
    return "\n".join(lines)
