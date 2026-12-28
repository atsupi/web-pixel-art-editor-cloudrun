# backend/app/schemas.py
import base64
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class PixelArtData(BaseModel):
    """フロントエンドの src/utils/encoder.ts の PixelArtData と完全互換"""

    name: str = Field(..., min_length=1, max_length=100)
    comment: str = Field(default="", max_length=150)
    width: Literal[32] = 32
    height: Literal[32] = 32
    palette: list[str] = Field(..., min_length=16, max_length=16)
    encoding: Literal["base64", "hex"] = "base64"
    data: str

    @field_validator("palette")
    @classmethod
    def validate_hex_colors(cls, v: list[str]) -> list[str]:
        for color in v:
            if not color.startswith("#") or len(color) != 7:
                raise ValueError(f"Invalid HEX color: {color}")
        return [c.upper() for c in v]

    @field_validator("data")
    @classmethod
    def validate_pixel_data_length(cls, v: str, info) -> str:
        if info.data.get("encoding") == "base64":
            raw = base64.b64decode(v)
            if len(raw) != 512:
                raise ValueError(f"Base64 decoded length must be 512 bytes, got {len(raw)}")
        return v


class StoredExample(PixelArtData):
    id: str
    created_at: str


class GenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=200)
    few_shot_count: int = Field(default=4, ge=0, le=8)


class GeneratedPixelArt(BaseModel):
    """視覚記号グリッド＋事前構図設計による高精度生成スキーマ"""

    name: str = Field(..., description="英語スネークケースの短いスプライト名 (例: blue_slime)")
    design_plan: str = Field(
        ...,
        description="描画前の構図設計。"
        "左右対称性、外周の余白行数、輪郭の開始〜終了行、"
        "目やハイライトの具体的な座標(x, y)を記述する",
    )
    palette: list[str] = Field(
        ...,
        min_length=16,
        max_length=16,
        description="16色のHEXカラーコード。"
        "0:背景(#000000), 1:輪郭線(#111111), 2:メイン色, 3:影色, "
        "4:ハイライト, 5:目の白(#FFFFFF), 6以降:装飾色",
    )
    rows: list[str] = Field(
        ...,
        min_length=32,
        max_length=32,
        description="32行分のASCIIピクセル行。"
        "各行は1文字ずつ半角スペースで区切った32個の記号(計63文字)。"
        "使用記号: '.'(0:背景), '#'(1:輪郭), 'M'(2:メイン色), 'S'(3:影), "
        "'H'(4:ハイライト), 'W'(5:白/目), '6'〜'f'(6〜15)",
    )
