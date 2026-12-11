"""30 leakage-free account features at evaluation time t. Port of web/shared/features.ts.

Every statistic for an account uses only transactions with timestamp <= t_eval.
"""
from __future__ import annotations

import math
from bisect import bisect_right
from dataclasses import dataclass

import numpy as np

from ..ingestion.generator import Mulberry32
from .index import GraphIndex

FEATURE_NAMES = [
    "in_cnt_1h", "in_cnt_6h", "in_cnt_24h", "in_cnt_7d", "out_cnt_1h", "out_cnt_6h", "out_cnt_24h", "out_cnt_7d",
    "burst_ratio", "pass_through", "net_retention", "in_sum_usd", "out_sum_usd", "median_hold_s", "min_hold_s",
    "in_degree", "out_degree", "unique_in", "unique_out", "pagerank", "betweenness_approx", "fan_symmetry",
    "two_hop_chains", "three_cycles_24h", "nbr_mean_out_vel", "nbr_max_pass_through",
    "amount_mean_log", "amount_cv", "night_ratio", "channel_entropy",
]
F = {n: i for i, n in enumerate(FEATURE_NAMES)}
NF = len(FEATURE_NAMES)
EPS, H, CHAIN_MS, CYCLE_MS = 1e-6, 3_600_000, 1_800_000, 24 * 3_600_000


@dataclass
class FeatureTable:
    ids: list[str]
    data: np.ndarray            # (n, NF) float64
    t_eval: int
    labels: list[str | None]


