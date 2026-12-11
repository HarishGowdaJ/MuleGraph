"""Free-tier LLM router: Cloudflare Workers AI, Groq and Google AI Studio (Gemini).

* Models are discovered from each provider's model-list endpoint at runtime (limits and catalogues change), then ranked by a quality preference list.
* Candidates are tried best-first. A rate-limit / quota / auth / server error puts that model (or provider) on cooldown and the next candidate is tried,
  so free quotas across all three providers are used before giving up. If every candidate fails the caller falls back to the template drafter.
* Nothing here is the classifier and nothing here is trusted: the output is checked by the claim verifier before it is shown.
"""
from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import httpx

from ..config import Settings, get_settings

log = logging.getLogger("mulehunter.llm")
HTTP_TRANSPORT: httpx.BaseTransport | None = None      # tests inject a mock transport here
NOT_CHAT = re.compile(r"whisper|tts|playai|guard|embed|moderation|vision-preview|image|imagen|veo|aqa|robotics|audio|live|computer-use|learnlm|gemma-3n|tuning", re.I)

# (tier, provider, regex on model id, default id when discovery is unavailable). Lower tier = preferred.
RULES: list[tuple[int, str, str, str]] = [
    (1, "groq", r"^openai/gpt-oss-120b$", "openai/gpt-oss-120b"),
    (1, "workers_ai", r"^@cf/openai/gpt-oss-120b$", "@cf/openai/gpt-oss-120b"),
    (2, "google", r"^gemini-flash-latest$", "gemini-flash-latest"),        # aliases track the current model; pinned versions get retired for new users
    (2, "google", r"^gemini-pro-latest$", "gemini-pro-latest"),
    (2, "groq", r"llama-3\.3-70b", "llama-3.3-70b-versatile"),
    (2, "workers_ai", r"llama-3\.3-70b", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
    (3, "workers_ai", r"llama-4-scout", "@cf/meta/llama-4-scout-17b-16e-instruct"),
    (3, "google", r"^gemini-3\.5-flash$", "gemini-3.5-flash"),
    (4, "google", r"^gemini-flash-lite-latest$", "gemini-flash-lite-latest"),
    (3, "groq", r"qwen", ""),
    (4, "groq", r"^openai/gpt-oss-20b$", "openai/gpt-oss-20b"),
    (4, "workers_ai", r"^@cf/openai/gpt-oss-20b$", "@cf/openai/gpt-oss-20b"),
    (6, "google", r"^gemini-2\.5-flash$", "gemini-2.5-flash"),
    (5, "groq", r"llama-3\.1-8b", "llama-3.1-8b-instant"),
    (5, "workers_ai", r"llama-3\.1-8b", "@cf/meta/llama-3.1-8b-instruct"),
]
ORDER = {"groq": 0, "workers_ai": 1, "google": 2}


class LLMError(Exception):
    pass


@dataclass
class LLMResult:
    value: object
    provider: str
    model: str
    usage: dict
    attempts: list[dict] = field(default_factory=list)
    elapsed_ms: int = 0


def _client(timeout: float) -> httpx.Client:
    return httpx.Client(timeout=timeout, transport=HTTP_TRANSPORT) if HTTP_TRANSPORT else httpx.Client(timeout=timeout)


class _Http(Exception):
    def __init__(self, status: int, body: str, retry_after: float | None = None):
        super().__init__(f"HTTP {status}: {body[:160]}")
        self.status, self.body, self.retry_after = status, body, retry_after


def _check(r: httpx.Response) -> dict:
    if r.status_code >= 400:
        ra = r.headers.get("retry-after")
        raise _Http(r.status_code, r.text, float(ra) if ra and ra.replace(".", "", 1).isdigit() else None)
    return r.json()


class Provider:
    name = ""

    def __init__(self, s: Settings):
        self.s = s

    def configured(self) -> bool:
        raise NotImplementedError

    def list_models(self) -> list[str]:
        raise NotImplementedError

    def chat(self, model: str, system: str, user: str, timeout: float) -> tuple[str, dict]:
        raise NotImplementedError


class _OpenAICompat(Provider):
    base = ""
    json_mode = True

    def _headers(self) -> dict:
        raise NotImplementedError

    def chat(self, model, system, user, timeout):
        body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}], "temperature": 0.2, "max_tokens": self.s.llm_max_tokens}
        if "gpt-oss" in model and self.name == "groq":
            body["reasoning_effort"] = "low"          # faster, and leaves room for the JSON answer inside max_tokens
        with _client(timeout) as c:
            try:
                j = _check(c.post(self.base + "/chat/completions", headers=self._headers(), json={**body, **({"response_format": {"type": "json_object"}} if self.json_mode else {})}))
            except _Http as e:
                if e.status == 400 and "response_format" in e.body.lower() and self.json_mode:
                    j = _check(c.post(self.base + "/chat/completions", headers=self._headers(), json=body))
                else:
                    raise
        msg = j["choices"][0]["message"]
        return (msg.get("content") or ""), j.get("usage") or {}


