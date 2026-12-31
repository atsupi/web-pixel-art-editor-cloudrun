import type { EncodingFormat } from "./encoder";
import {
  GRID_SIZE,
  PALETTE_SIZE,
  PIXEL_COUNT,
  type ParseResult,
  type ParsedPixelArt,
  serializePixelArtJson,
} from "./pixelFileFormat";

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** 既存 PixelArtData 互換の JSON をダウンロード */
export function downloadJson(params: {
  name: string;
  comment: string;
  palette: readonly string[];
  pixels: readonly number[];
  encoding: EncodingFormat;
}): void {
  const json = serializePixelArtJson(params);
  const safeName = params.name.trim() || "pixel-art";
  const blob = new Blob([json], { type: "application/json" });
  triggerDownload(blob, `${safeName}.json`);
}

/** PNG をダウンロード（scale=1 で 32x32、scale=8 で 256x256） */
export async function downloadPng(params: {
  name: string;
  palette: readonly string[];
  pixels: readonly number[];
  scale?: number;
}): Promise<void> {
  const scale = params.scale ?? 1;
  const canvas = document.createElement("canvas");
  canvas.width = GRID_SIZE * scale;
  canvas.height = GRID_SIZE * scale;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context の取得に失敗しました。");
  ctx.imageSmoothingEnabled = false;

  for (let i = 0; i < PIXEL_COUNT; i++) {
    const colorIndex = params.pixels[i] ?? 0;
    const hex = params.palette[colorIndex] ?? "#000000";
    const x = (i % GRID_SIZE) * scale;
    const y = Math.floor(i / GRID_SIZE) * scale;
    ctx.fillStyle = hex;
    ctx.fillRect(x, y, scale, scale);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("PNG の生成に失敗しました。");

  const safeName = params.name.trim() || "pixel-art";
  triggerDownload(blob, `${safeName}.png`);
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** 32x32 PNG ファイルからパレット＆ピクセル配列を復元（最大16色） */
export async function importPngFile(
  file: File,
  defaultEncoding: EncodingFormat = "base64",
): Promise<ParseResult<ParsedPixelArt>> {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width !== GRID_SIZE || bitmap.height !== GRID_SIZE) {
      return {
        ok: false,
        error: `PNG サイズは ${GRID_SIZE}x${GRID_SIZE} のみ対応しています（入力: ${bitmap.width}x${bitmap.height}）。`,
      };
    }

    const canvas = document.createElement("canvas");
    canvas.width = GRID_SIZE;
    canvas.height = GRID_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { ok: false, error: "Canvas 2D context の取得に失敗しました。" };

    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, GRID_SIZE, GRID_SIZE);

    const colorToIndex = new Map<string, number>();
    const palette: string[] = [];
    const pixels: number[] = [];

    for (let i = 0; i < PIXEL_COUNT; i++) {
      const offset = i * 4;
      const r = data[offset] ?? 0;
      const g = data[offset + 1] ?? 0;
      const b = data[offset + 2] ?? 0;
      const hex = rgbToHex(r, g, b);

      let idx = colorToIndex.get(hex);
      if (idx === undefined) {
        if (palette.length >= PALETTE_SIZE) {
          return { ok: false, error: "使用色数が 16 色を超えているため読み込めません。" };
        }
        idx = palette.length;
        colorToIndex.set(hex, idx);
        palette.push(hex);
      }
      pixels.push(idx);
    }

    while (palette.length < PALETTE_SIZE) {
      palette.push("#000000");
    }

    const baseName = file.name.replace(/\.png$/i, "");

    return {
      ok: true,
      data: {
        meta: {
          name: baseName,
          comment: "",
          width: GRID_SIZE,
          height: GRID_SIZE,
          palette,
          encoding: defaultEncoding,
          data: "",
        },
        pixels,
      },
    };
  } finally {
    bitmap.close();
  }
}
