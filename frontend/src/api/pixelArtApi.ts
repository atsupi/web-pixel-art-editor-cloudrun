import type { PixelArtData } from '../utils/encoder';
import {
  isRecord,
  isValidPixelArtData,
  isValidStoredExample,
  isValidStoredExampleList,
  type StoredExample,
} from '../utils/pixelArtValidator';

export type { StoredExample };

export class PixelArtApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'PixelArtApiError';
    this.status = status;
  }
}

function getDefaultApiBaseUrl(): string {
  const raw: unknown = import.meta.env.VITE_API_BASE_URL;
  return typeof raw === 'string' ? raw : '';
}

/**
 * Cloud Run 単一コンテナ構成では相対パス(/api/...)を返し、
 * フロント分離時のみ VITE_API_BASE_URL を付与する
 */
export function buildApiUrl(path: string, baseUrl: string = getDefaultApiBaseUrl()): string {
  const normalizedBase = baseUrl.trim().replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

async function extractErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body: unknown = await res.json();
    if (isRecord(body) && typeof body.detail === 'string' && body.detail.trim().length > 0) {
      return body.detail;
    }
  } catch {
    // JSON 以外のエラーボディ時はフォールバック文言を返す
  }
  return fallback;
}

export async function generatePixelArt(
  prompt: string,
  fewShotCount = 4,
): Promise<PixelArtData> {
  const res = await fetch(buildApiUrl('/api/generate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, few_shot_count: fewShotCount }),
  });

  if (!res.ok) {
    const message = await extractErrorMessage(res, `Generate failed (${res.status})`);
    throw new PixelArtApiError(message, res.status);
  }

  const data: unknown = await res.json();
  if (!isValidPixelArtData(data)) {
    throw new PixelArtApiError('Invalid PixelArtData response from server', res.status);
  }
  return data;
}

export async function fetchExamples(): Promise<StoredExample[]> {
  const res = await fetch(buildApiUrl('/api/examples'));
  if (!res.ok) {
    const message = await extractErrorMessage(res, `Failed to fetch examples (${res.status})`);
    throw new PixelArtApiError(message, res.status);
  }

  const data: unknown = await res.json();
  if (!isValidStoredExampleList(data)) {
    throw new PixelArtApiError('Invalid StoredExample[] response from server', res.status);
  }
  return data;
}

export async function saveExample(payload: PixelArtData): Promise<StoredExample> {
  const res = await fetch(buildApiUrl('/api/examples'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const message = await extractErrorMessage(res, `Save failed (${res.status})`);
    throw new PixelArtApiError(message, res.status);
  }

  const data: unknown = await res.json();
  if (!isValidStoredExample(data)) {
    throw new PixelArtApiError('Invalid StoredExample response from server', res.status);
  }
  return data;
}

export async function deleteExample(id: string): Promise<void> {
  const res = await fetch(buildApiUrl(`/api/examples/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  });
  if (!res.ok) {
    const message = await extractErrorMessage(res, `Delete failed (${res.status})`);
    throw new PixelArtApiError(message, res.status);
  }
}
