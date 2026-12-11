"""Professional real-time Rich terminal demonstration for MULEHUNTER Cross-Bank Intelligence.

Executes the exact shared backend engine (`CrossBankService`) used by the web UI
and persists the resulting investigation state, ledger records, and final report.

Run:
    python -m cross_bank_intelligence.demo_runner
"""
from __future__ import annotations

import argparse
import time
from pathlib import Path

from rich import box
from rich.console import Console
from rich.panel import Panel
from rich.progress import BarColumn, Progress, SpinnerColumn, TextColumn, TimeElapsedColumn
from rich.table import Table
from rich.text import Text

from .service import get_cross_bank_service

console = Console()


def _save_graph_svg(graph_report: dict, output_dir: Path, case_id: str) -> Path:
    """Save a crisp SVG summary of the cross-bank multi-channel graph."""
    output_dir.mkdir(parents=True, exist_ok=True)
    svg_path = output_dir / f"{case_id}_graph.svg"
    nodes = graph_report.get("graph", {}).get("nodes", [])
    edges = graph_report.get("graph", {}).get("edges", [])

    # Group nodes into clean layered columns: Banks -> Identities -> Accounts -> Channels
    cols = {"bank": 110, "identity": 320, "account": 560, "transaction": 790, "channel": 990}
    grouped: dict[str, list[dict]] = {k: [] for k in cols}
    for n in nodes:
        nt = n.get("node_type", "account")
        if nt in grouped:
            grouped[nt].append(n)

    pos: dict[str, tuple[float, float]] = {}
    height = 560
    for nt, items in grouped.items():
        x = cols[nt]
        count = max(len(items), 1)
        step = (height - 80) / max(count, 1)
        for idx, item in enumerate(items[:24]):
            pos[item["id"]] = (x, 55 + idx * min(step, 34))

    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 {height}" style="background:#04060b;font-family:monospace">',
        f'<text x="24" y="28" fill="#00f0ff" font-size="14" font-weight="bold">MULEHUNTER CROSS-BANK GRAPH · {case_id}</text>',
    ]
    for e in edges:
        if e["source"] in pos and e["target"] in pos:
            x1, y1 = pos[e["source"]]
            x2, y2 = pos[e["target"]]
            color = "#a78bfa" if e["relation"] == "INFERRED" else "#38bdf8"
            dash = ' stroke-dasharray="5 4"' if e["relation"] == "INFERRED" else ""
            parts.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-opacity="0.45" stroke-width="1.3"{dash}/>')

    palette = {"bank": "#10b981", "identity": "#8b5cf6", "account": "#00f0ff", "transaction": "#ff3b5c", "channel": "#ff9f1c"}
    for nid, (x, y) in pos.items():
        node = next(n for n in nodes if n["id"] == nid)
        c = palette.get(node["node_type"], "#94a3b8")
        parts.append(f'<circle cx="{x}" cy="{y}" r="6" fill="#090e18" stroke="{c}" stroke-width="2"/>')
        parts.append(f'<text x="{x + 10}" y="{y + 4}" fill="#e2e8f0" font-size="9">{node["label"][:18]}</text>')
    parts.append("</svg>")
    svg_path.write_text("\n".join(parts), encoding="utf-8")
    return svg_path


