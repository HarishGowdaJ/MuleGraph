"""Chronological benchmark (port of web/shared/benchmark.ts) with a real XGBoost E2 added.

Protocol: train at day 18, calibrate at day 23, test at day 30 on rings first seen after day 23 (disjoint from train/validation).
"""
from __future__ import annotations

import math
import time

import numpy as np
import pandas as pd

from ..graph.features import F, FEATURE_NAMES, NF, FeatureTable, compute_features
from ..graph.index import GraphIndex
from ..scoring.e1 import DEFAULT_RULES, score_row

DAY = 86_400_000
HOLD_PT = ["pass_through", "net_retention", "median_hold_s", "min_hold_s"]
STRUCT = ["in_degree", "out_degree", "unique_in", "unique_out", "pagerank", "betweenness_approx", "fan_symmetry", "two_hop_chains", "three_cycles_24h", "nbr_mean_out_vel", "nbr_max_pass_through"]


def metrics(scores: np.ndarray, y: np.ndarray, hub: np.ndarray, thr: float) -> dict:
    n = len(scores)
    ord_ = sorted(range(n), key=lambda i: (-scores[i], i))
    P = int(y.sum())
    tp, ap, curve = 0, 0.0, [[0, 1]]
    step = math.ceil(n / 80)
    for r, i in enumerate(ord_):
        if y[i]:
            tp += 1
            ap += tp / (r + 1)
        if y[i] or r % step == 0:
            curve.append([tp / P if P else 0, tp / (r + 1)])
    rank = pd.Series(scores).rank(method="average").to_numpy()
    Nn = n - P
    roc = (rank[y == 1].sum() - P * (P + 1) / 2) / (P * Nn) if P and Nn else 0.5
    top = ord_[:50]
    tp50 = int(sum(y[i] for i in top))
    bins = [[0.0, 0.0, 0] for _ in range(10)]
    for i in ord_:
        b = min(9, int(math.floor(scores[i] * 10)))
        bins[b][0] += scores[i]; bins[b][1] += y[i]; bins[b][2] += 1
    ece = sum((b[2] / n) * abs(b[0] / b[2] - b[1] / b[2]) for b in bins if b[2])
    flagged = [i for i in ord_ if scores[i] >= thr]
    return {"prAuc": ap / P if P else 0, "rocAuc": float(roc), "p50": tp50 / len(top) if top else 0, "r50": tp50 / P if P else 0, "ece": ece,
            "fpHubs": int(sum(hub[i] for i in flagged)), "flagged": len(flagged), "tp": int(sum(y[i] for i in flagged)), "curve": curve,
            "reliability": [{"conf": b[0] / b[2] if b[2] else 0, "acc": b[1] / b[2] if b[2] else 0, "n": b[2]} for b in bins]}


def _slog(x: np.ndarray) -> np.ndarray:
    return np.sign(x) * np.log1p(np.abs(x))


def _design(ft: FeatureTable, rows: list[int], cols: list[int]) -> np.ndarray:
    return _slog(ft.data[np.ix_(rows, cols)])


def _train_lr(X: np.ndarray, y: np.ndarray, l2=1e-3, iters=500, lr=0.2):
    mu = X.mean(axis=0)
    sd = np.sqrt(((X - mu) ** 2).mean(axis=0))
    sd = np.where(sd == 0, 1.0, sd)
    Z = (X - mu) / sd
    pos = y.sum()
    wp = min(50.0, (len(y) - pos) / max(1, pos))
    wt = np.where(y == 1, wp, 1.0)
    w, b = np.zeros(X.shape[1]), 0.0
    for _ in range(iters):
        p = 1 / (1 + np.exp(-(Z @ w + b)))
        e = (p - y) * wt
        w -= lr * ((Z.T @ e) / wt.sum() + l2 * w)
        b -= lr * (e.sum() / wt.sum())
    return lambda R: 1 / (1 + np.exp(-(((R - mu) / sd) @ w + b)))


def _train_xgb(X: np.ndarray, y: np.ndarray, seed: int):
    from xgboost import XGBClassifier
    pos = max(1, int(y.sum()))
    m = XGBClassifier(n_estimators=150, max_depth=3, learning_rate=0.1, subsample=0.9, colsample_bytree=0.9, scale_pos_weight=min(50.0, (len(y) - pos) / pos),
                      random_state=seed, n_jobs=1, tree_method="hist", eval_metric="aucpr")
    m.fit(X, y)
    return lambda R: m.predict_proba(R)[:, 1]


def _isotonic(scores: np.ndarray, y: np.ndarray):
    """Pool-adjacent-violators; returns a step function (same as the browser implementation)."""
    blocks: list[list[float]] = []
    for i in np.argsort(scores, kind="stable"):
        blocks.append([float(scores[i]), float(y[i]), 1.0])
        while len(blocks) > 1 and blocks[-2][1] / blocks[-2][2] > blocks[-1][1] / blocks[-1][2]:
            b, a = blocks.pop(), blocks.pop()
            blocks.append([a[0], a[1] + b[1], a[2] + b[2]])
    xs = [b[0] for b in blocks]
    vals = [b[1] / b[2] for b in blocks]
    import bisect

    def f(s: float) -> float:
        k = bisect.bisect_right(xs, s) - 1
        return vals[max(0, k)]
    return lambda arr: np.array([f(s) for s in arr])


