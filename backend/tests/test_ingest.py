import hashlib

import pytest
from fastapi.testclient import TestClient

from mulehunter.ingestion.generator import generate_dataset, to_csv
from mulehunter.ingestion.validator import validate_csv

TS_HASH_5000_SEED42 = "1c631d6191928ece702691f90bc9aae5fb1a81ab8a0763e7b1c88462d712bc85"  # produced by web/shared/generator.ts


def test_generator_matches_typescript_hash():
    g = generate_dataset(42, 5000, 30)
    assert len(g.rows) == 48286
    assert hashlib.sha256(to_csv(g.rows).encode()).hexdigest() == TS_HASH_5000_SEED42


def test_validator_flags_bad_rows():
    csv = ("transaction_id,source_account,destination_account,amount,currency,timestamp,channel\n"
           "T1,ACC00001,ACC00002,10.5,USD,2026-03-01T00:00:00Z,wire\n"
           "T1,ACC00001,ACC00002,10.5,USD,2026-03-01T00:00:00Z,wire\n"
           "T2,BAD,ACC00002,-1,XXX,not-a-date,fax\n")
    clean, q, fatal = validate_csv(csv)
    assert fatal is None and len(clean) == 1 and q["rows"] == 3
    checks = {i["check"] for i in q["issues"]}
    assert {"duplicate_transaction_id", "bad_source_account", "invalid_amount", "unsupported_currency", "invalid_timestamp_utc", "invalid_channel"} <= checks


