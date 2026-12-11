"""Chronological transaction index. Port of web/shared/graphQuery.ts (buildIndex, egoNetwork, accountStatsAt)."""
from __future__ import annotations

from dataclasses import dataclass, field

import pandas as pd

from ..config import FX_TO_USD

EPOCH = pd.Timestamp("1970-01-01", tz="UTC")


@dataclass
class GraphIndex:
    src: list[str]
    dst: list[str]
    usd: list[float]
    amt: list[float]
    cur: list[str]
    ch: list[str]
    tid: list[str]
    ms: list[int]
    by_acc: dict[str, list[int]]          # insertion order == first appearance (matches JS Map)
    gt: dict[str, str]
    gt_first: dict[str, int]
    has_labels: bool
    t0: int
    t1: int
    labels: list[str | None] = field(default_factory=list)

    @property
    def n_rows(self) -> int:
        return len(self.ms)


def build_index(df: pd.DataFrame) -> GraphIndex:
    ts = pd.to_datetime(df["timestamp"], utc=True, format="ISO8601")
    ms = ((ts - EPOCH) // pd.Timedelta(milliseconds=1)).astype("int64").tolist()
    src, dst = df["source_account"].tolist(), df["destination_account"].tolist()
    cur = df["currency"].tolist()
    amt = df["amount"].astype(float).tolist()
    usd = [a * FX_TO_USD.get(c, 1.0) for a, c in zip(amt, cur)]
    has_labels = "scenario_label" in df.columns
    lab = df["scenario_label"].tolist() if has_labels else [None] * len(df)
    by_acc: dict[str, list[int]] = {}
    gt: dict[str, str] = {}
    gt_first: dict[str, int] = {}
    for i in range(len(df)):
        for a in (src[i], dst[i]):
            by_acc.setdefault(a, []).append(i)
        l = lab[i]
        if l and l != "normal":
            for a in (src[i], dst[i]):
                gt.setdefault(a, l)
                if not l.startswith("benign"):
                    gt_first.setdefault(a, ms[i])
    return GraphIndex(src, dst, usd, amt, cur, df["channel"].tolist(), df["transaction_id"].tolist(), ms, by_acc, gt, gt_first,
                      has_labels, ms[0] if ms else 0, ms[-1] if ms else 0, lab)


def ego_network(ix: GraphIndex, root: str, hops: int = 2, max_nodes: int = 90, per_node: int = 14) -> dict:
    empty = {"nodes": [], "edges": [], "truncated": False, "totalAccounts": len(ix.by_acc), "totalEdges": ix.n_rows}
    if root not in ix.by_acc:
        return empty
    seen = {root: None}
    frontier, truncated = [root], False
    for _ in range(hops):
        if not frontier:
            break
        nxt: list[str] = []
        for a in frontier:
            cnt: dict[str, int] = {}
            for e in ix.by_acc[a]:
                o = ix.dst[e] if ix.src[e] == a else ix.src[e]
                if o != a:
                    cnt[o] = cnt.get(o, 0) + 1
            ranked = sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))
            if len(ranked) > per_node:
                truncated = True
            for o, _c in ranked[:per_node]:
                if len(seen) >= max_nodes:
                    truncated = True
                    break
                if o not in seen:
                    seen[o] = None
                    nxt.append(o)
        frontier = nxt
    edge_set = sorted({e for a in seen for e in ix.by_acc[a]})
    nid: dict[str, int] = {}
    nodes: list[dict] = []

    def node(a: str) -> int:
        if a not in nid:
            nid[a] = len(nodes)
            n = {"id": a, "deg": len(ix.by_acc.get(a, []))}
            if a in ix.gt:
                n["gt"] = ix.gt[a]
            nodes.append(n)
        return nid[a]

    edges = []
    for e in edge_set:
        if ix.src[e] in seen and ix.dst[e] in seen:
            edges.append({"id": ix.tid[e], "s": node(ix.src[e]), "d": node(ix.dst[e]), "usd": ix.usd[e], "amt": ix.amt[e], "cur": ix.cur[e], "t": ix.ms[e], "ch": ix.ch[e]})
    return {"nodes": nodes, "edges": edges, "truncated": truncated, "totalAccounts": len(ix.by_acc), "totalEdges": ix.n_rows}
