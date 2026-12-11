# MuleHunter AI — running the project from scratch after a reboot

Synthetic data only. Scores indicate anomalous patterns, not guilt. Human review required.

## How the pieces fit
```
browser ─► Cloudflare Worker (mulegraph.000577.xyz)
              ├─ static site (React app)           ← always online, runs on Cloudflare
              └─ /api/v1/* proxy ─► Cloudflare Tunnel (api.mulegraph.000577.xyz)
                                        └─► cloudflared service (WSL2) ─► FastAPI on 127.0.0.1:8080 (this laptop)
```
Only the **backend** and the **tunnel** live on your laptop. If either is down, the site still works: the Worker returns 502/503 and the app falls
back to its in-browser engines (generator, features, E1, benchmark, copilot all run client-side).

| Piece | Where it runs | Survives reboot? |
|---|---|---|
| Website + Worker | Cloudflare | yes |
| `cloudflared` tunnel | WSL2 systemd service | yes (enabled), once WSL2 is started |
| FastAPI backend | WSL2 | no — start it by hand after each reboot (§3); a systemd service is optional |

## 1. Start WSL2 and check systemd
Open a WSL2 terminal (Ubuntu). Confirm systemd is up:
```bash
systemctl is-system-running        # "running" or "degraded" is fine
```
If WSL says systemd is unavailable, add `[boot]` / `systemd=true` to `/etc/wsl.conf`, then run `wsl --shutdown` from Windows and reopen.

## 2. Tunnel (usually already running)
```bash
systemctl status cloudflared --no-pager | head -5
```
If it is not active:
```bash
sudo systemctl enable --now cloudflared
```
Tunnel settings live in the Cloudflare dashboard (Zero Trust → Networks → Tunnels). The hostname `api.mulegraph.000577.xyz` must point to
**`http://localhost:8080`** (type HTTP — *not* HTTPS, or you get 502).

## 3. Backend
### Start it by hand (the way this project is run)
```bash
cd /home/aero/mulegraph/backend
./run-local.sh                 # foreground; Ctrl+C stops it
# or in the background:
nohup ./run-local.sh > /tmp/mh-backend.log 2>&1 &
```
`run-local.sh` creates `backend/.env` with a random `MULEHUNTER_BACKEND_TOKEN` on first run and activates `backend/.venv`.

### Optional: systemd service (starts on every boot; skip if you prefer manual)
```bash
sudo cp /home/aero/mulegraph/docs/mulehunter-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mulehunter-backend
systemctl status mulehunter-backend --no-pager | head -5
journalctl -u mulehunter-backend -n 30 --no-pager        # logs
```
After code changes: `sudo systemctl restart mulehunter-backend`.

## 4. Verify (from the laptop)
```bash
curl -s localhost:8080/healthz                                   # local backend
curl -s https://api.mulegraph.000577.xyz/healthz                 # through the tunnel
curl -s https://mulegraph.000577.xyz/api/health                  # Worker: backend "configured", engine "backend"
curl -s -X POST https://mulegraph.000577.xyz/api/v1/ingest/generate -H 'content-type: application/json' -d '{"accounts":300,"days":5}' | head -c 120
```
The last call proves browser → Worker → tunnel → backend works end to end (the Worker adds the bearer token).

## 5. Local development (optional)
```bash
cd /home/aero/mulegraph/web && npm install && npm run dev       # http://localhost:5173
cd /home/aero/mulegraph/backend && . .venv/bin/activate && pytest   # backend tests
```
The dev server proxies nothing to the backend; test backend calls against the deployed Worker or run `uvicorn` and call it with
`Authorization: Bearer <token from backend/.env>`.

## 6. Deploying the website / Worker
```bash
cd /home/aero/mulegraph/web
npm run build && npx wrangler deploy          # ALWAYS build first: wrangler deploys the built config in dist/
```
`wrangler whoami` must show your account. `BACKEND_URL` is in `web/wrangler.jsonc` (`vars` there override the dashboard). Re-set the token only if
`backend/.env` changes:
```bash
grep MULEHUNTER_BACKEND_TOKEN /home/aero/mulegraph/backend/.env | cut -d= -f2 | tr -d '\n' | (cd /home/aero/mulegraph/web && npx wrangler secret put BACKEND_TOKEN)
```
Do not paste the token into chats, issues or git. `backend/.env` is git-ignored.

