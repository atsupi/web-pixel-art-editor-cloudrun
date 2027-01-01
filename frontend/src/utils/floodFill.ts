// src/utils/floodFill.ts

const GRID_SIZE = 32;
const TOTAL_PIXELS = GRID_SIZE * GRID_SIZE;

/**
 * 起点ピクセル(startIndex)と上下左右に隣接する同色領域を targetColor で塗りつぶした新しい配列を返す
 */
export function floodFill(
  pixels: number[],
  startIndex: number,
  targetColor: number
): number[] {
  if (startIndex < 0 || startIndex >= TOTAL_PIXELS) {
    return pixels;
  }

  const originColor = pixels[startIndex];
  if (originColor === targetColor) {
    return pixels;
  }

  const next = [...pixels];
  const visited = new Uint8Array(TOTAL_PIXELS);
  const queue: number[] = [startIndex];
  visited[startIndex] = 1;

  while (queue.length > 0) {
    const idx = queue.shift()!;
    next[idx] = targetColor;

    const x = idx % GRID_SIZE;
    const y = Math.floor(idx / GRID_SIZE);

    // 上
    if (y > 0) {
      const up = idx - GRID_SIZE;
      if (!visited[up] && next[up] === originColor) {
        visited[up] = 1;
        queue.push(up);
      }
    }
    // 下
    if (y < GRID_SIZE - 1) {
      const down = idx + GRID_SIZE;
      if (!visited[down] && next[down] === originColor) {
        visited[down] = 1;
        queue.push(down);
      }
    }
    // 左
    if (x > 0) {
      const left = idx - 1;
      if (!visited[left] && next[left] === originColor) {
        visited[left] = 1;
        queue.push(left);
      }
    }
    // 右
    if (x < GRID_SIZE - 1) {
      const right = idx + 1;
      if (!visited[right] && next[right] === originColor) {
        visited[right] = 1;
        queue.push(right);
      }
    }
  }

  return next;
}