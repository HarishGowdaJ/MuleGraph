# MULEHUNTER LIVE (offline real-time detection)

Open **/app/live** (first item in the sidebar, or "Try MULEHUNTER LIVE" on the homepage).

## What it does
1. Loads `normal_transactions.csv` (1,585 transactions) as history: the detector builds its rolling per-account state and the graph shows the last 24 h.
2. **Start live feed** replays `mule_transactions.csv` row by row (1× = 1.5 tx/s; 5×, 10×, 50×; pause/resume with the button or the space bar).
3. The detector ingests each transfer incrementally. It scores *evidence*, never a single transfer. A cluster is **watching** (≥0.15), **suspicious** (≥0.5) or an **alert** (≥0.7); scores only rise, so an alert does not vanish when the window slides.
4. The network lights up (amber → orange → red), alert cards list the supporting evidence, and a banner announces each new alert.
5. When the replay ends, a ground-truth check compares the alerts with `scenario_label` (used **only** for this scoring, never by the detector).

**★ Guided demo** (next to Reset) plays the whole story with captions, for presenting: history → live feed (10×, pauses on the first alert) → the alert and its evidence → the case agent investigating (runs by itself; the LLM planner is used when the backend is up) → the conclusions → case map with the disruption simulation → where the money left (at alert time: nothing withdrawn yet) → later the same day (the feed fast-forwards 7 h and the agent re-runs with the complaints and withdrawals known by then) → red-team and next-best evidence → the analyst's decision (not recorded automatically). Steps that wait for something advance on their own; Next / → moves on, Esc exits, and Finish restores your speed and pause settings and resumes the feed. It takes about 45 s plus talking time.

Second mode, **Full replay from empty**, replays `live_demo_combined.csv` from an empty state. **Load CSV… / Paste CSV** replaces the injected feed (required columns: `transaction_id, source_account, destination_account, amount, timestamp`; `currency`, `channel`, `scenario_label` optional; any account/transaction ID format). In injection mode the rows must be later than the baseline end (2026-12-10 06:39 UTC).

**◉ Watch a file…** (Chrome/Edge on a computer) picks a CSV on your machine and re-reads it every second; rows you add and save are ingested live, in time order, without uploading anything. Step-by-step demo with ready-to-paste rows: [LIVE_FILE_DEMO.md](LIVE_FILE_DEMO.md).

## Detectors (shared/live.ts, pure TypeScript)
| Pattern | Evidence (×1 time scale) |
|---|---|
| Funnel | ≥3 distinct senders into one account in 3 h; then % of funds forwarded (paying out much more than came in counts *against*), holding time, fan-out; weighted down when the senders are busy accounts (business sweeps); in the slow (multi-day) variants, payments to merchant-like accounts (≥10 distinct payers, almost no payments out) are spending, not forwarding |
| Layering chain | consecutive hops (≤30 min apart) each forwarding 70–115 % of the previous amount (noisy hops count for less); ≥3 hops to alert |
| Split & reconverge | one source → ≥3 near-equal pieces (spread ≤20 %) within 1 h; recipients forwarding to the same account |
| Cyclic wash | a transfer closes a 3–4 account, time-ordered loop with amounts within 70 % of each other |

**Multi-scale.** Every detector also runs with all windows and speed thresholds stretched ×8 (≈ a day) and ×24 (≈ three days). Slow matches are scaled by 0.92 / 0.85 and say so in the alert reasons ("slow variant…"), so they need a stronger structure to alert. Slow windows only open or refresh a cluster at ≥ 0.4, so they do not add low-level "watching" noise (the normal baseline still lights 25 accounts, as before).

## Robustness (red-team) and false alarms
`npx tsx scripts/redteam_matrix.mts` replays each mule scenario in harder variants over the normal baseline:

| Variant | before | after |
|---|---|---|
| original, 2×, split in 3 | 4/4 each | 4/4 each |
| 4× slower | 2/4 | 4/4 |
| 8× slower, 24× (days), random delays ≤3 h per step | 0/4 each | 4/4 each |
| amounts ±15 % | 3/4 | 4/4 |
| amounts ±30 % | 2/4 | 3/4 (the layering chain is missed) |
| **total / false alerts** | **19/36, 0** | **35/36, 0** |

The first multi-scale version raised a false alert on the baseline: a payment aggregator (15 merchant sweeps each morning, supplier wires through the day) is structurally a slow funnel. The fix was the two funnel rules above (busy senders, paying out more than received), not a threshold bump. Later, a person repaid by five friends who then shopped for about that amount raised a slow-funnel alert; merchant payments no longer count as forwarding in the slow variants (fast variants still count them, so quick cash-outs through a busy collection account are still seen). The red-team matrix (35/36, 0 false) and the IBM run (69 alerts, 16 with laundering) are unchanged.

**Real-format stress test** (`npx tsx scripts/ibm_live.mts 300000`, local only): the first 300,000 transfers of the IBM AMLworld slice (0.53 % laundering-tagged).

| | alerts | containing laundering | precision |
|---|---|---|---|
| before | 2 | 0 | 0 |
| after | 69 | 16 | 0.23 (≈ 44× the base rate) |

