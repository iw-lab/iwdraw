import { describe, expect, it } from "vitest";
import { floodFill, type FillOptions, type FillResult } from "@/engine/brushes/FillTool";
import type { RGB } from "@/engine/types";

/*
 * 페인트통을 빠르게 고친 뒤에도 결과가 «예전 방식»과 화소 하나까지 같은가(2026-12-25 저사양 렉).
 * 기준은 정의 그대로 쓴 느린 구현이다: 시드에서 상하좌우로 이어진 «허용 차 이내·벽 아님» → 1px 팽창(벽 제외).
 */
function reference(px: Uint8ClampedArray, w: number, h: number, sx: number, sy: number, c: RGB, o: FillOptions): FillResult {
  const tol = o.tolerance ?? 32;
  const at = sy * w + sx;
  if (o.barrier?.[at]) return { changed: false, dirty: null };
  const seed = [...px.slice(at * 4, at * 4 + 4)];
  if (seed[0] === c.r && seed[1] === c.g && seed[2] === c.b && seed[3] === 255) return { changed: false, dirty: null };
  const ok = (i: number) => !o.barrier?.[i] && seed.every((v, k) => Math.abs(px[i * 4 + k] - v) <= tol);
  const near = (i: number) => [i % w ? i - 1 : -1, i % w < w - 1 ? i + 1 : -1, i - w, i + w].filter((j) => j >= 0 && j < w * h);
  const core = new Set([at]);
  const queue = [at];
  while (queue.length) for (const j of near(queue.pop()!)) if (!core.has(j) && ok(j)) { core.add(j); queue.push(j); }
  const all = new Set(core);
  for (const i of core) for (const j of near(i)) if (!o.barrier?.[j]) all.add(j);
  const xs = [...all].map((i) => i % w), ys = [...all].map((i) => Math.floor(i / w));
  for (const i of all) px.set([c.r, c.g, c.b, 255], i * 4);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { changed: true, dirty: { x, y, w: Math.max(...xs) - x + 1, h: Math.max(...ys) - y + 1 } };
}

const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => Buffer.compare(Buffer.from(a.buffer), Buffer.from(b.buffer)) === 0;

describe("floodFill — 느린 기준 구현과 같다", () => {
  it("무작위 판 400개(벽·옅은 색 차·가장자리 시드 포함)", () => {
    let a = 7;
    const rnd = () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    let changed = 0;
    for (let n = 0; n < 400; n++) {
      const w = 5 + Math.floor(rnd() * 36), h = 5 + Math.floor(rnd() * 28);
      const px = new Uint8ClampedArray(w * h * 4);
      const pal = [[0, 0, 0, 0], [250, 240, 230, 255], [230, 215, 200, 255], [20, 30, 40, 255], [255, 0, 0, 120]];
      const mix = rnd();
      for (let i = 0; i < w * h; i++) px.set(pal[rnd() < mix ? 0 : Math.floor(rnd() * pal.length)], i * 4);
      const barrier = rnd() < 0.6 ? Uint8Array.from({ length: w * h }, () => (rnd() < 0.25 ? 1 : 0)) : null;
      const sx = Math.floor(rnd() * w), sy = Math.floor(rnd() * h);
      const color = { r: 255, g: 0, b: Math.floor(rnd() * 255) };
      const p1 = px.slice(), p2 = px.slice();
      const want = reference(p1, w, h, sx, sy, color, { barrier });
      let seen: unknown = null;
      const got = floodFill(p2, w, h, sx, sy, color, {
        barrier,
        beforeWrite: (d) => {
          seen = d;
          expect(same(p2, px), "칠하기 전에 불려야 «전» 픽셀을 뜬다").toBe(true);
        },
      });
      expect(got).toEqual(want);
      expect(same(p2, p1), `판 ${n} 화소`).toBe(true);
      if (want.changed) {
        changed++;
        expect(seen).toEqual(want.dirty);
      }
    }
    expect(changed).toBeGreaterThan(200);
  }, 60_000);
});
