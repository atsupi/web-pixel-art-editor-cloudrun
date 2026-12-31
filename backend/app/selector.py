import base64
import json
import re
from typing import Any

from app.schemas import StoredExample

# 視覚記号とパレットインデックス(0〜15)のマッピング
SYMBOL_TO_IDX: dict[str, int] = {
    ".": 0,  # 背景
    "#": 1,  # 輪郭線
    "M": 2,  # メイン色
    "S": 3,  # 影色
    "H": 4,  # ハイライト
    "W": 5,  # 白（目・光沢）
    "6": 6,
    "7": 7,
    "8": 8,
    "9": 9,
    "a": 10,
    "b": 11,
    "c": 12,
    "d": 13,
    "e": 14,
    "f": 15,
}
IDX_TO_SYMBOL: list[str] = [
    ".",
    "#",
    "M",
    "S",
    "H",
    "W",
    "6",
    "7",
    "8",
    "9",
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
]

SYSTEM_PROMPT = """
あなたは32x32ピクセルのドット絵を描くプロのピクセルアーティストです。
必ず指定されたJSONスキーマに従って出力してください。

【パレット役割の固定ルール】
- index 0 ('.'): 背景色（必ず #000000）
- index 1 ('#'): 濃い輪郭線（アウトライン）
- index 2 ('M'): 対象のメインカラー
- index 3 ('S'): 影・立体感を出す暗い色
- index 4 ('H'): ハイライト（明るい色）
- index 5 ('W'): 目の白目・強い光沢（#FFFFFF）
- index 6〜15 ('6'〜'f'): 必要に応じて追加の装飾色

【rows の記述ルール（厳守）】
- 32行の配列を出力します。
- 各行は **32個の記号を半角スペース1つで区切った文字列** にします（例: ". . . . # # # # . . . ."）。
- キャラクターや生き物（スライム等）は左右対称を意識し、
外側を必ず '#'（輪郭線）で1ピクセル囲んでください。
- 目は左右対称の位置に 2x2 または 1x2 ピクセルで '#' と 'W' を使ってくっきり描いてください。
""".strip()


def base64_to_symbol_rows(b64_str: str) -> list[str]:
    """保存済みBase64をスペース区切りの視覚記号32行に変換する"""
    raw = base64.b64decode(b64_str)
    indices: list[int] = []
    for byte in raw[:512]:
        indices.append((byte >> 4) & 0x0F)
        indices.append(byte & 0x0F)
    while len(indices) < 1024:
        indices.append(0)

    rows: list[str] = []
    for y in range(32):
        line_symbols = [IDX_TO_SYMBOL[indices[y * 32 + x]] for x in range(32)]
        rows.append(" ".join(line_symbols))
    return rows


def symbol_rows_to_base64(rows: list[str]) -> str:
    """LLMが出力した視覚記号32行を4bitパックBase64(684文字)へ変換する"""
    flat_indices: list[int] = []
    for y in range(32):
        row_str = rows[y] if y < len(rows) else ""
        # スペース区切りならsplit、万が一スペースなしで返ってきた場合は1文字ずつ分解
        tokens = row_str.strip().split() if " " in row_str.strip() else list(row_str.strip())
        row_indices: list[int] = []
        for tok in tokens[:32]:
            ch = tok[0] if tok else "."
            row_indices.append(SYMBOL_TO_IDX.get(ch, SYMBOL_TO_IDX.get(ch.lower(), 0)))
        while len(row_indices) < 32:
            row_indices.append(0)
        flat_indices.extend(row_indices)

    buf = bytearray(512)
    for i in range(512):
        high = flat_indices[i * 2] & 0x0F
        low = flat_indices[i * 2 + 1] & 0x0F
        buf[i] = (high << 4) | low
    return base64.b64encode(bytes(buf)).decode("ascii")


def _tokenize(text: str) -> set[str]:
    normalized = re.sub(r"[^\w\sぁ-んァ-ヶ一-龠]", " ", text.lower())
    tokens: set[str] = set()
    words = normalized.split()
    tokens.update(words)

    compact = "".join(words)
    if len(compact) >= 2:
        tokens.update(compact[i : i + 2] for i in range(len(compact) - 1))
    elif compact:
        tokens.add(compact)
    return tokens


def select_few_shots(prompt: str, examples: list[StoredExample], limit: int) -> list[StoredExample]:
    if not examples or limit <= 0:
        return []

    query_tokens = _tokenize(prompt)
    scored: list[tuple[float, int, StoredExample]] = []

    for idx, ex in enumerate(examples):
        name_tokens = _tokenize(ex.name.replace("_", " "))
        comment_tokens = _tokenize(ex.comment)
        score = len(query_tokens & name_tokens) * 2.0 + len(query_tokens & comment_tokens) * 1.5
        scored.append((score, idx, ex))

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [item[2] for item in scored[:limit]]


def build_generation_input(
    prompt: str, examples: list[StoredExample], limit: int
) -> list[dict[str, Any]]:
    selected = select_few_shots(prompt, examples, limit)
    items: list[dict[str, Any]] = [
        {
            "role": "system",
            "content": [{"type": "input_text", "text": SYSTEM_PROMPT}],
        }
    ]

    for ex in selected:
        user_msg = f"お題: {ex.name}"
        if ex.comment:
            user_msg += f"\n成功のポイント: {ex.comment}"

        assistant_msg = json.dumps(
            {
                "name": ex.name,
                "design_plan": ex.comment
                or "左右対称のシルエットに輪郭線とハイライト・目を配置した32x32スプライト",
                "palette": ex.palette,
                "rows": base64_to_symbol_rows(ex.data),
            },
            ensure_ascii=False,
        )
        items.append(
            {
                "role": "user",
                "content": [{"type": "input_text", "text": user_msg}],
            }
        )
        items.append(
            {
                "role": "assistant",
                "content": [{"type": "output_text", "text": assistant_msg}],
            }
        )

    items.append(
        {
            "role": "user",
            "content": [{"type": "input_text", "text": f"お題: {prompt}"}],
        }
    )
    return items
