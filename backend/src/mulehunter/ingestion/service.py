"""Ingest orchestration: validate -> hash -> persist (Parquet + runs row)."""
from __future__ import annotations

import hashlib
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database.models import AuditLog, Run
from .generator import generate_dataset, to_csv
from .validator import compute_stats, validate_csv

COLS = ["transaction_id", "source_account", "destination_account", "amount", "currency", "timestamp", "channel"]


def run_path(run_id: str) -> Path:
    return get_settings().data_dir / "runs" / f"{run_id}.parquet"


def load_frame(run_id: str) -> pd.DataFrame:
    return pd.read_parquet(run_path(run_id))


def ingest_csv(db: Session, csv_text: str, source: str, seed: int | None = None) -> dict:
    t0 = time.perf_counter()
    clean, quality, fatal = validate_csv(csv_text)
    if fatal:
        raise ValueError(fatal)
    sha = hashlib.sha256(csv_text.encode()).hexdigest()
    run_id = "run_" + sha[:8]
    df = pd.DataFrame(clean)
    p = run_path(run_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(p, index=False)
    p.with_suffix(".csv").write_text(csv_text, encoding="utf-8")
    result = {"runId": run_id, "sha256": sha, "source": source, "createdAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
              "quality": quality, "stats": compute_stats(clean, quality["labelColumnPresent"]), "sample": clean[:40],
              "elapsedMs": round((time.perf_counter() - t0) * 1000)}
    if seed is not None:
        result["seed"] = seed
    old = db.get(Run, run_id)
    if old:
        db.delete(old); db.flush()
    db.add(Run(id=run_id, sha256=sha, source=source, seed=seed, rows=len(clean), result=result, parquet_path=str(p)))
    db.add(AuditLog(run_id=run_id, kind="ingest", dataset_sha256=sha, payload={"source": source, "rows": len(clean)}))
    db.commit()
    return result


def ingest_generated(db: Session, seed: int, accounts: int, days: int, normal_tx: int | None, difficulty: str = "standard") -> dict:
    g = generate_dataset(seed, accounts, days, normal_tx, difficulty)
    return ingest_csv(db, to_csv(g.rows), "generated", seed)
