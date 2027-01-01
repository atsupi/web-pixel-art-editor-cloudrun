import { describe, expect, it } from 'vitest';
import {
  isValidPixelArtData,
  isValidStoredExample,
  isValidStoredExampleList,
  parsePixelArtJson,
} from '../utils/pixelArtValidator';

const VALID_PALETTE = Array.from({ length: 16 }, (_, i) =>
  `#${i.toString(16).padStart(2, '0')}aa55`,
);

const VALID_BASE64_DATA = `${'A'.repeat(683)}=`;

const VALID_BASE64_PAYLOAD = {
  name: 'hero_knight',
  comment: '勇者のドット絵',
  width: 32,
  height: 32,
  palette: VALID_PALETTE,
  encoding: 'base64',
  data: VALID_BASE64_DATA,
};

describe('pixelArtValidator', () => {
  describe('isValidPixelArtData', () => {
    it('有効な base64 形式（パディング含む 684 文字）を true と判定すること', () => {
      expect(isValidPixelArtData(VALID_BASE64_PAYLOAD)).toBe(true);
    });

    it('有効な hex 形式（1024 文字）を true と判定すること', () => {
      const hexPayload = {
        ...VALID_BASE64_PAYLOAD,
        encoding: 'hex',
        data: '0f'.repeat(512),
      };
      expect(isValidPixelArtData(hexPayload)).toBe(true);
    });

    it.each([
      ['null', null],
      ['配列', []],
      ['プリミティブ文字列', 'invalid'],
      ['width が 16', { ...VALID_BASE64_PAYLOAD, width: 16 }],
      ['height が 64', { ...VALID_BASE64_PAYLOAD, height: 64 }],
      ['palette が 15 色', { ...VALID_BASE64_PAYLOAD, palette: VALID_PALETTE.slice(0, 15) }],
      [
        'palette に不正 HEX を含む',
        { ...VALID_BASE64_PAYLOAD, palette: ['red', ...VALID_PALETTE.slice(1)] },
      ],
      ['encoding が不正', { ...VALID_BASE64_PAYLOAD, encoding: 'png' }],
      ['base64 のデータ長が不正', { ...VALID_BASE64_PAYLOAD, data: 'A'.repeat(100) }],
      ['base64 に不正文字を含む', { ...VALID_BASE64_PAYLOAD, data: '!'.repeat(684) }],
      [
        'hex に 16 進数以外を含む',
        { ...VALID_BASE64_PAYLOAD, encoding: 'hex', data: 'z'.repeat(1024) },
      ],
    ])('%s の場合に false を返すこと', (_label, invalidInput) => {
      expect(isValidPixelArtData(invalidInput)).toBe(false);
    });
  });

  describe('isValidStoredExample / isValidStoredExampleList', () => {
    const stored = {
      ...VALID_BASE64_PAYLOAD,
      id: 'ex-001',
      created_at: '2027-01-01T00:00:00Z',
    };

    it('id・created_at・name・comment が揃ったレコードのみ true を返すこと', () => {
      expect(isValidStoredExample(stored)).toBe(true);
      expect(isValidStoredExampleList([stored])).toBe(true);

      const { name: _omitName, ...withoutName } = stored;
      expect(isValidStoredExample(withoutName)).toBe(false);
      expect(isValidStoredExample(VALID_BASE64_PAYLOAD)).toBe(false);
      expect(isValidStoredExampleList([stored, VALID_BASE64_PAYLOAD])).toBe(false);
    });
  });

  describe('parsePixelArtJson', () => {
    it('パレットの HEX コードを大文字へ正規化して返すこと', () => {
      const parsed = parsePixelArtJson(JSON.stringify(VALID_BASE64_PAYLOAD));

      expect(parsed.name).toBe('hero_knight');
      expect(parsed.palette[0]).toBe('#00AA55');
      expect(parsed.width).toBe(32);
    });

    it('name・comment が省略された JSON でも空文字で補完されること', () => {
      const minimal = {
        width: 32,
        height: 32,
        palette: VALID_PALETTE,
        encoding: 'base64',
        data: VALID_BASE64_DATA,
      };
      const parsed = parsePixelArtJson(JSON.stringify(minimal));

      expect(parsed.name).toBe('');
      expect(parsed.comment).toBe('');
    });

    it('不正 JSON またはスキーマ違反時に例外をスローすること', () => {
      expect(() => parsePixelArtJson('{broken json')).toThrow();
      expect(() => parsePixelArtJson(JSON.stringify({ width: 32 }))).toThrow(
        'Invalid PixelArtData JSON schema',
      );
    });
  });
});
