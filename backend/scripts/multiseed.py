"""Multi-seed benchmark: python scripts/multiseed.py [--difficulty hard|standard] [--seeds 42 43 44 45 46] [--out ../docs/multiseed_hard.json]"""
import argparse, json, statistics as st, sys, time
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from mulehunter.evaluation.benchmark import run_benchmark  # noqa: E402
from mulehunter.graph.index import build_index  # noqa: E402
from mulehunter.ingestion.generator import generate_dataset, to_csv  # noqa: E402
from mulehunter.ingestion.validator import validate_csv  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--difficulty", default="hard")
ap.add_argument("--seeds", type=int, nargs="+", default=[42, 43, 44, 45, 46])
ap.add_argument("--out", default="../docs/multiseed_hard.json")
a = ap.parse_args()
runs = []
for seed in a.seeds:
    t = time.time()
    clean, _, _ = validate_csv(to_csv(generate_dataset(seed, 5000, 30, None, a.difficulty).rows))
    r = run_benchmark(build_index(pd.DataFrame(clean)), seed)
    runs.append({"seed": seed, "posTest": r["split"]["posTest"], "models": {m["id"]: {k: m[k] for k in ("prAuc", "rocAuc", "p50", "r50", "ece", "fpHubs")} for m in r["models"]}})
    print(f"seed {seed} done in {time.time() - t:.0f}s, positives={r['split']['posTest']}", flush=True)
summary = {}
for mid in runs[0]["models"]:
    summary[mid] = {}
    for k in ("prAuc", "rocAuc", "p50", "r50", "ece", "fpHubs"):
        v = [x["models"][mid][k] for x in runs]
        summary[mid][k] = {"mean": st.mean(v), "std": st.stdev(v) if len(v) > 1 else 0.0, "min": min(v), "max": max(v)}
Path(a.out).write_text(json.dumps({"difficulty": a.difficulty, "seeds": a.seeds, "runs": runs, "summary": summary}, indent=1))
print("wrote", a.out)
