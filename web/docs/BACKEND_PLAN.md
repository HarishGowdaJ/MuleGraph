# MuleHunter AI — Backend Plan (FastAPI)

Goal: replace the in-browser engines with the spec'd Python service, without changing the UI contract (`shared/api.ts`) and without breaking the
free-plan Worker (Worker stays a thin proxy; all heavy work runs in the backend).

Principles carried over from the spec: synthetic/de-identified data only; scores ≠ guilt; no automated freezes; the LLM is never the classifier
and never the source of facts; seed 42 everywhere; SHA-256 dataset versioning; every alert has score, drivers, a supporting path and uncertainty.

## 0. Key idea: the TypeScript engines are the executable spec
`shared/*.ts` already implements the generator, validator, 30 features, E1 rules, time-respecting paths, benchmark protocol, evidence bundle and
claim verifier — and is tested. The Python port must match it, so we use **golden-file parity tests**:
export fixtures from the TS code (small dataset with seed 42, features at fixed `t_eval`, E1 scores, paths, evidence JSON) and assert the Python
output matches within tolerance. Where Python intentionally differs (e.g. numpy RNG), compare distributions/invariants instead (counts, hash of
*validated CSV*, leakage property).

## 1. Stack and hosting
| Concern | Choice | Why |
|---|---|---|
| API | FastAPI + Pydantic v2, Uvicorn | matches spec; schemas generate OpenAPI → TS types |
| Data | pandas/pyarrow (Parquet), NetworkX, NumPy | spec |
| Models | XGBoost, scikit-learn (isotonic), PyTorch + PyG | spec |
| RAG | ChromaDB (persistent), sentence-transformers `all-MiniLM-L6-v2`, `rank_bm25` | spec |
| Agent | LangGraph (7 nodes) | spec |
| LLM | Claude API behind an interface, with a deterministic template fallback | no PII leaves; testable offline |
| DB | SQLAlchemy 2 + Alembic; SQLite (dev) → Postgres (prod) | spec |
| Jobs | in-process background tasks first; RQ/Arq + Redis only if needed | keep MVP simple |
| Hosting | container on Fly.io / Cloud Run / Render (CPU, 2–4 GB; GPU not needed at 5k nodes) | PyTorch cannot run in Workers; Worker proxies via `BACKEND_URL` |

Decision needed: host (recommend **Fly.io or Cloud Run**, scale-to-zero, volume for Chroma/SQLite or managed Postgres). Cloudflare Containers is an
option if you want everything on one account, but it is newer — verify pricing/limits before committing.

## 2. Repository layout (spec §11, `backend/` beside `web/`)
```
backend/
  pyproject.toml  Dockerfile  alembic/
  configs/                 # pipeline.yaml, scenarios.yaml, models.yaml
  src/mulehunter/
    config.py  database/  ingestion/  graph/  models/  scoring/
    evidence/  rag/  agents/  api/  evaluation/
  scripts/                 # generate_dataset, build_index, run_experiments, export_golden
  tests/                   # unit, parity (golden), integration, e2e
```

## 3. Milestones
| # | Scope | Exit criteria |
|---|---|---|
| **B1** Foundation | pyproject, config, SQLAlchemy models (runs, accounts, alerts, feedback, audit_logs), Alembic, generator, validator, Parquet store, SHA-256 | parity: validator quality report == TS on fixtures; 5k-account/50k-tx generation < 15 s; `POST /ingest/generate|upload` live |
| **B2** Graph + features | MultiDiGraph builder, PyG `Data` + 6 h snapshots, 30 features (vectorised pandas/NumPy), leakage tests, `POST /pipeline/run` (E1) | feature parity ≤1e-6 vs TS (excluding global-graph features, compared by tolerance); leakage test (drop future rows → identical features); `GET /alerts`, `GET /graph/subgraph/{id}` |
| **B3** Models | E2 XGBoost (+`scale_pos_weight` tuning, isotonic cv=3), E3 GraphSAGE/GATv2 (focal loss), E4 temporal GNN (GRU), E5 ablations, trainer, chronological split, MLflow/JSON logging | `GET /pipeline/metrics` returns PR-AUC, ROC-AUC, R@50, P@50, ECE, detection delay, hub FPs; E4 ≥ E3 ≥ E2 ≥ E1 on holdout or the gap is explained; models + seeds + hashes saved |
| **B4** Evidence + RAG | time-respecting DFS (port), evidence bundle (deterministic JSON), KB ingestion, chunking (≤512 tok, 64 overlap), Chroma index, hybrid retrieval | evidence bundle byte-identical to TS for fixtures; retrieval returns top-4 with full metadata; **real sources** (see §6) |
| **B5** Agent | LangGraph 7 nodes, verifier (port of `verify()`), retry ≤2, sentence removal, audit trace, `POST /investigate/{id}` | verifier parity tests (unknown IDs, wrong numbers, banned terms); red-team prompts cannot alter evidence; trace stored |
| **B6** Feedback + export | `POST /alerts/{id}/feedback`, `GET /alerts/{id}/export?format=pdf|csv` (ReportLab/WeasyPrint) | PDF/CSV contain score, drivers, paths, report, citations, disposition, disclaimer |
| **B7** Hardening | auth (bearer from Worker), rate limits, input size limits, CORS off (same-origin via Worker), logging, CI, container, deploy | pytest green in CI, Docker image < 2 GB (CPU torch), health + readiness probes |

