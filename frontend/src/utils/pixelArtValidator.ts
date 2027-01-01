import type { EncodingFormat, PixelArtData } from './encoder';

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const HEX_DATA_PATTERN = /^[0-9A-Fa-f]+$/;
const BASE64_DATA_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

const GRID_SIZE = 32;
const EXPECTED_PALETTE_LENGTH = 16;
const EXPECTED_HEX_LENGTH = 1024;
const EXPECTED_BASE64_LENGTH = 684;

export interface StoredExample extends PixelArtData {
  id: string;
  created_at: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isEncodingFormat(value: unknown): value is EncodingFormat {
  return value === 'hex' || value === 'base64';
}

function isValidPalette(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length === EXPECTED_PALETTE_LENGTH &&
    value.every((item) => typeof item === 'string' && HEX_COLOR_PATTERN.test(item))
  );
}

function hasValidDataLength(data: string, encoding: EncodingFormat): boolean {
  if (encoding === 'hex') {
    return data.length === EXPECTED_HEX_LENGTH && HEX_DATA_PATTERN.test(data);
  }
  return data.length === EXPECTED_BASE64_LENGTH && BASE64_DATA_PATTERN.test(data);
}

/**
 * unknown 型の値が PixelArtData スキーマを満たすか検証する型ガード
 */
export function isValidPixelArtData(value: unknown): value is PixelArtData {
  if (!isRecord(value)) {
    return false;
  }
  if (value.width !== GRID_SIZE || value.height !== GRID_SIZE) {
    return false;
  }
  if (value.name !== undefined && typeof value.name !== 'string') {
    return false;
  }
  if (value.comment !== undefined && typeof value.comment !== 'string') {
    return false;
  }
  if (!isValidPalette(value.palette)) {
    return false;
  }
  if (!isEncodingFormat(value.encoding)) {
    return false;
  }
  if (typeof value.data !== 'string' || !hasValidDataLength(value.data, value.encoding)) {
    return false;
  }
  return true;
}

/**
 * API から返却される StoredExample 形式を厳格に検証する型ガード
 */
export function isValidStoredExample(value: unknown): value is StoredExample {
  if (!isValidPixelArtData(value) || !isRecord(value)) {
    return false;
  }
  return (
    typeof value.name === 'string' &&
    typeof value.comment === 'string' &&
    typeof value.id === 'string' &&
    typeof value.created_at === 'string'
  );
}

export function isValidStoredExampleList(value: unknown): value is StoredExample[] {
  return Array.isArray(value) && value.every(isValidStoredExample);
}

/**
 * JSON 文字列を安全にパースし、PixelArtData として正規化して返す
 */
export function parsePixelArtJson(rawJson: string): PixelArtData {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isValidPixelArtData(parsed)) {
    throw new Error('Invalid PixelArtData JSON schema');
  }

  return {
    name: parsed.name ?? '',
    comment: parsed.comment ?? '',
    width: GRID_SIZE,
    height: GRID_SIZE,
    palette: parsed.palette.map((hex) => hex.toUpperCase()),
    encoding: parsed.encoding,
    data: parsed.data,
  };
}
