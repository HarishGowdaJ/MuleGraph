from __future__ import annotations

import hmac
import logging
import re
import time
import uuid
from collections import defaultdict, deque

from fastapi import Request
from fastapi.responses import JSONResponse, Response
from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import NOTICE, get_settings
from ..llm.planner import PlanBody
from ..database.models import Alert, AuditLog, Feedback, Run
from ..database.session import get_db
from ..graph.index import ego_network
from ..ingestion.service import ingest_csv, ingest_generated
from ..scoring.pipeline import prepare, run_pipeline
from sqlalchemy import func, select
import json
from ..agents.export import dossier_csv, dossier_pdf
from ..agents.investigate import run_workflow
from ..agents.service import bundle_for, latest_feedback, latest_investigation
from ..evaluation.benchmark import run_benchmark


def require_token(authorization: str = Header(default="")) -> None:
    st = get_settings()
    if not st.backend_token:
        if st.allow_no_auth:
            return
        raise HTTPException(503, "server misconfigured: MULEHUNTER_BACKEND_TOKEN is not set")   # fail closed
    if not hmac.compare_digest(authorization.encode(), f"Bearer {st.backend_token}".encode()):
        raise HTTPException(401, "invalid or missing bearer token")


RUN_RE, ACC_RE_, ALERT_RE = re.compile(r"^run_[0-9a-f]{8}$"), re.compile(r"^ACC\d{5}$"), re.compile(r"^ALT-[0-9A-F]{6}-\d{5}$")


def _check(pattern: re.Pattern, value: str, what: str) -> str:
    if not pattern.match(value):
        raise HTTPException(422, f"invalid {what}")
    return value


class GenerateBody(BaseModel):
    seed: int = 42
    accounts: int = Field(5000, ge=200, le=20000)
    days: int = Field(30, ge=2, le=90)
    normalTx: int | None = Field(None, ge=0, le=500_000)
    difficulty: str = Field("standard", pattern="^(standard|hard)$")


app = FastAPI(title="MuleHunter AI backend", version="0.1.0", description=NOTICE,
              docs_url="/docs" if get_settings().enable_docs else None, redoc_url=None, openapi_url="/openapi.json" if get_settings().enable_docs else None)
log = logging.getLogger("mulehunter")
_HITS: dict[str, deque] = defaultdict(deque)
HEAVY = ("/ingest/", "/pipeline/", "/investigate/", "/export")


@app.middleware("http")
async def guard(request: Request, call_next):
    st = get_settings()
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:16]
    t0 = time.perf_counter()
    path = request.url.path
    if path.startswith("/api/v1"):
        n = request.headers.get("content-length")
        if n and n.isdigit() and int(n) > st.max_body_bytes:
            return JSONResponse({"detail": "payload too large"}, 413, headers={"x-request-id": rid})
        heavy = any(h in path for h in HEAVY)
        key, limit, now = ("heavy" if heavy else "all"), (st.rate_limit_heavy_per_min if heavy else st.rate_limit_per_min), time.monotonic()
        q = _HITS[key]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= limit:
            return JSONResponse({"detail": "rate limit exceeded"}, 429, headers={"retry-after": "30", "x-request-id": rid})
        q.append(now)
    resp = await call_next(request)
    resp.headers["x-request-id"] = rid
    resp.headers["x-content-type-options"] = "nosniff"
    resp.headers["cache-control"] = "no-store"
    log.info(json.dumps({"rid": rid, "method": request.method, "path": path, "status": resp.status_code, "ms": round((time.perf_counter() - t0) * 1000)}))
    return resp


@app.on_event("startup")
def _warm_dense() -> None:
    from ..rag import dense
    if get_settings().dense:
        dense.warm()


