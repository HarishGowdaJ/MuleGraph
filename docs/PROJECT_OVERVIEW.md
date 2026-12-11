# MULEHUNTER AI — project overview

> Research prototype. **Synthetic data only.** Scores flag anomalous money-movement patterns for a human analyst; they are never a finding of guilt, and nothing in the system freezes, restricts or reports an account automatically.

Live site: **https://mulegraph.000577.xyz** (web app on Cloudflare; the heavy backend runs on the project owner's laptop behind a Cloudflare Tunnel, and the site falls back to in-browser engines when it is offline).

---

## 1. The problem

A **money mule** is an account that receives stolen or scam money and quickly passes it on, so the trail breaks before victims or banks react. Mule networks are a fast-growing part of UPI / instant-payment fraud: victims pay several "collection" accounts, the money is forwarded within minutes through layers of accounts, then withdrawn as cash or converted to crypto.

What makes this hard:

| Difficulty | What it means |
|---|---|
| Speed | Funds can leave the banking system within 30–60 minutes. Batch detection the next day is too late. |
| Graph, not single transactions | Each individual transfer looks normal. The pattern exists only across several accounts and over time. |
| Look-alikes | Payroll, merchant settlements and payment aggregators also fan money in and out. |
| Leakage | Many published models accidentally use future information (labels, later transactions), which inflates accuracy. |
| Trust | An investigator cannot act on a black-box score or on an LLM's made-up claims. |

## 2. What MULEHUNTER does (one sentence per part)

1. **Detects** mule patterns on a transaction graph with leakage-free, time-respecting features and five families of models (rules → gradient boosting → graph neural networks → temporal GNN → ablations).
2. **Streams** transactions in real time (MULEHUNTER LIVE) and raises an alert minutes after a pattern forms, entirely in the browser.
3. **Investigates** each alert with one **AI case agent** that picks its own tools, tracks three hypotheses and shows its evidence.
4. **Explains** with a seven-step report workflow where every claim is checked by a programmatic verifier and cites retrieved regulator guidance (RAG).
5. **Hands over to a human**: an analyst records a decision with a reason; the case file is sealed (SHA-256) and stored with an audit trail.

## 3. User-facing parts

### 3.1 Landing page (`/`)
Animated explainer: hero with animated logo, the detection pipeline, typologies, a "causality scrubber" showing how a pattern forms over time, benchmark results, architecture and governance principles.

### 3.2 Analyst app (`/app/...`)
| View | What the analyst does |
|---|---|
| **Dataset** | Generate a seeded synthetic dataset (accounts, days, difficulty) or upload a CSV; schema validation and a SHA-256 fingerprint of the data. |
| **Network** | Explore the transaction graph (force layout in a Web Worker), click an account to see its neighbourhood and features. |
| **Alerts** | Ranked alerts with risk band, top drivers (feature contributions) and the time-respecting money path. |
| **Copilot** | Run the 7-node investigation on an alert: evidence bundle → retrieval → draft → verifier → revise → final report; export PDF. Includes "simulated hallucination" modes to show the verifier catching invented facts. |
| **Benchmarks** | Chronological train / calibrate / test benchmark of E1–E5 with PR-AUC, ROC-AUC, Recall@50, ECE, hub false positives and detection delay. |
| **Feedback** | Analyst feedback on alerts (confirmed / false positive), stored with an audit log. |
| **LIVE** | Real-time streaming detection, the case agent, case queue and guided demo (below). |

### 3.3 MULEHUNTER LIVE (`/app/live`) — the main demo
- Replays ~1,600 synthetic transfers: 3 days of ordinary banking are loaded as history, then new transfers stream in (1×–50× speed). You can also upload or paste your own CSV.
- An **incremental detector** (pure TypeScript, ~0.05 ms per transfer) looks for four mule typologies:

  | Pattern | What it looks for |
  |---|---|
  | Fan-in / fan-out funnel | many senders → one account → quickly paid out to several accounts |
  | Layering chain | A → B → C → D with similar amounts and short holding times |
  | Smurf split & reconverge | one payer splits money across accounts that then reconverge on a collector |
  | Cycle | money returns to its origin within hours |

  Each pattern is checked at three time scales (1×, 8×, 24× the window) so slowed-down variants are still caught. Accounts glow amber (watching), orange (suspicious) or red (alert) on a live graph; every alert lists its evidence in plain words.
