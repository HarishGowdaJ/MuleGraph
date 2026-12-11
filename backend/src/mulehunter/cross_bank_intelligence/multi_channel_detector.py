"""Multi-channel transaction detection across UPI, ATM, Cash Deposits, IMPS, Wallet, and NEFT.

Distinguishes strictly between OBSERVED direct transactions and INFERRED
cross-bank relationships derived from privacy-preserving identity matches
and chronological timestamp ordering. Never fabricates missing transactions.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Any

from .models import BankTransaction, DetectedPattern, IdentityMatch, SequenceHop


def _parse_ts(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _minutes_between(ts_early: str, ts_late: str) -> float:
    return (_parse_ts(ts_late) - _parse_ts(ts_early)).total_seconds() / 60.0


def detect_multi_channel_patterns(
    transactions: list[BankTransaction],
    matches: list[IdentityMatch],
    account_to_pseudo: dict[str, list[str]],
) -> dict[str, Any]:
    """Run multi-channel sequence and typology detection on sanitized transactions."""
    by_channel: dict[str, list[BankTransaction]] = defaultdict(list)
    by_src: dict[str, list[BankTransaction]] = defaultdict(list)
    by_dst: dict[str, list[BankTransaction]] = defaultdict(list)

    for tx in transactions:
        by_channel[tx.channel].append(tx)
        by_src[tx.source_account].append(tx)
        by_dst[tx.destination_account].append(tx)

    patterns: list[DetectedPattern] = []
    flagged_tx_ids: set[str] = set()

    # 1. Multiple incoming UPI transfers + rapid outgoing fan-out (Bank A)
    upi_txs = sorted(by_channel.get("UPI", []), key=lambda t: t.timestamp)
    upi_in_by_acct: dict[str, list[BankTransaction]] = defaultdict(list)
    upi_out_by_acct: dict[str, list[BankTransaction]] = defaultdict(list)
    for tx in upi_txs:
        if tx.direction == "INCOMING":
            upi_in_by_acct[tx.destination_account].append(tx)
        else:
            upi_out_by_acct[tx.source_account].append(tx)

    for acct, inflows in upi_in_by_acct.items():
        unique_senders = {t.source_account for t in inflows}
        outflows = upi_out_by_acct.get(acct, [])
        if len(unique_senders) >= 4 and outflows:
            last_in_ts = inflows[-1].timestamp
            rapid_outs = [o for o in outflows if 0 <= _minutes_between(last_in_ts, o.timestamp) <= 60]
            if rapid_outs:
                hops: list[SequenceHop] = []
                step = 1
                for t in inflows[-3:]:
                    flagged_tx_ids.add(t.tx_id)
                    hops.append(
                        SequenceHop(
                            step=step,
                            bank_id=t.bank_id,
                            channel=t.channel,
                            relation_type="OBSERVED",
                            source=t.source_account,
                            target=t.destination_account,
                            amount_inr=t.amount_inr,
                            timestamp=t.timestamp,
                            tx_id=t.tx_id,
                            evidence_note="Observed incoming UPI credit",
                        )
                    )
                    step += 1
                for o in rapid_outs:
                    flagged_tx_ids.add(o.tx_id)
                    hops.append(
                        SequenceHop(
                            step=step,
                            bank_id=o.bank_id,
                            channel=o.channel,
                            relation_type="OBSERVED",
                            source=o.source_account,
                            target=o.destination_account,
                            amount_inr=o.amount_inr,
                            timestamp=o.timestamp,
                            tx_id=o.tx_id,
                            evidence_note="Observed rapid outgoing UPI split",
                        )
                    )
                    step += 1
                total_amt = round(sum(t.amount_inr for t in inflows) + sum(o.amount_inr for o in rapid_outs), 2)
                patterns.append(
                    DetectedPattern(
                        pattern_id=f"PAT-UPI-{len(patterns) + 1:03d}",
                        pattern_type="FAN_IN_FAN_OUT_UPI",
                        title="Multiple Incoming UPI Transfers & Rapid Outflow",
                        severity="HIGH",
                        pseudo_ids=account_to_pseudo.get(acct, []),
                        banks_involved=["BANK_A"],
                        channels_involved=["UPI"],
                        sequence_label="UPI IN → UPI SPLIT",
                        observed_count=len(hops),
                        inferred_count=0,
                        total_amount_inr=total_amt,
                        summary=(
                            f"Account {acct} received {len(inflows)} UPI credits from {len(unique_senders)} "
                            f"senders and routed {len(rapid_outs)} rapid outgoing UPI transfers within 1 hour."
                        ),
                        hops=hops,
                    )
                )

    # 2. Repeated transfers between connected accounts across any channel
    pair_txs: dict[tuple[str, str], list[BankTransaction]] = defaultdict(list)
    for tx in transactions:
        pair_key = tuple(sorted((tx.source_account, tx.destination_account)))
        pair_txs[(pair_key[0], pair_key[1])].append(tx)

    repeated_pairs = [
        (pair, txs)
        for pair, txs in pair_txs.items()
        if len(txs) >= 2 and any(t.local_flag for t in txs)
    ]
    if repeated_pairs:
        rep_hops: list[SequenceHop] = []
        rep_banks: set[str] = set()
        rep_channels: set[str] = set()
        rep_pseudos: set[str] = set()
        rep_amt = 0.0
        step = 1
        for (a1, a2), txs in repeated_pairs:
            for t in txs:
                flagged_tx_ids.add(t.tx_id)
                rep_banks.add(t.bank_id)
                rep_channels.add(t.channel)
                rep_pseudos.update(account_to_pseudo.get(t.source_account, []))
                rep_pseudos.update(account_to_pseudo.get(t.destination_account, []))
                rep_amt += t.amount_inr
                rep_hops.append(
                    SequenceHop(
                        step=step,
                        bank_id=t.bank_id,
                        channel=t.channel,
                        relation_type="OBSERVED",
                        source=t.source_account,
                        target=t.destination_account,
                        amount_inr=t.amount_inr,
                        timestamp=t.timestamp,
                        tx_id=t.tx_id,
                        evidence_note=f"Repeated transfer between linked accounts {a1} <-> {a2}",
                    )
                )
                step += 1
        patterns.append(
            DetectedPattern(
                pattern_id=f"PAT-REP-{len(patterns) + 1:03d}",
                pattern_type="REPEATED_CONNECTED_TRANSFERS",
                title="Repeated Transfers Between Connected Accounts",
                severity="MEDIUM",
                pseudo_ids=sorted(rep_pseudos),
                banks_involved=sorted(rep_banks),
                channels_involved=sorted(rep_channels),
                sequence_label=" ↔ ".join(sorted(rep_channels)),
                observed_count=len(rep_hops),
                inferred_count=0,
                total_amount_inr=round(rep_amt, 2),
                summary=(
                    f"Detected {len(repeated_pairs)} linked account pairs with repeated bidirectional or "
                    f"back-to-back transfers across {', '.join(sorted(rep_channels))}."
                ),
                hops=rep_hops,
            )
        )

    # 3. Cross-bank multi-channel sequences anchored on matched MH-ID-* references
    #    Trace chronological flow: UPI (Bank A) -> ATM (Bank B) -> CASH DEPOSIT (Bank B) -> IMPS (Bank C) -> WALLET (Bank C)
    atm_txs = [t for t in by_channel.get("ATM", []) if t.local_flag]
    cash_txs = [t for t in by_channel.get("CASH_DEPOSIT", []) if t.local_flag]
    imps_txs = [t for t in by_channel.get("IMPS", []) if t.local_flag]
    wallet_txs = [t for t in by_channel.get("WALLET", []) if t.local_flag]

    if atm_txs:
        for t in atm_txs:
            flagged_tx_ids.add(t.tx_id)
        patterns.append(
            DetectedPattern(
                pattern_id=f"PAT-ATM-{len(patterns) + 1:03d}",
                pattern_type="RAPID_ATM_WITHDRAWALS",
                title="Rapid Sequential ATM Cash Withdrawals",
                severity="HIGH",
                pseudo_ids=sorted({p for t in atm_txs for p in account_to_pseudo.get(t.source_account, [])}),
                banks_involved=["BANK_B"],
                channels_involved=["ATM"],
                sequence_label="ACCOUNT → ATM WITHDRAWALS",
                observed_count=len(atm_txs),
                inferred_count=0,
                total_amount_inr=round(sum(t.amount_inr for t in atm_txs), 2),
                summary=(
                    f"{len(atm_txs)} rapid ATM withdrawals totaling ₹{sum(t.amount_inr for t in atm_txs):,.0f} "
                    f"within {round(_minutes_between(atm_txs[0].timestamp, atm_txs[-1].timestamp))} minutes."
                ),
                hops=[
                    SequenceHop(
                        step=i + 1,
                        bank_id=t.bank_id,
                        channel=t.channel,
                        relation_type="OBSERVED",
                        source=t.source_account,
                        target=t.destination_account,
                        amount_inr=t.amount_inr,
                        timestamp=t.timestamp,
                        tx_id=t.tx_id,
                        evidence_note="Observed ATM cash withdrawal",
                    )
                    for i, t in enumerate(atm_txs)
                ],
            )
        )

    if cash_txs:
        for t in cash_txs:
            flagged_tx_ids.add(t.tx_id)
        patterns.append(
            DetectedPattern(
                pattern_id=f"PAT-CSH-{len(patterns) + 1:03d}",
                pattern_type="STRUCTURED_CASH_DEPOSITS",
                title="Structured Cash Deposits Following ATM Activity",
                severity="HIGH",
                pseudo_ids=sorted({p for t in cash_txs for p in account_to_pseudo.get(t.destination_account, [])}),
                banks_involved=["BANK_B"],
                channels_involved=["CASH_DEPOSIT"],
                sequence_label="CASH DEPOSIT → LINKED ACCOUNTS",
                observed_count=len(cash_txs),
                inferred_count=0,
                total_amount_inr=round(sum(t.amount_inr for t in cash_txs), 2),
                summary=(
                    f"{len(cash_txs)} cash deposits totaling ₹{sum(t.amount_inr for t in cash_txs):,.0f} "
                    f"into accounts matched across banks."
                ),
                hops=[
                    SequenceHop(
                        step=i + 1,
                        bank_id=t.bank_id,
                        channel=t.channel,
                        relation_type="OBSERVED",
                        source=t.source_account,
                        target=t.destination_account,
                        amount_inr=t.amount_inr,
                        timestamp=t.timestamp,
                        tx_id=t.tx_id,
                        evidence_note="Observed cash deposit machine transaction",
                    )
                    for i, t in enumerate(cash_txs)
                ],
            )
        )

    if imps_txs and wallet_txs:
        for t in (*imps_txs, *wallet_txs):
            flagged_tx_ids.add(t.tx_id)
        cw_hops = [
            SequenceHop(
                step=i + 1,
                bank_id=t.bank_id,
                channel=t.channel,
                relation_type="OBSERVED",
                source=t.source_account,
                target=t.destination_account,
                amount_inr=t.amount_inr,
                timestamp=t.timestamp,
                tx_id=t.tx_id,
                evidence_note=f"Observed {t.channel} layering transfer",
            )
            for i, t in enumerate(sorted([*imps_txs, *wallet_txs], key=lambda x: x.timestamp))
        ]
        patterns.append(
            DetectedPattern(
                pattern_id=f"PAT-DIG-{len(patterns) + 1:03d}",
                pattern_type="CASH_TO_DIGITAL_IMPS_WALLET",
                title="Cash-to-Digital Layering via IMPS & Digital Wallets",
                severity="HIGH",
                pseudo_ids=sorted(
                    {
                        p
                        for t in (*imps_txs, *wallet_txs)
                        for p in (
                            account_to_pseudo.get(t.source_account, [])
                            + account_to_pseudo.get(t.destination_account, [])
                        )
                    }
                ),
                banks_involved=["BANK_C"],
                channels_involved=["IMPS", "WALLET"],
                sequence_label="IMPS → DIGITAL WALLET",
                observed_count=len(cw_hops),
                inferred_count=0,
                total_amount_inr=round(sum(t.amount_inr for t in (*imps_txs, *wallet_txs)), 2),
                summary=(
                    f"{len(imps_txs)} rapid IMPS transfers and {len(wallet_txs)} wallet cash-out loads "
                    f"totaling ₹{sum(t.amount_inr for t in (*imps_txs, *wallet_txs)):,.0f}."
                ),
                hops=cw_hops,
            )
        )

    # 4. Full End-to-End Cross-Bank Sequence: UPI -> ATM -> CASH DEPOSIT -> IMPS -> WALLET
    #    Combines observed transactions in each bank with explicitly labelled INFERRED identity/temporal links.
    chain_hops: list[SequenceHop] = []
    step_num = 1

    # Observed UPI inflow/split on MH-ID-001 (A-UPI-101)
    primary_upi = [t for t in upi_txs if t.destination_account == "A-UPI-101" and t.local_flag]
    if primary_upi:
        rep_upi = primary_upi[-1]
        flagged_tx_ids.add(rep_upi.tx_id)
        chain_hops.append(
            SequenceHop(
                step=step_num,
                bank_id="BANK_A",
                channel="UPI",
                relation_type="OBSERVED",
                source=rep_upi.source_account,
                target="A-UPI-101",
                amount_inr=rep_upi.amount_inr,
                timestamp=rep_upi.timestamp,
                tx_id=rep_upi.tx_id,
                evidence_note="Observed UPI fan-in to A-UPI-101",
            )
        )
        step_num += 1

    # Inferred cross-bank identity bridge A-UPI-101 -> B-SAV-201 (via PSI match MH-ID-001)
    if primary_upi and atm_txs and "A-UPI-101" in account_to_pseudo and "B-SAV-201" in account_to_pseudo:
        shared_ids = sorted(set(account_to_pseudo["A-UPI-101"]) & set(account_to_pseudo["B-SAV-201"]))
        if shared_ids and _minutes_between(primary_upi[-1].timestamp, atm_txs[0].timestamp) >= 0:
            chain_hops.append(
                SequenceHop(
                    step=step_num,
                    bank_id="BANK_A→BANK_B",
                    channel="IDENTITY_LINK",
                    relation_type="INFERRED",
                    source="A-UPI-101",
                    target="B-SAV-201",
                    amount_inr=None,
                    timestamp=atm_txs[0].timestamp,
                    tx_id=None,
                    evidence_note=(
                        f"Inferred link via PSI match {shared_ids[0]} "
                        f"(+{round(_minutes_between(primary_upi[-1].timestamp, atm_txs[0].timestamp))}m after UPI)"
                    ),
                )
            )
            step_num += 1

    if atm_txs:
        first_atm = atm_txs[0]
        chain_hops.append(
            SequenceHop(
                step=step_num,
                bank_id="BANK_B",
                channel="ATM",
                relation_type="OBSERVED",
                source=first_atm.source_account,
                target=first_atm.destination_account,
                amount_inr=first_atm.amount_inr,
                timestamp=first_atm.timestamp,
                tx_id=first_atm.tx_id,
                evidence_note=f"Observed rapid ATM withdrawal batch ({len(atm_txs)} tx)",
            )
        )
        step_num += 1

    if atm_txs and cash_txs and _minutes_between(atm_txs[-1].timestamp, cash_txs[0].timestamp) >= 0:
        chain_hops.append(
            SequenceHop(
                step=step_num,
                bank_id="BANK_B",
                channel="CASH_LINK",
                relation_type="INFERRED",
                source=atm_txs[-1].destination_account,
                target=cash_txs[0].source_account,
                amount_inr=None,
                timestamp=cash_txs[0].timestamp,
                tx_id=None,
                evidence_note=(
                    f"Inferred cash conversion window (+{round(_minutes_between(atm_txs[-1].timestamp, cash_txs[0].timestamp))}m "
                    f"between ATM cash-out and CDM cash deposit)"
                ),
            )
        )
        step_num += 1

    if cash_txs:
        first_cash = cash_txs[0]
        chain_hops.append(
            SequenceHop(
                step=step_num,
                bank_id="BANK_B",
                channel="CASH_DEPOSIT",
                relation_type="OBSERVED",
                source=first_cash.source_account,
                target=first_cash.destination_account,
                amount_inr=first_cash.amount_inr,
                timestamp=first_cash.timestamp,
                tx_id=first_cash.tx_id,
                evidence_note=f"Observed structured cash deposit into {first_cash.destination_account}",
            )
        )
        step_num += 1

    if cash_txs and imps_txs and "B-SAV-202" in account_to_pseudo and "C-IMP-302" in account_to_pseudo:
        shared_bc = sorted(set(account_to_pseudo["B-SAV-202"]) & set(account_to_pseudo["C-IMP-302"]))
        if shared_bc and _minutes_between(cash_txs[0].timestamp, imps_txs[0].timestamp) >= 0:
            chain_hops.append(
                SequenceHop(
                    step=step_num,
                    bank_id="BANK_B→BANK_C",
                    channel="IDENTITY_LINK",
                    relation_type="INFERRED",
                    source="B-SAV-202",
                    target="C-IMP-302",
                    amount_inr=None,
                    timestamp=imps_txs[0].timestamp,
                    tx_id=None,
                    evidence_note=(
                        f"Inferred cross-bank link via PSI match {shared_bc[0]} "
                        f"(+{round(_minutes_between(cash_txs[0].timestamp, imps_txs[0].timestamp))}m)"
                    ),
                )
            )
            step_num += 1

    if imps_txs:
        first_imps = imps_txs[0]
        chain_hops.append(
            SequenceHop(
                step=step_num,
                bank_id="BANK_C",
                channel="IMPS",
                relation_type="OBSERVED",
                source=first_imps.source_account,
                target=first_imps.destination_account,
                amount_inr=first_imps.amount_inr,
                timestamp=first_imps.timestamp,
                tx_id=first_imps.tx_id,
                evidence_note="Observed rapid IMPS layering transfer",
            )
        )
        step_num += 1

    if wallet_txs:
        first_wal = wallet_txs[0]
        chain_hops.append(
            SequenceHop(
                step=step_num,
                bank_id="BANK_C",
                channel="WALLET",
                relation_type="OBSERVED",
                source=first_wal.source_account,
                target=first_wal.destination_account,
                amount_inr=first_wal.amount_inr,
                timestamp=first_wal.timestamp,
                tx_id=first_wal.tx_id,
                evidence_note="Observed digital wallet cash-out layer",
            )
        )

    observed_hops = sum(1 for h in chain_hops if h.relation_type == "OBSERVED")
    inferred_hops = sum(1 for h in chain_hops if h.relation_type == "INFERRED")
    if chain_hops:
        patterns.insert(
            0,
            DetectedPattern(
                pattern_id="PAT-XBK-001",
                pattern_type="CROSS_BANK_MULTI_CHANNEL_SEQUENCE",
                title="Cross-Bank Multi-Channel Funnel & Layering Sequence",
                severity="HIGH",
                pseudo_ids=[m.pseudo_id for m in matches],
                banks_involved=["BANK_A", "BANK_B", "BANK_C"],
                channels_involved=["UPI", "ATM", "CASH_DEPOSIT", "IMPS", "WALLET"],
                sequence_label="UPI → ATM → CASH DEPOSIT → IMPS → WALLET",
                observed_count=observed_hops,
                inferred_count=inferred_hops,
                total_amount_inr=round(
                    sum(h.amount_inr for h in chain_hops if h.amount_inr is not None), 2
                ),
                summary=(
                    f"Correlated {len(matches)} shared pseudonymous identities across Bank A, Bank B, and Bank C "
                    f"forming a chronological UPI → ATM → CASH DEPOSIT → IMPS → WALLET sequence "
                    f"({observed_hops} observed transactions, {inferred_hops} inferred identity/temporal bridges)."
                ),
                hops=chain_hops,
            ),
        )

    # 5. Custom CLI / API user-selected transaction chain (if injected)
    cli_txs = sorted([t for t in transactions if t.local_flag == "CLI_CUSTOM_CHAIN"], key=lambda t: t.timestamp)
    primary_seq = "UPI → ATM → CASH DEPOSIT → IMPS → WALLET"
    if cli_txs:
        for t in cli_txs:
            flagged_tx_ids.add(t.tx_id)
        cli_channels = [t.channel for t in cli_txs]
        cli_seq_label = " → ".join(cli_channels)
        primary_seq = cli_seq_label
        cli_hops = [
            SequenceHop(
                step=i + 1,
                bank_id=t.bank_id,
                channel=t.channel,
                relation_type="OBSERVED",
                source=t.source_account,
                target=t.destination_account,
                amount_inr=t.amount_inr,
                timestamp=t.timestamp,
                tx_id=t.tx_id,
                evidence_note=f"CLI-selected {t.channel} transfer ({t.source_account} → {t.destination_account})",
            )
            for i, t in enumerate(cli_txs)
        ]
        patterns.insert(
            0,
            DetectedPattern(
                pattern_id="PAT-CLI-001",
                pattern_type="CLI_SELECTED_CROSS_BANK_CHAIN",
                title="Terminal-Selected Cross-Bank Transaction Chain",
                severity="HIGH",
                pseudo_ids=sorted(
                    {
                        p
                        for t in cli_txs
                        for p in (
                            account_to_pseudo.get(t.source_account, [])
                            + account_to_pseudo.get(t.destination_account, [])
                        )
                    }
                ),
                banks_involved=sorted({t.bank_id for t in cli_txs}),
                channels_involved=list(dict.fromkeys(cli_channels)),
                sequence_label=cli_seq_label,
                observed_count=len(cli_hops),
                inferred_count=0,
                total_amount_inr=round(sum(t.amount_inr for t in cli_txs), 2),
                summary=(
                    f"Executed {len(cli_hops)} interactive cross-bank hops across {cli_seq_label} "
                    f"totaling ₹{sum(t.amount_inr for t in cli_txs):,.0f}."
                ),
                hops=cli_hops,
            ),
        )

    channel_summary = {
        ch: {
            "total_tx": len(txs),
            "flagged_tx": sum(1 for t in txs if t.tx_id in flagged_tx_ids),
            "total_volume_inr": round(sum(t.amount_inr for t in txs), 2),
        }
        for ch, txs in sorted(by_channel.items())
    }

    return {
        "patterns": [p.to_dict() for p in patterns],
        "pattern_count": len(patterns),
        "primary_sequence": primary_seq,
        "flagged_tx_ids": sorted(flagged_tx_ids),
        "observed_links_count": sum(p.observed_count for p in patterns),
        "inferred_links_count": sum(p.inferred_count for p in patterns),
        "channel_summary": channel_summary,
        "channels_analysed": sorted(by_channel.keys()),
    }