@app.get("/api/v1/capabilities", dependencies=[Depends(require_token)])
def capabilities() -> dict:
    """Advanced features that run only in this local backend (not on Cloudflare Workers) and whether each is available right now."""
    import importlib.util as u
    from ..rag import dense
    return {"local_only": {"dense_retrieval": {**dense.status(), "enabled": get_settings().dense},
                           "llm_drafter": {**__import__("mulehunter.llm.router", fromlist=["x"]).get_router().status(), "free_tier_only": True},
                           "gnn_models": {"available": u.find_spec("torch") is not None}, "xgboost": {"available": u.find_spec("xgboost") is not None}},
            "browser_fallback": ["generator", "validator", "features", "E1 rules", "E2-lite", "template investigation (demo KB)"]}


@app.get("/readyz")
def readyz(db: Session = Depends(get_db)) -> dict:
    db.execute(select(1))
    return {"status": "ready"}


@app.get("/healthz")
def healthz() -> dict:
    return {"status": "ok", "service": "mulehunter-backend", "notice": NOTICE}


@app.post("/api/v1/ingest/generate", dependencies=[Depends(require_token)])
def generate(body: GenerateBody, db: Session = Depends(get_db)) -> dict:
    return ingest_generated(db, body.seed, body.accounts, body.days, body.normalTx, body.difficulty)


@app.post("/api/v1/ingest/upload", dependencies=[Depends(require_token)])
async def upload(file: UploadFile, db: Session = Depends(get_db)) -> dict:
    raw = await file.read(get_settings().max_upload_bytes + 1)
    if len(raw) > get_settings().max_upload_bytes:
        raise HTTPException(413, "file too large")
    try:
        return ingest_csv(db, raw.decode("utf-8-sig"), "upload")
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    except UnicodeDecodeError as e:
        raise HTTPException(422, "file must be UTF-8 text") from e


@app.get("/api/v1/runs/{run_id}", dependencies=[Depends(require_token)])
def get_run(run_id: str, db: Session = Depends(get_db)) -> dict:
    return _run_or_404(db, run_id).result


class PipelineBody(BaseModel):
    run_id: str
    model: str = "E1"
    seed: int = 42


class FeedbackBody(BaseModel):
    disposition: str = Field(pattern="^(TRUE_POSITIVE|FALSE_POSITIVE|NEEDS_REVIEW)$")
    notes: str = Field("", max_length=4000)


def _run_or_404(db: Session, run_id: str) -> Run:
    r = db.get(Run, _check(RUN_RE, run_id, "run id"))
    if not r:
        raise HTTPException(404, "unknown run")
    return r


@app.post("/api/v1/pipeline/run", dependencies=[Depends(require_token)])
def pipeline_run(body: PipelineBody, db: Session = Depends(get_db)) -> dict:
    run = _run_or_404(db, body.run_id)
    try:
        return run_pipeline(db, run, body.model, body.seed)
    except NotImplementedError as e:
        raise HTTPException(501, str(e)) from e


@app.get("/api/v1/alerts", dependencies=[Depends(require_token)])
def alerts(run_id: str, page: int = 1, page_size: int = 25, sort: str = "score_desc", min_score: float = 0.0, db: Session = Depends(get_db)) -> dict:
    page_size = max(1, min(page_size, 200))
    _run_or_404(db, run_id)
    q = select(Alert).where(Alert.run_id == run_id, Alert.score >= min_score)
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    order = {"score_desc": Alert.score.desc(), "score_asc": Alert.score.asc(), "account": Alert.account_id.asc()}.get(sort)
    if order is None:
        raise HTTPException(422, "sort must be score_desc, score_asc or account")
    rows = db.scalars(q.order_by(order, Alert.account_id).offset((max(page, 1) - 1) * page_size).limit(page_size)).all()
    items = [{"alert_id": a.alert_id, "account_id": a.account_id, "score": a.score, "band": a.band, "model_version": a.model_version, "top_drivers": a.drivers, "components": a.components, "rule": a.rule} for a in rows]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@app.get("/api/v1/graph/subgraph/{account_id}", dependencies=[Depends(require_token)])