def test_validator_missing_columns():
    _, _, fatal = validate_csv("a,b\n1,2\n")
    assert fatal and "Missing required columns" in fatal


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("MULEHUNTER_DATABASE_URL", f"sqlite:///{tmp_path}/t.db")
    monkeypatch.setenv("MULEHUNTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("MULEHUNTER_BACKEND_TOKEN", "secret")
    monkeypatch.setenv("MULEHUNTER_LLM_ENABLED", "false")   # tests must never call external LLM providers (the real keys live in .env)
    monkeypatch.setenv("MULEHUNTER_DENSE", "false")
    from mulehunter.config import get_settings
    from mulehunter.llm.router import reset_router
    reset_router()
    from mulehunter.database.session import reset_for_tests
    get_settings.cache_clear(); reset_for_tests()
    from mulehunter.api.app import app
    return TestClient(app)


def test_api_auth_and_generate(client):
    assert client.post("/api/v1/ingest/generate", json={}).status_code == 401
    h = {"Authorization": "Bearer secret"}
    r = client.post("/api/v1/ingest/generate", json={"accounts": 300, "days": 5}, headers=h)
    assert r.status_code == 200
    j = r.json()
    assert j["runId"].startswith("run_") and j["quality"]["validRows"] == j["quality"]["rows"] and len(j["sample"]) == 40
    assert client.get(f"/api/v1/runs/{j['runId']}", headers=h).json()["sha256"] == j["sha256"]
    up = client.post("/api/v1/ingest/upload", files={"file": ("x.csv", b"a,b\n1,2\n")}, headers=h)
    assert up.status_code == 422


def test_pipeline_alerts_feedback(client):
    h = {"Authorization": "Bearer secret"}
    run = client.post("/api/v1/ingest/generate", json={"accounts": 600, "days": 10}, headers=h).json()["runId"]
    assert client.post("/api/v1/pipeline/run", json={"run_id": run, "model": "E3"}, headers=h).status_code == 501
    r = client.post("/api/v1/pipeline/run", json={"run_id": run}, headers=h)
    assert r.status_code == 200 and r.json()["model_version"].startswith("E1")
    a = client.get("/api/v1/alerts", params={"run_id": run, "page_size": 5}, headers=h).json()
    assert a["total"] > 0 and a["items"][0]["score"] >= a["items"][-1]["score"] and a["items"][0]["top_drivers"]
    acc = a["items"][0]["account_id"]
    g = client.get(f"/api/v1/graph/subgraph/{acc}", params={"run_id": run}, headers=h).json()
    assert any(n["id"] == acc for n in g["nodes"])
    aid = a["items"][0]["alert_id"]
    assert client.post(f"/api/v1/alerts/{aid}/feedback", json={"disposition": "NEEDS_REVIEW", "notes": "x"}, headers=h).status_code == 200
    assert client.post(f"/api/v1/alerts/{aid}/feedback", json={"disposition": "BAD"}, headers=h).status_code == 422


def test_investigate_export_metrics(client):
    h = {"Authorization": "Bearer secret"}
    run = client.post("/api/v1/ingest/generate", json={"accounts": 1000, "days": 30}, headers=h).json()["runId"]
    client.post("/api/v1/pipeline/run", json={"run_id": run}, headers=h)
    aid = client.get("/api/v1/alerts", params={"run_id": run, "page_size": 1}, headers=h).json()["items"][0]["alert_id"]
    r = client.post(f"/api/v1/investigate/{aid}", json={"mode": "clean"}, headers=h).json()
    assert r["report"]["retries"] == 0 and not r["report"]["removed"] and r["audit"]["retrieved_chunk_ids"]
    r = client.post(f"/api/v1/investigate/{aid}", json={"mode": "hallucinate_once"}, headers=h).json()
    assert r["report"]["retries"] == 1 and not r["report"]["removed"] and not r["verifications"][0]["ok"]
    r = client.post(f"/api/v1/investigate/{aid}", json={"mode": "hallucinate_persistent"}, headers=h).json()
    assert r["report"]["retries"] == 2 and len(r["report"]["removed"]) == 2
    txt = " ".join(c["text"] for c in r["report"]["claims"])
    assert "ACC99999" not in txt and "launderer" not in txt
    assert client.get(f"/api/v1/alerts/{aid}/export", params={"format": "pdf"}, headers=h).content[:4] == b"%PDF"
    assert "dataset_sha256" in client.get(f"/api/v1/alerts/{aid}/export", params={"format": "csv"}, headers=h).text
    import time
    for _ in range(120):
        r2 = client.get("/api/v1/pipeline/metrics", params={"run_id": run}, headers=h)
        if r2.status_code == 200:
            break
        assert r2.status_code == 202
        time.sleep(1)
    m = r2.json()
    assert {x["model"] for x in m["rows"]} >= {"E1", "E2", "E2x"} and "detection_delay_h" in m["rows"][0]


def test_hardening(client, monkeypatch):
    h = {"Authorization": "Bearer secret"}
    r = client.get("/healthz")
    assert r.headers["x-request-id"] and r.headers["x-content-type-options"] == "nosniff"
    assert client.get("/docs").status_code == 404 and client.get("/readyz").json()["status"] == "ready"
    assert client.get("/api/v1/runs/..%2F..%2Fetc", headers=h).status_code in (404, 422)
    assert client.get("/api/v1/runs/run_zzzzzzzz", headers=h).status_code == 422
    assert client.get("/api/v1/graph/subgraph/NOPE", params={"run_id": "run_00000000"}, headers=h).status_code == 422
    assert client.post("/api/v1/alerts/bad/feedback", json={"disposition": "NEEDS_REVIEW"}, headers=h).status_code == 422
    assert client.post("/api/v1/ingest/generate", json={}, headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.post("/api/v1/ingest/generate", json={}, headers={"content-length": "99999999999"}).status_code == 413


def test_fail_closed_without_token(tmp_path, monkeypatch):
    monkeypatch.setenv("MULEHUNTER_DATABASE_URL", f"sqlite:///{tmp_path}/n.db"); monkeypatch.setenv("MULEHUNTER_DATA_DIR", str(tmp_path)); monkeypatch.setenv("MULEHUNTER_BACKEND_TOKEN", "")
    from mulehunter.config import get_settings
    from mulehunter.database.session import reset_for_tests
    get_settings.cache_clear(); reset_for_tests()
    from mulehunter.api.app import app
    assert TestClient(app).post("/api/v1/ingest/generate", json={}).status_code == 503


def test_rate_limit(client, monkeypatch):
    from mulehunter.api import app as appmod
    appmod._HITS.clear()
    monkeypatch.setattr(appmod.get_settings(), "rate_limit_heavy_per_min", 2)
    h = {"Authorization": "Bearer secret"}
    codes = [client.post("/api/v1/pipeline/run", json={"run_id": "run_00000000"}, headers=h).status_code for _ in range(4)]
    assert codes[-1] == 429
