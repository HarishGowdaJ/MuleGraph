# MULEHUNTER AI — tech stack

Versions are the ones installed in the development environment (December 2026). Minimum versions are in `backend/pyproject.toml` and `web/package.json`.

## At a glance
| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript 7, Vite 8, React Router 7, Motion (animation), Lenis (smooth scroll), three.js (hero logo orbit, lazy-loaded), hand-written SVG / Canvas graphics; dark default + light glass theme |
| In-browser compute | Pure TypeScript engines in `web/shared/`, Web Workers |
| Edge / hosting | Cloudflare Workers (static assets + TypeScript API proxy), Wrangler 4, `@cloudflare/vite-plugin` |
| Backend API | Python 3.12+ (dev: 3.13), FastAPI, Uvicorn, Pydantic v2 + pydantic-settings |
| Data / graph | pandas, NumPy, PyArrow (Parquet), NetworkX |
| Machine learning | scikit-learn, XGBoost, PyTorch (CPU) for GraphSAGE / GATv2 / temporal GNN |
| Retrieval (RAG) | BM25 + TF-IDF, sentence-transformers `all-MiniLM-L6-v2`, ChromaDB (local, persistent) |
| LLM (optional) | Provider router over Groq (gpt-oss-120b first), Cloudflare Workers AI and Google AI Studio (Gemini); free tiers, auto-ranked with fallback |
| Storage | SQLite via SQLAlchemy 2 (runs, alerts, feedback, audit log, shared case store); Parquet per run; browser `localStorage` fallback |
| Reports | ReportLab (backend PDF), a small hand-written PDF writer in TypeScript (browser PDF), SHA-256 sealing (Web Crypto / hashlib) |
| Networking | Cloudflare Tunnel (`cloudflared`) from the laptop to `api.mulegraph.000577.xyz` |
| Testing | pytest + httpx, TypeScript `tsc`, `tsx` test scripts, Playwright (headless Chromium) for end-to-end checks |
| CI | GitHub Actions (`.github/workflows/ci.yml`): backend pytest, web typecheck and build |

## Frontend (`web/`)
| Package | Version | Used for |
|---|---|---|
| react / react-dom | 19.3.1 | UI |
| react-router-dom | 7.18.7 | routes `/` and `/app/*` (views lazy-loaded) |
| motion | 15.0.2 | animations: alert cards, agent trace, case map paths, demo captions |
| lenis | 1.3.30 | smooth scrolling on the landing page |
| three | 0.187.0 | WebGL hero: bank / card-network logos orbiting a graph core (own chunk, pauses off-screen, still frame for reduced motion) |
| typescript | 7.0.2 | strict typing for app, shared engines and Worker |
| vite | 8.4.2 | dev server and bundling |
| @vitejs/plugin-react | 6.3.1 | React fast refresh |

No chart or graph library is used: the live transaction graph, force layout, case map, cash-out map and charts are custom SVG / Canvas so they stay small and run inside Cloudflare's limits.

**Shared engines (`web/shared/`, pure TypeScript, run in the browser and in Node tests):**
| File | What it is |
|---|---|
| `generator.ts` | seeded synthetic transaction generator (mulberry32 PRNG); bit-identical to the Python port |
| `validator.ts` | CSV schema validation |
| `features.ts`, `graphQuery.ts`, `paths.ts` | time-indexed graph, 30 leakage-free features, time-respecting path search |
| `rules.ts`, `benchmark.ts` | E1 rules, E2-lite logistic regression, isotonic calibration, chronological benchmark |
| `investigate.ts`, `kb.ts` | 7-node investigation and claim verifier (browser fallback), demo knowledge base |
| `live.ts` | incremental multi-scale streaming detector (funnel, chain, smurf, cycle), ghost candidates, counterfactual |
| `agent.ts` | case agent: hypotheses, tools, rule planner, as-of filtering |
| `api.ts` | typed API contract shared with the backend |

**Web Workers** (`src/lib/*.worker.ts`) run dataset generation, feature computation and graph layout off the main thread.

## Edge (`web/worker/index.ts`, Cloudflare Workers)
- Serves the built SPA as static assets (`not_found_handling` → SPA routing).
- Proxies `/api/v1/*` to `BACKEND_URL` (https only), adds `Authorization: Bearer <BACKEND_TOKEN>` from a Worker secret, allows GET/POST/PUT/DELETE, times out after 25 s (70 s for investigations).
- `/api/health` reports whether the backend is configured and reachable; when it is not, the UI keeps using in-browser engines.
- Why Cloudflare: free plan, global edge, no server to maintain; heavy compute is kept out of the Worker (10 ms CPU limit) and done in the browser or on the backend.