def compute_features(ix: GraphIndex, t_eval: int, seed: int = 42) -> FeatureTable:
    ids = list(ix.by_acc.keys())
    n = len(ids)
    idx = {a: i for i, a in enumerate(ids)}
    data = np.zeros((n, NF))
    nbrs: list[list[str]] = [[] for _ in range(n)]
    out_adj: list[list[int]] = [[] for _ in range(n)]
    out_adj_set: list[set[int]] = [set() for _ in range(n)]
    pr_w: list[list[tuple[int, float]]] = [[] for _ in range(n)]
    wins = [H, 6 * H, 24 * H, 168 * H]

    for i, a in enumerate(ids):
        lst = ix.by_acc[a]
        es = lst[: bisect_right([ix.ms[e] for e in lst], t_eval)]
        in_t, in_u, out_t, out_u = [], [], [], []
        in_from, out_to = [], []
        ui: dict[str, None] = {}
        uo: dict[str, None] = {}
        amts, ch, night = [], {}, 0
        for e in es:
            u, t = ix.usd[e], ix.ms[e]
            amts.append(u)
            ch[ix.ch[e]] = ch.get(ix.ch[e], 0) + 1
            if (t // H) % 24 < 6:
                night += 1
            if ix.dst[e] == a:
                in_t.append(t); in_u.append(u); in_from.append(ix.src[e]); ui[ix.src[e]] = None
            if ix.src[e] == a:
                out_t.append(t); out_u.append(u); out_to.append(ix.dst[e]); uo[ix.dst[e]] = None
                j = idx[ix.dst[e]]
                pr_w[i].append((j, u))
                if j not in out_adj_set[i]:
                    out_adj_set[i].add(j); out_adj[i].append(j)

        def cnt(ts: list[int], w: int) -> int:
            c, k = 0, len(ts) - 1
            while k >= 0 and ts[k] > t_eval - w:
                c += 1; k -= 1
            return c

        row = data[i]
        for k, w in enumerate(wins):
            row[F["in_cnt_1h"] + k] = cnt(in_t, w)
            row[F["out_cnt_1h"] + k] = cnt(out_t, w)
        c1 = row[F["in_cnt_1h"]] + row[F["out_cnt_1h"]]
        c24 = row[F["in_cnt_24h"]] + row[F["out_cnt_24h"]]
        row[F["burst_ratio"]] = c1 / (c24 / 24 + 1e-3)
        in_s, out_s = sum(in_u), sum(out_u)
        row[F["pass_through"]] = min(10, out_s / (in_s + EPS)) if in_t else -1
        row[F["net_retention"]] = max(-10, min(1, (in_s - out_s) / (in_s + EPS))) if in_t else 0
        row[F["in_sum_usd"]], row[F["out_sum_usd"]] = in_s, out_s
        holds, p = [], -1
        for to in out_t:
            while p + 1 < len(in_t) and in_t[p + 1] <= to:
                p += 1
            if p >= 0:
                holds.append((to - in_t[p]) / 1000)
        holds.sort()
        row[F["median_hold_s"]] = holds[len(holds) >> 1] if holds else -1
        row[F["min_hold_s"]] = holds[0] if holds else -1
        row[F["in_degree"]], row[F["out_degree"]] = len(in_t), len(out_t)
        row[F["unique_in"]], row[F["unique_out"]] = len(ui), len(uo)
        row[F["fan_symmetry"]] = (2 * len(ui) * len(uo)) / (len(ui) + len(uo) + EPS)
        chains = 0
        for x in range(len(in_t)):
            for y in range(len(out_t)):
                dt = out_t[y] - in_t[x]
                if 0 < dt <= CHAIN_MS and out_to[y] != in_from[x]:
                    chains += 1
        row[F["two_hop_chains"]] = chains
        m = sum(amts) / len(amts) if amts else 0.0
        sd = math.sqrt(sum((x - m) ** 2 for x in amts) / len(amts)) if len(amts) > 1 else 0.0
        row[F["amount_mean_log"]] = math.log1p(m)
        row[F["amount_cv"]] = sd / m if m else 0
        row[F["night_ratio"]] = night / len(es) if es else 0
        ent = 0.0
        for c in ch.values():
            q = c / len(es)
            ent -= q * math.log2(q)
        row[F["channel_entropy"]] = ent
        nbrs[i] = list({**ui, **uo}.keys())[:50]

    def out_edges(a: str, after: float, until: float) -> list[int]:
        r: list[int] = []
        l = ix.by_acc[a]
        for k in range(len(l) - 1, -1, -1):
            if len(r) >= 40:
                break
            e = l[k]; t = ix.ms[e]
            if t > until:
                continue
            if t <= after:
                break
            if ix.src[e] == a:
                r.append(e)
        return r

    for i, a in enumerate(ids):
        if data[i, F["out_degree"]] == 0 or data[i, F["in_degree"]] == 0:
            continue
        cyc = 0
        for e1 in out_edges(a, -math.inf, t_eval)[:12]:
            t1, b = ix.ms[e1], ix.dst[e1]
            if b == a:
                continue
            for e2 in out_edges(b, t1, min(t_eval, t1 + CYCLE_MS))[:12]:
                t2, c = ix.ms[e2], ix.dst[e2]
                if c == a or c == b:
                    continue
                for e3 in out_edges(c, t2, min(t_eval, t1 + CYCLE_MS)):
                    if ix.dst[e3] == a:
                        cyc += 1
                        break
        data[i, F["three_cycles_24h"]] = cyc

    # weighted PageRank (alpha 0.85)
    pr = np.full(n, 1 / n)
    wout = [sum(w for _, w in l) for l in pr_w]
    for _ in range(25):
        nx = np.full(n, 0.15 / n)
        dang = 0.0
        for i in range(n):
            if not wout[i]:
                dang += pr[i]
                continue
            for to, w in pr_w[i]:
                nx[to] += 0.85 * pr[i] * (w / wout[i])
        nx += (0.85 * dang) / n
        pr = nx
    data[:, F["pagerank"]] = pr * n

    # approximate betweenness (Brandes, k=256 seeded pivots)
    bc = np.zeros(n)
    rnd = Mulberry32(seed)
    K = min(256, n)
    pivots: dict[int, None] = {}
    while len(pivots) < K:
        pivots[math.floor(rnd() * n)] = None
    for src in pivots:
        dist = [-1] * n; sigma = [0.0] * n; delta = [0.0] * n
        order = [src]; pred: dict[int, list[int]] = {}
        dist[src] = 0; sigma[src] = 1.0
        h = 0
        while h < len(order):
            v = order[h]; h += 1
            for w in out_adj[v]:
                if dist[w] < 0:
                    dist[w] = dist[v] + 1; order.append(w)
                if dist[w] == dist[v] + 1:
                    sigma[w] += sigma[v]; pred.setdefault(w, []).append(v)
        for h in range(len(order) - 1, 0, -1):
            w = order[h]
            for v in pred.get(w, []):
                delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w])
            bc[w] += delta[w]
    data[:, F["betweenness_approx"]] = bc * n / K

    for i in range(n):
        s, mx, c = 0.0, 0.0, 0
        for b in nbrs[i]:
            j = idx[b]
            s += data[j, F["out_cnt_24h"]]; mx = max(mx, data[j, F["pass_through"]]); c += 1
        data[i, F["nbr_mean_out_vel"]] = s / c if c else 0
        data[i, F["nbr_max_pass_through"]] = mx
    return FeatureTable(ids, data, t_eval, [ix.gt.get(a) for a in ids])
