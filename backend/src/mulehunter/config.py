"""Runtime configuration (environment variables; see README)."""
from functools import lru_cache
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

GLOBAL_SEED = 42
NOTICE = "Synthetic data only. Scores indicate anomalous patterns, not guilt. Human review required."
FX_TO_USD = {"USD": 1.0, "INR": 0.012, "EUR": 1.08, "GBP": 1.27, "AED": 0.272, "SGD": 0.74}
CHANNELS = ("mobile", "web", "api_transfer", "upi_instant", "wire")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MULEHUNTER_", env_file=".env", extra="ignore", populate_by_name=True)   # field names work as well as aliases
    database_url: str = "sqlite:///./data/mulehunter.db"
    data_dir: Path = Path("./data")
    backend_token: str = ""          # when set, every /api/v1 request needs "Authorization: Bearer <token>"
    max_upload_bytes: int = 25_000_000
    alert_threshold: float = 0.6
    allow_no_auth: bool = False      # dev only: MULEHUNTER_ALLOW_NO_AUTH=1 lets requests through without a token
    dense: bool = True               # local dense retrieval (MiniLM + ChromaDB); falls back to keyword search if unavailable
    # LLM drafter (all optional; free-tier providers; keys go in backend/.env, never in the web app)
    groq_api_key: str = Field("", validation_alias=AliasChoices("MULEHUNTER_GROQ_API_KEY", "groq"))
    google_api_key: str = Field("", validation_alias=AliasChoices("MULEHUNTER_GOOGLE_API_KEY", "aistudio", "google_api_key"))           # Google AI Studio (Gemini API)
    cf_account_id: str = Field("", validation_alias=AliasChoices("MULEHUNTER_CF_ACCOUNT_ID"))            # Cloudflare Workers AI via REST
    cf_api_token: str = Field("", validation_alias=AliasChoices("MULEHUNTER_CF_API_TOKEN", "workersai"))             # token with Workers AI permission
    llm_enabled: bool = True
    llm_allow_uploads: bool = False    # uploaded CSVs may be real data: never sent to an external LLM unless this is true
    llm_attempt_timeout_s: float = 18.0
    llm_budget_s: float = 40.0
    llm_max_tokens: int = 3500
    enable_docs: bool = False        # expose /docs and /openapi.json
    rate_limit_heavy_per_min: int = 30
    rate_limit_per_min: int = 240
    max_body_bytes: int = 12_000_000


@lru_cache
def get_settings() -> Settings:
    return Settings()
