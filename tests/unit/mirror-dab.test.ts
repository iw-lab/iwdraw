import { describe, expect, it } from "vitest";
import { mirrorDab } from "@/engine/tools/Symmetry";
import type { Dab } from "@/engine/types";

/* 데칼코마니에서 자리만 뒤집고 붓끝 각도는 그대로 둬, 납작붓은 양쪽 획 사이가 통째로 칠해지고 마커는 한쪽만 가늘었다(2026-12-25) */
const dab = { x: 30, y: 40, rotation: 0.5 } as Dab;
const tip = (d: Dab) => [d.x + Math.cos(d.rotation) * 10, d.y + Math.sin(d.rotation) * 10];
describe("mirrorDab", () => {
  const [tx, ty] = tip(dab);
  const same = (d: Dab, x: number, y: number) => {
    // 붓끝은 앞뒤가 같으므로 반 바퀴 차이는 같은 모양이다
    const [ax, ay] = tip(d);
    const bx = 2 * d.x - ax, by = 2 * d.y - ay;
    expect(Math.min(Math.hypot(ax - x, ay - y), Math.hypot(bx - x, by - y))).toBeLessThan(1e-6);
  };
  it("좌우: 붓끝까지 거울상", () => {
    const m = mirrorDab(dab, "vertical", 100, 100);
    expect(m).toHaveLength(2);
    same(m[1], 200 - tx, ty);
  });
  it("상하: 붓끝까지 거울상", () => same(mirrorDab(dab, "horizontal", 100, 100)[1], tx, 200 - ty));
  it("네 방향: 넷 다 거울상", () => {
    const m = mirrorDab(dab, "quad", 100, 100);
    expect(m).toHaveLength(4);
    for (const d of m) same(d, d.x === 30 ? tx : 200 - tx, d.y === 40 ? ty : 200 - ty);
  });
  it("끄면 그대로", () => expect(mirrorDab(dab, "none", 100, 100)).toEqual([dab]));
});
