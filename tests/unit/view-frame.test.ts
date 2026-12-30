import { describe, it, expect } from "vitest";
import { clampPan, zoomFrame } from "@/engine/core/viewFrame";

const pad = { l: 16, r: 16, t: 16, b: 16 };
const doc = { w: 1536, h: 1152 };

describe("확대 화면 틀", () => {
  it("종이 자리는 화면 맞춤 때와 같은 가운데", () => {
    const f = zoomFrame({ w: 1232, h: 608 }, pad, doc, 1, 1e9);
    expect(f.u).toBeCloseTo(0.5);
    expect([f.x, f.y]).toEqual([232, 16]);
  });
  it("백킹 넓이는 상한을 넘지 않고, 기기 배율보다 촘촘하지도 않다", () => {
    const f = zoomFrame({ w: 3000, h: 2000 }, pad, doc, 2, doc.w * doc.h);
    expect(f.sw * f.sh * f.density ** 2).toBeLessThanOrEqual(doc.w * doc.h * 1.001);
    expect(zoomFrame({ w: 800, h: 600 }, pad, doc, 1, 1e9).density).toBe(1);
  });
  it("배율 1이면 제자리(0), 작으면 가운데, 크면 양 끝이 작업대를 덮는다", () => {
    const f = zoomFrame({ w: 1232, h: 608 }, pad, doc, 1, 1e9);
    const at = (o: number, s: number) => clampPan(o, doc.w, s, f.sw, f.x, f.u);
    expect(at(999, 1)).toBeCloseTo(0);
    for (const o of [-1e6, 1e6]) {
      const left = f.x + at(o, 4) * f.u;
      expect(left).toBeLessThanOrEqual(0.001);
      expect(left + doc.w * 4 * f.u).toBeGreaterThanOrEqual(f.sw - 0.001);
    }
    const edge = f.sw / (doc.w * f.u); // 딱 맞는 배율 앞뒤로 값이 이어진다
    expect(Math.abs(at(-500, edge - 1e-6) - at(-500, edge + 1e-6))).toBeLessThan(0.01);
  });
});