def subgraph(account_id: str, run_id: str, hops: int = 2, db: Session = Depends(get_db)) -> dict:
    _check(ACC_RE_, account_id, "account id")
    _run_or_404(db, run_id)
    return ego_network(prepare(run_id).ix, account_id, max(1, min(hops, 3)))


@app.post("/api/v1/alerts/{alert_id}/feedback", dependencies=[Depends(require_token)])
def feedback(alert_id: str, body: FeedbackBody, db: Session = Depends(get_db)) -> dict:
    if not db.get(Alert, _check(ALERT_RE, alert_id, "alert id")):
        raise HTTPException(404, "unknown alert")
    db.add(Feedback(alert_id=alert_id, disposition=body.disposition, notes=body.notes))
    db.commit()
    return {"status": "saved", "alert_id": alert_id, "disposition": body.disposition}


def _alert_or_404(db: Session, alert_id: str) -> tuple[Alert, Run]:
    a = db.get(Alert, _check(ALERT_RE, alert_id, "alert id"))
    if not a:
        raise HTTPException(404, "unknown alert")
    return a, _run_or_404(db, a.run_id)


class InvestigateBody(BaseModel):
    question: str = Field("Summarize why this account was flagged.", min_length=3, max_length=500)
    mode: str = Field("clean", pattern="^(clean|hallucinate_once|hallucinate_persistent)$")
    drafter: str = Field("auto", pattern="^(auto|template)$")


@app.post("/api/v1/investigate/{alert_id}", dependencies=[Depends(require_token)])
def investigate(alert_id: str, body: InvestigateBody, db: Session = Depends(get_db)) -> dict:
    alert, run = _alert_or_404(db, alert_id)
    bundle, _s = bundle_for(alert, run)
    from ..llm.router import get_router
    st = get_settings()
    llm_ok = body.drafter == "auto" and get_router().available() and (run.source == "generated" or st.llm_allow_uploads)   # uploads may be real data: never sent out by default
    res = run_workflow(bundle, body.question, body.mode, {alert_id}, llm=llm_ok)
    db.add(AuditLog(run_id=run.id, alert_id=alert_id, kind="investigation", dataset_sha256=run.sha256, model_version=alert.model_version,
                    payload={"report": res["report"], "audit": res["audit"]}))
    db.commit()
    try:
        from ..audit_ledger.service import get_audit_ledger_service
        get_audit_ledger_service().record_event(
            db,
            case_id=alert_id,
            event_type="INVESTIGATION_REPORT_GENERATED",
            actor="investigate_workflow",
            payload={"run_id": run.id, "alert_id": alert_id, "dataset_sha256": run.sha256, "model_version": alert.model_version},
        )
    except Exception:
        pass
    return {"evidence": bundle, **res}


from .live_cases import router as _live_cases  # noqa: E402
app.include_router(_live_cases, dependencies=[Depends(require_token)])

from ..cross_bank_intelligence.router import router as _cross_bank  # noqa: E402
app.include_router(_cross_bank, prefix="/api/v1/cross-bank", tags=["cross-bank"], dependencies=[Depends(require_token)])
app.include_router(_cross_bank, prefix="/api/cross-bank", tags=["cross-bank"], dependencies=[Depends(require_token)], include_in_schema=False)

from ..privacy_consortium.router import router as _consortium  # noqa: E402
app.include_router(_consortium, dependencies=[Depends(require_token)])

from ..audit_ledger.router import router as _audit_ledger  # noqa: E402
app.include_router(_audit_ledger, dependencies=[Depends(require_token)])


