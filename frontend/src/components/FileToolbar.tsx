import { useRef, type ChangeEvent } from "react";
import type { EncodingFormat } from "../utils/encoder";
import { downloadJson, downloadPng, importPngFile } from "../utils/fileIO";
import { parsePixelArtJson, type ParsedPixelArt } from "../utils/pixelFileFormat";

interface FileToolbarProps {
  name: string;
  comment: string;
  palette: readonly string[];
  pixels: readonly number[];
  encoding: EncodingFormat;
  onImport: (parsed: ParsedPixelArt) => void;
  onError: (message: string) => void;
}

export function FileToolbar({
  name,
  comment,
  palette,
  pixels,
  encoding,
  onImport,
  onError,
}: FileToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const isPng =
        file.type === "image/png" || file.name.toLowerCase().endsWith(".png");

      const result = isPng
        ? await importPngFile(file, encoding)
        : parsePixelArtJson(await file.text());

      if (!result.ok) {
        onError(result.error);
        return;
      }

      onImport(result.data);
    } catch {
      onError("ファイルの読み込みに失敗しました。");
    } finally {
      e.target.value = "";
    }
  };

  return (
    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
      <button
        type="button"
        onClick={() => downloadJson({ name, comment, palette, pixels, encoding })}
      >
        JSON 保存
      </button>
      <button
        type="button"
        onClick={() => void downloadPng({ name, palette, pixels, scale: 1 })}
      >
        PNG 保存 (32x32)
      </button>
      <button type="button" onClick={() => fileInputRef.current?.click()}>
        JSON / PNG 読込
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.png,application/json,image/png"
        hidden
        onChange={(e) => void handleFileChange(e)}
      />
    </div>
  );
}
