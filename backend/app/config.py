# backend/app/config.py
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    port: int = Field(default=8080, ge=1, le=65535)
    static_dir: str = ""

    openai_api_key: str | None = None
    openai_model: str = "gpt-6-luna"

    max_stored_examples: int = Field(default=100, ge=1)
    default_few_shot_count: int = Field(default=4, ge=0)
    max_few_shot_count: int = Field(default=8, ge=1)

    storage_backend: Literal["local", "gcs"] = "local"
    storage_file: Path = Path("data/examples.json")
    gcs_bucket_name: str | None = None
    gcs_prefix: str = "pixel-art"

    allowed_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @model_validator(mode="after")
    def validate_settings(self) -> "Settings":
        if self.storage_backend == "gcs" and not (
            self.gcs_bucket_name and self.gcs_bucket_name.strip()
        ):
            msg = "GCS_BUCKET_NAME must be set when STORAGE_BACKEND='gcs'."
            raise ValueError(msg)
        if self.default_few_shot_count > self.max_few_shot_count:
            msg = "DEFAULT_FEW_SHOT_COUNT must be less than or equal to MAX_FEW_SHOT_COUNT."
            raise ValueError(msg)
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
