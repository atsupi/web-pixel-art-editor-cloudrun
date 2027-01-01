import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PixelThumbnail } from '../components/PixelThumbnail';
import { encodePixels } from '../utils/encoder';

const SAMPLE_PALETTE = Array.from({ length: 16 }, (_, i) =>
  `#${i.toString(16).padStart(2, '0')}22aa`,
);

describe('PixelThumbnail', () => {
  const fillRectMock = vi.fn();
  let lastFillStyle = '';

  beforeEach(() => {
    fillRectMock.mockClear();
    lastFillStyle = '';

    const mockContext = {
      set fillStyle(val: string) {
        lastFillStyle = val;
      },
      get fillStyle() {
        return lastFillStyle;
      },
      fillRect: fillRectMock,
    } as unknown as CanvasRenderingContext2D;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockContext);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('32x32（1,024ピクセル）をデコードしてCanvasに描画し、デフォルト64pxスタイルを適用すること', () => {
    const pixels = Array.from({ length: 1024 }, (_, idx) => idx % 16);
    const encoded = encodePixels(pixels, 'base64');

    const { container } = render(
      <PixelThumbnail data={encoded} encoding="base64" palette={SAMPLE_PALETTE} />,
    );

    const canvas = container.querySelector('canvas');
    expect(canvas).not.toBeNull();
    expect(canvas?.width).toBe(32);
    expect(canvas?.height).toBe(32);
    expect(canvas?.style.width).toBe('64px');
    expect(canvas?.style.height).toBe('64px');
    expect(canvas?.style.imageRendering).toBe('pixelated');

    // 1024ピクセルすべてが1x1で描画されていること
    expect(fillRectMock).toHaveBeenCalledTimes(1024);
    expect(fillRectMock).toHaveBeenNthCalledWith(1, 0, 0, 1, 1);
    expect(fillRectMock).toHaveBeenNthCalledWith(1024, 31, 31, 1, 1);
  });

  it('size プロパティで表示サイズを変更できること', () => {
    const encoded = encodePixels(new Array<number>(1024).fill(0), 'base64');
    const { container } = render(
      <PixelThumbnail data={encoded} encoding="base64" palette={SAMPLE_PALETTE} size={96} />,
    );

    const canvas = container.querySelector('canvas');
    expect(canvas?.style.width).toBe('96px');
    expect(canvas?.style.height).toBe('96px');
  });

  it('不正なエンコードデータでデコードに失敗した場合、32x32を黒(#000000)でフォールバック描画すること', () => {
    render(
      <PixelThumbnail data="invalid-base64-payload" encoding="base64" palette={SAMPLE_PALETTE} />,
    );

    expect(fillRectMock).toHaveBeenCalledTimes(1);
    expect(fillRectMock).toHaveBeenCalledWith(0, 0, 32, 32);
    expect(lastFillStyle).toBe('#000000');
  });
});