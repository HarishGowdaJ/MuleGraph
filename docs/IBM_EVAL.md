# Evaluation on IBM AMLworld data (public, synthetic, more realistic than our generator)

**Data.** IBM "Dataset A" (45.4 M transactions among a simulated world of banks, people and companies, January 2019; licence CDLA-Sharing-1.0; downloaded by the project owner from IBM's Box share). It is synthetic, **not** real bank data; the `Is Laundering` tag is produced by the simulator and is transitive (funds that descend from illicit funds are tagged).
Scripts: `backend/scripts/ibm_stats.py` (one pass of counts), `ibm_extract.py` (window extraction), `ibm_eval.py` (benchmark). Raw data stays in `backend/data_external/` (not part of the project).

## What was evaluated (read this before the numbers)
| Choice | Value | Why / effect |
|---|---|---|
| Window | 22–24 Jan 2019 (three ordinary days; the weekly batch days with 1–13 M rows were avoided) | keeps the pipeline tractable |
| Rows kept | transfer formats only: ACH, Cheque, Cash, Wire | credit-card purchases and Reinvestment are not money-mule transfers (Reinvestment has 0 laundering tags in the whole file) |
| Population | transfers whose **both** endpoints have ≥ 2 transfers in the window | 872,085 → 192,252 rows; 1,004,649 → 136,648 accounts. 79 % of accounts had a single transfer and cannot show pass-through or timing. Label-independent but it **enriches positives**: 3,796 of 4,313 laundering rows survive |
| Mule label | account appears (as sender or receiver) in a laundering-tagged transfer; label time = first such transfer | 4,174 positive accounts, many are "natural" laundering (paying staff, suppliers), not just structured patterns |
| Split | chronological, same protocol as the synthetic benchmark: train ≤ 23 Jan 19:00, calibrate to 24 Jan 07:00, test = accounts first laundering-tagged after that | 111,643 / 123,307 / **133,222 test accounts, 798 positives (0.60 %)** |
| Mapping | USD via approximate Jan-2019 FX; ACH→api_transfer, Wire→wire, Cheque→web, Cash→mobile (arbitrary labels) | amounts only matter log-scaled; Cash has a 3.4 % laundering rate vs ≈0.4 % elsewhere |

## Results (single run, seed 42)
| Model | PR-AUC | ROC-AUC | Precision@50 | Flagged (TP) at its threshold | Median delay | Detected |
|---|---|---|---|---|---|---|
| Baseline: degree only | 0.007 | 0.50 | 0.00 | 13,323 (143) | – | – |
| E1 rule engine | 0.005 | 0.50 | 0.04 | 385 (4) | 6.0 h | 0.5 % |
| E2 XGBoost | **0.287** | **0.97** | 0.32 | 212 (100) | 3.0 h | 19.7 % |
| E2-lite logistic regression | 0.030 | 0.89 | 0.06 | 0 (0) | – | 0 % |
| E3 GraphSAGE | 0.111 | 0.95 | 0.10 | 1 (0) | – | 0 % |
| E3 GATv2 | 0.137 | 0.95 | 0.16 | 27 (5) | 7.1 h | 0.9 % |
| E4 temporal GNN | 0.107 | 0.96 | 0.02 | 0 (0) | – | 0 % |

Random PR-AUC = the base rate, 0.006.

## What it shows
1. **The hand-written rule engine does not transfer: it is at chance (ROC 0.50).** Its thresholds describe our synthetic typologies (fan-in/fan-out funnels, pass-through, fast holding), which are not what this simulator's laundering looks like. The strong results on our generator do not carry over.
2. **XGBoost works best here (PR-AUC 0.29, 48× the base rate), but mostly through one feature.** Dropping `amount_cv` (amount variability) cuts PR-AUC from 0.32 to 0.15; dropping the only channel feature changes little (0.28). So the model is mainly learning "laundering transfers have distinctive amount patterns", which may be a property of how IBM's simulator generates them, not necessarily of real mule behaviour. Graph-structure features contribute little.
3. **GNNs rank well (ROC 0.95) but their 0.5 threshold flags almost nothing**; they are weaker than XGBoost on PR-AUC, the reverse of our hard synthetic mode (where GATv2 was best). The ordering of model families is dataset-dependent, so no single "best model" claim is safe.
4. **Detection delay is not meaningful for most rows:** very few holdout positives are ever flagged at the 0.5 threshold. Read it only with the detected fraction.
5. Calibration is good (ECE ≈ 0.001–0.003) simply because positives are rare and scores are low; it says nothing about usefulness.

## LIVE streaming detector on the same data
After multi-scale windows were added to the in-browser LIVE detector (see `LIVE.md`), the first 300,000 transfers of this slice, replayed as a stream, gave 69 alerts, 16 of them containing laundering-tagged transfers (precision 0.23 against a 0.0053 base rate; the previous version raised 2 alerts with no hits). This is separate from the benchmark above: it is a rule engine on a stream, not a trained model.

## Limits
- One window, one seed, one run. Re-running XGBoost on the same data gave PR-AUC 0.317 against 0.287, so differences below ≈ 0.03 are noise.
- The population filter, FX table and channel mapping are my choices (above); a different window or filter will give different numbers.
- Single-transfer accounts are excluded, so this is an evaluation of accounts with some history, not of every account.
- Still synthetic data: it can show that a method is *not* general (the rule engine) but cannot show that it works on real banks.
- The IBM data licence is CDLA-Sharing-1.0; derived CSVs live only in `backend/data_external/derived/` and are not published.
