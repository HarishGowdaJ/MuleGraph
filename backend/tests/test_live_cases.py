import json

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("MULEHUNTER_DATABASE_URL", f"sqlite:///{tmp_path}/t.db")
    monkeypatch.setenv("MULEHUNTER_BACKEND_TOKEN", "t" * 32)
    monkeypatch.setenv("MULEHUNTER_LLM_ENABLED", "false"); monkeypatch.setenv("MULEHUNTER_DENSE", "false")
    from mulehunter.config import get_settings
    from mulehunter.database import session
    get_settings.cache_clear(); session.reset_for_tests()
    from mulehunter.api.app import app
    with TestClient(app) as c:
        c.headers["Authorization"] = "Bearer " + "t" * 32
        yield c
    get_settings.cache_clear()


def sealed(decision="escalate", notes="shared handset and victim complaints"):
    import hashlib
    case = {"schema": "mulehunter.live-case/1", "case_id": "LC-funnel-ACC001001-1589", "alert": {"pattern": "funnel", "hub": "ACC001001", "score": 1},
            "decision": {"decision": decision, "notes": notes, "analyst": "AB", "at": "2026-12-10T19:41:30.907Z"}, "audit": [{"event": "decision", "detail": "₹ ok → ‑"}]}
    case["sha256"] = hashlib.sha256(json.dumps(case, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    return case


def test_put_list_revise(client):
    url = "/api/v1/live-cases/LC-funnel-ACC001001-1589"
    r = client.put(url, content=json.dumps(sealed()))
    assert r.status_code == 200 and r.json()["seal_ok"] and r.json()["version"] == 1
    assert client.put(url, content=json.dumps(sealed())).json()["stored"] is False          # identical file: no new version
    r = client.put(url, content=json.dumps(sealed("close", "customer explained: family savings pool")))
    assert r.json()["version"] == 2
    lst = client.get("/api/v1/live-cases").json()
    assert lst["by_pattern"]["funnel"]["close"] == 1 and lst["items"][0]["decision"] == "close"
    assert client.get("/api/v1/live-cases", params={"case_id": "LC-cycle-X-1", "full": 1}).json() == {"items": []}
    one = client.get("/api/v1/live-cases", params={"case_id": "LC-funnel-ACC001001-1589", "full": 1}).json()["items"]
    assert len(one) == 1 and one[0]["case"]["decision"]["decision"] == "close"
    full = client.get(url).json()
    assert full["history"][0]["decision"] == "escalate" and full["case"]["decision"]["decision"] == "close"


def test_tampered_and_invalid(client):
    url = "/api/v1/live-cases/LC-funnel-ACC001001-1589"
    c = sealed(); c["decision"]["notes"] = "edited after sealing, ten+"
    assert client.put(url, content=json.dumps(c)).json()["seal_ok"] is False
    assert client.put(url, content=json.dumps(sealed(notes="short"))).status_code == 422
    assert client.put(url, content=json.dumps(sealed("freeze_account"))).status_code == 422
    assert client.put("/api/v1/live-cases/../../etc", content="{}").status_code in (404, 422)
    assert client.put(url, content="x" * 1_000_001).status_code == 413
    assert client.get("/api/v1/live-cases", headers={"Authorization": ""}).status_code == 401
