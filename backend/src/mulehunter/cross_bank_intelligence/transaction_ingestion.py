"""Transaction ingestion across the three independent bank enclaves.

Validates transaction schemas, computes per-bank telemetry and channel metrics,
and outputs sanitized transaction feeds without exposing raw PANs.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Any

from .bank_simulator import BankEnclave
from .models import BankSnapshot, BankTransaction

VALID_CHANNELS = {"UPI", "IMPS", "NEFT", "ATM", "CASH_DEPOSIT", "WALLET"}


def ingest_bank_transactions(
    enclaves: dict[str, BankEnclave],
) -> tuple[dict[str, BankSnapshot], list[BankTransaction], dict[str, Any]]:
    """Validate and ingest sanitized transactions from Bank A, Bank B, and Bank C."""
    snapshots: dict[str, BankSnapshot] = {}
    all_transactions: list[BankTransaction] = []
    sync_ts = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    for bank_id, enclave in enclaves.items():
        txs = enclave.get_sanitized_transactions()
        if not txs:
            raise ValueError(f"Bank {bank_id} returned zero transactions")

        ch_counts: Counter[str] = Counter()
        incoming_count = 0
        outgoing_count = 0
        total_vol = 0.0
        indicators: list[str] = []

        for tx in txs:
            if tx.channel not in VALID_CHANNELS:
                raise ValueError(f"Unsupported channel {tx.channel!r} in {tx.tx_id}")
            if tx.amount_inr <= 0:
                raise ValueError(f"Non-positive amount in {tx.tx_id}")
            ch_counts[tx.channel] += 1
            total_vol += tx.amount_inr
            if tx.direction in {"INCOMING", "DEPOSIT"}:
                incoming_count += 1
            else:
                outgoing_count += 1
            if tx.local_flag and tx.local_flag not in indicators:
                indicators.append(tx.local_flag)

        all_transactions.extend(txs)
        snapshots[bank_id] = BankSnapshot(
            bank_id=bank_id,
            bank_name=enclave.bank_name,
            channels=enclave.channels,
            status="CONNECTED",
            transaction_count=len(txs),
            incoming_count=incoming_count,
            outgoing_count=outgoing_count,
            channel_counts=dict(ch_counts),
            total_volume_inr=round(total_vol, 2),
            local_identity_count=enclave.local_identity_count,
            local_account_count=enclave.local_account_count,
            local_risk_indicators=indicators,
            risk_contribution=0.0,  # populated by risk_engine
            last_sync=sync_ts,
        )

    all_transactions.sort(key=lambda t: t.timestamp)
    summary = {
        "banks_ingested": len(snapshots),
        "total_transactions": len(all_transactions),
        "per_bank_counts": {b: s.transaction_count for b, s in snapshots.items()},
        "channels_observed": sorted({tx.channel for tx in all_transactions}),
        "raw_pan_exchange": "DISABLED",
        "ingested_at": sync_ts,
    }
    return snapshots, all_transactions, summary
