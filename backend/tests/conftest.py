import base64
from collections.abc import Iterator
from typing import Literal

import pytest

from app.config import get_settings
from app.schemas import PixelArtData
from app.storage import get_storage


@pytest.fixture(autouse=True)
def clear_runtime_caches() -> Iterator[None]:
    get_settings.cache_clear()
    get_storage.cache_clear()
    yield
    get_settings.cache_clear()
    get_storage.cache_clear()


def make_sample_art(
    name: str = "blue_slime",
    comment: str = "test",
    encoding: Literal["base64", "hex"] = "hex",
) -> PixelArtData:
    data = base64.b64encode(bytes(512)).decode("ascii") if encoding == "base64" else "0" * 1024
    return PixelArtData(
        name=name,
        comment=comment,
        width=32,
        height=32,
        palette=["#000000"] * 16,
        encoding=encoding,
        data=data,
    )
