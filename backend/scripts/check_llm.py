"""Check which free-tier LLM providers work with the keys in backend/.env (never prints keys).
Run from backend/:  python scripts/check_llm.py            -> lists ranked models, sends one tiny test prompt to the best working one."""
from mulehunter.llm.router import LLMError, get_router

r = get_router()
print("providers with keys:", sorted(r.providers) or "none (add keys to backend/.env, see docs/LLM_SETUP.md)")
if r.available():
    for i, (p, m) in enumerate(r.candidates(force=True), 1):
        print(f"  {i:2}. {p:11} {m}")
    try:
        res = r.run('Reply with JSON only: {"claims":[]}', "ping", lambda t: t)
        print(f"OK: {res.provider}/{res.model} answered in {res.elapsed_ms} ms; fallbacks used: {res.attempts or 'none'}")
    except LLMError as e:
        print("FAILED:", e)