## Backend (`backend/`)
| Package | Version | Used for |
|---|---|---|
| fastapi | 0.166.0 | REST API (`/api/v1/...`), request validation |
| uvicorn | 0.56.0 | ASGI server |
| pydantic / pydantic-settings | 2.14 / 2.16 | schemas, `MULEHUNTER_*` environment configuration |
| SQLAlchemy | 2.1.10 | SQLite ORM (tables: runs, alerts, feedback, audit_logs, live_cases) |
| pandas / numpy / pyarrow | 3.1 / 2.5 / 26.0 | data frames, feature matrices, Parquet storage |
| networkx | 3.7 | PageRank, betweenness approximation |
| scikit-learn | 1.10.0 | metrics (PR-AUC, ROC-AUC), isotonic regression |
| xgboost | 3.4.1 | E2 gradient-boosted trees |
| torch (CPU) | 2.15.0 | E3 GraphSAGE / GATv2 and E4 temporal GNN written in plain PyTorch (no PyG) |
| sentence-transformers | 6.3.0 | MiniLM embeddings for dense retrieval (optional `local` extra) |
| chromadb | 1.5.9 | persistent local vector store (optional `local` extra) |
| reportlab | 5.1.3 | investigation report PDFs |
| pypdf | 7.3.1 | extracting passages from regulator PDFs when building the knowledge base |
| pytest / httpx | 9.2 / 0.29 | tests (26), API test client |

**API endpoints:** `/healthz`, `/readyz`, `GET /api/v1/capabilities`, `POST /api/v1/ingest/generate`, `POST /api/v1/ingest/upload`, `POST /api/v1/pipeline/run`, `GET /api/v1/pipeline/metrics`, `GET /api/v1/runs/{id}` (+ `/csv`), `GET /api/v1/alerts`, `POST /api/v1/alerts/{id}/feedback`, `GET /api/v1/alerts/{id}/export`, `GET /api/v1/graph/subgraph/{account}`, `POST /api/v1/investigate/{alert}`, `POST /api/v1/agent/plan`, `PUT/GET /api/v1/live-cases[/{case_id}]`.

**Security controls:** bearer-token auth on every `/api/v1` route, per-minute rate limits (normal and heavy routes), request-body and upload size limits, OpenAPI docs off by default, secrets only in `backend/.env` / Worker secrets (git-ignored; see `.env.example`).

## AI components
| Component | Technique | Where |
|---|---|---|
| Mule detection (batch) | rules, logistic regression, XGBoost, GraphSAGE, GATv2, GraphSAGE + GRU, isotonic calibration | `backend/src/mulehunter/{scoring,evaluation,models}`, `web/shared/benchmark.ts` |
| Streaming detection | incremental pattern matching at three time scales with latching scores | `web/shared/live.ts` |
| Case agent | tool-using agent with explicit hypothesis state; planner = LLM (validated) or expected-value rules | `web/shared/agent.ts`, `backend/src/mulehunter/llm/planner.py` |
| Retrieval-augmented reports | hybrid BM25 + MiniLM retrieval over regulator guidance; 7-node workflow; programmatic claim verifier | `backend/src/mulehunter/{rag,agents,llm}` |
| LLM routing | runtime model discovery, ranking, cooldowns on quota / errors, per-attempt and total time budgets | `backend/src/mulehunter/llm/router.py` |

**LLM providers (all optional, free tiers):**
| Provider | Typical model | Link |
|---|---|---|
| Groq | `openai/gpt-oss-120b`, Llama 3.3 70B | https://console.groq.com |
| Cloudflare Workers AI | Llama / gpt-oss models via REST | https://developers.cloudflare.com/workers-ai/ |
| Google AI Studio | `gemini-flash-latest` / `gemini-pro-latest` | https://aistudio.google.com |

With no keys the system works fully: report drafting falls back to a template and agent planning to rules.

## Tooling
| Tool | Purpose |
|---|---|
| `npx tsx scripts/*.mts` | LIVE detection tests, red-team matrix, agent tests, IBM streaming run, side-data generator |
| `backend/scripts/*.py` | multi-seed benchmark, IBM stats / extraction / evaluation, KB builder, LLM provider check |
| Playwright (playwright-core + headless Chromium) | end-to-end checks of the deployed site at desktop and phone width |
| GitHub Actions | CI on push / pull request |
| Docker (`backend/Dockerfile`) | optional container build of the API |
