#!/usr/bin/env bash
# Run the backend on this laptop. Token lives in backend/.env (MULEHUNTER_BACKEND_TOKEN), never in git.
set -e
cd "$(dirname "$0")"
[ -f .env ] || { echo "MULEHUNTER_BACKEND_TOKEN=$(openssl rand -hex 32)" > .env; echo "created .env with a new token"; }
. .venv/bin/activate
exec uvicorn mulehunter.api.app:app --host 127.0.0.1 --port 8080
