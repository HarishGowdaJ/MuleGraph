"""Pipeline run (graph + features + E1) and an in-memory cache of the heavy objects per run."""
from __future__ import annotations

import time
from collections import OrderedDict
from dataclasses import dataclass

from sqlalchemy import delete
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database.models import Alert, AuditLog, Run
from ..graph.features import FeatureTable, compute_features
from ..graph.index import GraphIndex, build_index
from ..ingestion.service import load_frame
from .e1 import Scored, band_of, drivers, pop_stats, score_all

MODEL_VERSION = "E1-rules-1.0"


@dataclass
class Prepared:
    ix: GraphIndex
    ft: FeatureTable
    scored: list[Scored]


_CACHE: OrderedDict[str, Prepared] = OrderedDict()


def prepare(run_id: str, seed: int = 42) -> Prepared:
    if run_id in _CACHE:
        _CACHE.move_to_end(run_id)
        return _CACHE[run_id]
    ix = build_index(load_frame(run_id))
    ft = compute_features(ix, ix.t1, seed)
    p = Prepared(ix, ft, score_all(ft))
    _CACHE[run_id] = p
    while len(_CACHE) > 2:
        _CACHE.popitem(last=False)
    return p


def run_pipeline(db: Session, run: Run, model: str, seed: int) -> dict:
    if model != "E1":
        raise NotImplementedError(f"{model} is not implemented yet (E1 only)")
    t0 = time.perf_counter()
    _CACHE.pop(run.id, None)
    p = prepare(run.id, seed)
    thr = get_settings().alert_threshold
    stats = pop_stats(p.ft)
    db.execute(delete(Alert).where(Alert.run_id == run.id))
    for s in sorted(p.scored, key=lambda s: -s.score):
        if s.score < thr:
            break
        digits = s.id[3:]
        db.add(Alert(alert_id=f"ALT-{run.sha256[:6].upper()}-{digits}", run_id=run.id, account_id=s.id, score=round(s.score, 6), band=band_of(s.score),
                     rule=s.rule, model_version=MODEL_VERSION,
                     drivers=[{"name": d["name"], "value": d["value"]} for d in drivers(p.ft, s.i, 6, stats)], components=s.components))
    db.add(AuditLog(run_id=run.id, kind="pipeline", dataset_sha256=run.sha256, model_version=MODEL_VERSION, payload={"seed": seed, "accounts": len(p.ft.ids)}))
    db.commit()
    return {"run_id": run.id, "model_version": MODEL_VERSION, "dataset_sha256": run.sha256, "accounts_scored": len(p.ft.ids), "elapsed_ms": round((time.perf_counter() - t0) * 1000)}
