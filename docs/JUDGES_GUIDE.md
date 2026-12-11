# MULEHUNTER AI — guide for judges and reviewers

**One line:** MULEHUNTER spots money-mule networks in a live payment stream minutes after they form, then an AI case agent investigates each alert, shows its evidence, finds where the money went and what may still be recoverable — and a human makes every decision.

Live: **https://mulegraph.000577.xyz** → open **LIVE** (`/app/live`) and press **★ Guided demo**.

---

## 1. Why it matters
- Mule accounts are the cash-out layer of UPI / instant-payment scams: victims pay, money hops through several accounts within minutes, then leaves as cash or crypto.
- Each single transfer looks harmless. The pattern exists only **across accounts and over time** — a graph problem, under time pressure.
- Banks need two things at once: **early detection** (before cash-out) and **explanations an investigator can trust** (no black boxes, no invented facts).

## 2. What is new here
| Idea | Why it is different |
|---|---|
| **Streaming graph detection in the browser** | Four mule typologies detected incrementally at three time scales (~0.05 ms per transfer, no server needed). The funnel alert fires 23 min after the first victim payment, *before any money is withdrawn*. |
| **One agentic investigator instead of eight dashboards** | The case agent keeps three hypotheses (shared control / victim-funded / legitimate explanation), chooses its own tools, and stops when nothing would change the picture. Ghost accounts, complaints, devices, cash-out geography, recovery, counterfactual disruption and red-teaming are its tools — not separate screens. |
| **LLM with guard-rails** | The LLM only chooses *which check to run next* and drafts prose. It never sees account IDs or amounts when planning, never classifies, and every claim it writes is verified against the evidence (IDs, every number, banned accusatory words). |
| **No time travel** | Features and the agent use only data available at that moment. The demo shows it: at alert time no complaints exist yet; "later the same day" the agent re-runs and the picture changes. |
| **Honest evaluation** | We report an independent dataset (IBM AMLworld) where our hand-written rules fail (at chance) and XGBoost wins — the opposite of our own benchmark, where GNNs win. |
| **Human decision, sealed record** | Escalate / more evidence / close with a mandatory reason; SHA-256-sealed case file, version history and audit trail. There is no freeze button by design. |

## 3. Five-minute demo script
| Time | Do | Say |
|---|---|---|
| 0:00 | Open `/app/live`, press **★ Guided demo** | "Three days of normal banking are loaded as history. Nothing is flagged." |
| 0:20 | Feed starts (auto) | "New transfers stream in. Amber = watching, orange = suspicious. One transfer never raises an alert." |
| 0:40 | Feed pauses on the first alert | "Fan-in/fan-out funnel: six people paid one account in 20 minutes, 76 % was forwarded within ~20 minutes. Raised 23 minutes after the first payment." |
| 1:10 | Agent runs (auto) | "One agent investigates. Each step it says *why* it picked that check. With the backend up an LLM chooses; it never sees account numbers or amounts." |
| 1:50 | Questions panel | "Shared control supported — one handset opened these accounts. Legitimate explanation not supported. Victim-funded still open: no complaints have been filed yet." |
| 2:20 | Case map, "Without …" view | "Counterfactual: grey flow would not have moved without the hub. Decision support, not an action." |
| 2:50 | Where the money left | "At the alert, nothing had been withdrawn: ₹31,920 still traceable, ranked by account. That is the window early detection buys." |
| 3:20 | Later the same day (auto re-run) | "Seven hours later: four complaints, cash withdrawn at one Pune ATM, one card used in Kolkata 45 minutes later — impossible travel. ₹8,080 may still be held. Victim-funded is now supported." |
| 4:00 | Red-team + next-best evidence | "The agent attacks its own detection with slower, noisier, split variants, then ranks the records an investigator should request." |
| 4:30 | Decision panel | "A person decides, with a reason. The case file is sealed and shared. MULEHUNTER never freezes an account." |

If time allows: **Benchmarks** view (E1–E5 table) and **Copilot** with "simulated hallucination" mode to show the verifier rejecting an invented number.