## 7. Where data lives
`backend/data/` holds the SQLite DB (`mulehunter.db`) and per-run Parquet files, so runs survive reboots. Delete the folder to reset.
In-memory caches (features) rebuild automatically on first use of a run.

## 8. Troubleshooting
| Symptom | Cause / fix |
|---|---|
| `/api/health` says `backend: not_configured` | `BACKEND_URL` empty in the *built* config. Run `npm run build` then `wrangler deploy`. |
| 502 from `/api/v1/*` | Backend or tunnel down. `curl localhost:8080/healthz`; `systemctl status cloudflared`; tunnel origin must be `http://localhost:8080`. |
| 401 from the backend | Worker secret ≠ `backend/.env` token. Re-run the `wrangler secret put` command in §6. |
| 503 `backend_not_configured` | No `BACKEND_URL` in the Worker (site falls back to in-browser engines). |
| Port 8080 in use | `ss -ltnp | grep 8080`; stop the old process (`pkill -f "uvicorn mulehunter.api.app:app"`). |
| WSL2 asleep / laptop sleeping | Tunnel and backend pause; the site falls back to in-browser engines until the laptop wakes. |
| Python deps missing after moving machines | `cd backend && python3 -m venv .venv && . .venv/bin/activate && pip install -e ".[dev]"` |

## 9. Quick checklist after a reboot
1. Open WSL2 terminal.
2. `systemctl status cloudflared` → active.
3. Start the backend: `cd /home/aero/mulegraph/backend && ./run-local.sh` (keep that terminal open, or use the `nohup` form in §3).
4. `curl -s https://mulegraph.000577.xyz/api/health` → `"engine":"backend"`.
5. Open https://mulegraph.000577.xyz/app/dataset.

## 10. Local-only advanced features
These need a lot of CPU/RAM or large packages, so they run only in the laptop backend and never on Cloudflare Workers. When the backend is down the site falls back to its browser engines.

| Feature | Needs | If unavailable |
|---|---|---|
| Dense retrieval (MiniLM + ChromaDB) | `sentence-transformers`, `chromadb`, one-time ~90 MB model download | keyword retrieval (BM25 + TF-IDF) |
| GNN models E3/E4 | `torch` (CPU) | rows skipped in the benchmark |
| XGBoost E2 | `xgboost` | row skipped |
| Hard-mode data, server PDF export, persisted feedback/audit | the backend | browser fallback / not available |

After each backend start, the embedding model loads in the background (about 25 s the first time, faster after). Until it is ready, investigations use keyword retrieval; `GET /api/v1/capabilities` (through the Worker) reports `dense_retrieval.ready`. Set `MULEHUNTER_DENSE=0` to disable.

## 11. Security settings (backend env vars, all optional)
| Variable | Default | Meaning |
|---|---|---|
| `MULEHUNTER_BACKEND_TOKEN` | set by `run-local.sh` in `backend/.env` | Required bearer token. **If empty the backend refuses all `/api/v1` calls (503)** — it fails closed. |
| `MULEHUNTER_ALLOW_NO_AUTH` | `false` | Dev only: allow calls without a token. |
| `MULEHUNTER_ENABLE_DOCS` | `false` | Expose `/docs` and `/openapi.json`. |
| `MULEHUNTER_RATE_LIMIT_HEAVY_PER_MIN` / `_RATE_LIMIT_PER_MIN` | 30 / 240 | Global per-minute limits (heavy = ingest, pipeline, investigate, export). A 429 is normal if you hammer the API. |
| `MULEHUNTER_MAX_BODY_BYTES` | 12000000 | Request size cap (413). |

Every response carries `x-request-id` (the Worker generates it); the backend logs one JSON line per request with the same id.
