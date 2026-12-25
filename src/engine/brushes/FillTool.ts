import type { RGB } from "../types";

/*
 * 페인트통: scanline flood fill (순수 로직 — ImageData 버퍼 위에서 동작)
 * 색칠 모드에서는 라인아트 레이어에서 만든 barrier 마스크를 벽으로 취급해
 * 선 밖으로 삐져나가지 않는다. AA 경계 틈은 마지막 1px 팽창으로 메운다.
 */

export interface FillOptions {
  /** 시드 색과의 채널별 최대 허용 차 (기본 32) */
  tolerance?: number;
  /** width*height 크기. 0이 아닌 값 = 벽(라인아트) */
  barrier?: Uint8Array | null;
  /** 칠할 곳이 정해졌고 아직 안 칠했을 때 — «전» 픽셀을 그 타일만 떠 둔다(판 전체 복사 7MB 를 안 만든다) */
  beforeWrite?: (dirty: { x: number; y: number; w: number; h: number }) => void;
}

export interface FillResult {
  changed: boolean;
  /** 변경 영역 (히스토리 스냅샷용) */
  dirty: { x: number; y: number; w: number; h: number } | null;
}

/**
 * 라인아트 레이어 픽셀 → 벽 마스크.
 * 불투명하고 어두운 픽셀(알파×어두움)이 임계 이상이면 벽.
 */
export function buildBarrierFromLineart(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 96,
): Uint8Array {
  const barrier = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < barrier.length; i++, p += 4) {
    const a = pixels[p + 3];
    if (a === 0) continue;
    const lum = (pixels[p] * 299 + pixels[p + 1] * 587 + pixels[p + 2] * 114) / 1000;
    const darkness = ((255 - lum) * a) / 255;
    if (darkness >= threshold) barrier[i] = 1;
  }
  return barrier;
}

export function floodFill(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  seedX: number,
  seedY: number,
  color: RGB,
  opts: FillOptions = {},
): FillResult {
  const tolerance = opts.tolerance ?? 32;
  const barrier = opts.barrier ?? null;

  const sx = Math.floor(seedX);
  const sy = Math.floor(seedY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
    return { changed: false, dirty: null };
  }
  const seedIdx = sy * width + sx;
  if (barrier && barrier[seedIdx]) return { changed: false, dirty: null };

  const sp = seedIdx * 4;
  const seed = [pixels[sp], pixels[sp + 1], pixels[sp + 2], pixels[sp + 3]] as const;

  // 시드가 이미 목표색(불투명)이면 no-op
  if (
    seed[0] === color.r &&
    seed[1] === color.g &&
    seed[2] === color.b &&
    seed[3] === 255
  ) {
    return { changed: false, dirty: null };
  }

  /* 저사양 렉(2026-12-25 웨일북 실측 최대 422ms): 화소마다 채널 넷을 읽어 견주던 것을, 대부분인 «시드와 똑같은 색»은
   * 32비트 한 번으로 끝낸다. 채우는 순서·결과는 그대로다(🔒 tests/unit/fill-equivalence.test.ts) */
  const px32 = new Uint32Array(pixels.buffer, pixels.byteOffset, width * height);
  const seed32 = px32[seedIdx];
  const [s0, s1, s2, s3] = seed;
  // 0 = 아직 · 1 = 채움. 벽은 처음부터 «막힘»(2)으로 넣어 한 배열만 본다
  const filled = new Uint8Array(width * height);
  if (barrier) for (let i = 0; i < filled.length; i++) if (barrier[i]) filled[i] = 2;
  const open = (i: number): boolean => {
    if (filled[i]) return false;
    if (px32[i] === seed32) return true;
    const p = i * 4;
    return (
      Math.abs(pixels[p] - s0) <= tolerance &&
      Math.abs(pixels[p + 1] - s1) <= tolerance &&
      Math.abs(pixels[p + 2] - s2) <= tolerance &&
      Math.abs(pixels[p + 3] - s3) <= tolerance
    );
  };

  const stack: number[] = [seedIdx];
  let minX = sx,
    maxX = sx,
    minY = sy,
    maxY = sy;

  // scanline: 스택에서 하나 꺼내 좌우로 확장하며 한 줄을 채우고, 위/아래 줄의 새 구간 시작점만 push
  while (stack.length) {
    const idx = stack.pop() as number;
    if (!open(idx)) continue;
    const y = (idx / width) | 0;
    const row = y * width;
    const end = row + width;
    let i = idx;
    while (i > row && open(i - 1)) i--;
    if (i - row < minX) minX = i - row;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    const hasUp = y > 0;
    const hasDown = y < height - 1;
    let spanUp = false;
    let spanDown = false;
    for (; i < end && open(i); i++) {
      filled[i] = 1;
      if (hasUp) {
        const m = open(i - width);
        if (m && !spanUp) stack.push(i - width);
        spanUp = m;
      }
      if (hasDown) {
        const m = open(i + width);
        if (m && !spanDown) stack.push(i + width);
        spanDown = m;
      }
    }
    if (i - 1 - row > maxX) maxX = i - 1 - row;
  }

  // AA 경계 틈 메우기: 채운 영역을 1px 팽창(벽 제외)
  const grown: number[] = [];
  const gy0 = Math.max(0, minY - 1), gy1 = Math.min(height - 1, maxY + 1);
  const gx0 = Math.max(0, minX - 1), gx1 = Math.min(width - 1, maxX + 1);
  for (let y = gy0; y <= gy1; y++) {
    for (let x = gx0, i = y * width + gx0; x <= gx1; x++, i++) {
      if (filled[i]) continue;
      if (
        (x > 0 && filled[i - 1] === 1) ||
        (x < width - 1 && filled[i + 1] === 1) ||
        (y > 0 && filled[i - width] === 1) ||
        (y < height - 1 && filled[i + width] === 1)
      ) {
        grown.push(i);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  for (const i of grown) filled[i] = 1;

  const dirty = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  opts.beforeWrite?.(dirty);
  const one = new Uint8ClampedArray([color.r, color.g, color.b, 255]);
  const paint = new Uint32Array(one.buffer)[0];
  for (let y = minY; y <= maxY; y++) {
    const e = y * width + maxX;
    for (let i = y * width + minX; i <= e; i++) if (filled[i] === 1) px32[i] = paint;
  }
  return { changed: true, dirty };
}
