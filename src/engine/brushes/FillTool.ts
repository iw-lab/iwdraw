import type { RGB } from "../types";

/*
 * 페인트통: scanline flood fill (순수 로직 — ImageData 버퍼 위에서 동작)
 * 색칠 모드에서는 라인아트 레이어에서 만든 barrier 마스크를 벽으로 취급해
 * 선 밖으로 삐져나가지 않는다. AA 경계 틈은 마지막 1px 팽창으로 메운다.
 */

export interface FillOptions {
  /** 시드 색과의 채널별 최대 허용 차 (기본 32) */
  tolerance?: number;
  /** width*height 크기. 1 = 벽(라인아트) · 2 = 선의 옅은 자락(넘지는 못하지만 칸을 채운 뒤 덮어 칠한다) */
  barrier?: Uint8Array | null;
  /** 색을 넣을 버퍼 — 없으면 pixels(칸을 찾는 그림과 칠하는 층이 다를 때) */
  target?: Uint8ClampedArray;
  /** 칠할 곳이 정해졌고 아직 안 칠했을 때 — «전» 픽셀을 그 타일만 떠 둔다(판 전체 복사 7MB 를 안 만든다) */
  beforeWrite?: (dirty: { x: number; y: number; w: number; h: number }) => void;
}

export interface FillResult {
  changed: boolean;
  /** 변경 영역 (히스토리 스냅샷용) */
  dirty: { x: number; y: number; w: number; h: number } | null;
}

/** 선의 옅은 자락으로 볼 최소 어두움 */
const WEAK_LINE = 55;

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
  let hard = 0;
  let weak = 0;
  for (let i = 0, p = 0; i < barrier.length; i++, p += 4) {
    const a = pixels[p + 3];
    if (a === 0) continue;
    const lum = (pixels[p] * 299 + pixels[p + 1] * 587 + pixels[p + 2] * 114) / 1000;
    const darkness = ((255 - lum) * a) / 255;
    if (darkness >= threshold) {
      barrier[i] = 1;
      hard++;
    } else if (darkness >= WEAK_LINE) {
      barrier[i] = 2;
      weak++;
    }
  }
  /* 가는 선은 화소에 옅게 걸쳐 벽에 구멍이 났다 → 옅은 자락도 «못 넘는 곳»으로(2026-12-25 전수: 색칠 도안 85장에서 샘).
   * 명화 밑그림·음영 많은 그림은 옅은 화소가 선이 아니라 면이라 그대로 두면 칸이 잘게 부서진다 — 그때는 진한 선만.
   * 실측 옅은/진한 비율: 색칠 도안 90% 가 0.19 이하, 명화 95% 가 0.88 이상. */
  if (weak > hard * 0.6) for (let i = 0; i < barrier.length; i++) if (barrier[i] === 2) barrier[i] = 0;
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
  let barrier = opts.barrier ?? null;

  let sx = Math.floor(seedX);
  let sy = Math.floor(seedY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
    return { changed: false, dirty: null };
  }
  let seedIdx = sy * width + sx;
  if (barrier && barrier[seedIdx] === 2) {
    // 선 자락을 눌렀다 — 가장 가까운 빈 칸에서 시작한다(손가락은 1px 을 못 맞춘다)
    let best = 26;
    for (let y = Math.max(0, sy - 5); y <= Math.min(height - 1, sy + 5); y++)
      for (let x = Math.max(0, sx - 5); x <= Math.min(width - 1, sx + 5); x++) {
        const d = (x - sx) ** 2 + (y - sy) ** 2;
        if (d < best && !barrier[y * width + x]) {
          best = d;
          seedIdx = y * width + x;
        }
      }
    sx = seedIdx % width;
    sy = (seedIdx / width) | 0;
    // 둘레가 온통 옅다 = 선 자락이 아니라 회색으로 칠해진 면 → 그 면도 칠할 수 있게 진한 선만 벽으로 본다
    if (barrier[seedIdx]) barrier = barrier.map((v) => (v === 1 ? 1 : 0));
  }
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
  // 0 = 아직 · 1 = 채움 · 2 = 벽 · 3 = 선 자락. 막힌 곳을 처음부터 넣어 한 배열만 본다
  const filled = new Uint8Array(width * height);
  if (barrier) for (let i = 0; i < filled.length; i++) if (barrier[i]) filled[i] = barrier[i] + 1;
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

  // AA 경계 틈 메우기: 채운 영역을 1px 팽창(벽 제외). 선 자락(3)으로는 두 번 더 — 선 옆에 흰 테가 남지 않게.
  // 자락에서 다시 빈 칸(0)으로는 못 나간다(첫 번에만) → 얇은 선 건너편으로 새지 않는다
  for (let round = 0; round < (barrier ? 3 : 1); round++) {
    const grown: number[] = [];
    const gy0 = Math.max(0, minY - 1), gy1 = Math.min(height - 1, maxY + 1);
    const gx0 = Math.max(0, minX - 1), gx1 = Math.min(width - 1, maxX + 1);
    for (let y = gy0; y <= gy1; y++) {
      for (let x = gx0, i = y * width + gx0; x <= gx1; x++, i++) {
        const f = filled[i];
        if (f === 1 || f === 2 || (f === 0 && round > 0)) continue;
        if (
          (x > 0 && filled[i - 1] === 1) ||
          (x < width - 1 && filled[i + 1] === 1) ||
          (y > 0 && filled[i - width] === 1) ||
          (y < height - 1 && filled[i + width] === 1)
        )
          grown.push(i);
      }
    }
    if (!grown.length) break;
    for (const i of grown) {
      filled[i] = 1;
      const y = (i / width) | 0;
      const x = i - y * width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const dirty = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  opts.beforeWrite?.(dirty);
  const out = opts.target;
  const out32 = out ? new Uint32Array(out.buffer, out.byteOffset, width * height) : px32;
  const one = new Uint8ClampedArray([color.r, color.g, color.b, 255]);
  const paint = new Uint32Array(one.buffer)[0];
  for (let y = minY; y <= maxY; y++) {
    const e = y * width + maxX;
    for (let i = y * width + minX; i <= e; i++) if (filled[i] === 1) out32[i] = paint;
  }
  return { changed: true, dirty };
}
