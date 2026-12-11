# LLM drafter (free tiers, local backend only)

The investigation report can be drafted by a free-tier LLM. It is **optional**: with no keys, or if every provider fails, the template drafter is used.
The LLM never classifies accounts and is never a source of facts. Every claim it writes goes through the same verifier as the template drafter, plus an extra check that
**every number written in prose appears in the evidence bundle**. Unsupported claims trigger a redraft (verifier errors are fed back, max 2 retries), then removal.

## Add keys (backend/.env, never in the web app or git)
```
MULEHUNTER_GROQ_API_KEY=...          # console.groq.com -> API Keys
MULEHUNTER_GOOGLE_API_KEY=...        # aistudio.google.com -> Get API key
MULEHUNTER_CF_ACCOUNT_ID=...         # Cloudflare dashboard -> account id
MULEHUNTER_CF_API_TOKEN=...          # token with "Workers AI" permission (Read+Edit)
```
The shorter names `groq`, `aistudio` (Google AI Studio) and `workersai` (Workers AI token) are also accepted. Workers AI additionally needs `MULEHUNTER_CF_ACCOUNT_ID`.
Any subset works. Restart the backend, then check:
```bash
cd /home/aero/mulegraph/backend && . .venv/bin/activate && python scripts/check_llm.py
```

## How the model is chosen
Models are discovered from each provider's model list at runtime, then ranked best-first (gpt-oss-120b, Gemini `gemini-flash-latest`/`gemini-pro-latest` aliases (pinned 2.5 models were closed to new users), Llama 3.3 70B, Llama 4 Scout, smaller models last).
On 429/quota, auth, server error, timeout or unusable output the next candidate is tried; failed models go on cooldown (daily-quota errors for a long time) so free quotas
across all three providers are used before giving up. `GET /api/v1/capabilities` shows the ranking and cooldowns. Free-tier limits change often, so check each console for your real limits.

## Privacy
Evidence sent to the providers contains only account IDs, amounts and counts from the run plus short public-guidance passages. By default only **generated (synthetic)** runs
are sent out; uploaded CSVs are not, unless you set `MULEHUNTER_LLM_ALLOW_UPLOADS=true`. Free tiers may use prompts to improve models; do not enable this for real data.
Disable entirely with `MULEHUNTER_LLM_ENABLED=false`. The "simulated hallucination" demo modes always use the template drafter.
