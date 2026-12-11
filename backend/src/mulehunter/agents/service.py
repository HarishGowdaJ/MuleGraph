from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database.models import Alert, AuditLog, Feedback, Run
from ..graph.paths import find_paths, timeline_of
from ..scoring.pipeline import prepare
from .investigate import build_evidence


def bundle_for(alert: Alert, run: Run) -> tuple[dict, object]:
    p = prepare(run.id)
    i = p.ft.ids.index(alert.account_id)
    s = p.scored[i]
    paths = find_paths(p.ix, alert.account_id, p.ix.t1)
    tl = timeline_of(p.ix, alert.account_id, p.ix.t1)
    return build_evidence(p.ft, s, run.sha256, paths, tl, alert.model_version), s


def latest_feedback(db: Session, alert_id: str) -> Feedback | None:
    return db.scalars(select(Feedback).where(Feedback.alert_id == alert_id).order_by(Feedback.id.desc())).first()


def latest_investigation(db: Session, alert_id: str) -> dict | None:
    row = db.scalars(select(AuditLog).where(AuditLog.alert_id == alert_id, AuditLog.kind == "investigation").order_by(AuditLog.id.desc())).first()
    return row.payload if row else None
