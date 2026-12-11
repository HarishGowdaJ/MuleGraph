# MULEHUNTER AI

Temporal-graph money-mule detection with an agentic AI investigator and a human decision at the end.
**Research prototype — synthetic data only. Scores flag anomalous patterns for analyst review, never guilt; nothing is frozen or reported automatically.**

Live: https://mulegraph.000577.xyz (open **LIVE** and press **★ Guided demo**)

| Start here | |
|---|---|
| [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md) | what the project does, architecture, models, results, how to run |
| [docs/TECH_STACK.md](docs/TECH_STACK.md) | every technology used and why |
| [docs/JUDGES_GUIDE.md](docs/JUDGES_GUIDE.md) | 5-minute demo script, real vs simulated, key numbers, likely questions |
| [docs/DATASETS.md](docs/DATASETS.md) | every dataset with links, licences and how it was used |

## Quick start
```bash
# web app (in-browser engines work without the backend)
cd web && npm install && npm run dev            # http://localhost:5173

# backend (optional: models, RAG, LLM, shared case store)
cd backend && python3 -m venv .venv && . .venv/bin/activate && pip install -e ".[dev]"
cp .env.example .env                            # set MULEHUNTER_BACKEND_TOKEN; LLM keys optional
./run-local.sh                                  # http://127.0.0.1:8080
```
Secrets live only in `backend/.env` and Cloudflare Worker secrets (both git-ignored); see `.env.example` and `web/.dev.vars.example`.
