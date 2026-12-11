"""Concise, judge-friendly Rich terminal demonstration for MULEHUNTER Cross-Bank Intelligence.

Executes the exact shared backend workflow (`CrossBankService`) using
interactive Bank A / Bank B / Bank C UPI IDs entered by the user.

Run:
    python -m cross_bank_intelligence.demo_runner
"""
from __future__ import annotations

import argparse
import re
import time
from typing import Callable

from rich.console import Console
from rich.panel import Panel
from rich.progress import BarColumn, Progress, SpinnerColumn, TextColumn

from .service import get_cross_bank_service

console = Console()
UPI_RE = re.compile(r"^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,31}$")


def validate_upi_id(value: str) -> str | None:
    """Return normalized UPI ID if valid, else None."""
    cleaned = value.strip()
    if not cleaned or " " in cleaned:
        return None
    if not UPI_RE.match(cleaned):
        return None
    return cleaned


def prompt_bank_upi_ids(input_fn: Callable[[str], str] = input) -> dict[str, str]:
    """Interactively collect and validate separate UPI IDs for Bank A, Bank B, and Bank C."""
    console.print("[bold]Enter Bank Details[/bold]\n")
    collected: dict[str, str] = {}
    for bank_id, label in (("BANK_A", "Bank A"), ("BANK_B", "Bank B"), ("BANK_C", "Bank C")):
        console.print(f"[bold cyan]{label}[/bold cyan]")
        while True:
            raw = input_fn("Enter UPI ID: ")
            valid = validate_upi_id(raw)
            if valid:
                collected[bank_id] = valid
                console.print()
                break
            console.print(
                "[yellow]Invalid UPI ID. Please enter a non-empty ID like user@okaxis.[/yellow]"
            )
    console.print("[bold green][✓][/bold green] Bank details received.\n")
    return collected


def _risk_level(score: float) -> str:
    if score >= 75.0:
        return "HIGH"
    if score >= 45.0:
        return "MEDIUM"
    return "LOW"


def _fmt_risk(level: str) -> str:
    if level == "HIGH":
        return f"[bold red]{level}[/bold red]"
    if level == "MEDIUM":
        return f"[yellow]{level}[/yellow]"
    return f"[green]{level}[/green]"