def run_benchmark(ix: GraphIndex, seed: int = 42, naive_baseline: bool = False) -> dict:
    t_start = time.perf_counter()
    start = math.floor(ix.t0 / DAY) * DAY
    scale = ((ix.t1 - start) / DAY) / 30
    t18, t23, t30 = start + 18 * scale * DAY, start + 23 * scale * DAY, ix.t1
    f18, f23, f30 = compute_features(ix, int(t18), seed), compute_features(ix, int(t23), seed), compute_features(ix, t30, seed)

    def sel(ft: FeatureTable, keep) -> tuple[list[int], np.ndarray]:
        rows, y = [], []
        for i, a in enumerate(ft.ids):
            if ft.data[i, F["in_degree"]] + ft.data[i, F["out_degree"]] <= 0:
                continue
            k = keep(a)
            if k is None:
                continue
            rows.append(i); y.append(k)
        return rows, np.array(y, dtype=float)

    first = ix.gt_first.get
    tr_rows, tr_y = sel(f18, lambda a: 1 if first(a) is not None and first(a) <= t18 else 0)
    va_rows, va_y = sel(f23, lambda a: 0 if first(a) is None else (1 if t18 < first(a) <= t23 else None))
    te_rows, te_y = sel(f30, lambda a: 0 if first(a) is None else (1 if first(a) > t23 else None))
    hub = np.array([(f30.labels[i] or "").startswith("benign") for i in te_rows])
    cols = list(range(NF))
    idx = lambda names: [FEATURE_NAMES.index(n) for n in names]  # noqa: E731
    thr = DEFAULT_RULES["alert_threshold"]
    models: list[dict] = []
    predictors: dict[int, object] = {}

    def add(mid: str, name: str, group: str, note: str, scores, t=thr):
        models.append({"id": mid, "name": name, "group": group, "note": note, **metrics(np.asarray(scores, dtype=float), te_y, hub, t)})

    def e1(ab: dict):
        return [score_row(f30, i, DEFAULT_RULES, ab).score for i in te_rows]

    add("E1", "Rule engine", "E1", "Transparent thresholds (fan-in/out, pass-through band, holding time) plus relay/cycle motifs.", e1({}))
    if naive_baseline:   # context only: how far does "busy accounts look suspicious" go?
        dg = np.array([f30.data[i, F["in_degree"]] + f30.data[i, F["out_degree"]] for i in te_rows])
        add("E0", "Baseline · total degree only", "E0", "Score = percentile rank of in+out degree. Not a detector: shows how much of the result is just activity level.", dg.argsort().argsort() / max(1, len(dg) - 1), 0.9)

    def fit(cs: list[int], trainer=_train_lr):
        m = trainer(_design(f18, tr_rows, cs), tr_y) if trainer is _train_lr else trainer(_design(f18, tr_rows, cs), tr_y, seed)
        iso = _isotonic(m(_design(f23, va_rows, cs)), va_y)
        raw = m(_design(f30, te_rows, cs))
        predictors[len(predictors)] = lambda ft, rows: iso(m(_design(ft, rows, cs)))
        return raw, iso(raw)

    raw, cal = fit(cols)
    pred_lr = predictors[len(predictors) - 1]
    xs = fit(cols, _train_xgb); pred_xgb = predictors[len(predictors) - 1]
    add("E2x", "E2 · XGBoost + isotonic", "E2", "Gradient-boosted trees (150 depth-3 trees, class-weighted, seed 42), isotonic calibration on days 19–23.", xs[1], 0.5)
    add("E2", "E2-lite · logistic regression + isotonic", "E2", "Log-scaled, class-weighted logistic regression with isotonic calibration on days 19–23 (matches the browser implementation).", cal, 0.5)
    add("E2u", "E2-lite (uncalibrated)", "E2", "Same model before isotonic calibration, to show the effect on ECE.", raw, 0.5)
    drop_hp = [c for c in cols if c not in idx(HOLD_PT)]
    drop_st = [c for c in cols if c not in idx(STRUCT)]
    add("E5a", "E5 · E1 without holding-time / pass-through", "E5", "Rule engine with the holding-time and pass-through conditions disabled.", e1({"hold_and_pt": True}))
    add("E5b", "E5 · E1 without structural features", "E5", "Rule engine with fan breadth and motif conditions disabled.", e1({"structure": True}))
    add("E5c", "E5 · E2-lite without holding-time / pass-through", "E5", "Retrained without holding-time, pass-through and retention features.", fit(drop_hp)[1], 0.5)
    add("E5d", "E5 · E2-lite without structural features", "E5", "Retrained without degree, PageRank, betweenness, fan symmetry, motif and neighbourhood features.", fit(drop_st)[1], 0.5)
    feats: dict[int, FeatureTable] = {int(t18): f18, int(t23): f23, int(t30): f30}

    def ft_at(t: int) -> FeatureTable:
        if t not in feats:
            feats[t] = compute_features(ix, t, seed)
        return feats[t]

    gnn_pred: dict = {}   # model id -> f(t) -> calibrated scores of the holdout positives at time t (used for detection delay)
    # E3 / E4: graph neural networks (PyTorch, CPU). Skipped gracefully if torch is not installed.
    try:
        from ..models import gnn
    except ImportError:  # pragma: no cover
        gnn = None
    if gnn is not None:
        ids_idx = {a: i for i, a in enumerate(f18.ids)}
        x18 = f18.data
        xs18 = np.sign(x18) * np.log1p(np.abs(x18))
        mu, sd = xs18.mean(axis=0), np.where(xs18.std(axis=0) == 0, 1.0, xs18.std(axis=0))
        cache: dict = {}

        def snaps(T: int, k: int) -> list:
            return [gnn.build_snap(ix, ids_idx, ft_at(T - j * 24 * 3_600_000), T - j * 24 * 3_600_000, mu, sd, cache) for j in reversed(range(k))]

        sets = {n: (snaps(int(T), 4), rows, y) for n, T, rows, y in (("tr", t18, tr_rows, tr_y), ("va", t23, va_rows, va_y), ("te", t30, te_rows, te_y))}
        for mid, kind, k, name, note in (
            ("E3", "sage", 1, "E3 · GraphSAGE", "2-layer GraphSAGE (in/out mean aggregation), 32 hidden, focal loss, seed 42, best epoch by validation AP; isotonic calibration."),
            ("E3g", "gatv2", 1, "E3 · GATv2", "2-layer single-head GATv2 over bidirectional edges, 32 hidden, focal loss, seed 42; isotonic calibration."),
            ("E4", "temporal", 4, "E4 · temporal GNN (GraphSAGE + GRU)", "Shared GraphSAGE encoder over four daily snapshots (t-72h..t) read by a GRU; focal loss, seed 42; isotonic calibration."),
        ):
            sel_k = lambda n: (sets[n][0][-k:], sets[n][1], sets[n][2])  # noqa: E731
            m = gnn.train_gnn(kind, NF, sel_k("tr"), sel_k("va"), seed)
            iso = _isotonic(gnn.predict(m, sel_k("va")[0], va_rows), va_y)
            add(mid, name, "E3" if mid != "E4" else "E4", note, iso(gnn.predict(m, sel_k("te")[0], te_rows)), 0.5)
            gnn_pred[mid] = lambda t, m=m, iso=iso, k=k: iso(gnn.predict(m, snaps(int(t), k), pos_rows))   # same snapshots/lookback as at training time, rebuilt at time t

    # detection delay: re-score holdout positives every 12 h from day 23 and find the first flag at/after the account's first mule-labelled transaction
    pos_rows = [r for r, yy in zip(te_rows, te_y) if yy == 1]
    firsts = [ix.gt_first[f30.ids[r]] for r in pos_rows]
    grid = [int(t23 + k * 12 * 3_600_000) for k in range(int((t30 - t23) // (12 * 3_600_000)) + 1)] + [t30]
    delays: dict[str, list[float | None]] = {k: [None] * len(pos_rows) for k in ("E1", "E2", "E2x", *gnn_pred)}
    for t in grid:
        ft = ft_at(t)
        sc = {"E1": [score_row(ft, r, DEFAULT_RULES).score for r in pos_rows], "E2": pred_lr(ft, pos_rows), "E2x": pred_xgb(ft, pos_rows), **{mid: fn(t) for mid, fn in gnn_pred.items()}}
        for mid, arr in sc.items():
            th = DEFAULT_RULES["alert_threshold"] if mid == "E1" else 0.5
            for k, v in enumerate(arr):
                if delays[mid][k] is None and t >= firsts[k] and v >= th:
                    delays[mid][k] = (t - firsts[k]) / 3_600_000
    for m in models:
        d = delays.get(m["id"])
        if d is not None:
            hit = sorted(x for x in d if x is not None)
            m["detectionDelayH"] = hit[len(hit) // 2] if hit else None
            m["detectedFrac"] = len(hit) / len(d) if d else 0

    return {"split": {"t18": t18, "t23": t23, "t30": t30, "nTrain": len(tr_y), "posTrain": int(tr_y.sum()), "nVal": len(va_y), "posVal": int(va_y.sum()),
                      "nTest": len(te_y), "posTest": int(te_y.sum()), "benignTest": int(hub.sum())}, "models": models, "threshold": thr, "ms": round((time.perf_counter() - t_start) * 1000),
            "detection_delay": "median hours from an account's first mule-labelled transaction to its first flag; 12 h re-scoring grid; holdout accounts only; undetected accounts excluded (see detectedFrac); GNNs are re-scored with their 24 h snapshots rebuilt at each grid time"}
