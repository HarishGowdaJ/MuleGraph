"""Independent synthetic bank simulators (Bank A, Bank B, Bank C).

Each BankEnclave maintains its own private customer PAN table, local accounts,
and channel-specific synthetic transactions. Raw PAN identifiers stay inside
the enclave and are never shared in cross-bank transaction feeds.
"""
from __future__ import annotations

import random
from datetime import datetime, timedelta, timezone
from typing import Any

from .models import BankTransaction

# Synthetic PAN tokens (explicitly synthetic format, never real taxpayer PANs).
SHARED_SYNTHETIC_PANS = [
    "SYNTHPAN001A",  # Common across Bank A, Bank B, Bank C (primary funnel + cash + wallet ring)
    "SYNTHPAN002B",  # Common across Bank A, Bank B, Bank C (secondary layering mule)
    "SYNTHPAN003C",  # Common across Bank B, Bank C (cash-to-IMPS/wallet collector)
]


class BankEnclave:
    """Isolated bank simulator holding private PAN records and local transactions."""

    def __init__(
        self,
        bank_id: str,
        bank_name: str,
        channels: list[str],
        pan_to_accounts: dict[str, list[str]],
        transactions: list[BankTransaction],
    ) -> None:
        self.bank_id = bank_id
        self.bank_name = bank_name
        self.channels = list(channels)
        self._pan_to_accounts = {k: list(v) for k, v in pan_to_accounts.items()}
        self._account_to_pan = {
            acc: pan for pan, accs in self._pan_to_accounts.items() for acc in accs
        }
        self._transactions = sorted(transactions, key=lambda t: t.timestamp)

    @property
    def local_identity_count(self) -> int:
        return len(self._pan_to_accounts)

    @property
    def local_account_count(self) -> int:
        return len(self._account_to_pan)

    def local_pan_list(self) -> list[str]:
        """Local-only synthetic PAN inventory for blinded PSI exponentiation."""
        return sorted(self._pan_to_accounts.keys())

    def accounts_for_pan(self, pan: str) -> list[str]:
        """Resolve local accounts for an already-matched PAN inside this bank enclave."""
        return list(self._pan_to_accounts.get(pan, []))

    def get_sanitized_transactions(self) -> list[BankTransaction]:
        """Return transactions without any raw PAN information."""
        return list(self._transactions)

    def metadata(self) -> dict[str, Any]:
        return {
            "bank_id": self.bank_id,
            "bank_name": self.bank_name,
            "channels": self.channels,
            "local_identity_count": self.local_identity_count,
            "local_account_count": self.local_account_count,
            "transaction_count": len(self._transactions),
            "raw_pan_exposed": False,
        }


