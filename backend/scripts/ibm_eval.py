"""Benchmark on a window of the IBM AML data (see ibm_extract.py). Usage: python -I-less (needs the package): python scripts/ibm_eval.py <window.csv> <out.json>
Population: transfers whose BOTH endpoints have >= 2 transfers in the window (drops one-off dust accounts). Label-independent, but it changes the population (positives are enriched)."""
import json, sys, time
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from mulehunter.evaluation.benchmark import run_benchmark  # noqa: E402
from mulehunter.graph.index import build_index  # noqa: E402

df = pd.read_csv(sys.argv[1])
raw_rows, raw_acc, raw_pos = len(df), len(set(df.source_account) | set(df.destination_account)), int((df.scenario_label != "normal").sum())
deg = pd.concat([df.source_account, df.destination_account]).value_counts(); keep = set(deg.index[deg >= 2])
df = df[df.source_account.isin(keep) & df.destination_account.isin(keep)].reset_index(drop=True)
t = time.time(); ix = build_index(df)
r = run_benchmark(ix, 42, naive_baseline=True)
r["population"] = {"window_rows": raw_rows, "window_accounts": raw_acc, "window_laundering_rows": raw_pos, "rows": len(df), "accounts": len(set(df.source_account) | set(df.destination_account)), "laundering_rows": int((df.scenario_label != "normal").sum()), "positive_accounts": len(ix.gt)}
for m in r["models"]:
    m.pop("curve", None); m.pop("reliability", None)
Path(sys.argv[2]).write_text(json.dumps(r, indent=1))
print(f"done in {time.time() - t:.0f}s")
for m in r["models"]:
    print(f'{m["id"]:5} prAUC {m["prAuc"]:.3f} rocAUC {m["rocAuc"]:.3f} P@50 {m["p50"]:.2f} R@50 {m["r50"]:.3f} ECE {m["ece"]:.3f} delayH {m.get("detectionDelayH")} detected {m.get("detectedFrac")}')
print(r["split"], r["population"])
