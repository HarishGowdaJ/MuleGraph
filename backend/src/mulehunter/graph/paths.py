"""Time-respecting fund-flow path reconstruction (port of web/shared/paths.ts). Not shortest-path: onward hops must be chronological."""
from __future__ import annotations

from .index import GraphIndex

OPTS = dict(max_elapsed_ms=2 * 3_600_000, max_hops=3, plausibility=1.15, max_paths=6)


def find_paths(ix: GraphIndex, target: str, t_eval: int, o: dict | None = None) -> list[dict]:
    o = o or OPTS

    def hop(e: int) -> dict:
        return {"tx": ix.tid[e], "from": ix.src[e], "to": ix.dst[e], "amount": ix.amt[e], "currency": ix.cur[e], "usd": ix.usd[e], "t": ix.ms[e]}

    def out_of(a: str, frm: int, until: float) -> list[int]:
        r = []
        for e in ix.by_acc.get(a, []):
            t = ix.ms[e]
            if t < frm:
                continue
            if t > until:
                break
            if ix.src[e] == a:
                r.append(e)
        return r

    found: list[dict] = []
    seen: set[str] = set()
    budget = [20000]
    inbound = [e for e in ix.by_acc.get(target, []) if ix.dst[e] == target and ix.ms[e] <= t_eval][-60:]

    def dfs(hops: list[dict], visited: set[str], t0: int) -> None:
        budget[0] -= 1
        if budget[0] < 0:
            return
        last = hops[-1]
        if len(hops) >= 2:
            key = ">".join(h["tx"] for h in hops)
            if key not in seen:
                seen.add(key)
                hold = sum((h["t"] - hops[i]["t"]) / 1000 for i, h in enumerate(hops[1:]))
                fc = min(1.2, last["usd"] / (hops[0]["usd"] or 1))
                found.append({"hops": hops, "accounts": [hops[0]["from"]] + [h["to"] for h in hops], "elapsedS": (last["t"] - t0) / 1000,
                              "flowConservation": fc, "holdS": hold, "rank": 0.6 * min(1, fc) + 0.4 / (1 + hold / 600)})
        if len(hops) >= o["max_hops"]:
            return
        for e in out_of(last["to"], last["t"], min(t_eval, t0 + o["max_elapsed_ms"])):
            h = hop(e)
            if h["to"] in visited or h["usd"] > last["usd"] * o["plausibility"]:
                continue
            dfs(hops + [h], visited | {h["to"]}, t0)

    for e in inbound:
        h = hop(e)
        dfs([h], {h["from"], h["to"]}, h["t"])
    return sorted(found, key=lambda p: -p["rank"])[: o["max_paths"]]


def timeline_of(ix: GraphIndex, account: str, t_eval: int, limit: int = 120) -> list[dict]:
    out = []
    for e in ix.by_acc.get(account, []):
        if ix.ms[e] > t_eval:
            break
        is_in = ix.dst[e] == account
        out.append({"id": ix.tid[e], "counterparty": ix.src[e] if is_in else ix.dst[e], "dir": "in" if is_in else "out", "usd": ix.usd[e], "amount": ix.amt[e], "currency": ix.cur[e], "t": ix.ms[e], "ch": ix.ch[e]})
    return out[-limit:]
