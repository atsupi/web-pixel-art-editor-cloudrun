# backend/app/main.py
import json
import logging
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, cast

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from openai import OpenAI
from openai.types.responses import ResponseInputParam
from openai.types.shared_params import Reasoning
from pydantic import BaseModel

from app.config import Settings, get_settings
from app.schemas import GeneratedPixelArt, GenerateRequest, PixelArtData, StoredExample
from app.selector import build_generation_input, symbol_rows_to_base64
from app.storage import ExampleStorage, get_storage

logger = logging.getLogger(__name__)
_openai_clients: dict[str, OpenAI] = {}


class HealthResponse(BaseModel):
    status: str = "ok"


class DeleteResponse(BaseModel):
    deleted: bool = True


class CloudLoggingJsonFormatter(logging.Formatter):
    """Cloud Logging で自動分類される単一行 JSON フォーマッタ"""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "severity": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def configure_logging() -> None:
    root = logging.getLogger()
    if root.handlers:
        return
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(CloudLoggingJsonFormatter())
    root.addHandler(handler)
    root.setLevel(logging.INFO)


SettingsDep = Annotated[Settings, Depends(get_settings)]
StorageDep = Annotated[ExampleStorage, Depends(get_storage)]


def get_openai_client(settings: SettingsDep) -> OpenAI:
    if not settings.openai_api_key:
        raise HTTPException(
            status_code=503,
            detail="OPENAI_API_KEY is not configured.",
        )
    client = _openai_clients.get(settings.openai_api_key)
    if client is None:
        client = OpenAI(
            api_key=settings.openai_api_key,
            timeout=120.0,
            max_retries=0,
        )
        _openai_clients[settings.openai_api_key] = client
    return client


OpenAIDep = Annotated[OpenAI, Depends(get_openai_client)]


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    configure_logging()
    settings = get_settings()
    logger.info(
        "Starting application (storage_backend=%s, model=%s, static_dir=%s)",
        settings.storage_backend,
        settings.openai_model,
        settings.static_dir.strip() or "<disabled>",
    )
    yield
    logger.info("Shutting down application")
    for client in list(_openai_clients.values()):
        client.close()
    _openai_clients.clear()


def mount_static_files(target_app: FastAPI, static_dir_raw: str) -> None:
    """STATIC_DIR が空でないかつ実在する場合のみ / へ静的ファイルをマウントする"""
    cleaned = static_dir_raw.strip()
    if not cleaned:
        logger.info("Static file serving is disabled (STATIC_DIR is empty)")
        return

    static_dir = Path(cleaned)
    if not static_dir.is_dir():
        logger.warning(
            "Static file serving skipped: directory does not exist (%s)",
            static_dir,
        )
        return

    target_app.mount("/", StaticFiles(directory=static_dir, html=True), name="static")
    logger.info("Mounted static files from %s", static_dir)


def create_app() -> FastAPI:
    configure_logging()
    settings = get_settings()

    target_app = FastAPI(
        title="Pixel Art Few-Shot Generator API",
        lifespan=lifespan,
    )
    target_app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @target_app.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(status="ok")

    @target_app.get("/api/examples", response_model=list[StoredExample])
    def get_examples(storage: StorageDep) -> list[StoredExample]:
        # 新しい順で返す
        return list(reversed(storage.list_all()))

    @target_app.post("/api/examples", response_model=StoredExample)
    def create_example(payload: PixelArtData, storage: StorageDep) -> StoredExample:
        return storage.add_fifo(payload)

    @target_app.delete("/api/examples/{example_id}", response_model=DeleteResponse)
    def delete_example(example_id: str, storage: StorageDep) -> DeleteResponse:
        if not storage.delete(example_id):
            raise HTTPException(status_code=404, detail="Example not found")
        return DeleteResponse(deleted=True)

    @target_app.post("/api/generate", response_model=PixelArtData)
    def generate_pixel_art(
        req: GenerateRequest,
        storage: StorageDep,
        settings: SettingsDep,
        client: OpenAIDep,
    ) -> PixelArtData:
        examples = storage.list_all()
        input_items = build_generation_input(req.prompt, examples, req.few_shot_count)
        reasoning: Reasoning = {"effort": "medium"}
        try:
            res = client.responses.parse(
                model=settings.openai_model,
                input=cast(ResponseInputParam, input_items),
                text_format=GeneratedPixelArt,
                reasoning=reasoning,
                max_output_tokens=32768,
            )
        except Exception as exc:
            logger.exception("OpenAI API request failed")
            raise HTTPException(status_code=502, detail=f"OpenAI API error: {exc}") from exc

        parsed = res.output_parsed
        if not parsed:
            raise HTTPException(status_code=500, detail="Failed to parse structured output")

        return PixelArtData(
            name=parsed.name,
            comment="",
            width=32,
            height=32,
            palette=[c.upper() for c in parsed.palette],
            encoding="base64",
            data=symbol_rows_to_base64(parsed.rows),
        )

    mount_static_files(target_app, settings.static_dir)
    return target_app


app = create_app()