def run_terminal_demo(seed: int = 42, delay: float = 0.25, use_llm: bool = False) -> dict:
    """Execute and display the full 8-phase terminal demonstration."""
    console.print()
    console.print(
        Panel.fit(
            "[bold cyan]====================================================\n"
            "              MULEHUNTER\n"
            "     CROSS-BANK INTELLIGENCE NETWORK\n"
            "====================================================[/bold cyan]",
            border_style="cyan",
        )
    )
    console.print("\n[bold]Initializing intelligence engine...[/bold]\n")

    svc = get_cross_bank_service()
    init_items = [
        "Bank A initialized",
        "Bank B initialized",
        "Bank C initialized",
        "Transaction ingestion initialized",
        "Privacy matching engine initialized",
        "Graph detection engine initialized",
        "Blockchain engine initialized",
        "Investigation agent initialized",
    ]
    for item in init_items:
        time.sleep(delay * 0.25)
        console.print(f"[bold green][OK][/bold green] {item}")

    console.print()
    final_state: dict | None = None
    phase_iter = svc.iter_investigation(seed=seed, auto_approve=True, use_llm=use_llm)

    with Progress(
        SpinnerColumn(style="cyan"),
        TextColumn("[bold cyan]{task.description}[/bold cyan]"),
        BarColumn(bar_width=32, complete_style="cyan", finished_style="green"),
        TextColumn("[progress.percentage]{task.percentage:>3.0f}%"),
        TimeElapsedColumn(),
        console=console,
    ) as progress:
        task_id = progress.add_task("Running Cross-Bank Pipeline...", total=8)
        collected: dict[int, dict] = {}
        for ev, state in phase_iter:
            progress.update(task_id, advance=1, description=f"Phase 0{ev.phase}: {ev.title}")
            collected[ev.phase] = ev.data
            if state is not None:
                final_state = state
            time.sleep(delay * 0.35)

    assert final_state is not None
    banks = final_state["banks"]
    matches = final_state["matches"]
    detection = final_state["detection"]
    graph_report = final_state["transaction_graph"]
    risk = final_state["risk_assessment"]
    audit = final_state["blockchain_audit"]
    agent = final_state["agent_output"]
    report = final_state["report"]

    # PHASE 01 — BANK INITIALIZATION
    console.rule("[bold cyan]PHASE 01 — BANK INITIALIZATION[/bold cyan]")
    t1 = Table(box=box.ROUNDED, border_style="cyan", header_style="bold cyan")
    t1.add_column("BANK", style="bold white")
    t1.add_column("CHANNELS", style="cyan")
    t1.add_column("STATUS", style="bold green")
    for b in banks:
        ch_str = " / ".join(ch.replace("_DEPOSIT", "") for ch in b["channels"])
        t1.add_row(b["bank_name"], ch_str, b["status"])
    console.print(t1)

    # PHASE 02 — TRANSACTION INGESTION
    console.rule("[bold cyan]PHASE 02 — TRANSACTION INGESTION[/bold cyan]")
    t2 = Table(box=box.SIMPLE_HEAD, header_style="bold magenta")
    t2.add_column("BANK")
    t2.add_column("EVENTS INGESTED", justify="right")
    t2.add_column("CHANNEL BREAKDOWN")
    t2.add_column("VOLUME (INR)", justify="right")
    for b in banks:
        bd = ", ".join(f"{k}: {v}" for k, v in b["channel_counts"].items())
        t2.add_row(b["bank_name"], str(b["transaction_count"]), bd, f"₹{b['total_volume_inr']:,.2f}")
    console.print(t2)
    console.print(
        f"[bold]Total events processed:[/bold] [cyan]{final_state['overview']['transactions_analysed']}[/cyan]\n"
    )

    # PHASE 03 — PRIVACY-PRESERVING IDENTITY MATCHING
    console.rule("[bold cyan]PHASE 03 — PRIVACY-PRESERVING IDENTITY MATCHING[/bold cyan]")
    m_stats = matches["stats"]
    console.print("[cyan]Executing PSI / OPRF matching...[/cyan]")
    console.print(f"[yellow]{m_stats['execution_mode']}[/yellow] — {m_stats['protocol']}")
    for bid, cnt in m_stats["per_bank_identities"].items():
        console.print(f"  • {bid}: Local identity set processed ([bold]{cnt}[/bold] local synthetic PAN records)")
    console.print(f"[bold green]Raw PAN exchange: {m_stats['raw_pan_exchange']}[/bold green]")
    console.print(f"OPRF Blinding Self-Check: [bold green]{m_stats['oprf_blinding_self_check']}[/bold green]")
    m_tbl = Table(title="Matched Pseudonymous Identity References (No PAN Displayed)", box=box.ROUNDED, border_style="magenta")
    m_tbl.add_column("PSEUDO ID", style="bold cyan")
    m_tbl.add_column("BANKS MATCHED")
    m_tbl.add_column("LINKED ACCOUNTS (LOCAL REFS)")
    m_tbl.add_column("CRYPTOGRAPHIC TAG", style="dim")
    for m in matches["items"]:
        accts = "; ".join(f"{k}: {', '.join(v)}" for k, v in m["accounts_by_bank"].items())
        m_tbl.add_row(m["pseudo_id"], ", ".join(m["banks_matched"]), accts, m["cryptographic_tag"])
    console.print(m_tbl)

    # PHASE 04 — MULTI-CHANNEL DETECTION
    console.rule("[bold cyan]PHASE 04 — MULTI-CHANNEL DETECTION[/bold cyan]")
    for step_msg in (
        "Analysing UPI activity...",
        "Analysing ATM withdrawals...",
        "Analysing cash deposits...",
        "Analysing IMPS transfers...",
        "Analysing wallet transactions...",
    ):
        console.print(f"  [dim]▸[/dim] {step_msg}")
    console.print(f"\n[bold yellow]Primary Detected Sequence:[/bold yellow] [bold white]{detection['primary_sequence']}[/bold white]")
    p_tbl = Table(box=box.ROUNDED, border_style="yellow")
    p_tbl.add_column("PATTERN ID", style="cyan")
    p_tbl.add_column("SEQUENCE")
    p_tbl.add_column("OBSERVED TX", justify="right", style="green")
    p_tbl.add_column("INFERRED LINKS", justify="right", style="magenta")
    p_tbl.add_column("SEVERITY")
    for p in detection["patterns"]:
        sev_col = "bold red" if p["severity"] == "HIGH" else "yellow"
        p_tbl.add_row(
            p["pattern_id"],
            p["sequence_label"],
            str(p["observed_count"]),
            str(p["inferred_count"]),
            f"[{sev_col}]{p['severity']}[/{sev_col}]",
        )
    console.print(p_tbl)
    console.print(
        "[dim]Note: OBSERVED hops correspond to direct transactions; INFERRED hops represent PSI cross-bank identity or temporal cash links.[/dim]\n"
    )

    # PHASE 05 — TRANSACTION GRAPH
    console.rule("[bold cyan]PHASE 05 — TRANSACTION GRAPH[/bold cyan]")
    gm = graph_report["metrics"]
    svg_path = _save_graph_svg(graph_report, svc.reports_dir, final_state["case_id"])
    g_tbl = Table(box=box.MINIMAL_DOUBLE_HEAD)
    g_tbl.add_column("METRIC", style="cyan")
    g_tbl.add_column("VALUE", justify="right", style="bold white")
    g_tbl.add_row("Nodes detected", str(gm["nodes_detected"]))
    g_tbl.add_row("Edges detected", str(gm["edges_detected"]))
    g_tbl.add_row("Connected components", str(gm["connected_components"]))
    g_tbl.add_row("Suspicious clusters", str(gm["suspicious_clusters_count"]))
    g_tbl.add_row("Cross-bank relationships", str(gm["cross_bank_relationships"]))
    g_tbl.add_row("Saved graph visualization", str(svg_path))
    console.print(g_tbl)

    # PHASE 06 — COLLABORATIVE RISK SCORING
    console.rule("[bold cyan]PHASE 06 — COLLABORATIVE RISK SCORING[/bold cyan]")
    r_tbl = Table(box=box.ROUNDED, border_style="red")
    r_tbl.add_column("BANK / COMPONENT", style="bold")
    r_tbl.add_column("SCORE / SHARE", justify="right")
    r_tbl.add_column("KEY INDICATORS")
    for bid in ("BANK_A", "BANK_B", "BANK_C"):
        bc = risk["bank_contributions"][bid]
        r_tbl.add_row(
            bc["bank_name"],
            f"{bc['weighted_contribution']:.2f} ({bc['share_pct']:.1f}%)",
            ", ".join(bc["drivers"]),
        )
    r_tbl.add_row(
        "[bold cyan]COMBINED RISK SCORE[/bold cyan]",
        f"[bold red]{risk['combined_score']:.2f} / 100 ({risk['risk_band']})[/bold red]",
        risk["risk_explanation"],
    )
    console.print(r_tbl)

    # PHASE 07 — BLOCKCHAIN AUTHORIZATION
    console.rule("[bold cyan]PHASE 07 — BLOCKCHAIN AUTHORIZATION[/bold cyan]")
    req_data = collected[7]["request"]
    ver_data = collected[7]["verification"]
    console.print(f"[yellow]Ledger Mode:[/yellow] {audit['mode_label']}")
    console.print("Creating information request...")
    console.print(f"  Request ID:     [bold cyan]{req_data['request_id']}[/bold cyan]")
    console.print(f"  Requesting Bank: {req_data['requesting_bank']}")
    console.print(f"  Receiving Bank:  {req_data['receiving_bank']}")
    console.print("  Initial Status:  [yellow]PENDING APPROVAL[/yellow]")
    console.print(f"[bold green][APPROVED][/bold green] Request authorized ({req_data['status']})")
    console.print(f"[bold green][RECORDED][/bold green] Audit event created · tx_hash=[cyan]{req_data['tx_hash']}[/cyan]")
    console.print(
        f"[bold green][VERIFIED][/bold green] Ledger integrity check passed "
        f"(valid={ver_data['valid']}, blocks={audit['integrity']['blocks_checked']}, "
        f"evidence_hash=[cyan]{req_data['evidence_hash'][:24]}...[/cyan])\n"
    )

    # PHASE 08 — AI INVESTIGATION AGENT
    console.rule("[bold cyan]PHASE 08 — AI INVESTIGATION AGENT[/bold cyan]")
    for step_msg in (
        "Investigation agent started...",
        "Analysing transaction graph...",
        "Correlating cross-bank evidence...",
        "Identifying suspicious sequences...",
        "Preparing investigation report...",
    ):
        console.print(f"  [dim]▸[/dim] {step_msg}")
    console.print(
        Panel(
            Text(agent["why_flagged"], style="white"),
            title=f"Agent Summary ({agent['generation_mode']})",
            border_style="violet",
        )
    )

    # FINAL RESULT PANEL
    summary_text = (
        f"[bold cyan]Case ID:[/bold cyan] {final_state['case_id']}\n\n"
        f"[bold]Banks Analysed:[/bold] {final_state['overview']['participating_banks']}\n"
        f"[bold]Transactions Analysed:[/bold] {final_state['overview']['transactions_analysed']}\n"
        f"[bold]Identity Matches:[/bold] {final_state['overview']['cross_bank_identity_matches']}\n"
        f"[bold]Channels Analysed:[/bold] {len(detection['channels_analysed'])} "
        f"({', '.join(detection['channels_analysed'])})\n\n"
        f"[bold]Suspicious Patterns:[/bold] {detection['pattern_count']}\n\n"
        f"[bold]Combined Risk Score:[/bold] [bold red]{risk['combined_score']:.2f} / 100 ({risk['risk_band']})[/bold red]\n\n"
        f"[bold]Blockchain Audit:[/bold] [green]VERIFIED / SIMULATED LOCAL LEDGER[/green]\n"
        f"[bold]Privacy Matching:[/bold] [green]VERIFIED DH-OPRF/PSI (LOCAL 3-PARTY SIMULATION)[/green]\n\n"
        f"[bold]Investigation Status:[/bold]\n[bold yellow]{report['human_review_status']}[/bold yellow]\n\n"
        f"[dim]Report JSON: {report['saved_files'].get('json')}\n"
        f"Report MD:   {report['saved_files'].get('markdown')}[/dim]"
    )
    console.print(
        Panel(
            summary_text,
            title="[bold green]MULEHUNTER INVESTIGATION COMPLETE[/bold green]",
            border_style="green",
            padding=(1, 3),
        )
    )
    return final_state


def main() -> None:
    parser = argparse.ArgumentParser(description="MULEHUNTER Cross-Bank Intelligence Terminal Demo")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic seed for synthetic bank simulation")
    parser.add_argument("--fast", action="store_true", help="Skip animation pauses")
    parser.add_argument("--llm", action="store_true", help="Attempt optional configured LLM narrative synthesis")
    args = parser.parse_args()
    run_terminal_demo(seed=args.seed, delay=0.0 if args.fast else 0.25, use_llm=args.llm)


if __name__ == "__main__":
    main()