- **Case agent** (click an alert): one agent instead of many separate features. It keeps three hypotheses — *shared control*, *victim-funded*, *legitimate explanation* — each with a belief from −1 to +1, and repeatedly chooses the tool most likely to settle the least-certain one:

  | Tool | What it does |
  |---|---|
  | Follow the money | traces origins → network → end points, ranks leads, shows "ghost" accounts that transact with members but were not flagged |
  | Match scam complaints | links victim complaints to the network |
  | Check shared identity signals | shared devices / phones / IPs, ignoring office or public networks |
  | Compare with own history | new accounts, payers acting out of character |
  | Cash-out & recovery | where money left the system (ATM, cash agent, crypto), impossible travel, shared terminals, how much may still be held |
  | Simulate disruption | counterfactual: how much flow would not have moved without each account |
  | Red-team the detection | replays slower / noisier / split variants to check the alert holds |
  | Rank missing evidence | which records an investigator should request next |

  The tool choice is made by an **LLM planner** when the backend is up (it sees only hypothesis names and levels, never account IDs or amounts) and by a transparent rule planner otherwise. Every fact is computed by deterministic code. The case is evaluated **as of** the moment of review — records dated later are invisible.
- **Analyst decision**: escalate / request more evidence / close, with a mandatory reason. Exported as PDF or JSON with a SHA-256 seal; shared through the backend case store with versioning and an audit trail. There is deliberately **no** freeze or restrict button.
- **Case queue**: all decisions by all analysts, outcome bars per pattern.
- **★ Guided demo**: a 10-step captioned walkthrough for presenting (history → feed → alert → agent → evidence → map → where the money left → "later the same day" re-run → red-team → decision).

## 4. Detection pipeline (batch)

```
CSV / generator ─► validator ─► time-indexed graph ─► 30 leakage-free features at time t ─► models E1–E5 ─► calibrated score ─► alerts
                                                                                                      │
                                     regulator guidance (RAG) ─► 7-node investigation + claim verifier ┘─► report
```

### 4.1 Leakage-free features (30)
Computed for each account using **only transactions before the evaluation time** `t`:
counts in/out over 1 h / 6 h / 24 h / 7 d, burst ratio, pass-through ratio, net retention, in/out sums, median and minimum holding time, in/out degree, unique counterparties, PageRank, approximate betweenness, fan symmetry, two-hop chains, 3-cycles in 24 h, neighbour mean out-velocity, neighbour max pass-through, mean log amount, amount coefficient of variation, night ratio, channel entropy.

### 4.2 Models
| ID | Model | Notes |
|---|---|---|
| E1 | Rule engine | transparent weighted rules on the features; the explainable baseline |
| E2 | XGBoost (150 depth-3 trees) + isotonic calibration; E2-lite logistic regression (also runs in the browser) | class-weighted |
| E3 | GraphSAGE and GATv2 (plain PyTorch, no PyG) | 2 layers, 32 hidden, focal loss, edges visible at time t only |
| E4 | Temporal GNN | shared GraphSAGE encoder over 4 daily snapshots read by a GRU |
| E5 | Ablations | E1/LR without holding-time / pass-through, without graph structure — shows which signal matters |

**Protocol:** chronological split — train ≤ day 18, calibrate days 19–23, test days 24–30 on rings first seen after day 23 (new rings only, no leakage across the split). Metrics: PR-AUC (main metric; positives are rare), ROC-AUC, Recall@50, ECE (calibration), hub false positives (busy legitimate accounts wrongly flagged), detection delay.

### 4.3 Results (honest summary — details in `EVALUATION.md` and `IBM_EVAL.md`)
| Setting | Best model | Key number | What it means |
|---|---|---|---|
| Own generator, hard mode, 5 seeds | E3 GATv2 | PR-AUC 0.58 ± 0.13 (rules: 0.02) | graph models clearly beat rules on overlapping, slower rings |
| IBM AMLworld (public, independent) | E2 XGBoost | PR-AUC 0.29 = 48× base rate; rules at chance | the hand-written rules do **not** transfer; model ranking is dataset-dependent |
| LIVE detector on IBM stream (300k rows) | streaming rules | 69 alerts, precision 0.23 vs base rate 0.005 | the multi-scale streaming detector finds real signal on outside data |
| LIVE red-team (9 variants × 4 patterns) | — | 35 / 36 detected, 0 false alerts | robust to slowing, splitting, noise; one known gap (chain with ±30 % amounts) |

### 4.4 Investigation workflow (7 nodes)
`intake → evidence → retrieval → synthesis → verifier → revise_or_finish (≤ 2 retries) → finalize`

- **Evidence bundle**: scores, drivers, money path, counterparties — the only facts the report may use.
- **Retrieval**: hybrid BM25 + MiniLM dense search over passages from FinCEN, FCA and FATF guidance; each passage keeps its source, page and URL.
- **Synthesis**: an optional free-tier LLM (Groq → Workers AI → Gemini, auto-ranked with fallback) drafts the report; a template drafter is used when no LLM is available.
- **Verifier** (deterministic): every account / transaction / guidance ID must exist in the evidence or retrieval; **every number in the prose must appear in the evidence**; accusatory words ("criminal", "launderer", …) are banned. Failures are fed back for a redraft, then unsupported sentences are removed.

