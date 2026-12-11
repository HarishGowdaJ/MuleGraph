# MuleHunter AI — web

React 19 + TypeScript (Vite) on Cloudflare Workers (static assets + a small TS Worker). Animation: `motion`, `lenis`.
Synthetic data only. Scores indicate anomalous patterns, not guilt. Human review required.

## Run / deploy
```bash
npm install
npm run dev        # http://localhost:5173
npm run typecheck
npm run deploy     # build + wrangler deploy (custom domain in wrangler.jsonc)
```

## Architecture
- `src/pages`, `src/sections` — marketing site (hero, pipeline, typologies, causality scrubber, benchmarks, verifier demo).
- `src/app` — analyst app: Dataset, Network, Alerts, Copilot, Benchmarks, Feedback (routes lazy-loaded).
- `shared/` — pure TS engines used by the browser (and testable in Node): generator, validator, graph index, 30 leakage-free features,
  E1 rules, time-respecting path finder, benchmark + isotonic calibration, evidence bundle + claim verifier, demo KB, API contract (`api.ts`).
- `src/lib/*.worker.ts` — browser Web Workers so heavy compute never touches the Cloudflare Worker (free-plan 10 ms CPU limit).
- `worker/index.ts` — `/api/health`; `/api/v1/*` reverse proxy to `BACKEND_URL` (503 `backend_not_configured` when unset → UI keeps using in-browser engines).

## Attaching the FastAPI backend
1. Implement the endpoints in `shared/api.ts` (`ENDPOINTS`).
2. Set `"vars": { "BACKEND_URL": "https://your-backend.example.com" }` in `wrangler.jsonc` (https only) and
   `npx wrangler secret put BACKEND_TOKEN` (sent as a Bearer token).
3. `/api/health` then reports `engine: "backend"` and the app shell shows it. Views are still wired to the in-browser engines; switching each
   view to the backend is the remaining integration work.

## Known limits
- Feedback and audit logs live in browser storage only; the knowledge base is paraphrased demo content, not FATF/FinCEN excerpts.
- Only E1 and a logistic-regression E2-lite are real; XGBoost, GraphSAGE/GATv2 and the temporal GNN need the Python backend.
