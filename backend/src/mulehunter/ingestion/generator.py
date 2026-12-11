"""Seeded synthetic transaction generator.

Exact port of web/shared/generator.ts (same mulberry32 PRNG and call order), so seed 42 yields the same dataset and SHA-256 as the browser.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

from ..config import CHANNELS

M = 0xFFFFFFFF
HOUR = 3_600_000
DAY = 24 * HOUR
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
START = int((datetime(2026, 3, 1, tzinfo=timezone.utc) - EPOCH).total_seconds() * 1000)
HOUR_W = [1, .6, .4, .3, .3, .5, 1, 2, 3.5, 4.5, 5, 5, 4.5, 4.5, 5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1.2]
DOW_W = [.7, 1.05, 1.1, 1.1, 1.1, 1.0, .65]  # Sunday..Saturday (JS getUTCDay order)


class Mulberry32:
    def __init__(self, seed: int):
        self.s = seed & M

    def __call__(self) -> float:
        self.s = (self.s + 0x6D2B79F5) & M
        t = self.s
        t = ((t ^ (t >> 15)) * (t | 1)) & M
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & M)) & M
        return ((t ^ (t >> 14)) & M) / 4294967296


def acc_id(i: int) -> str:
    return f"ACC{i:05d}"


def _cdf(w: list[float]) -> list[float]:
    tot = 0.0
    for x in w:
        tot += x
    c, out = 0.0, []
    for x in w:
        c += x / tot
        out.append(c)
    return out


def _pick(c: list[float], u: float) -> int:
    i, n = 0, len(c) - 1
    while i < n and u > c[i]:
        i += 1
    return i


def iso_ms(ms: float) -> str:
    """JS `new Date(ms).toISOString().replace('.000Z','Z')` (fractional ms are truncated)."""
    i = math.floor(ms)
    dt = EPOCH + timedelta(milliseconds=i)
    return (dt.strftime("%Y-%m-%dT%H:%M:%S") + f".{i % 1000:03d}Z").replace(".000Z", "Z")


def js_round2(x: float) -> float:
    return math.floor(x * 100 + 0.5) / 100  # JS Math.round rounds half up


def js_num(x: float) -> str:
    s = repr(float(x))
    return s[:-2] if s.endswith(".0") else s


class GenResult:
    def __init__(self, rows: list[list], account_count: int, mule_accounts: int, scenarios: dict[str, int]):
        self.rows, self.account_count, self.mule_accounts, self.scenarios = rows, account_count, mule_accounts, scenarios


# row layout: [transaction_id, source, destination, amount, currency, timestamp, channel, scenario_label]
def generate_dataset(seed: int = 42, accounts: int = 5000, days: int = 30, normal_tx: int | None = None, difficulty: str = "standard") -> GenResult:
    """difficulty="standard" is byte-identical to the browser generator. "hard" (backend only) makes rings harder: benign-like amounts, slower hops,
    partial pass-through and normal background activity on mule accounts. It draws extra random numbers only in hard mode."""
    hard = difficulty == "hard"
    N, days = max(200, accounts), max(2, days)
    n_normal = normal_tx if normal_tx is not None else round(N * 9)
    rnd = Mulberry32(seed)
    dow = [(((EPOCH + timedelta(milliseconds=START + d * DAY)).weekday() + 1) % 7) for d in range(days)]
    hour_cdf = _cdf(HOUR_W)

    def gauss() -> float:
        a = rnd()
        b = rnd()
        return math.sqrt(-2 * math.log(a + 1e-12)) * math.cos(2 * math.pi * b)

    def logn(mu: float, sd: float) -> float:
        return math.exp(mu + sd * gauss())

    rows: list[list] = []
    scen: dict[str, int] = {}
    counter = [0]

    def currency_for() -> str:
        return "USD" if rnd() < 0.62 else ("INR" if rnd() < 0.85 else "EUR")

    def ch_for() -> str:
        return CHANNELS[math.floor(rnd() * 5)]

    def add(s: int, d: int, amt: float, ms: float, ch: str, label: str | None = None, cur: str = "USD") -> None:
        counter[0] += 1
        rows.append([f"TX{counter[0]:07d}", acc_id(s), acc_id(d), js_round2(amt), cur, iso_ms(ms), ch, label if label is not None else "normal"])
        if label is not None:
            scen[label] = scen.get(label, 0) + 1

    def random_time() -> float:
        while True:
            day = math.floor(rnd() * days)
            if rnd() > DOW_W[dow[day]] / 1.1:
                continue
            return START + day * DAY + _pick(hour_cdf, rnd()) * HOUR + math.floor(rnd() * HOUR)

    mule_target = round(N * 0.035)
    benign_start, mule_start = N - mule_target - 60, N - mule_target
    mule_ptr = [mule_start]

    def take_mule() -> int:
        if mule_ptr[0] < N:
            mule_ptr[0] += 1
            return mule_ptr[0] - 1
        return math.floor(rnd() * mule_start)

    def ml(mu: float, sd: float) -> float:          # mule amounts: benign-like in hard mode
        return logn(4.6, 1.1) if hard else logn(mu, sd)

    def slow() -> float:                              # time stretch factor per ring
        return 1 + rnd() * 8 if hard else 1.0

    def keep() -> float:                              # fraction forwarded (pass-through)
        return 0.6 + rnd() * 0.4 if hard else 0.96

    weights = [logn(0, 1) for _ in range(benign_start)]
    wc = _cdf(weights)

    def acc() -> int:
        return _pick(wc, rnd())

    for _ in range(n_normal):
        s = acc()
        d = acc()
        if d == s:
            d = (d + 1) % benign_start
        amt = logn(4.2, 1.1)          # argument evaluation order matches JS: amount, time, channel, currency
        ms = random_time()
        ch = ch_for()
        cur = currency_for()
        add(s, d, amt, ms, ch, None, cur)

    for h in range(max(2, N // 1000)):
        payroll, merchant = benign_start + h, benign_start + 20 + h
        for m in range(math.ceil(days / 14)):
            t0 = START + (m * 14 + 1) * DAY + 9 * HOUR
            for k in range(40):
                d = acc()
                add(payroll, d, logn(7.6, 0.25), t0 + k * 20_000, "wire", "benign_payroll")
        for day in range(days):
            base = START + day * DAY + 10 * HOUR
            tot = 0.0
            for _ in range(15):
                a = logn(3.4, .8)
                tot += a
                s = acc()
                add(s, merchant, a, base + math.floor(rnd() * 8 * HOUR), ch_for(), "benign_merchant")
            d = acc()
            add(merchant, d, tot * 0.97, base + 30 * HOUR, "wire", "benign_merchant")
        for _ in range(6):
            g = [acc(), acc(), acc(), acc()]
            t0 = random_time()
            for k in range(1, 4):
                add(g[k], g[0], logn(3, .4), t0 + k * 600_000, "upi_instant", "benign_split")

    kinds = ("fan_in_fan_out", "layering_chain", "smurf_split", "cyclic_wash")
    ring = 0
    while mule_ptr[0] < N - 4:
        kind = kinds[ring % 4]
        ring += 1
        r1 = rnd()
        r2 = rnd()
        t0 = START + (math.floor(r1 * (days - 1)) + 1) * DAY + math.floor(r2 * 12) * HOUR
        if kind == "fan_in_fan_out":
            agg = take_mule()
            f = [take_mule() for _ in range(3 + math.floor(rnd() * 3))]
            k = [take_mule() for _ in range(3)]
            tot = 0.0
            sl, kp = slow(), keep()
            for i, x in enumerate(f):
                a = ml(6.4, .7)
                tot += a
                add(x, agg, a, t0 + i * 90_000 * sl, "upi_instant", kind)
            for i, x in enumerate(k):
                add(agg, x, (tot * kp) / len(k), t0 + (6 * 60_000 + i * 70_000) * sl, "api_transfer", kind)
        elif kind == "layering_chain":
            chain = [take_mule() for _ in range(4 + math.floor(rnd() * 3))]
            a, t, sl = ml(7.0, .7), float(t0), slow()
            for i in range(len(chain) - 1):
                add(chain[i], chain[i + 1], a, t, "wire", kind)
                a *= (0.97 - rnd() * 0.02) if not hard else keep()
                t += (2 + rnd() * 6) * 60_000 * sl
        elif kind == "smurf_split":
            src = take_mule()
            mid = [take_mule() for _ in range(4)]
            dst = take_mule()
            total = ml(7.6, .6)
            sl, kp = slow(), keep() if hard else 0.98
            for i, m in enumerate(mid):
                add(src, m, total / 4, t0 + i * 120_000 * sl, "mobile", kind)
                add(m, dst, (total / 4) * kp, t0 + (25 * 60_000 + i * 90_000) * sl, "web", kind)
        else:
            cyc = [take_mule() for _ in range(3 + math.floor(rnd() * 2))]
            a, sl = ml(6.9, .6), slow()
            for r in range(2):
                for i in range(len(cyc)):
                    add(cyc[i], cyc[(i + 1) % len(cyc)], a, t0 + (r * len(cyc) + i) * 12 * 60_000 * sl, "web", kind)
                    a *= 0.985 if not hard else keep()

    if hard:   # mules also behave like ordinary customers: background transfers with benign accounts (labelled normal)
        for m in range(mule_start, mule_ptr[0]):
            for _ in range(2 + math.floor(rnd() * 4)):
                o = acc()
                amt = logn(4.2, 1.1)
                ms = random_time()
                add(m, o, amt, ms, ch_for(), None, currency_for()) if rnd() < 0.5 else add(o, m, amt, ms, ch_for(), None, currency_for())
    rows.sort(key=lambda r: r[5])  # stable, by ISO timestamp string — same as the TS comparator
    for i, r in enumerate(rows):
        r[0] = f"TX{i + 1:07d}"
    return GenResult(rows, N, mule_ptr[0] - mule_start, scen)


CSV_HEADER = ["transaction_id", "source_account", "destination_account", "amount", "currency", "timestamp", "channel", "scenario_label"]


def to_csv(rows: list[list], with_labels: bool = True) -> str:
    head = CSV_HEADER if with_labels else CSV_HEADER[:-1]
    out = [",".join(head)]
    for r in rows:
        cells = [r[0], r[1], r[2], js_num(r[3]), r[4], r[5], r[6]] + ([r[7] or ""] if with_labels else [])
        out.append(",".join(cells))
    return "\n".join(out) + "\n"
