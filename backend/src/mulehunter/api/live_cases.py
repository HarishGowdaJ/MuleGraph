"""Shared store for MULEHUNTER LIVE case files (analyst decisions). Local backend only; data is synthetic in this prototype."""
from __future__ import annotations

import hashlib
import json
import re

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database.models import AuditLog, LiveCase
from ..database.session import get_db

router = APIRouter(prefix="/api/v1/live-cases")
CASE_ID = re.compile(r"^LC-(funnel|chain|smurf|cycle)-[A-Za-z0-9_.:-]{1,40}-\d{1,9}$")
DECISIONS = {"escalate", "more_evidence", "close"}
MAX_BYTES = 1_000_000


def seal_of(case: dict) -> str:
    """Same canonical form the browser hashes: JSON.stringify order, no spaces, non-ASCII kept."""
    body = {k: v for k, v in case.items() if k != "sha256"}
    return hashlib.sha256(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def _summary(c: LiveCase) -> dict:
    return {"case_id": c.case_id, "pattern": c.pattern, "hub": c.hub, "score": c.score, "decision": c.decision, "analyst": c.analyst,
            "decided_at": c.decided_at, "seal_ok": c.seal_ok, "version": c.version, "sha256": c.sha256}


@router.put("/{case_id}")
async def put_case(case_id: str, request: Request, db: Session = Depends(get_db)) -> dict:
    if not CASE_ID.match(case_id):
        raise HTTPException(422, "invalid case id")
    raw = await request.body()
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "case file too large")
    try:
        case = json.loads(raw)
    except ValueError:
        raise HTTPException(422, "body is not JSON")
    if not isinstance(case, dict) or case.get("schema") != "mulehunter.live-case/1" or case.get("case_id") != case_id:
        raise HTTPException(422, "not a mulehunter.live-case/1 file for this case id")
    d, a = case.get("decision") or {}, case.get("alert") or {}
    if d.get("decision") not in DECISIONS or len(str(d.get("notes", "")).strip()) < 10:
        raise HTTPException(422, "a decision with a reason (>= 10 characters) is required")
    if a.get("pattern") not in {"funnel", "chain", "smurf", "cycle"} or not isinstance(a.get("score"), (int, float)):
        raise HTTPException(422, "alert block missing or invalid")
    sha = str(case.get("sha256", ""))
    ok = bool(re.fullmatch(r"[0-9a-f]{64}", sha)) and seal_of(case) == sha
    row = db.get(LiveCase, case_id)
    fields = dict(pattern=a["pattern"], hub=str(a.get("hub", ""))[:48], score=float(a["score"]), decision=d["decision"], analyst=str(d.get("analyst", ""))[:60],
                  decided_at=str(d.get("at", ""))[:40], sha256=sha[:64], seal_ok=ok, case_json=case)
    if row:
        if row.sha256 == sha:
            return {**_summary(row), "stored": False}
        row.history = [*row.history, {"decision": row.decision, "analyst": row.analyst, "decided_at": row.decided_at, "sha256": row.sha256, "version": row.version}]
        for k, v in fields.items():
            setattr(row, k, v)
        row.version += 1
    else:
        row = LiveCase(case_id=case_id, version=1, history=[], **fields)
        db.add(row)
    db.add(AuditLog(kind="live_case_decision", payload={"case_id": case_id, "decision": d["decision"], "sha256": sha, "seal_ok": ok, "version": row.version}))
    db.commit()
    return {**_summary(row), "stored": True}


@router.get("")
def list_cases(case_id: str | None = None, full: bool = False, db: Session = Depends(get_db)) -> dict:
    """All cases (newest first), or one case via ?case_id= (empty list when unknown, so a lookup is not an error). full=1 adds the case file."""
    q = select(LiveCase).order_by(LiveCase.updated_at.desc()).limit(200)
    if case_id is not None:
        q = q.where(LiveCase.case_id == case_id[:96])
    rows = db.scalars(q).all()
    if full:
        return {"items": [{**_summary(r), "history": r.history, "case": r.case_json} for r in rows]}
    stats: dict[str, dict[str, int]] = {}
    for r in rows:
        stats.setdefault(r.pattern, {k: 0 for k in DECISIONS})[r.decision] += 1
    return {"items": [_summary(r) for r in rows], "by_pattern": stats}


@router.get("/{case_id}")
def get_case(case_id: str, db: Session = Depends(get_db)) -> dict:
    row = db.get(LiveCase, case_id) if CASE_ID.match(case_id) else None
    if not row:
        raise HTTPException(404, "case not found")
    return {**_summary(row), "history": row.history, "case": row.case_json}