@app.post("/api/v1/agent/plan", dependencies=[Depends(require_token)])
def agent_plan(body: PlanBody) -> dict:
    """Next-tool choice for the LIVE case agent. Only hypothesis levels and tool descriptions are sent to the LLM (no identifiers, no amounts)."""
    from ..llm.planner import SYSTEM, build, parser
    from ..llm.router import LLMError, get_router
    r = get_router()
    if not r.available():
        raise HTTPException(503, "llm_unavailable")
    try:
        res = r.run(SYSTEM, build(body), parser({t.id for t in body.tools if t.id not in body.done}), budget_s=12)
    except LLMError as e:
        raise HTTPException(503, f"llm_failed: {str(e)[:200]}")
    return {**res.value, "provider": res.provider, "model": res.model, "ms": res.elapsed_ms}


@app.get("/api/v1/alerts/{alert_id}/export", dependencies=[Depends(require_token)])
def export(alert_id: str, format: str = "pdf", db: Session = Depends(get_db)) -> Response:
    alert, run = _alert_or_404(db, alert_id)
    if format not in ("pdf", "csv"):
        raise HTTPException(422, "format must be pdf or csv")
    bundle, s = bundle_for(alert, run)
    fb, inv = latest_feedback(db, alert_id), latest_investigation(db, alert_id)
    if format == "csv":
        return Response(dossier_csv(bundle, s, fb, inv), media_type="text/csv", headers={"content-disposition": f'attachment; filename="{alert_id}.csv"'})
    return Response(dossier_pdf(bundle, s, fb, inv), media_type="application/pdf", headers={"content-disposition": f'attachment; filename="{alert_id}.pdf"'})


_BENCH: dict[str, str] = {}   # run_id -> "computing" | "error: ..."


def _bench_job(run_id: str, sha: str) -> None:
    try:
        ix = prepare(run_id).ix
        bench = run_benchmark(ix)
        rows = [{"model": m["id"], "pr_auc": m["prAuc"], "roc_auc": m["rocAuc"], "recall_at_50": m["r50"], "precision_at_50": m["p50"], "ece": m["ece"],
                 "detection_delay_h": m.get("detectionDelayH"), "hub_false_positives": m["fpHubs"]} for m in bench["models"]]
        (get_settings().data_dir / "runs" / f"{run_id}.bench.json").write_text(json.dumps({"run_id": run_id, "dataset_sha256": sha, "rows": rows, **bench}))
        _BENCH.pop(run_id, None)
    except Exception as e:  # noqa: BLE001
        _BENCH[run_id] = f"error: {e}"


@app.get("/api/v1/pipeline/metrics", dependencies=[Depends(require_token)], response_model=None)
def pipeline_metrics(run_id: str, background: BackgroundTasks, refresh: bool = False, db: Session = Depends(get_db)) -> Response | dict:
    """Returns the benchmark when ready. First call starts it in the background and returns 202 {status: computing} (takes ~45 s)."""
    run = _run_or_404(db, run_id)
    path = get_settings().data_dir / "runs" / f"{run_id}.bench.json"
    if path.exists() and not refresh:
        return json.loads(path.read_text())
    ix = prepare(run_id).ix
    if not ix.has_labels or not ix.gt_first:
        raise HTTPException(422, "metrics need a dataset with scenario_label ground truth")
    state = _BENCH.get(run_id)
    if state and state.startswith("error"):
        _BENCH.pop(run_id)
        raise HTTPException(500, state)
    if state != "computing":
        _BENCH[run_id] = "computing"
        background.add_task(_bench_job, run_id, run.sha256)
    return Response(json.dumps({"status": "computing", "run_id": run_id}), status_code=202, media_type="application/json")



@app.get("/api/v1/runs/{run_id}/csv", dependencies=[Depends(require_token)])
def run_csv(run_id: str, db: Session = Depends(get_db)) -> Response:
    r = _run_or_404(db, run_id)
    f = get_settings().data_dir / "runs" / f"{r.id}.csv"
    if not f.exists():
        raise HTTPException(404, "csv not stored for this run")
    return Response(f.read_text(encoding="utf-8"), media_type="text/csv")