def _ts(base: datetime, minutes: int) -> str:
    return (base + timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")


def _resolve_node(node: str) -> tuple[str, str, str | None]:
    """Map shorthand node (A, B, C, D, ...) to (bank_id, account_id, synthetic_pan_or_None)."""
    key = node.strip().upper()
    presets: dict[str, tuple[str, str, str | None]] = {
        "A": ("BANK_A", "A-UPI-101", SHARED_SYNTHETIC_PANS[0]),
        "BANK_A": ("BANK_A", "A-UPI-101", SHARED_SYNTHETIC_PANS[0]),
        "B": ("BANK_B", "B-SAV-201", SHARED_SYNTHETIC_PANS[0]),
        "BANK_B": ("BANK_B", "B-SAV-201", SHARED_SYNTHETIC_PANS[0]),
        "C": ("BANK_C", "C-IMP-302", SHARED_SYNTHETIC_PANS[1]),
        "BANK_C": ("BANK_C", "C-IMP-302", SHARED_SYNTHETIC_PANS[1]),
        "D": ("BANK_C", "D-WAL-404", SHARED_SYNTHETIC_PANS[2]),
        "BANK_D": ("BANK_C", "D-WAL-404", SHARED_SYNTHETIC_PANS[2]),
    }
    if key in presets:
        return presets[key]
    if key.startswith("A"):
        return ("BANK_A", f"A-NODE-{key}", SHARED_SYNTHETIC_PANS[0])
    if key.startswith("B"):
        return ("BANK_B", f"B-NODE-{key}", SHARED_SYNTHETIC_PANS[1])
    return ("BANK_C", f"{key}-EXT-404", None)


def simulate_three_banks(
    seed: int = 42,
    custom_hops: list[dict[str, Any]] | None = None,
    bank_upi_ids: dict[str, str] | None = None,
) -> dict[str, BankEnclave]:
    """Generate three independent synthetic bank enclaves with planted multi-channel mule rings."""
    rng = random.Random(seed)
    base_time = datetime(2026, 12, 10, 8, 0, 0, tzinfo=timezone.utc)
    upi_a = (bank_upi_ids or {}).get("BANK_A")
    upi_b = (bank_upi_ids or {}).get("BANK_B")
    upi_c = (bank_upi_ids or {}).get("BANK_C")

    # ------------------------------------------------------------------
    # BANK A — UPI Specialist Bank
    # ------------------------------------------------------------------
    bank_a_pans: dict[str, list[str]] = {
        SHARED_SYNTHETIC_PANS[0]: ["A-UPI-101"],
        SHARED_SYNTHETIC_PANS[1]: ["A-UPI-102"],
    }
    for i in range(1, 13):
        bank_a_pans[f"SYNTHPAN_A_{i:03d}"] = [f"A-ACC-{200 + i}"]

    tx_a: list[BankTransaction] = []
    # Suspicious fan-in UPI transfers into A-UPI-101 (MH-ID-001)
    fan_in_amounts = [24500.0, 28000.0, 21500.0, 26000.0, 22000.0, 20000.0]
    for idx, amt in enumerate(fan_in_amounts):
        payer = f"A-ACC-{201 + idx}"
        tx_a.append(
            BankTransaction(
                tx_id=f"TX-A-UPI-90{idx + 1}",
                bank_id="BANK_A",
                channel="UPI",
                direction="INCOMING",
                source_account=payer,
                destination_account="A-UPI-101",
                amount_inr=round(amt + rng.uniform(-150, 150), 2),
                timestamp=_ts(base_time, 10 + idx * 3),
                channel_ref=f"upi://pay/{upi_a}" if upi_a else f"upi://pay/vpa{idx + 1}@banka",
                local_flag="RAPID_FAN_IN" if idx >= 3 else None,
            )
        )

    # Rapid outgoing UPI split from A-UPI-101 to A-UPI-102 (MH-ID-002) and local relay
    tx_a.append(
        BankTransaction(
            tx_id="TX-A-UPI-910",
            bank_id="BANK_A",
            channel="UPI",
            direction="OUTGOING",
            source_account="A-UPI-101",
            destination_account="A-UPI-102",
            amount_inr=48500.0,
            timestamp=_ts(base_time, 31),
            channel_ref="upi://pay/relay102@banka",
            local_flag="PASS_THROUGH_BURST",
        )
    )
    tx_a.append(
        BankTransaction(
            tx_id="TX-A-UPI-911",
            bank_id="BANK_A",
            channel="UPI",
            direction="OUTGOING",
            source_account="A-UPI-101",
            destination_account="A-ACC-211",
            amount_inr=39000.0,
            timestamp=_ts(base_time, 34),
            channel_ref="upi://pay/relay211@banka",
            local_flag="PASS_THROUGH_BURST",
        )
    )
    tx_a.append(
        BankTransaction(
            tx_id="TX-A-UPI-912",
            bank_id="BANK_A",
            channel="UPI",
            direction="OUTGOING",
            source_account="A-UPI-102",
            destination_account="A-UPI-101",
            amount_inr=19500.0,
            timestamp=_ts(base_time, 38),
            channel_ref="upi://pay/cycle101@banka",
            local_flag="REPEATED_LINKED_TRANSFER",
        )
    )

    # Normal retail UPI baseline traffic in Bank A
    for idx in range(36):
        s_idx = (idx % 10) + 1
        d_idx = ((idx + 3) % 10) + 1
        tx_a.append(
            BankTransaction(
                tx_id=f"TX-A-UPI-{100 + idx:03d}",
                bank_id="BANK_A",
                channel="UPI",
                direction="INCOMING" if idx % 2 == 0 else "OUTGOING",
                source_account=f"A-ACC-{200 + s_idx}",
                destination_account=f"A-ACC-{200 + d_idx}",
                amount_inr=round(rng.uniform(220.0, 4800.0), 2),
                timestamp=_ts(base_time, -360 + idx * 17),
                channel_ref=f"upi://retail/{1000 + idx}",
            )
        )

    # ------------------------------------------------------------------
    # BANK B — ATM & Cash Operations Bank
    # ------------------------------------------------------------------
    bank_b_pans: dict[str, list[str]] = {
        SHARED_SYNTHETIC_PANS[0]: ["B-SAV-201"],
        SHARED_SYNTHETIC_PANS[1]: ["B-SAV-202"],
        SHARED_SYNTHETIC_PANS[2]: ["B-SAV-203"],
    }
    for i in range(1, 13):
        bank_b_pans[f"SYNTHPAN_B_{i:03d}"] = [f"B-ACC-{400 + i}"]

    tx_b: list[BankTransaction] = []
    # Rapid ATM withdrawals by B-SAV-201 (MH-ID-001) shortly after Bank A UPI burst
    atm_amounts = [25000.0, 25000.0, 20000.0, 20000.0]
    for idx, amt in enumerate(atm_amounts):
        tx_b.append(
            BankTransaction(
                tx_id=f"TX-B-ATM-90{idx + 1}",
                bank_id="BANK_B",
                channel="ATM",
                direction="WITHDRAWAL",
                source_account="B-SAV-201",
                destination_account=f"ATM-TERM-MUM-{14 + (idx % 2)}",
                amount_inr=amt,
                timestamp=_ts(base_time, 48 + idx * 5),
                channel_ref=f"ATM-MUM-0{idx + 1}|upi:{upi_b}" if upi_b else f"ATM-MUM-0{idx + 1}",
                local_flag="RAPID_ATM_SPLITTING",
            )
        )

    # Structured cash deposits into B-SAV-202 (MH-ID-002) and B-SAV-203 (MH-ID-003)
    cash_deposits = [
        ("B-SAV-202", 38500.0, 72, "CDM-MUM-07"),
        ("B-SAV-202", 36500.0, 79, "CDM-MUM-07"),
        ("B-SAV-203", 41000.0, 86, "CDM-MUM-09"),
    ]
    for idx, (acct, amt, mins, term) in enumerate(cash_deposits):
        tx_b.append(
            BankTransaction(
                tx_id=f"TX-B-CASH-90{idx + 1}",
                bank_id="BANK_B",
                channel="CASH_DEPOSIT",
                direction="DEPOSIT",
                source_account=term,
                destination_account=acct,
                amount_inr=amt,
                timestamp=_ts(base_time, mins),
                channel_ref=term,
                local_flag="STRUCTURED_SUB_THRESHOLD_CASH",
            )
        )

    # Normal ATM and branch cash traffic in Bank B
    for idx in range(34):
        acct = f"B-ACC-{401 + (idx % 11)}"
        is_atm = idx % 3 != 0
        tx_b.append(
            BankTransaction(
                tx_id=f"TX-B-{'ATM' if is_atm else 'CSH'}-{100 + idx:03d}",
                bank_id="BANK_B",
                channel="ATM" if is_atm else "CASH_DEPOSIT",
                direction="WITHDRAWAL" if is_atm else "DEPOSIT",
                source_account=acct if is_atm else f"CDM-BR-{1 + (idx % 4)}",
                destination_account=f"ATM-BR-{1 + (idx % 5)}" if is_atm else acct,
                amount_inr=round(rng.uniform(1000.0, 12000.0), 2),
                timestamp=_ts(base_time, -420 + idx * 19),
                channel_ref=f"TERM-{200 + idx}",
            )
        )

    # ------------------------------------------------------------------
    # BANK C — IMPS, NEFT & Digital Wallet Bank
    # ------------------------------------------------------------------
    bank_c_pans: dict[str, list[str]] = {
        SHARED_SYNTHETIC_PANS[0]: ["C-IMP-301"],
        SHARED_SYNTHETIC_PANS[1]: ["C-IMP-302"],
        SHARED_SYNTHETIC_PANS[2]: ["C-WAL-303"],
    }
    for i in range(1, 13):
        bank_c_pans[f"SYNTHPAN_C_{i:03d}"] = [f"C-ACC-{600 + i}"]

    tx_c: list[BankTransaction] = []
    # Rapid IMPS transfers from Bank B cash-funded entities into Bank C accounts and wallets
    imps_chain = [
        ("TX-C-IMPS-901", "C-IMP-302", "C-IMP-301", 37000.0, 96, "RAPID_IMPS_LAYERING"),
        ("TX-C-IMPS-902", "C-IMP-302", "C-WAL-303", 35500.0, 101, "RAPID_IMPS_LAYERING"),
        ("TX-C-IMPS-903", "C-IMP-301", "C-WAL-303", 36000.0, 106, "REPEATED_LINKED_TRANSFER"),
    ]
    for tx_id, src, dst, amt, mins, flag in imps_chain:
        tx_c.append(
            BankTransaction(
                tx_id=tx_id,
                bank_id="BANK_C",
                channel="IMPS",
                direction="OUTGOING",
                source_account=src,
                destination_account=dst,
                amount_inr=amt,
                timestamp=_ts(base_time, mins),
                counterparty_bank="BANK_B" if tx_id.endswith("901") else None,
                channel_ref=f"IMPS-RRN-{tx_id[-3:]}|upi:{upi_c}" if upi_c else f"IMPS-RRN-{tx_id[-3:]}",
                local_flag=flag,
            )
        )

    # Digital wallet loads and onward exits from C-WAL-303 (MH-ID-003)
    wallet_chain = [
        ("TX-C-WAL-911", "C-WAL-303", "WAL-EXT-881", 34500.0, 112, "WALLET_CASH_OUT_LAYER"),
        ("TX-C-WAL-912", "C-WAL-303", "WAL-EXT-882", 34000.0, 117, "WALLET_CASH_OUT_LAYER"),
        ("TX-C-WAL-913", "C-IMP-301", "C-WAL-303", 18500.0, 121, "REPEATED_LINKED_TRANSFER"),
    ]
    for tx_id, src, dst, amt, mins, flag in wallet_chain:
        tx_c.append(
            BankTransaction(
                tx_id=tx_id,
                bank_id="BANK_C",
                channel="WALLET",
                direction="OUTGOING",
                source_account=src,
                destination_account=dst,
                amount_inr=amt,
                timestamp=_ts(base_time, mins),
                channel_ref=f"WAL-ID-{tx_id[-3:]}",
                local_flag=flag,
            )
        )

    # Normal IMPS, WALLET and NEFT traffic in Bank C
    for idx in range(36):
        ch = "NEFT" if idx % 6 == 0 else ("IMPS" if idx % 2 == 0 else "WALLET")
        s_idx = (idx % 11) + 1
        d_idx = ((idx + 4) % 11) + 1
        tx_c.append(
            BankTransaction(
                tx_id=f"TX-C-{ch[:3]}-{100 + idx:03d}",
                bank_id="BANK_C",
                channel=ch,
                direction="INCOMING" if idx % 2 == 0 else "OUTGOING",
                source_account=f"C-ACC-{600 + s_idx}",
                destination_account=f"C-ACC-{600 + d_idx}",
                amount_inr=round(rng.uniform(450.0, 14500.0), 2),
                timestamp=_ts(base_time, -390 + idx * 18),
                channel_ref=f"{ch}-REF-{500 + idx}",
            )
        )

    # Optional interactive custom transaction chain selected via CLI / API (e.g. A -> B -> C -> D)
    if custom_hops:
        bank_pans = {"BANK_A": bank_a_pans, "BANK_B": bank_b_pans, "BANK_C": bank_c_pans}
        bank_txs = {"BANK_A": tx_a, "BANK_B": tx_b, "BANK_C": tx_c}
        for idx, hop in enumerate(custom_hops, start=1):
            src_bank, src_acct, src_pan = _resolve_node(str(hop["from_node"]))
            dst_bank, dst_acct, dst_pan = _resolve_node(str(hop["to_node"]))
            channel = str(hop["channel"]).strip().upper()
            if channel == "CASH":
                channel = "CASH_DEPOSIT"
            amt = float(hop.get("amount_inr", 25000.0))

            if src_pan and src_acct not in bank_pans[src_bank].get(src_pan, []):
                bank_pans[src_bank].setdefault(src_pan, []).append(src_acct)
            if dst_pan and dst_acct not in bank_pans[dst_bank].get(dst_pan, []):
                bank_pans[dst_bank].setdefault(dst_pan, []).append(dst_acct)

            direction = "WITHDRAWAL" if channel == "ATM" else ("DEPOSIT" if channel == "CASH_DEPOSIT" else "OUTGOING")
            bank_txs[src_bank].append(
                BankTransaction(
                    tx_id=f"TX-CLI-{idx:03d}",
                    bank_id=src_bank,
                    channel=channel,
                    direction=direction,
                    source_account=src_acct,
                    destination_account=dst_acct,
                    amount_inr=round(amt, 2),
                    timestamp=_ts(base_time, 130 + idx * 4),
                    counterparty_bank=dst_bank if dst_bank != src_bank else None,
                    channel_ref=f"CLI-{channel}-{idx:03d}",
                    local_flag="CLI_CUSTOM_CHAIN",
                )
            )

    return {
        "BANK_A": BankEnclave("BANK_A", "Bank A", ["UPI"], bank_a_pans, tx_a),
        "BANK_B": BankEnclave("BANK_B", "Bank B", ["ATM", "CASH_DEPOSIT"], bank_b_pans, tx_b),
        "BANK_C": BankEnclave("BANK_C", "Bank C", ["IMPS", "WALLET", "NEFT"], bank_c_pans, tx_c),
    }
