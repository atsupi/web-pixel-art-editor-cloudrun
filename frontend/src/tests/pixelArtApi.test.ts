import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildApiUrl,
  deleteExample,
  fetchExamples,
  generatePixelArt,
  PixelArtApiError,
  saveExample,
  type StoredExample,
} from '../api/pixelArtApi';
import type { PixelArtData } from '../utils/encoder';

const SAMPLE_PALETTE = Array.from({ length: 16 }, (_, i) =>
  `#${i.toString(16).padStart(2, '0')}1122`,
);

const SAMPLE_ART: PixelArtData = {
  name: 'blue_slime',
  comment: '青いスライム',
  width: 32,
  height: 32,
  palette: SAMPLE_PALETTE,
  encoding: 'base64',
  data: `${'A'.repeat(683)}=`,
};

const SAMPLE_STORED: StoredExample = {
  ...SAMPLE_ART,
  id: 'ex-001',
  created_at: '2027-01-01T00:00:00Z',
};

describe('pixelArtApi client', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  describe('buildApiUrl', () => {
    it('未指定時は Cloud Run 単一コンテナ向けの相対パスを返すこと', () => {
      expect(buildApiUrl('/api/generate', '')).toBe('/api/generate');
      expect(buildApiUrl('api/examples', '   ')).toBe('/api/examples');
    });

    it('ベース URL 指定時は末尾スラッシュを除去して連結すること', () => {
      expect(buildApiUrl('/api/generate', 'https://api.example.com/')).toBe(
        'https://api.example.com/api/generate',
      );
    });
  });

  describe('generatePixelArt', () => {
    it('既定 fewShotCount=4 で POST し、検証済み PixelArtData を返すこと', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => SAMPLE_ART,
      });

      const result = await generatePixelArt('青いスライム');

      expect(fetchMock).toHaveBeenCalledWith('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '青いスライム', few_shot_count: 4 }),
      });
      expect(result).toEqual(SAMPLE_ART);
    });

    it('VITE_API_BASE_URL 指定時はそのオリジンへリクエストすること', async () => {
      vi.stubEnv('VITE_API_BASE_URL', 'https://cloudrun-api.example.run.app/');
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => SAMPLE_ART,
      });

      await generatePixelArt('赤いスライム', 2);

      expect(fetchMock).toHaveBeenCalledWith(
        'https://cloudrun-api.example.run.app/api/generate',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('503（API キー未設定）や 502 で detail を保持した PixelArtApiError を投げること', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ detail: 'OPENAI_API_KEY is not configured.' }),
      });

      await expect(generatePixelArt('炎の剣')).rejects.toMatchObject({
        name: 'PixelArtApiError',
        status: 503,
        message: 'OPENAI_API_KEY is not configured.',
      });
    });

    it('エラーレスポンスが不正 JSON でもフォールバック文言を返すこと', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      });

      await expect(generatePixelArt('ポーション')).rejects.toThrow('Generate failed (500)');
    });

    it('200 OK でもスキーマ不正なレスポンスは型ガードで弾くこと', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ name: 'broken', width: 16 }),
      });

      await expect(generatePixelArt('盾')).rejects.toThrow(
        'Invalid PixelArtData response from server',
      );
    });
  });

  describe('fetchExamples / saveExample / deleteExample', () => {
    it('fetchExamples で検証済み配列を返すこと', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [SAMPLE_STORED],
      });

      const list = await fetchExamples();
      expect(list).toHaveLength(1);
      expect(list[0]?.id).toBe('ex-001');
    });

    it('fetchExamples で要素欠損時に例外をスローすること', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [SAMPLE_ART],
      });

      await expect(fetchExamples()).rejects.toThrow(
        'Invalid StoredExample[] response from server',
      );
    });

    it('saveExample で成功例を登録し StoredExample を返すこと', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => SAMPLE_STORED,
      });

      const saved = await saveExample(SAMPLE_ART);
      expect(saved).toEqual(SAMPLE_STORED);
    });

    it('deleteExample で ID を URI エンコードして送信し、404 時に例外を投げること', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });
      await expect(deleteExample('id/with slash')).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledWith('/api/examples/id%2Fwith%20slash', {
        method: 'DELETE',
      });

      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ detail: 'Example not found' }),
      });
      await expect(deleteExample('missing')).rejects.toBeInstanceOf(PixelArtApiError);
    });
  });
});