That is 69 alerts in about a day of traffic for a bank of about a million accounts, which is a reviewable volume. Most real laundering in that slice is still not alerted, and the IBM typologies differ from ours, so this shows the detector is not just firing at random; it does not show high recall. Cost rose from ≈ 0.02 to ≈ 0.05 ms per transfer on the demo (87 µs on IBM's denser graph). Counterfactual and red-team replays only re-run transfers that touch the cluster's accounts (same scores, ~50× faster).

## Case agent (click an alert)
One agent replaces separate add-on features. It tracks three questions (**shared control**, **victim-funded**, **legitimate explanation**; belief −1…+1, shown as transparent evidence lists, not probabilities) and repeatedly picks the tool most likely to settle the least-certain one:

| Tool | Idea it covers | Data |
|---|---|---|
| Follow the money | leads ranked by traced amount, transaction-based ghost leads | transactions |
| Match scam complaints | scam-to-mule victim correlation, campaign hint across alerts | `public/live/complaints.csv` |
| Check shared identity signals | ghost network: shared device / phone / IP, ignoring identifiers shared by >8 accounts | `public/live/identity_signals.csv` |
| Compare with own history | living behavioural identity: fresh accounts, payers acting out of character | transactions |
| Cash-out & recovery | cash-out geography + recovery prioritizer: per end point, how much was moved on, withdrawn in cash, converted to crypto, and how much may still be held (upper bound, not a balance), ranked; several accounts emptied at one terminal within 2 h, or one card in two distant cities faster than travel allows, count towards shared control (terminals used by >8 customers are ignored; withdrawals matching an account's own habits count towards a legitimate explanation); schematic city map | transactions + `public/live/cashouts.csv` |
| Simulate disruption | counterfactual simulator: share of observed flow each account carries, unrelated activity it also has, decisive transfers; "Observed / Without X" on the case map | transactions |
| Red-team the detection | adversarial lab: replays slower, spread-out, noisy and split variants | transactions |
| Rank missing evidence | next-best-evidence agent (e.g. current balances for accounts that may still hold funds, terminal footage, crypto-desk KYC) | — |

**Planner.** With the laptop backend up, `POST /api/v1/agent/plan` asks the LLM router (Groq → Workers AI → Gemini) for the next tool. It receives only hypothesis titles/levels and tool descriptions — no account IDs, amounts or transactions — and its answer is validated (offered tool or stop; reasons mentioning identifiers or amounts are rejected). On any failure the browser's rule planner takes over for the rest of the case. Decision-support tools (disruption, red-team, cash-out & recovery) always run once before closing. Every fact on the board is computed deterministically in `web/shared/agent.ts`.

**As of the review time.** A case is investigated with what was known at the latest observed transfer: complaints filed, cash withdrawn or devices first seen later are not used (the board shows "as of …"); re-running later includes them. At the funnel's alert nothing has been withdrawn yet, which is what the recovery ranking is for.

**Side data is synthetic** (`web/scripts/make_sidecar.mts`, seed 7): planted links (one handset behind the funnel and split networks; one phone behind the cycle; complaints for the funnel and chain payers; the funnel's end points emptied at one Pune ATM and a cash agent, one card then used in Kolkata 45 min later; the chain's end converting to crypto; the split's collector withdrawing part) plus decoys (office IP shared by 40 payroll staff, shared home routers, unrelated complaints, a mall ATM used by 30 ordinary customers, a customer who travels between cities over days) and a deliberate gap (no identity records for the layering-chain accounts). It demonstrates the workflow, not detection power. Expected outcomes are checked by `npx tsx scripts/test_agent.mts`.

**Analyst decision and case file.** After the agent finishes, the analyst picks *Escalate for investigation*, *Request more evidence* or *Close: not suspicious*, with a required reason (≥ 10 characters) and optional initials. The decision and an audit trail (agent run, each step and who chose it, the result, the decision, exports) are kept in this browser (`localStorage`, last 30 cases) and shown again when the case is reopened. **⤓ Case file** downloads a PDF or JSON (`mulehunter.live-case/1`) with the alert, questions and evidence, agent trace, evidence requests, decision and audit trail. A SHA-256 over the JSON (without the hash field) lets a reviewer check it was not edited. There is deliberately no option to restrict or freeze an account.

**Shared case store.** When the laptop backend is up, recording a decision also sends the sealed case file to `PUT /api/v1/live-cases/{case_id}` (bearer token added by the Worker; SQLite table `live_cases`). The server re-computes the SHA-256 and stores `seal_ok`; a revised decision becomes a new version with the previous one kept in `history`, and each save is written to `audit_logs`. Notes must be ≥ 10 characters, the decision must be one of the three options (anything else, e.g. "freeze", is rejected), and files over 1 MB are refused. `GET /api/v1/live-cases` feeds the **Case queue** on the LIVE page: every analyst's decisions, outcome bars per pattern (escalate / more evidence / close), and links that reopen the case. A case opened by another analyst shows the decision on file. Without the backend the queue and decisions fall back to this browser only, and the page says so. Outcomes are not used to retrain anything automatically.

Nothing on the board recommends or takes action against an account; an analyst decides.

## Limits (be honest in a demo)
- The thresholds were tuned on this small synthetic dataset plus the red-team variants, so 35/36 and 0 false alerts show the pipeline works, not how it generalises; the IBM run is the only outside check. Other legitimate traffic (for example batch refunds) can look like a funnel or split.
- Everything runs in the browser; there is no backend streaming. "Offline" means no network is needed once the page is loaded.
- Scores are anomaly indicators for analyst review, not findings about anyone. No automated action is taken.
