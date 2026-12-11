"""E1 transparent rule engine (scores in [0,1]; never a probability or a verdict). Port of web/shared/rules.ts."""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from ..graph.features import F, NF, FeatureTable

DEFAULT_RULES = dict(min_unique_in=3, min_unique_out=3, pt_lo=0.8, pt_hi=1.05, max_hold_s=3600, min_tx=2, alert_threshold=0.6)
RISKY = {"burst_ratio", "pass_through", "two_hop_chains", "three_cycles_24h", "fan_symmetry", "nbr_max_pass_through", "betweenness_approx", "out_cnt_1h", "out_cnt_6h"}


def clamp01(x: float) -> float:
    return max(0.0, min(1.0, x))


def band_of(s: float) -> str:
    return "high" if s >= 0.8 else "medium" if s >= 0.6 else "low"


@dataclass
class Scored:
    id: str
    i: int
    score: float
    band: str
    rule: str
    hard: bool
    components: list[dict]


def score_row(ft: FeatureTable, i: int, c: dict | None = None, ab: dict | None = None) -> Scored:
    c, ab = c or DEFAULT_RULES, ab or {}
    r = ft.data[i]
    g = lambda n: float(r[F[n]])  # noqa: E731
    ui, uo, pt, hold = g("unique_in"), g("unique_out"), g("pass_through"), g("median_hold_s")
    tx = g("in_degree") + g("out_degree")
    chains, cycles, burst = g("two_hop_chains"), g("three_cycles_24h"), g("burst_ratio")
    fan = 1.0 if ab.get("structure") else clamp01(min(ui / c["min_unique_in"], uo / c["min_unique_out"]))
    pt_s = 1.0 if ab.get("hold_and_pt") else 0.0 if pt < 0 else 1.0 if c["pt_lo"] <= pt <= c["pt_hi"] else clamp01(1 - ((c["pt_lo"] - pt) if pt < c["pt_lo"] else (pt - c["pt_hi"])) / 0.25)
    hold_s = 1.0 if ab.get("hold_and_pt") else 0.0 if hold < 0 else 1.0 if hold <= c["max_hold_s"] else clamp01(1 - (hold - c["max_hold_s"]) / (3 * c["max_hold_s"]))
    motif, vel = (0.0 if ab.get("structure") else clamp01((chains + 2 * cycles) / 2)), clamp01(burst / 8)
    A, B = (fan * pt_s * hold_s) ** (1 / 3), (pt_s * hold_s * motif) ** (1 / 3)
    hard = not ab.get("hold_and_pt") and not ab.get("structure") and ui >= c["min_unique_in"] and uo >= c["min_unique_out"] and c["pt_lo"] <= pt <= c["pt_hi"] and 0 <= hold <= c["max_hold_s"]
    m = max(A, B)
    score = 0.0 if tx < c["min_tx"] else 0.88 * m + 0.12 * vel * m
    if hard:
        score = max(score, 0.85)
    score = clamp01(score)
    rule = "none" if score == 0 else "fan_pass_through" if hard or A >= B else "relay_motif"
    comps = [
        {"key": "fan", "label": "Fan-in / fan-out breadth", "value": fan, "detail": f"{int(ui)} unique in · {int(uo)} unique out (need {c['min_unique_in']}/{c['min_unique_out']})"},
        {"key": "pt", "label": "Pass-through in band", "value": pt_s, "detail": f"ratio {'n/a' if pt < 0 else f'{pt:.2f}'} (band {c['pt_lo']}–{c['pt_hi']})"},
        {"key": "hold", "label": "Short holding time", "value": hold_s, "detail": f"median {'n/a' if hold < 0 else f'{round(hold)}s'} (limit {c['max_hold_s']}s)"},
        {"key": "motif", "label": "Relay / cycle motif", "value": motif, "detail": f"{int(chains)} rapid 2-hop · {int(cycles)} 3-cycles"},
        {"key": "vel", "label": "Burst velocity", "value": vel, "detail": f"burst ratio {burst:.1f}×"}]
    return Scored(ft.ids[i], i, score, band_of(score), rule, hard, comps)


def score_all(ft: FeatureTable, c: dict | None = None) -> list[Scored]:
    return [score_row(ft, i, c) for i in range(len(ft.ids))]


def drivers(ft: FeatureTable, i: int, k: int = 6, _stats: tuple | None = None) -> list[dict]:
    mean, sd = _stats or (ft.data.mean(axis=0), np.where(ft.data.std(axis=0) == 0, 1.0, ft.data.std(axis=0)))
    out = []
    for f, name in enumerate(F):
        v = float(ft.data[i, f]); z = (v - mean[f]) / sd[f]
        if name == "median_hold_s":
            out.append({"name": name, "value": v, "z": 0.0 if v < 0 else -z})
        elif name in RISKY and z > 0:
            out.append({"name": name, "value": v, "z": z})
    out.sort(key=lambda d: -d["z"])
    return out[:k]


def pop_stats(ft: FeatureTable) -> tuple:
    sd = ft.data.std(axis=0)
    return ft.data.mean(axis=0), np.where(sd == 0, 1.0, sd)
