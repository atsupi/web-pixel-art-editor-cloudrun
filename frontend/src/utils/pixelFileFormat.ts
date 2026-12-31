import {
  decodePixels,
  encodePixels,
  type EncodingFormat,
  type PixelArtData,
} from "./encoder";

export const GRID_SIZE = 32;
export const PIXEL_COUNT = GRID_SIZE * GRID_SIZE; // 1024
export const PALETTE_SIZE = 16;

export interface ParsedPixelArt {
  meta: PixelArtData;
  pixels: number[];
}

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEncodingFormat(value: unknown): value is EncodingFormat {
  return value === "hex" || value === "base64";
}

function isValidPalette(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length === PALETTE_SIZE &&
    value.every((c): c is string => typeof c === "string" && HEX_COLOR_RE.test(c))
  );
}

/** 現在の編集状態を既存 PixelArtData 互換の JSON 文字列へシリアライズ */
export function serializePixelArtJson(params: {
  name: string;
  comment: string;
  palette: readonly string[];
  pixels: readonly number[];
  encoding: EncodingFormat;
}): string {
  const payload: PixelArtData = {
    name: params.name.trim() || "untitled",
    comment: params.comment,
    width: GRID_SIZE,
    height: GRID_SIZE,
    palette: [...params.palette],
    encoding: params.encoding,
    data: encodePixels([...params.pixels], params.encoding),
  };
  return JSON.stringify(payload, null, 2);
}

/** JSON 文字列を型安全にパース・検証し、デコード済みピクセル配列を返す */
export function parsePixelArtJson(raw: string): ParseResult<ParsedPixelArt> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "JSON の構文が不正です。" };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: "ルート要素はオブジェクトである必要があります。" };
  }

  const { name, comment, width, height, palette, encoding, data } = parsed;

  if (width !== GRID_SIZE || height !== GRID_SIZE) {
    return { ok: false, error: "画像サイズは 32x32 のみ対応しています。" };
  }

  if (!isValidPalette(palette)) {
    return { ok: false, error: "palette は 16 色の #RRGGBB 配列である必要があります。" };
  }

  if (!isEncodingFormat(encoding)) {
    return { ok: false, error: "encoding は 'hex' または 'base64' である必要があります。" };
  }

  if (typeof data !== "string" || data.length === 0) {
    return { ok: false, error: "data は空でない文字列である必要があります。" };
  }

  let pixels: number[];
  try {
    pixels = decodePixels(data, encoding);
  } catch {
    return { ok: false, error: "ピクセルデータのデコードに失敗しました。" };
  }

  if (
    pixels.length !== PIXEL_COUNT ||
    !pixels.every(
      (idx) => Number.isInteger(idx) && idx >= 0 && idx < PALETTE_SIZE,
    )
  ) {
    return { ok: false, error: "デコード後のピクセル配列が不正です（0〜15の1024個が必要）。" };
  }

  const normalizedName = typeof name === "string" ? name : "";
  const normalizedComment = typeof comment === "string" ? comment : "";

  return {
    ok: true,
    data: {
      meta: {
        name: normalizedName,
        comment: normalizedComment,
        width: GRID_SIZE,
        height: GRID_SIZE,
        palette,
        encoding,
        data,
      },
      pixels,
    },
  };
}