## 4. API contract
Keep exactly the nine endpoints in `shared/api.ts`. Generate OpenAPI from FastAPI and codegen TS types (`openapi-typescript`) into `shared/` so the
contract cannot drift. Additions the UI needs (non-spec, optional): `GET /api/v1/runs/{id}` (re-hydrate after reload — removes the "graph index lost"
screen) and `GET /api/v1/graph/overview`.
Errors: RFC 7807 problem JSON; the Worker already maps backend-down → 502 and unset → 503.

## 5. Frontend integration (small, incremental)
1. `RunContext`: if `/api/health` says `engine: backend`, call `ingest/*` on the backend; otherwise keep the in-browser worker.
2. One view at a time behind a capability flag: Dataset → Alerts → Benchmarks → Copilot → Feedback/Export. Network keeps client-side layout but fetches subgraphs.
3. Replace browser-only persistence (feedback, audit) with API calls; keep localStorage as an offline cache.
4. Benchmarks table: rows E2–E4 switch from "pending" to real; add detection delay.
5. E2E (Playwright, already working here) runs the same flow against both engines.

## 6. RAG knowledge base — needs a human decision
The current 10 chunks are paraphrased placeholders. For the real KB, curate **public** FATF / FinCEN / academic typology documents, store the
source PDF + URL + publication date, and chunk by heading. I should not invent citations: pick the document list, I will build the ingestion and
verify every `chunk_id → URL` mapping. Check each source's reuse terms before indexing.

## 7. LLM and privacy
- Only synthetic account IDs reach the LLM; a `strip_pii()` step plus a test that scans prompts for emails/phones/names.
- The LLM receives the evidence bundle read-only and returns structured claims; **verification and removal happen in code** (already built).
- Provider behind an interface; default to the template drafter in tests/CI; Claude API (e.g. `claude-sonnet-5-5`) enabled by env var. Log prompts/responses
  into the audit record (no secrets).

## 8. Performance, testing, ops
- Budget: 50k tx / 5k accounts end-to-end (generate → graph → features → E1) < 15 s on 16 GB CPU; benchmark in CI as a regression gate.
- Tests: unit; parity/golden; leakage; model smoke (tiny graphs); path chronology; RAG citations; verifier; API (httpx); PDF/CSV; e2e.
- CI: GitHub Actions (ruff, mypy, pytest, build image); deploy on tag.
- Observability: structured logs, request IDs from the Worker, run-level metrics table.

## 9. Risks
| Risk | Mitigation |
|---|---|
| Synthetic rings are easier than real mules (seen in the TS benchmark) | harder generator scenarios (amount/timing overlap, noisy benign hubs); document domain shift; optional PaySim/Elliptic adapters |
| GNN training time / flakiness | tiny CPU models, early stopping, fixed seeds, cached checkpoints; E4 gated behind a flag until stable |
| Python/TS drift | golden tests in CI on both sides; OpenAPI codegen |
| Ephemeral container storage | Postgres + object storage for Parquet/Chroma, or a persistent volume |
| LLM misuse | verifier is mandatory; banned-term list; human-review disclaimer; no auto actions |

## 10. Decisions needed from you
1. **Host** for the Python container (recommend Fly.io or Cloud Run; or Cloudflare Containers).
2. **DB**: SQLite on a volume for the MVP, or managed Postgres from day one (recommend Postgres on Neon/Supabase free tier).
3. **LLM**: Claude API key available for the investigation node, or ship template-only first (recommend template-only until B5).
4. **KB sources**: which FATF/FinCEN/academic documents to include (I can propose a shortlist for you to approve).
5. **Repo layout**: `backend/` in this repo (recommended) or a separate repo.

## 11. Suggested order of work
B1 → B2 (E1 end-to-end through the Worker, flip Dataset + Alerts to the backend) → B3 → B4/B5 in parallel with real KB → B6 → B7.
First shippable slice: B1+B2, about the same scope as web Phases 2–4, with parity tests proving it matches what you already see on screen.
