from pathlib import Path
from typing import Any

import pytest

from app import storage as storage_mod
from app.storage import (
    ExampleStorage,
    GcsJsonBlobStore,
    LocalJsonBlobStore,
    get_storage,
)
from tests.conftest import make_sample_art


class FakeNotFoundError(Exception):
    """google.api_core.exceptions.NotFound の代替例外"""


class FakeGcsBlob:
    def __init__(
        self,
        objects: dict[tuple[str, str], tuple[str, str]],
        key: tuple[str, str],
    ) -> None:
        self._objects = objects
        self._key = key

    def download_as_text(self, encoding: str = "utf-8") -> str:
        if self._key not in self._objects:
            msg = f"Object not found: {self._key}"
            raise FakeNotFoundError(msg)
        content, _ = self._objects[self._key]
        return content

    def upload_from_string(self, content: str, content_type: str = "text/plain") -> None:
        self._objects[self._key] = (content, content_type)


class FakeGcsBucket:
    def __init__(
        self,
        objects: dict[tuple[str, str], tuple[str, str]],
        name: str,
    ) -> None:
        self._objects = objects
        self._name = name

    def blob(self, key: str) -> FakeGcsBlob:
        return FakeGcsBlob(self._objects, (self._name, key))


class FakeGcsClient:
    """テスト用のインメモリ GCS クライアント"""

    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], tuple[str, str]] = {}

    def bucket(self, name: str) -> FakeGcsBucket:
        return FakeGcsBucket(self.objects, name)


class DummyBlobStore:
    def load_text(self) -> str | None:
        return None

    def save_text(self, content: str) -> None:
        return None


def test_local_storage_fifo_and_delete(tmp_path: Path) -> None:
    store = LocalJsonBlobStore(tmp_path / "examples.json")
    storage = ExampleStorage(store=store, max_items=3)

    assert storage.list_all() == []

    first = storage.add_fifo(make_sample_art("a"))
    second = storage.add_fifo(make_sample_art("b"))
    third = storage.add_fifo(make_sample_art("c"))
    fourth = storage.add_fifo(make_sample_art("d"))

    assert [ex.name for ex in storage.list_all()] == ["b", "c", "d"]
    assert storage.delete(second.id) is True
    assert storage.delete(first.id) is False
    assert [ex.id for ex in storage.list_all()] == [third.id, fourth.id]


def test_example_storage_rejects_non_positive_max_items() -> None:
    with pytest.raises(ValueError, match="max_items"):
        ExampleStorage(store=DummyBlobStore(), max_items=0)


def test_example_storage_handles_blank_and_invalid_json(tmp_path: Path) -> None:
    file_path = tmp_path / "examples.json"
    store = LocalJsonBlobStore(file_path)
    storage = ExampleStorage(store=store, max_items=5)

    file_path.write_text("   \n", encoding="utf-8")
    assert storage.list_all() == []

    file_path.write_text('{"invalid": true}', encoding="utf-8")
    with pytest.raises(ValueError, match="must be a list"):
        storage.list_all()


def test_gcs_storage_roundtrip_and_missing_key() -> None:
    fake_client = FakeGcsClient()
    store = GcsJsonBlobStore(
        bucket="test-bucket",
        key="/pixel-art/examples.json",
        client=fake_client,
        not_found_error=FakeNotFoundError,
    )
    storage = ExampleStorage(store=store, max_items=10)

    assert storage.list_all() == []

    saved = storage.add_fifo(make_sample_art("gcs_sprite"))
    loaded = storage.list_all()

    assert len(loaded) == 1
    assert loaded[0].id == saved.id
    assert loaded[0].name == "gcs_sprite"
    assert ("test-bucket", "pixel-art/examples.json") in fake_client.objects
    _, content_type = fake_client.objects[("test-bucket", "pixel-art/examples.json")]
    assert content_type == "application/json"


def test_gcs_storage_reraises_unexpected_error() -> None:
    class BrokenBlob:
        def download_as_text(self, encoding: str = "utf-8") -> str:
            msg = "network failure"
            raise RuntimeError(msg)

    class BrokenBucket:
        def blob(self, key: str) -> BrokenBlob:
            return BrokenBlob()

    class BrokenClient:
        def bucket(self, name: str) -> BrokenBucket:
            return BrokenBucket()

    store = GcsJsonBlobStore(
        bucket="test-bucket",
        key="pixel-art/examples.json",
        client=BrokenClient(),
        not_found_error=FakeNotFoundError,
    )

    with pytest.raises(RuntimeError, match="network failure"):
        store.load_text()


def test_get_storage_uses_local_backend_by_default(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("STORAGE_BACKEND", raising=False)
    monkeypatch.setenv("STORAGE_FILE", str(tmp_path / "local.json"))

    storage = get_storage()
    saved = storage.add_fifo(make_sample_art("local_sprite"))

    assert (tmp_path / "local.json").exists()
    assert [item.id for item in storage.list_all()] == [saved.id]


@pytest.mark.parametrize(
    ("prefix", "expected_key"),
    [
        ("pixel-art", "pixel-art/examples.json"),
        ("/custom/", "custom/examples.json"),
        ("", "examples.json"),
    ],
)
def test_get_storage_switches_to_gcs_and_builds_key(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    prefix: str,
    expected_key: str,
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("STORAGE_BACKEND", "gcs")
    monkeypatch.setenv("GCS_BUCKET_NAME", "poc-bucket")
    monkeypatch.setenv("GCS_PREFIX", prefix)

    captured: dict[str, Any] = {}

    def fake_gcs_factory(bucket: str, key: str) -> DummyBlobStore:
        captured["bucket"] = bucket
        captured["key"] = key
        return DummyBlobStore()

    monkeypatch.setattr(storage_mod, "GcsJsonBlobStore", fake_gcs_factory)

    get_storage()

    assert captured == {"bucket": "poc-bucket", "key": expected_key}