## 4. What is real and what is simulated
| Real (working code, measured) | Simulated / synthetic |
|---|---|
| Streaming detector, red-team matrix (35/36, 0 false alerts) | All transaction data (our generator, LIVE demo CSVs, IBM's simulator) |
| Case agent logic, as-of filtering, counterfactuals | Identity signals, complaints and cash-outs (planted links + decoys, labelled on screen) |
| E1–E5 models and chronological benchmark on two datasets | City positions on the cash-out map are schematic |
| RAG over real FinCEN / FCA / FATF documents with citations | "Simulated hallucination" modes in Copilot (to demo the verifier) |
| LLM planning and drafting via Groq / Workers AI / Gemini | — |
| Shared case store, sealing, audit log | — |

## 5. Key numbers (with context)
| Claim | Number | Caveat |
|---|---|---|
| LIVE detects all demo patterns | 4 / 4, 0 false alert clusters, 14–57 min to alert | small synthetic demo set |
| Robust to evasion | 35 / 36 harder variants detected, 0 false alerts | thresholds tuned on this data; known miss: chain with ±30 % amounts |
| Works on outside data (streaming) | IBM stream: 69 alerts, precision 0.23 vs 0.005 base rate | rule engine on a stream, not a trained model |
| Graph ML beats rules (own data) | GATv2 PR-AUC 0.58 ± 0.13 vs rules 0.02 (5 seeds) | synthetic hard mode |
| Independent benchmark | IBM: XGBoost PR-AUC 0.29 (48× base rate); rules at chance | one window, one seed |
| Calibration | ECE ≈ 0.004–0.009 for calibrated models | rare positives make ECE look good |
| Cost | LIVE ~0.05 ms per transfer in the browser; site on Cloudflare free plan | backend runs on a laptop |

## 6. Likely questions
**Is the AI deciding who is a criminal?**
No. Scores flag anomalous patterns for review. The agent's beliefs are transparent evidence lists, not probabilities of guilt. A human records every decision with a reason, and the product has no freeze / restrict action.

**Where is the "agentic AI"?**
The case agent: it holds state (three hypotheses), chooses among eight tools by expected value (or an LLM chooses, validated against the allowed list), observes results, updates beliefs, and decides when to stop. Decision-support checks always run before it closes.

**What stops the LLM from hallucinating?**
It is never a source of facts. In planning it sees only hypothesis names and levels. In reports, a deterministic verifier checks every ID and every number against the evidence bundle, bans accusatory words, sends errors back for a redraft (max 2), then deletes unsupported sentences.

**How do you avoid data leakage?**
Features at time *t* use only earlier transactions; the benchmark is strictly chronological and tests only on rings first seen after the calibration window; the case agent ignores records dated after the review time.

**Why do results differ between datasets?**
Because typologies differ. Our rules encode our synthetic typologies and do not transfer to IBM's simulator; we report that openly. It is why the system uses several model families and calibration rather than one "best model".

**Would this work at a real bank?**
The architecture would (streaming detector + models + agent + human decision), but thresholds and models must be re-trained and validated on the bank's own labelled data, with model-risk governance. Nothing here has been tested on real customer data.

**What about privacy?**
No real data is used. Uploaded CSVs never go to an external LLM unless explicitly enabled. The LLM planner gets no identifiers. Dense retrieval runs locally. Secrets are kept out of git (`.env.example` documents them).

**Can it scale?**
LIVE processes a transfer in ~0.05 ms (≈ 20,000 / s on one browser thread) with bounded memory (old edges pruned). Production would run the same incremental logic on a stream processor; the models run in batch on the backend.

**What would you build next?**
Train the streaming thresholds on real labelled data; add the missed noisy-chain variant to training; connect real complaint (e.g. national cybercrime portal) and device feeds under proper agreements; put access control (Cloudflare Access / SSO) in front of the analyst app.

## 7. Limitations (we say these out loud)
- All data is synthetic; nothing proves real-world accuracy.
- LIVE thresholds were tuned on the demo data and red-team variants; the IBM stream is the only outside check.
- The side data for the agent has links planted on purpose — it demonstrates the workflow, not detection power.
- The backend runs on a laptop behind a tunnel; when it is off, the site falls back to in-browser engines (no LLM, no shared case store).
- The analyst app has no login yet (planned: Cloudflare Access).

## 8. Where to look in the code
| Topic | File |
|---|---|
| Streaming detector | `web/shared/live.ts` |
| Case agent | `web/shared/agent.ts`, UI `web/src/app/CaseAgent.tsx` |
| LLM planner (backend, validation) | `backend/src/mulehunter/llm/planner.py` |
| Features (leakage-free) | `backend/src/mulehunter/graph/features.py`, `web/shared/features.ts` |
| Models and benchmark | `backend/src/mulehunter/evaluation/benchmark.py`, `models/gnn.py` |
| Report workflow + verifier | `backend/src/mulehunter/agents/investigate.py` |
| Retrieval | `backend/src/mulehunter/rag/` |
| Shared case store | `backend/src/mulehunter/api/live_cases.py` |
| Tests | `backend/tests/`, `web/scripts/test_*.mts`, `web/scripts/redteam_matrix.mts` |

More: `PROJECT_OVERVIEW.md`, `TECH_STACK.md`, `DATASETS.md`, `LIVE.md`, `LIVE_FILE_DEMO.md`, `EVALUATION.md`, `IBM_EVAL.md`.