class Groq(_OpenAICompat):
    name, base = "groq", "https://api.groq.com/openai/v1"

    def configured(self): return bool(self.s.groq_api_key)
    def _headers(self): return {"authorization": f"Bearer {self.s.groq_api_key}"}

    def list_models(self):
        with _client(10) as c:
            j = _check(c.get(self.base + "/models", headers=self._headers()))
        return [m["id"] for m in j.get("data", []) if m.get("active", True)]


class WorkersAI(_OpenAICompat):
    name, json_mode = "workers_ai", False

    @property
    def base(self): return f"https://api.cloudflare.com/client/v4/accounts/{self.s.cf_account_id}/ai/v1"   # type: ignore[override]
    def configured(self): return bool(self.s.cf_account_id and self.s.cf_api_token)
    def _headers(self): return {"authorization": f"Bearer {self.s.cf_api_token}"}

    def list_models(self):
        with _client(10) as c:
            j = _check(c.get(f"https://api.cloudflare.com/client/v4/accounts/{self.s.cf_account_id}/ai/models/search", headers=self._headers(), params={"task": "Text Generation", "per_page": 100}))
        return [m.get("name", "") for m in j.get("result", []) if m.get("name")]


class Google(Provider):
    name, base = "google", "https://generativelanguage.googleapis.com/v1beta"

    def configured(self): return bool(self.s.google_api_key)

    def list_models(self):
        with _client(10) as c:
            j = _check(c.get(self.base + "/models", headers={"x-goog-api-key": self.s.google_api_key}, params={"pageSize": 200}))
        return [m["name"].split("/", 1)[-1] for m in j.get("models", []) if "generateContent" in m.get("supportedGenerationMethods", [])]

    def chat(self, model, system, user, timeout):
        body = {"systemInstruction": {"parts": [{"text": system}]}, "contents": [{"role": "user", "parts": [{"text": user}]}],
                "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "maxOutputTokens": self.s.llm_max_tokens}}
        with _client(timeout) as c:
            j = _check(c.post(f"{self.base}/models/{model}:generateContent", headers={"x-goog-api-key": self.s.google_api_key}, json=body))
        cand = (j.get("candidates") or [{}])[0]
        text = "".join(p.get("text", "") for p in cand.get("content", {}).get("parts", []))
        um = j.get("usageMetadata") or {}
        return text, {"prompt_tokens": um.get("promptTokenCount"), "completion_tokens": um.get("candidatesTokenCount")}


class Router:
    def __init__(self, settings: Settings | None = None):
        self.s = settings or get_settings()
        self.providers = {p.name: p for p in (Groq(self.s), WorkersAI(self.s), Google(self.s)) if p.configured()}
        self.cooldown: dict[tuple[str, str], float] = {}
        self._cands: list[tuple[str, str]] | None = None
        self._cands_at = 0.0

    def available(self) -> bool:
        return self.s.llm_enabled and bool(self.providers)

    def candidates(self, force: bool = False) -> list[tuple[str, str]]:
        if self._cands is not None and not force and time.time() - self._cands_at < 3600:
            return self._cands
        listed: dict[str, list[str]] = {}
        for name, p in self.providers.items():
            try:
                listed[name] = [m for m in p.list_models() if not NOT_CHAT.search(m)]
            except Exception as e:  # noqa: BLE001 - discovery is best effort; defaults are used instead
                log.warning("model discovery failed for %s: %s", name, e)
                listed[name] = []
        out: list[tuple[int, int, str, str]] = []
        for tier, prov, rx, default in RULES:
            if prov not in self.providers:
                continue
            ids = listed.get(prov) or []
            hits = sorted((m for m in ids if re.search(rx, m)), reverse=True)
            model = hits[0] if hits else (default if not ids else "")     # discovery worked but no match -> model not offered
            if model:
                out.append((tier, ORDER[prov], prov, model))
        seen, ranked = set(), []
        for _t, _o, prov, model in sorted(out):
            if (prov, model) not in seen:
                seen.add((prov, model)); ranked.append((prov, model))
        self._cands, self._cands_at = ranked, time.time()
        return ranked

    def _cool(self, prov: str, model: str, seconds: float) -> None:
        self.cooldown[(prov, model)] = time.time() + seconds

    def _on_http_error(self, prov: str, model: str, e: _Http) -> str:
        body = e.body.lower()
        if e.status == 429:
            daily = any(w in body for w in ("per day", "daily", "rpd", "tpd", "quota", "exhausted"))
            sec = min(e.retry_after, 3600) if e.retry_after else None
            if daily and (sec is None or sec > 120):
                nxt = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
                sec = min((nxt - datetime.now(timezone.utc)).total_seconds(), 6 * 3600)
            self._cool(prov, model, sec or 60)
            return "rate limited"
        if e.status in (401, 403):
            for (p, m) in [k for k in self._cands or [] if k[0] == prov]:
                self._cool(p, m, 3600)
            return "auth failed (check key)"
        if e.status == 400 and "json" in body:
            self._cool(prov, model, 60)
            return "invalid JSON output (400)"
        if e.status in (400, 404, 422):
            self._cool(prov, model, 6 * 3600)
            return f"rejected ({e.status})"
        self._cool(prov, model, 120)
        return f"server error ({e.status})"

    def run(self, system: str, user: str, parse, budget_s: float | None = None) -> LLMResult:
        """Try candidates best-first until one returns text that `parse` accepts (raises ValueError to reject)."""
        if not self.available():
            raise LLMError("no LLM provider configured")
        t0, attempts = time.time(), []
        for prov, model in self.candidates():
            if time.time() - t0 > (budget_s or self.s.llm_budget_s):
                attempts.append({"provider": prov, "model": model, "error": "time budget exhausted"}); break
            if self.cooldown.get((prov, model), 0) > time.time():
                continue
            try:
                text, usage = self.providers[prov].chat(model, system, user, min(self.s.llm_attempt_timeout_s, budget_s or 1e9))
                value = parse(text)
                return LLMResult(value, prov, model, usage, attempts, round((time.time() - t0) * 1000))
            except _Http as e:
                attempts.append({"provider": prov, "model": model, "error": self._on_http_error(prov, model, e)})
            except (httpx.TimeoutException, httpx.TransportError) as e:
                self._cool(prov, model, 120)
                attempts.append({"provider": prov, "model": model, "error": f"network: {type(e).__name__}"})
            except (ValueError, KeyError, IndexError, TypeError, json.JSONDecodeError) as e:
                attempts.append({"provider": prov, "model": model, "error": f"unusable output: {str(e)[:80]}"})
        raise LLMError("all providers failed: " + "; ".join(f"{a['provider']}/{a['model']}: {a['error']}" for a in attempts) if attempts else "all candidates are cooling down")

    def status(self) -> dict:
        now = time.time()
        return {"enabled": self.s.llm_enabled, "providers": sorted(self.providers), "candidates": [{"provider": p, "model": m, "cooldown_s": max(0, round(self.cooldown.get((p, m), 0) - now))} for p, m in (self._cands or [])]}


_ROUTER: Router | None = None


def get_router() -> Router:
    global _ROUTER
    if _ROUTER is None:
        _ROUTER = Router()
    return _ROUTER


def reset_router() -> None:
    global _ROUTER
    _ROUTER = None
