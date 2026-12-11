# MuleHunter AI — Frontend Roadmap

Stack: Vite + React 19 + TypeScript, `motion` (animation), `lenis` (smooth scroll),
Canvas 2D for graph visuals. Deployed on Cloudflare Workers (static assets + TS Worker).

| Phase | Scope | Status |
|-------|-------|--------|
| 0 | Foundation: Vite/Workers config, design tokens, smooth scroll, motion primitives | done |
| 1 | Marketing/story site: hero graph, scrolly pipeline, typology lab, causality scrubber, benchmarks, verifier demo, API/views, governance | done |
| 2 | App shell + routing, **View 1** dataset generate/upload, quality report, stats (Worker endpoints) | done |
| 3 | **View 2** interactive directed network graph, amount-weighted edges, time slider | done |
| 4 | **View 3** ranked alerts table, feature drivers, transaction timeline, time-respecting paths | done |
| 5 | **View 4** investigation copilot: 7-node LangGraph trace, cited passages, Q&A | done |
| 6 | **Views 5 & 6** benchmark table + PR curves; analyst feedback; PDF/CSV export | done |
| 7 | FastAPI integration via Worker proxy, a11y audit, perf budget, Lighthouse, deploy | partly done (proxy, a11y, perf); backend + real KB pending |

Guardrails shown in UI everywhere: synthetic data only, scores are not guilt, human review required.
