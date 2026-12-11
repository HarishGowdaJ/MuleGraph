import json

import httpx
import pytest

from mulehunter.config import Settings
from mulehunter.llm import router as R
from mulehunter.llm.drafter import parse

GOOD = {"claims": [
    {"kind": "activity", "text": "Account ACC00001 received 5 inbound transfers.", "numbers": [{"key": "inbound_count", "value": 5}]},
    {"kind": "timing", "text": "The median holding time is short for ACC00001.", "numbers": []},
    {"kind": "score", "text": "The score is an anomaly indicator for ACC00001.", "numbers": []}]}


def settings(**kw):
    # _env_file=None: never pick up a developer's real keys from backend/.env (CI has none, so tests must not depend on it)
    return Settings(_env_file=None, groq_api_key="g", google_api_key="k", cf_account_id="a", cf_api_token="t", **kw)


def transport(handler):
    R.HTTP_TRANSPORT = httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def _reset():
    yield
    R.HTTP_TRANSPORT = None


def oai(content):
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": {"total_tokens": 9}})


def models_response(req):
    h = req.url.host
    if h == "api.groq.com":
        return httpx.Response(200, json={"data": [{"id": "openai/gpt-oss-120b", "active": True}, {"id": "whisper-large-v3"}, {"id": "llama-3.3-70b-versatile"}]})
    if h == "generativelanguage.googleapis.com":
        return httpx.Response(200, json={"models": [{"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]}, {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent"]}]})
    return httpx.Response(200, json={"result": [{"name": "@cf/openai/gpt-oss-120b"}, {"name": "@cf/meta/llama-3.3-70b-instruct-fp8-fast"}]})


def test_ranking_discovers_and_filters():
    transport(models_response)
    c = R.Router(settings()).candidates()
    assert c[0] == ("groq", "openai/gpt-oss-120b") and ("workers_ai", "@cf/openai/gpt-oss-120b") in c
    assert not any("whisper" in m or "embedding" in m for _, m in c)
    assert ("google", "gemini-2.5-flash") in c


def test_fallback_on_429_then_auth_then_success():
    calls = []

    def h(req):
        if req.method == "GET":
            return models_response(req)
        calls.append(req.url.host)
        if req.url.host == "api.groq.com":
            return httpx.Response(429, text="rate limit reached per day", headers={"retry-after": "3000"})
        if "cloudflare" in req.url.host:
            return httpx.Response(401, text="bad token")
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps(GOOD)}]}}], "usageMetadata": {}})

    transport(h)
    r = R.Router(settings())
    res = r.run("s", "u", parse)
    assert res.provider == "google" and len(res.value) == 3
    assert {a["provider"] for a in res.attempts} == {"groq", "workers_ai"}
    n = len(calls)
    r.run("s", "u", parse)                      # failed models are on cooldown: groq/cloudflare are not hit again
    assert calls[n:] == ["generativelanguage.googleapis.com"]


def test_unusable_output_falls_through_and_all_fail_raises():
    def h(req):
        if req.method == "GET":
            return models_response(req)
        return oai("not json at all") if req.url.host != "generativelanguage.googleapis.com" else httpx.Response(500, text="boom")

    transport(h)
    with pytest.raises(R.LLMError):
        R.Router(settings()).run("s", "u", parse)


def test_no_keys_means_unavailable():
    assert not R.Router(Settings(_env_file=None, groq_api_key="", google_api_key="", cf_api_token="")).available()


def test_parse_rejects_bad_keys_and_shapes():
    with pytest.raises(ValueError):
        parse(json.dumps({"claims": [{"kind": "activity", "text": "x" * 20, "numbers": [{"key": "evil", "value": 1}]}] * 3}))
    with pytest.raises(ValueError):
        parse(json.dumps({"claims": GOOD["claims"][:1]}))
    assert len(parse("```json\n" + json.dumps(GOOD) + "\n```")) == 3


def test_verifier_catches_invented_figures_in_prose():
    from mulehunter.agents.investigate import _allowed_numbers, text_number_errors
    b = {"score": 0.97, "activity": {"inbound_count": 5, "inbound_usd": 12000.0, "outbound_count": 4, "outbound_usd": 11500.0, "unique_in": 5, "unique_out": 1, "pass_through_ratio": 0.96, "median_hold_s": 1800},
         "drivers": [], "paths": [], "counterparties_out": []}
    al = _allowed_numbers(b)
    assert text_number_errors("ACC00001 received 5 transfers totalling $12,000 with a ratio of 0.96, held for 30 minutes.", al) == []
    assert text_number_errors("ACC00001 received 7 transfers totalling $48,000.", al)


