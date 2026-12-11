"""CSV validation, quality report and dataset stats. Port of web/shared/validator.ts."""
from __future__ import annotations

import csv
import io
import math
import re
from datetime import datetime, timezone

from ..config import CHANNELS, FX_TO_USD

REQUIRED = ["transaction_id", "source_account", "destination_account", "amount", "currency", "timestamp", "channel"]
ACC_RE = re.compile(r"^ACC\d{5}$")
TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|\+00:00)$")


def _iso(dt: datetime) -> str:
    ms = dt.microsecond // 1000
    return (dt.strftime("%Y-%m-%dT%H:%M:%S") + f".{ms:03d}Z").replace(".000Z", "Z")


def _parse_ts(s: str) -> datetime | None:
    if not TS_RE.match(s):
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError:
        return None


def _amount(s: str) -> float | None:
    try:
        v = float(s)
    except ValueError:
        return None
    return v if math.isfinite(v) and v > 0 else None


def validate_csv(text: str) -> tuple[list[dict], dict, str | None]:
    """Returns (clean rows sorted by timestamp, quality report, fatal error)."""
    rdr = csv.reader(io.StringIO(text.lstrip("﻿"), newline=""))
    rows = [r for r in rdr if len(r) > 1 or (r and r[0] != "")]
    header = [h.strip() for h in (rows.pop(0) if rows else [])]
    empty = {"rows": 0, "validRows": 0, "score": 0, "issues": [], "nullCounts": {}, "uniqueAccounts": 0, "timeRange": None,
             "currencyMix": {}, "totalUsd": 0, "labelColumnPresent": False, "labelsStrippedForInference": True}
    missing = [c for c in REQUIRED if c not in header]
    if missing:
        empty["issues"].append({"check": "required_columns", "severity": "error", "count": len(missing), "examples": missing})
        return [], empty, "Missing required columns: " + ", ".join(missing)
    ix = {h: i for i, h in enumerate(header)}
    bag: dict[str, dict] = {}

    def flag(check: str, sev: str, ex: str) -> None:
        b = bag.setdefault(check, {"sev": sev, "n": 0, "ex": []})
        b["n"] += 1
        if len(b["ex"]) < 4:
            b["ex"].append(ex)

    nulls = {h: 0 for h in header}
    seen: set[str] = set()
    accts: set[str] = set()
    cur: dict[str, int] = {}
    clean: list[dict] = []
    usd, lo, hi = 0.0, "", ""
    for r in rows:
        def g(c: str) -> str:
            i = ix[c]
            return (r[i] if i < len(r) else "").strip()
        for i, h in enumerate(header):
            if (r[i] if i < len(r) else "").strip() == "":
                nulls[h] += 1
        tid, s, d = g("transaction_id"), g("source_account"), g("destination_account")
        cs, ts, ch = g("currency").upper(), g("timestamp"), g("channel").lower()
        ok = True
        if not tid:
            flag("missing_transaction_id", "error", "(blank)"); ok = False
        elif tid in seen:
            flag("duplicate_transaction_id", "error", tid); ok = False
        else:
            seen.add(tid)
        if not ACC_RE.match(s):
            flag("bad_source_account", "error", f"{tid}: {s or '(blank)'}"); ok = False
        if not ACC_RE.match(d):
            flag("bad_destination_account", "error", f"{tid}: {d or '(blank)'}"); ok = False
        if s and s == d:
            flag("self_loop", "warning", f"{tid}: {s}")
        amt = _amount(g("amount"))
        if amt is None:
            flag("invalid_amount", "error", f"{tid}: {g('amount') or '(blank)'}"); ok = False
        if cs not in FX_TO_USD:
            flag("unsupported_currency", "error", f"{tid}: {cs or '(blank)'}"); ok = False
        dt = _parse_ts(ts)
        if dt is None:
            flag("invalid_timestamp_utc", "error", f"{tid}: {ts or '(blank)'}"); ok = False
        if ch not in CHANNELS:
            flag("invalid_channel", "error", f"{tid}: {ch or '(blank)'}"); ok = False
        if not ok:
            continue
        iso = _iso(dt)  # type: ignore[arg-type]
        accts.update((s, d))
        cur[cs] = cur.get(cs, 0) + 1
        usd += amt * FX_TO_USD[cs]  # type: ignore[operator]
        if not lo or iso < lo:
            lo = iso
        if not hi or iso > hi:
            hi = iso
        row = {"transaction_id": tid, "source_account": s, "destination_account": d, "amount": amt, "currency": cs, "timestamp": iso, "channel": ch}
        if "scenario_label" in ix:
            row["scenario_label"] = g("scenario_label")
        clean.append(row)
    clean.sort(key=lambda x: x["timestamp"])
    issues = [{"check": k, "severity": b["sev"], "count": b["n"], "examples": b["ex"]} for k, b in bag.items()]
    has_label = "scenario_label" in ix
    if has_label:
        issues.append({"check": "scenario_label_present", "severity": "info", "count": 1, "examples": ["column retained for evaluation only; stripped before model inference"]})
    quality = {"rows": len(rows), "validRows": len(clean), "score": max(0, math.floor(len(clean) / len(rows) * 1000 + 0.5) / 10) if rows else 0,
               "issues": issues, "nullCounts": nulls, "uniqueAccounts": len(accts), "timeRange": [lo, hi] if lo else None, "currencyMix": cur,
               "totalUsd": math.floor(usd + 0.5), "labelColumnPresent": has_label, "labelsStrippedForInference": True}
    return clean, quality, None


def compute_stats(rows: list[dict], with_scenarios: bool) -> dict:
    day_ms = 86_400_000
    if rows:
        t = [int(datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00")).timestamp() * 1000) for r in rows]
        t0 = t[0]
        days = (t[-1] - t0) // day_ms + 1
    else:
        t, t0, days = [], 0, 0
    daily, hourly = [0] * days, [0] * 24
    channels: dict[str, int] = {}
    deg: dict[str, int] = {}
    amts: list[float] = []
    scen: dict[str, int] = {}
    mule = 0
    for r, ms in zip(rows, t):
        daily[(ms - t0) // day_ms] += 1
        hourly[(ms // 3_600_000) % 24] += 1
        channels[r["channel"]] = channels.get(r["channel"], 0) + 1
        for a in (r["source_account"], r["destination_account"]):
            deg[a] = deg.get(a, 0) + 1
        amts.append(r["amount"] * FX_TO_USD.get(r["currency"], 1))
        lab = r.get("scenario_label")
        if with_scenarios and lab and lab != "normal":
            scen[lab] = scen.get(lab, 0) + 1
            if not lab.startswith("benign"):
                mule += 1
    amts.sort()

    def q(p: float) -> float:
        if not amts:
            return 0
        return math.floor(amts[min(len(amts) - 1, int(len(amts) * p))] * 100 + 0.5) / 100

    top = sorted(deg.items(), key=lambda kv: -kv[1])[:8]  # stable sort keeps first-seen order on ties, like JS
    out = {"daily": daily, "hourly": hourly, "channels": channels, "amountQuantiles": {"p50": q(.5), "p90": q(.9), "p99": q(.99), "max": q(1)},
           "topAccounts": [{"id": a, "degree": d} for a, d in top]}
    if with_scenarios:
        out["scenarios"] = scen
        out["mulePct"] = math.floor(mule / len(rows) * 10000 + 0.5) / 100 if rows else 0
    return out
