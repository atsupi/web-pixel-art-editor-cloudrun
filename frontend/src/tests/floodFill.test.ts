// src/tests/floodFill.test.ts
import { describe, it, expect } from 'vitest';
import { floodFill } from '../utils/floodFill';

describe('floodFill', () => {
  it('fills an enclosed region without leaking outside the border', () => {
    const board = Array(1024).fill(0);

    // 4x4 の閉じた枠線（x=2..5, y=2..5）をカラー1で作成
    for (let x = 2; x <= 5; x++) {
      board[2 * 32 + x] = 1;
      board[5 * 32 + x] = 1;
    }
    for (let y = 2; y <= 5; y++) {
      board[y * 32 + 2] = 1;
      board[y * 32 + 5] = 1;
    }

    // 枠内の (3, 3) をカラー8で塗りつぶし
    const result = floodFill(board, 3 * 32 + 3, 8);

    // 内側4マス (3,3), (4,3), (3,4), (4,4) がカラー8になること
    expect(result[3 * 32 + 3]).toBe(8);
    expect(result[3 * 32 + 4]).toBe(8);
    expect(result[4 * 32 + 3]).toBe(8);
    expect(result[4 * 32 + 4]).toBe(8);

    // 枠線(1)および枠外(0)は変化しないこと
    expect(result[2 * 32 + 2]).toBe(1);
    expect(result[0]).toBe(0);
  });

  it('returns the same reference if targetColor equals originColor', () => {
    const board = Array(1024).fill(3);
    const result = floodFill(board, 100, 3);
    expect(result).toBe(board);
  });
});