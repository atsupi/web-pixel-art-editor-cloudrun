# backend/app/storage.py
from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol

# from google.api_core.exceptions import NotFound  # pyright: ignore[reportMissingImports]
# from google.cloud import storage as gcs  # pyright: ignore[reportMissingImports]
from app.config import get_settings
from app.schemas import PixelArtData, StoredExample


class JsonBlobStore(Protocol):
    """JSON 文字列の読み書きインターフェース（ローカル / GCS 切替用）"""

    def load_text(self) -> str | None: ...
    def save_text(self, content: str) -> None: ...


class LocalJsonBlobStore:
    """ローカル開発・テスト用ストア"""

    def __init__(self, file_path: Path) -> None:
        self._file_path = file_path
        self._file_path.parent.mkdir(parents=True, exist_ok=True)

    def load_text(self) -> str | None:
        if not self._file_path.exists():
            return None
        return self._file_path.read_text(encoding="utf-8")

    def save_text(self, content: str) -> None:
        self._file_path.parent.mkdir(parents=True, exist_ok=True)
        self._file_path.write_text(content, encoding="utf-8")


class GcsJsonBlobStore:
    """Google Cloud Storage 本番用ストア（Cloud Run の SA 権限を自動利用）"""

    def __init__(
        self,
        bucket: str,
        key: str,
        client: Any | None = None,
        not_found_error: type[BaseException] | None = None,
    ) -> None:
        self._bucket = bucket
        self._key = key.lstrip("/")
        if client is None:
            from google.api_core.exceptions import NotFound
            from google.cloud import storage as gcs

            self._client: Any = gcs.Client()
            self._not_found_error: type[BaseException] = not_found_error or NotFound
        else:
            self._client = client
            if not_found_error is not None:
                self._not_found_error = not_found_error
            else:
                try:
                    from google.api_core.exceptions import NotFound

                    self._not_found_error = NotFound
                except ImportError:
                    self._not_found_error = FileNotFoundError

    def load_text(self) -> str | None:
        blob = self._client.bucket(self._bucket).blob(self._key)
        try:
            content: str = blob.download_as_text(encoding="utf-8")
        except Exception as exc:
            if isinstance(exc, self._not_found_error):
                return None
            raise
        return content

    def save_text(self, content: str) -> None:
        blob = self._client.bucket(self._bucket).blob(self._key)
        blob.upload_from_string(content, content_type="application/json")


class ExampleStorage:
    """Few-shot サンプルの FIFO 管理（保存先は JsonBlobStore に委譲）"""

    def __init__(self, store: JsonBlobStore, max_items: int = 100) -> None:
        if max_items < 1:
            msg = "max_items must be greater than or equal to 1."
            raise ValueError(msg)
        self._store = store
        self._max_items = max_items

    def list_all(self) -> list[StoredExample]:
        content = self._store.load_text()
        if not content or not content.strip():
            return []
        raw = json.loads(content)
        if not isinstance(raw, list):
            msg = "Stored examples JSON must be a list."
            raise ValueError(msg)
        return [StoredExample.model_validate(item) for item in raw]

    def add_fifo(self, item: PixelArtData) -> StoredExample:
        examples = self.list_all()
        new_entry = StoredExample(
            **item.model_dump(),
            id=uuid.uuid4().hex[:12],
            created_at=datetime.now(UTC).isoformat(),
        )
        examples.append(new_entry)
        # 最大件数を超えた分は古い順（先頭）から自動押し出し
        examples = examples[-self._max_items :]
        self._save(examples)
        return new_entry

    def delete(self, example_id: str) -> bool:
        examples = self.list_all()
        filtered = [ex for ex in examples if ex.id != example_id]
        if len(filtered) == len(examples):
            return False
        self._save(filtered)
        return True

    def _save(self, examples: list[StoredExample]) -> None:
        serialized = [ex.model_dump() for ex in examples]
        self._store.save_text(json.dumps(serialized, ensure_ascii=False, indent=2))


@lru_cache(maxsize=1)
def get_storage() -> ExampleStorage:
    """環境変数 STORAGE_BACKEND に応じてローカル / GCS を自動切替"""
    settings = get_settings()
    if settings.storage_backend == "gcs":
        if not settings.gcs_bucket_name:
            msg = "GCS_BUCKET_NAME must be set when STORAGE_BACKEND='gcs'."
            raise ValueError(msg)
        prefix = settings.gcs_prefix.strip("/")
        key = f"{prefix}/examples.json" if prefix else "examples.json"
        store: JsonBlobStore = GcsJsonBlobStore(
            bucket=settings.gcs_bucket_name,
            key=key,
        )
    else:
        store = LocalJsonBlobStore(file_path=settings.storage_file)

    return ExampleStorage(store=store, max_items=settings.max_stored_examples)