def run_terminal_demo(
    seed: int = 42,
    delay: float = 0.15,
    use_llm: bool = False,
    bank_upi_ids: dict[str, str] | None = None,
    verbose: bool = False,
    input_fn: Callable[[str], str] = input,
) -> dict:
    """Run the interactive UPI prompt (if not supplied) and concise 7-step Rich demo."""
    console.print()
    console.print(
        Panel.fit(
            "[bold cyan]MULEHUNTER CROSS-BANK DEMO[/bold cyan]",
            border_style="cyan",
            padding=(0, 4),
        )
    )
    console.print()

    if bank_upi_ids is None:
        bank_upi_ids = prompt_bank_upi_ids(input_fn=input_fn)
    else:
        for bid, upi in bank_upi_ids.items():
            if not validate_upi_id(upi):
                raise ValueError(f"Invalid UPI ID for {bid}: {upi!r}")

    svc = get_cross_bank_service()
    final_state: dict | None = None
    phase_data: dict[int, dict] = {}

    with Progress(
        SpinnerColumn(style="cyan"),
        TextColumn("[cyan]{task.description}[/cyan]"),
        BarColumn(bar_width=24, complete_style="cyan", finished_style="green"),
        transient=True,
        console=console,
    ) as progress:
        task_id = progress.add_task("Running cross-bank pipeline...", total=8)
        for ev, state in svc.iter_investigation(
            seed=seed,
            auto_approve=True,
            use_llm=use_llm,
            bank_upi_ids=bank_upi_ids,
        ):
            phase_data[ev.phase] = ev.data
            progress.update(task_id, advance=1, description=ev.title)
            if state is not None:
                final_state = state
            if delay > 0:
                time.sleep(delay)

    assert final_state is not None
    ov = final_state["overview"]
    banks = final_state["banks"]
    matches_stats = final_state["matches"]["stats"]
    detection = final_state["detection"]
    risk = final_state["risk_assessment"]
    audit = final_state["blockchain_audit"]
    report = final_state["report"]

    # STEP 1 — BANK CONNECTION
    console.print("[bold cyan]STEP 1 — BANK CONNECTION[/bold cyan]")
    for b in banks:
        if b["status"] == "CONNECTED":
            console.print(f"[green][✓][/green] {b['bank_name']} Connected")
        else:
            console.print(f"[red][✗][/red] {b['bank_name']} {b['status']}")
    console.print()

    # STEP 2 — TRANSACTION ANALYSIS
    console.print("[bold cyan]STEP 2 — TRANSACTION ANALYSIS[/bold cyan]")
    console.print(f"[green][✓][/green] {ov['transactions_analysed']} Transactions Analysed")
    console.print(f"[green][✓][/green] {len(detection['channels_analysed'])} Payment Channels Monitored\n")

    # STEP 3 — PRIVACY PROTECTION
    console.print("[bold cyan]STEP 3 — PRIVACY PROTECTION[/bold cyan]")
    console.print(f"[green][✓][/green] {ov['cross_bank_identity_matches']} Shared Identity Matches Found")
    if not matches_stats.get("raw_pan_exposed", True):
        console.print("[green][✓][/green] Customer PAN Data Protected")
    if matches_stats.get("raw_pan_exchange") == "DISABLED":
        console.print("[green][✓][/green] No Raw PAN Exchange")
    console.print()

    # STEP 4 — FRAUD PATTERN DETECTION
    console.print("[bold cyan]STEP 4 — FRAUD PATTERN DETECTION[/bold cyan]")
    if detection["pattern_count"] > 0:
        seq = detection["primary_sequence"].replace("CASH_DEPOSIT", "CASH")
        console.print("[bold yellow][!] Suspicious Money Flow Detected[/bold yellow]\n")
        console.print(f"[bold white]{seq}[/bold white]\n")
        console.print(f"[green][✓][/green] {detection['pattern_count']} Suspicious Patterns Identified\n")
    else:
        console.print("[green][✓][/green] 0 Suspicious Patterns Identified\n")

    # STEP 5 — RISK ASSESSMENT
    console.print("[bold cyan]STEP 5 — RISK ASSESSMENT[/bold cyan]")
    for bid in ("BANK_A", "BANK_B", "BANK_C"):
        bc = risk["bank_contributions"][bid]
        lvl = _risk_level(bc["local_score"])
        console.print(f"{bc['bank_name']}: {_fmt_risk(lvl)}")
    overall_lvl = risk["risk_band"]
    score_str = f"{risk['combined_score']:.2f} / 100"
    if overall_lvl == "HIGH":
        console.print(f"\nOverall Risk Score: [bold red]{score_str}[/bold red]\n")
    else:
        console.print(f"\nOverall Risk Score: [bold]{score_str}[/bold]\n")

    # STEP 6 — BLOCKCHAIN SECURITY
    console.print("[bold cyan]STEP 6 — BLOCKCHAIN SECURITY[/bold cyan]")
    req_data = phase_data.get(7, {}).get("request", {})
    ver_data = phase_data.get(7, {}).get("verification", {})
    if req_data.get("request_id"):
        console.print("[green][✓][/green] Information Request Created")
    if req_data.get("status") == "APPROVED":
        console.print("[green][✓][/green] Authorization Recorded")
    if ver_data.get("valid") and audit.get("integrity", {}).get("valid"):
        console.print("[green][✓][/green] Audit Integrity Verified")
    else:
        console.print("[red][✗][/red] Audit Integrity Verification Failed")
    console.print("[dim]Local blockchain simulation — not a live Fabric network.[/dim]\n")

    # STEP 7 — AI INVESTIGATION
    console.print("[bold cyan]STEP 7 — AI INVESTIGATION[/bold cyan]")
    graph_ok = final_state["transaction_graph"]["metrics"].get("nodes_detected", 0) > 0
    saved = report.get("saved_files") or {}
    if graph_ok:
        console.print("[green][✓][/green] Transaction Network Analysed")
    if detection["pattern_count"] > 0:
        console.print("[green][✓][/green] Suspicious Relationships Identified")
    if saved.get("json") and saved.get("markdown"):
        console.print("[green][✓][/green] Investigation Report Generated")
    console.print()

    headline = "[bold red]SUSPICIOUS NETWORK DETECTED[/bold red]" if overall_lvl == "HIGH" else "[bold yellow]INVESTIGATION SUMMARY[/bold yellow]"
    summary_body = (
        f"{headline}\n\n"
        f"Banks Involved: {ov['participating_banks']}\n"
        f"Transactions Analysed: {ov['transactions_analysed']}\n"
        f"Identity Matches: {ov['cross_bank_identity_matches']}\n"
        f"Suspicious Patterns: {ov['suspicious_transaction_patterns']}\n\n"
        f"Risk Score: {score_str}\n\n"
        f"Status: {report['human_review_status']}\n\n"
        + ("[green]Report Successfully Generated.[/green]" if saved else "[yellow]Report Not Saved.[/yellow]")
    )
    console.print(Panel.fit(summary_body, border_style="red" if overall_lvl == "HIGH" else "cyan"))

    if verbose:
        console.print("\n[dim]--- VERBOSE DETAILS ---[/dim]")
        console.print(f"[dim]Case ID:       {final_state['case_id']}[/dim]")
        console.print(f"[dim]UPI Inputs:    {bank_upi_ids}[/dim]")
        console.print(f"[dim]Request ID:    {req_data.get('request_id')}[/dim]")
        console.print(f"[dim]Tx Hash:       {req_data.get('tx_hash')}[/dim]")
        console.print(f"[dim]Evidence Hash: {req_data.get('evidence_hash')}[/dim]")
        console.print(f"[dim]Report JSON:   {saved.get('json')}[/dim]")
        console.print(f"[dim]Report MD:     {saved.get('markdown')}[/dim]")

    return final_state


def main() -> None:
    parser = argparse.ArgumentParser(description="MULEHUNTER Cross-Bank Intelligence Terminal Demo")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic seed for synthetic bank simulation")
    parser.add_argument("--fast", action="store_true", help="Skip short progress pacing delays")
    parser.add_argument("--llm", action="store_true", help="Attempt optional configured LLM narrative synthesis")
    parser.add_argument("--verbose", "--debug", dest="verbose", action="store_true", help="Show hashes and file paths")
    parser.add_argument("--upi-a", help="Optional Bank A UPI ID (skips prompt if all 3 given)")
    parser.add_argument("--upi-b", help="Optional Bank B UPI ID")
    parser.add_argument("--upi-c", help="Optional Bank C UPI ID")
    args = parser.parse_args()

    upis = (
        {"BANK_A": args.upi_a, "BANK_B": args.upi_b, "BANK_C": args.upi_c}
        if args.upi_a and args.upi_b and args.upi_c
        else None
    )
    run_terminal_demo(
        seed=args.seed,
        delay=0.0 if args.fast else 0.12,
        use_llm=args.llm,
        bank_upi_ids=upis,
        verbose=args.verbose,
    )


if __name__ == "__main__":
    main()
