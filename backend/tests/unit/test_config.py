from pathlib import Path

import pytest
from pydantic import ValidationError

from app.config import Settings, get_settings

ENV_KEYS = (
    "PORT",
    "STATIC_DIR",
    "OPENAI_API_KEY",
    "OPENAI_MODEL",
    "MAX_STORED_EXAMPLES",
    "DEFAULT_FEW_SHOT_COUNT",
    "MAX_FEW_SHOT_COUNT",
    "STORAGE_BACKEND",
    "STORAGE_FILE",
    "GCS_BUCKET_NAME",
    "GCS_PREFIX",
    "ALLOWED_ORIGINS",
)


def _isolate_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.chdir(tmp_path)
    for key in ENV_KEYS:
        monkeypatch.delenv(key, raising=False)


def test_defaults_allow_missing_openai_api_key(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _isolate_env(monkeypatch, tmp_path)

    settings = Settings()

    assert settings.port == 8080
    assert settings.static_dir == ""
    assert settings.openai_api_key is None
    assert settings.storage_backend == "local"
    assert settings.gcs_bucket_name is None
    assert settings.gcs_prefix == "pixel-art"


def test_env_overrides_settings(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    _isolate_env(monkeypatch, tmp_path)
    monkeypatch.setenv("PORT", "9090")
    monkeypatch.setenv("STORAGE_BACKEND", "gcs")
    monkeypatch.setenv("GCS_BUCKET_NAME", "pixel-art-poc-bucket")
    monkeypatch.setenv("GCS_PREFIX", "custom/prefix")
    monkeypatch.setenv("OPENAI_API_KEY", "dummy-api-key")
    monkeypatch.setenv("ALLOWED_ORIGINS", '["https://example.com"]')

    settings = Settings()

    assert settings.port == 9090
    assert settings.storage_backend == "gcs"
    assert settings.gcs_bucket_name == "pixel-art-poc-bucket"
    assert settings.gcs_prefix == "custom/prefix"
    assert settings.openai_api_key == "dummy-api-key"
    assert settings.allowed_origins == ["https://example.com"]


@pytest.mark.parametrize("bucket", [None, "", "   "])
def test_gcs_backend_requires_bucket_name(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, bucket: str | None
) -> None:
    _isolate_env(monkeypatch, tmp_path)

    with pytest.raises(ValidationError, match="GCS_BUCKET_NAME"):
        Settings(storage_backend="gcs", gcs_bucket_name=bucket)


def test_default_few_shot_cannot_exceed_max(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _isolate_env(monkeypatch, tmp_path)

    with pytest.raises(ValidationError, match="DEFAULT_FEW_SHOT_COUNT"):
        Settings(default_few_shot_count=6, max_few_shot_count=4)


@pytest.mark.parametrize("port", [0, 65536])
def test_port_range_validation(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, port: int) -> None:
    _isolate_env(monkeypatch, tmp_path)

    with pytest.raises(ValidationError):
        Settings(port=port)


def test_get_settings_is_cached(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    _isolate_env(monkeypatch, tmp_path)

    assert get_settings() is get_settings()
