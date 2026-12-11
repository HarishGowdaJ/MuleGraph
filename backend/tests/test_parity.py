"""Golden parity against the TypeScript engines (fixtures from scripts/export_golden.mts)."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from mulehunter.graph.features import FEATURE_NAMES, compute_features
from mulehunter.graph.index import build_index
from mulehunter.ingestion.generator import generate_dataset, to_csv
from mulehunter.ingestion.validator import validate_csv
from mulehunter.scoring.e1 import score_all

G = json.loads((Path(__file__).parent / "fixtures/golden.json").read_text())


@pytest.fixture(scope="module")
def ix():
    g = generate_dataset(42, 600, 10)
    csv = to_csv(g.rows)
    assert hashlib.sha256(csv.encode()).hexdigest() == G["sha"] and len(g.rows) == G["rows"]
    clean, _, _ = validate_csv(csv)
    return build_index(pd.DataFrame(clean))


def test_feature_names_and_ids(ix):
    assert FEATURE_NAMES == G["names"]
    assert list(ix.by_acc) == G["ids"]


def test_features_match_typescript(ix):
    ft = compute_features(ix, ix.t1)
    ts = np.array(G["feat"]).reshape(len(G["ids"]), -1)
    bad = [n for j, n in enumerate(FEATURE_NAMES) if not np.allclose(ft.data[:, j], ts[:, j], rtol=1e-6, atol=1e-6)]
    assert not bad, f"features differ from TS: {bad}"


def test_e1_scores_match_typescript(ix):
    sc = score_all(compute_features(ix, ix.t1))
    assert np.allclose([s.score for s in sc], [x[0] for x in G["scores"]], atol=1e-6)
    assert [s.rule for s in sc] == [x[1] for x in G["scores"]]
    assert [s.hard for s in sc] == [x[2] for x in G["scores"]]


def test_leakage_future_rows_do_not_change_features(ix):
    """Features at t must equal features computed on a dataset truncated at t (non-global features only)."""
    cut = G["cut"]
    full = compute_features(ix, cut)
    keep = [i for i, t in enumerate(ix.ms) if t <= cut]
    df = pd.DataFrame({"transaction_id": [ix.tid[i] for i in keep], "source_account": [ix.src[i] for i in keep], "destination_account": [ix.dst[i] for i in keep],
                       "amount": [ix.amt[i] for i in keep], "currency": [ix.cur[i] for i in keep], "timestamp": [pd.Timestamp(ix.ms[i], unit="ms", tz="UTC").strftime("%Y-%m-%dT%H:%M:%S.%fZ") for i in keep],
                       "channel": [ix.ch[i] for i in keep]})
    trunc = compute_features(build_index(df), cut)
    pos = {a: i for i, a in enumerate(full.ids)}
    local = [j for j, n in enumerate(FEATURE_NAMES) if n not in ("pagerank", "betweenness_approx", "nbr_mean_out_vel", "nbr_max_pass_through")]
    for i, a in enumerate(trunc.ids):
        assert np.allclose(trunc.data[i, local], full.data[pos[a], local], atol=1e-9), a


def test_features_at_earlier_time_match_typescript(ix):
    ft = compute_features(ix, G["cut"])
    ts = np.array(G["feat2"]).reshape(G["ids2"], -1)
    assert ft.data.shape == ts.shape
    assert np.allclose(ft.data, ts, rtol=1e-6, atol=1e-6)
