# MuleHunter AI backend (B1 done)
Synthetic data only. Scores indicate anomalous patterns, not guilt.

    python -m venv .venv && . .venv/bin/activate && pip install -e ".[dev]"
    pytest
    MULEHUNTER_BACKEND_TOKEN=dev uvicorn mulehunter.api.app:app --reload

Env: MULEHUNTER_DATABASE_URL, MULEHUNTER_DATA_DIR, MULEHUNTER_BACKEND_TOKEN.
Cloud Run note: /tmp storage is ephemeral; use Postgres + Cloud Storage for persistence (B7).
Deploy (asia-south1): gcloud run deploy mulehunter-api --source . --region asia-south1 --allow-unauthenticated --memory 2Gi --cpu 2 --min-instances 0