## 5. Responsible-AI design
| Principle | How it is enforced |
|---|---|
| Human in the loop | No automated freeze / restrict / report anywhere; decisions require an analyst and a reason. |
| LLM is never the classifier or a source of facts | Detection is deterministic / trained models; LLM output is verified claim by claim. |
| Data minimisation to LLMs | The agent planner receives no account IDs or amounts; uploaded CSVs are never sent to an external LLM unless explicitly enabled. |
| No leakage | Features and the case agent only use information available at the evaluation / review time. |
| Calibration | Isotonic calibration and ECE reported for every model. |
| Auditability | Audit log for runs, feedback and decisions; sealed case files with version history. |
| Honest evaluation | Results on an independent dataset are reported even where they are worse (rules at chance on IBM). |
| Synthetic data | All demo data is synthetic and labelled so; side data with planted links says so on screen. |

## 6. Architecture

```
Browser ──► Cloudflare Worker (mulegraph.000577.xyz)
              ├─ static React SPA (always online)
              │     └─ in-browser engines: generator, features, E1/E2-lite, benchmark, LIVE detector, case agent (Web Workers)
              └─ /api/v1/* proxy (adds Bearer token) ──► Cloudflare Tunnel ──► FastAPI on the laptop (127.0.0.1:8080)
                                                                               ├─ SQLite (runs, alerts, feedback, audit, live cases)
                                                                               ├─ XGBoost, PyTorch GNNs
                                                                               ├─ ChromaDB + MiniLM retrieval
                                                                               └─ LLM router (Groq / Workers AI / Gemini)
```
If the backend is offline the site still works with the in-browser engines.

## 7. Repository layout
```
backend/                FastAPI service (Python 3.12)
  src/mulehunter/
    api/                app.py (REST API), live_cases.py (shared case store)
    ingestion/          generator (bit-identical port of the browser generator), validator, CSV loader
    graph/              time index, 30 features, time-respecting path finder
    scoring/            E1 rules, pipeline
    models/             GraphSAGE / GATv2 / temporal GNN
    evaluation/         chronological benchmark (E1–E5)
    rag/                retrieval (BM25 + MiniLM/ChromaDB), kb.json
    agents/             7-node investigation, PDF export
    llm/                provider router, report drafter, agent planner
    database/           SQLAlchemy models and session
  scripts/              KB builder, IBM evaluation, multi-seed benchmark, LLM check
  tests/                pytest (26 tests incl. browser/backend parity)
web/                    React 19 + TypeScript, Vite, Cloudflare Worker
  src/pages, sections/  landing page
  src/app/              analyst app views, LIVE, CaseAgent, CaseQueue, DemoGuide
  src/lib/              API client, PDF writer, case files, Web Workers
  shared/               pure-TS engines (generator, features, rules, benchmark, investigate, live detector, agent)
  worker/index.ts       Cloudflare Worker: static assets + API proxy
  public/live/          LIVE demo data (synthetic)
  scripts/              LIVE tests: detection, red-team matrix, agent, IBM stream, side-data generator
dataset/                original LIVE demo CSVs supplied for the project
docs/                   this documentation
```

## 8. How to run

**Web (local):**
```bash
cd web && npm install && npm run dev        # http://localhost:5173
```
**Backend (local):**
```bash
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"                       # add ".[local]" for MiniLM/ChromaDB, ".[gnn]" for PyTorch GNNs
cp .env.example .env                          # set MULEHUNTER_BACKEND_TOKEN; LLM keys optional
./run-local.sh                                # serves 127.0.0.1:8080
```
**Tests:**
```bash
cd backend && pytest -q
cd web && npx tsc -b && npx tsx scripts/test_live.mts && npx tsx scripts/test_agent.mts && npx tsx scripts/redteam_matrix.mts
```
**Deploy the web app:** `cd web && npm run build && npx wrangler deploy` (set the Worker secret with `npx wrangler secret put BACKEND_TOKEN`). Full operations guide: `RUN_AFTER_REBOOT.md`.

## 9. Further reading
| Document | Contents |
|---|---|
| `TECH_STACK.md` | every technology and why it was chosen |
| `DATASETS.md` | every dataset, source link, licence and how it was used |
| `JUDGES_GUIDE.md` | 5-minute demo script, what is real vs simulated, likely questions |
| `LIVE.md` | LIVE detector, red-team, case agent in depth |
| `LIVE_FILE_DEMO.md` | Demo script: add rows to a CSV on your computer and watch LIVE detect them |
| `EVALUATION.md`, `IBM_EVAL.md` | full benchmark tables |
| `KB_SOURCES.md`, `LLM_SETUP.md` | retrieval sources and LLM configuration |
| `RUN_AFTER_REBOOT.md` | operations runbook |
