import base64
import json
import logging
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import main as main_mod
from app.config import Settings, get_settings
from app.main import (
    CloudLoggingJsonFormatter,
    configure_logging,
    create_app,
    get_openai_client,
)
from app.schemas import GeneratedPixelArt
from app.storage import ExampleStorage, LocalJsonBlobStore, get_storage
from tests.conftest import make_sample_art


class StubResponses:
    def __init__(
        self,
        output_parsed: GeneratedPixelArt | None = None,
        *,
        should_fail: bool = False,
    ) -> None:
        self._output_parsed = output_parsed
        self._should_fail = should_fail
        self.last_kwargs: dict[str, Any] = {}

    def parse(self, **kwargs: Any) -> SimpleNamespace:
        self.last_kwargs = kwargs
        if self._should_fail:
            msg = "upstream timeout"
            raise RuntimeError(msg)
        return SimpleNamespace(output_parsed=self._output_parsed)


class StubOpenAIClient:
    def __init__(
        self,
        output_parsed: GeneratedPixelArt | None = None,
        *,
        should_fail: bool = False,
    ) -> None:
        self.responses = StubResponses(
            output_parsed=output_parsed,
            should_fail=should_fail,
        )
        self.closed = False

    def close(self) -> None:
        self.closed = True


def _build_test_app(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    *,
    openai_api_key: str | None = "dummy-api-key",
    static_dir: str = "",
    openai_client: StubOpenAIClient | None = None,
) -> FastAPI:
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("STATIC_DIR", raising=False)
    monkeypatch.delenv("STORAGE_BACKEND", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    storage = ExampleStorage(
        LocalJsonBlobStore(tmp_path / "examples.json"),
        max_items=10,
    )
    settings = Settings(
        openai_api_key=openai_api_key,
        static_dir=static_dir,
        storage_file=tmp_path / "examples.json",
    )
    monkeypatch.setenv("STATIC_DIR", static_dir)
    get_settings.cache_clear()
    test_app = create_app()
    test_app.dependency_overrides[get_storage] = lambda: storage
    test_app.dependency_overrides[get_settings] = lambda: settings
    if openai_client is not None:
        test_app.dependency_overrides[get_openai_client] = lambda: openai_client
    return test_app


def test_health_check(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    test_app = _build_test_app(monkeypatch, tmp_path)
    with TestClient(test_app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_examples_crud_and_not_found(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    test_app = _build_test_app(monkeypatch, tmp_path)
    with TestClient(test_app) as client:
        assert client.get("/api/examples").json() == []

        first = client.post(
            "/api/examples",
            json=make_sample_art("first", encoding="base64").model_dump(),
        )
        second = client.post(
            "/api/examples",
            json=make_sample_art("second", encoding="base64").model_dump(),
        )
        assert first.status_code == 200
        assert second.status_code == 200

        listed = client.get("/api/examples").json()
        assert [item["name"] for item in listed] == ["second", "first"]

        deleted = client.delete(f"/api/examples/{first.json()['id']}")
        assert deleted.status_code == 200
        assert deleted.json() == {"deleted": True}

        missing = client.delete("/api/examples/non-existent-id")
        assert missing.status_code == 404


def test_create_example_rejects_invalid_palette(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    test_app = _build_test_app(monkeypatch, tmp_path)
    payload = make_sample_art("bad", encoding="base64").model_dump()
    payload["palette"] = ["#000000"] * 15

    with TestClient(test_app) as client:
        response = client.post("/api/examples", json=payload)

    assert response.status_code == 422


def test_generate_pixel_art_success(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    generated = GeneratedPixelArt(
        name="aqua_slime",
        design_plan="Cenetered aqua slime sprite with clear outline and simple shading.",
        palette=["#00aabb"] * 16,
        rows=["0" * 32] * 32,
    )
    stub_client = StubOpenAIClient(output_parsed=generated)
    test_app = _build_test_app(monkeypatch, tmp_path, openai_client=stub_client)

    with TestClient(test_app) as client:
        response = client.post(
            "/api/generate",
            json={"prompt": "aqua slime", "few_shot_count": 2},
        )

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "aqua_slime"
    assert body["encoding"] == "base64"
    assert body["palette"][0] == "#00AABB"
    assert len(body["data"]) == 684
    assert len(base64.b64decode(body["data"])) == 512
    assert stub_client.responses.last_kwargs["model"] == "gpt-6-luna"


def test_generate_pixel_art_returns_503_without_api_key(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    test_app = _build_test_app(monkeypatch, tmp_path, openai_api_key=None)
    with TestClient(test_app) as client:
        response = client.post("/api/generate", json={"prompt": "slime"})

    assert response.status_code == 503


def test_generate_pixel_art_returns_502_on_api_error(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    stub_client = StubOpenAIClient(should_fail=True)
    test_app = _build_test_app(monkeypatch, tmp_path, openai_client=stub_client)

    with TestClient(test_app) as client:
        response = client.post("/api/generate", json={"prompt": "slime"})

    assert response.status_code == 502


def test_generate_pixel_art_returns_500_when_output_parsed_is_none(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    stub_client = StubOpenAIClient(output_parsed=None)
    test_app = _build_test_app(monkeypatch, tmp_path, openai_client=stub_client)

    with TestClient(test_app) as client:
        response = client.post("/api/generate", json={"prompt": "slime"})

    assert response.status_code == 500


def test_get_openai_client_caches_and_closes_on_shutdown(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    created: list[StubOpenAIClient] = []

    def fake_openai(**_kwargs: Any) -> StubOpenAIClient:
        instance = StubOpenAIClient()
        created.append(instance)
        return instance

    monkeypatch.setattr(main_mod, "OpenAI", fake_openai)
    settings = Settings(openai_api_key="cache-test-key")
    main_mod._openai_clients.clear()

    try:
        first = get_openai_client(settings)
        second = get_openai_client(settings)
        assert first is second
        assert len(created) == 1

        test_app = _build_test_app(monkeypatch, tmp_path)
        with TestClient(test_app):
            pass
        assert created[0].closed is True
        assert main_mod._openai_clients == {}
    finally:
        main_mod._openai_clients.clear()


def test_mount_static_files_handles_missing_and_existing_dir(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    missing_dir = tmp_path / "missing"
    with caplog.at_level(logging.WARNING):
        missing_app = _build_test_app(monkeypatch, tmp_path, static_dir=str(missing_dir))
    assert "does not exist" in caplog.text
    with TestClient(missing_app) as client:
        assert client.get("/").status_code == 404

    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (dist_dir / "index.html").write_text("<h1>pixel-editor</h1>", encoding="utf-8")

    static_app = _build_test_app(monkeypatch, tmp_path, static_dir=str(dist_dir))
    with TestClient(static_app) as client:
        response = client.get("/")
    assert response.status_code == 200
    assert "pixel-editor" in response.text


def test_cloud_logging_formatter_and_configure_logging() -> None:
    formatter = CloudLoggingJsonFormatter()
    try:
        msg = "boom"
        raise ValueError(msg)
    except ValueError:
        exc_info = sys.exc_info()

    record = logging.LogRecord(
        name="app.test",
        level=logging.ERROR,
        pathname=__file__,
        lineno=1,
        msg="failed %s",
        args=("job",),
        exc_info=exc_info,
    )
    parsed = json.loads(formatter.format(record))

    assert parsed["severity"] == "ERROR"
    assert parsed["logger"] == "app.test"
    assert parsed["message"] == "failed job"
    assert "ValueError: boom" in parsed["exception"]

    root = logging.getLogger()
    saved_handlers = root.handlers[:]
    root.handlers.clear()
    try:
        configure_logging()
        assert len(root.handlers) == 1
        assert isinstance(root.handlers[0].formatter, CloudLoggingJsonFormatter)
        configure_logging()
        assert len(root.handlers) == 1
    finally:
        root.handlers[:] = saved_handlers
