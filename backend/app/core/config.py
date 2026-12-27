"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    """Typed runtime configuration for AgentMesh backend."""

    model_config = SettingsConfigDict(
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = "AgentMesh"
    app_env: str = "development"
    app_version: str = "0.1.0"
    debug: bool = True
    api_v1_prefix: str = "/api/v1"

    backend_host: str = "127.0.0.1"
    backend_port: int = 8000

    database_url: str = "sqlite:///./agentmesh.db"
    database_echo: bool = False

    log_level: str = "INFO"
    log_format: str = "json"

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    secret_key: str = "change-me-local-dev-only"

    # Phase 2: Identity & signed envelope settings
    challenge_ttl_seconds: int = 120
    message_max_age_seconds: int = 300
    message_max_future_skew_seconds: int = 30

    # Phase 3: STAM (Secure Trust-Aware Agent Matching) settings
    stam_use_sentence_transformers: bool = True
    stam_embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    stam_neutral_trust_score: float = 0.5
    stam_weight_capability: float = 0.50
    stam_weight_trust: float = 0.25
    stam_weight_availability: float = 0.15
    stam_weight_workload: float = 0.10

    # Phase 4: Orchestration & optional LLM reasoning adapter
    orchestration_default_task_timeout_seconds: float = 60.0
    orchestration_task_workload_delta: float = 0.25
    llm_provider: str = "none"
    llm_model: str = ""
    llm_api_key: str = ""
    llm_base_url: str = ""

    @field_validator("log_level")
    @classmethod
    def normalize_log_level(cls, value: str) -> str:
        return value.upper()

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