def test_workflow_llm_retry_with_errors_then_pass(monkeypatch, tmp_path):
    from mulehunter.agents import investigate as I
    b = {"alert_id": "ALT-AAAAAA-00001", "dataset_sha256": "a" * 64, "model_version": "t", "target_account": "ACC00001", "score": 0.97, "band": "high",
         "evaluation_window": {"start": "2026-03-01T00:00:00Z", "end": "2026-03-30T00:00:00Z"},
         "activity": {"inbound_count": 5, "outbound_count": 4, "inbound_usd": 12000.0, "outbound_usd": 11500.0, "unique_in": 5, "unique_out": 1, "pass_through_ratio": 0.96, "median_hold_s": 1800},
         "drivers": [], "paths": [], "counterparties_out": [{"account": "ACC00002", "usd": 11500.0}], "allowed_accounts": ["ACC00001", "ACC00002"], "allowed_tx": [], "subgraph_nodes": [], "limitations": []}
    a = b["activity"]
    ok = [{"kind": "activity", "text": f"Account {b['target_account']} received {a['inbound_count']} inbound transfers.", "numbers": [{"key": "inbound_count", "value": a["inbound_count"]}]},
          {"kind": "timing", "text": f"For {b['target_account']} the pass-through ratio is {a['pass_through_ratio']:.2f}.", "numbers": [{"key": "pass_through_ratio", "value": a["pass_through_ratio"]}]},
          {"kind": "score", "text": f"The E1 score for {b['target_account']} is {b['score']:.2f}, an anomaly indicator.", "numbers": [{"key": "score", "value": b["score"]}]}]
    bad = [dict(ok[0], text=f"Account {b['target_account']} received 99999 inbound transfers.")] + ok[1:]
    seen = []

    class Fake:
        def run(self, system, user, parse):
            seen.append(user)
            return R.LLMResult(bad if len(seen) == 1 else ok, "groq", "openai/gpt-oss-120b", {}, [])

    monkeypatch.setattr("mulehunter.llm.router.get_router", lambda: Fake())
    res = I.run_workflow(b, "why?", "clean", {b["alert_id"]}, llm=True)
    assert res["report"]["retries"] == 1 and not res["report"]["removed"]
    assert res["report"]["drafter"]["provider"] == "groq"
    assert "failed verification" in seen[1] and "99999" in seen[1]


def _wording(kind, text, hold=1300, passages=None):
    from mulehunter.agents.investigate import wording_errors
    return wording_errors({"kind": kind, "text": text, "numbers": []}, {"activity": {"median_hold_s": hold}}, passages or {})


def test_wording_rejects_overreach_but_accepts_measurements():
    assert _wording("timing", "ACC00001 held funds for a median of 22 minutes before forwarding them.") == []
    assert _wording("timing", "ACC00001 held funds for 22 minutes, indicating rapid turnover.")           # interpretation
    assert _wording("activity", "ACC00001 showed a recent burst of activity.")                            # trend not in evidence
    assert _wording("timing", "Funds moved rapidly.", hold=9000)                                          # 'rapid' contradicted by the evidence
    assert _wording("typology", "ACC00001 exhibits characteristics of organized schemes [KB-PML-018].")   # account matched to a typology


def test_wording_grounds_typology_and_limits_in_the_cited_passage():
    ps = {"KB-A-001": "Money mule networks are usually associated with organised crime groups that operate across borders.", "KB-B-002": "As no single red flag is determinative, consider context."}
    assert _wording("typology", "Public guidance states that money mule networks are usually associated with organised crime groups [KB-A-001].", passages=ps) == []
    assert _wording("typology", "Public guidance states that mule networks use cryptocurrency mixers and prepaid cards [KB-A-001].", passages=ps)    # not in the passage
    assert _wording("limits", "No single red flag is conclusive [KB-B-002].", passages=ps) == []
    assert _wording("limits", "Human review is required by advisory guidance [KB-B-002].", passages=ps)           # misattributed
    assert _wording("limits", "No single red flag is conclusive [KB-B-002-000].", passages=ps)                     # malformed citation


def test_planner_parser_validates():
    import pytest
    from mulehunter.llm.planner import PlanBody, build, parser
    p = parser({"victim_link", "red_team"})
    assert p('{"tool":"victim_link","why":"Victim-funded is still open."}') == {"tool": "victim_link", "why": "Victim-funded is still open."}
    assert p('ok {"tool":"stop","why":"Nothing open remains."}')["tool"] is None
    for bad in ('{"tool":"freeze_account","why":"x"}', '{"tool":"red_team","why":"ACC001001 is the hub"}', '{"tool":"red_team","why":"moved ₹42,000"}', "no json"):
        with pytest.raises(ValueError):
            p(bad)
    body = PlanBody(hypotheses=[{"id": "control", "title": "Shared control", "belief": 0.1}], tools=[{"id": "red_team", "title": "Red-team", "does": "replay variants", "decision_support": True}])
    assert "belief +0.10" in build(body) and "ACC" not in build(body)
