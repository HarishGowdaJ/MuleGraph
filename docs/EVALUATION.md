# Multi-seed evaluation (hard mode)

Synthetic data only. Hard mode, 5,000 accounts, 30 days, seeds 42-46, full chronological protocol per seed
(train <= day 18, calibrate day 19-23, test day 24-30 on rings first seen after day 23). Reproduce:
`cd backend && python scripts/multiseed.py --difficulty hard` (about 10 minutes). Raw numbers: `multiseed_hard.json`.

## Mean ± standard deviation over 5 seeds (sorted by PR-AUC)
| Model | PR-AUC | ROC-AUC | R@50 | ECE | Hub FPs |
|---|---|---|---|---|---|
| E3 GATv2 | 0.58 ± 0.13 | 0.95 ± 0.06 | 0.73 ± 0.20 | 0.004 ± 0.001 | 0 |
| E3 GraphSAGE | 0.42 ± 0.21 | 0.97 ± 0.01 | 0.54 ± 0.11 | 0.009 ± 0.004 | 4 |
| E4 temporal GNN | 0.41 ± 0.24 | 0.93 ± 0.09 | 0.56 ± 0.10 | 0.004 ± 0.003 | 2 |
| E2-lite uncalibrated | 0.18 ± 0.14 | 0.87 ± 0.06 | 0.28 ± 0.15 | 0.233 ± 0.035 | 105 |
| E2 XGBoost | 0.18 ± 0.13 | 0.93 ± 0.02 | 0.31 ± 0.19 | 0.007 ± 0.003 | 1 |
| E2-lite LR | 0.16 ± 0.13 | 0.86 ± 0.06 | 0.26 ± 0.11 | 0.007 ± 0.003 | 0 |
| E5c LR no hold/pt | 0.14 ± 0.11 | 0.86 ± 0.05 | 0.24 ± 0.12 | 0.008 ± 0.003 | 0 |
| E5b E1 no structure | 0.03 ± 0.02 | 0.54 ± 0.04 | 0.09 ± 0.07 | 0.007 ± 0.004 | 8 |
| E1 rules | 0.02 ± 0.02 | 0.54 ± 0.04 | 0.09 ± 0.07 | 0.007 ± 0.004 | 8 |
| E5d LR no structure | 0.01 ± 0.01 | 0.62 ± 0.04 | 0.06 ± 0.08 | 0.008 ± 0.004 | 0 |
| E5a E1 no hold/pt | 0.00 ± 0.00 | 0.37 ± 0.07 | 0.00 ± 0.00 | 0.761 ± 0.004 | 1796 |

## PR-AUC per seed
| Seed | positives | E1 | E2x | E2 | E3 | E3g | E4 |
|---|---|---|---|---|---|---|---|
| 42 | 12 | 0.04 | 0.09 | 0.35 | 0.46 | 0.43 | 0.28 |
| 43 | 52 | 0.01 | 0.20 | 0.14 | 0.54 | 0.71 | 0.52 |
| 44 | 25 | 0.04 | 0.31 | 0.21 | 0.61 | 0.71 | 0.72 |
| 45 | 31 | 0.03 | 0.30 | 0.08 | 0.40 | 0.55 | 0.42 |
| 46 | 7 | 0.00 | 0.01 | 0.01 | 0.08 | 0.50 | 0.10 |

## How to read this
- The number of holdout positives swings from 7 to 52 across seeds, so single-seed results are very noisy; trust the means and the spread, not one run.
- With n=5 the standard deviation is a rough guide, not a confidence interval. Rankings whose mean gaps are smaller than the spread should be treated as ties.
- Hard mode is still synthetic. It shows relative behaviour under overlapping amounts and slower rings; it says nothing about real-world accuracy.
- ECE is computed over 10 equal-width bins; models with very few positives have unstable ECE.
- Detection delay is not included here (see the Benchmarks view for single-run values).

## Detection delay (all model families, hard mode, seed 42)
Median hours from an account's first mule-labelled transaction to its first flag, re-scoring the holdout every 12 h from day 23 (GNNs rebuild their daily snapshots at each time). Only 12 holdout positives, so treat this as illustrative, not a confidence interval; the median covers detected accounts only, so read it together with the detected fraction.

| Model | Median delay | Detected |
|---|---|---|
| E1 rules | 3.3 h | 17 % |
| E2 XGBoost | 26.7 h | 25 % |
| E2-lite | 27.3 h | 17 % |
| E3 GraphSAGE | 2.7 h | 50 % |
| E3 GATv2 | 14.7 h | 50 % |
| E4 temporal GNN | 26.3 h | 42 % |

> Also see [IBM_EVAL.md](IBM_EVAL.md): the same protocol on the public IBM AMLworld data, where the rule engine is at chance and results differ markedly from this synthetic benchmark.
