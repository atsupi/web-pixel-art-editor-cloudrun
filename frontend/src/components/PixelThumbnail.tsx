import { useEffect, useRef } from 'react';
import { decodePixels, type EncodingFormat } from '../utils/encoder';

const GRID_SIZE = 32;
const TOTAL_PIXELS = GRID_SIZE * GRID_SIZE;
const FALLBACK_COLOR = '#000000';

interface PixelThumbnailProps {
  data: string;
  encoding: EncodingFormat;
  palette: readonly string[];
  size?: number;
}

function resolvePixelColor(
  pixels: readonly number[],
  palette: readonly string[],
  index: number,
): string {
  const colorIndex = pixels[index];
  if (colorIndex === undefined) {
    return FALLBACK_COLOR;
  }
  return palette[colorIndex] ?? FALLBACK_COLOR;
}

export function PixelThumbnail({
  data,
  encoding,
  palette,
  size = 64,
}: PixelThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      const pixels = decodePixels(data, encoding);
      const count = Math.min(pixels.length, TOTAL_PIXELS);
      for (let i = 0; i < count; i++) {
        const x = i % GRID_SIZE;
        const y = Math.floor(i / GRID_SIZE);
        ctx.fillStyle = resolvePixelColor(pixels, palette, i);
        ctx.fillRect(x, y, 1, 1);
      }
    } catch {
      ctx.fillStyle = FALLBACK_COLOR;
      ctx.fillRect(0, 0, GRID_SIZE, GRID_SIZE);
    }
  }, [data, encoding, palette]);

  return (
    <canvas
      ref={canvasRef}
      width={GRID_SIZE}
      height={GRID_SIZE}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        imageRendering: 'pixelated',
        border: '1px solid #444',
        display: 'block',
        flexShrink: 0,
      }}
    />
  );
}