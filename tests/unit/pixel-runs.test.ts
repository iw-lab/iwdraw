import { describe, expect, it } from "vitest";
import { packPixels, unpackPixels } from "@/engine/core/pixelRuns";

const make = (n: number, f: (i: number) => number) => {
  const a = new Uint32Array(n).map((_, i) => f(i));
  return new Uint8ClampedArray(a.buffer);
};
let s = 7;
const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0);
describe("화소 묶음 압축", () => {
  const cases: [string, Uint8ClampedArray][] = [
    ["빈 판", make(4000, () => 0)],
    ["모두 다른 화소", make(4001, (i) => i * 2654435761)],
    ["섞임", make(5000, (i) => (Math.floor(i / 37) % 3 ? 0xff0000ff : rnd()))],
    ["짧은 되풀이", make(4003, (i) => Math.floor(i / 3))],
    ["맨 위 비트가 선 색", make(999, () => 0xffffffff)],
    ["한 화소", make(1, () => 5)],
  ];
  for (const [name, px] of cases)
    it(`${name}: 풀면 그대로`, () => expect(unpackPixels(packPixels(px).slice(), px.length / 4)).toEqual(px));
  it("빈 판은 몇 바이트", () => expect(packPixels(make(1e6, () => 0)).length).toBe(8));
  it("최악(되풀이 없음)에도 원본보다 거의 안 커진다", () => expect(packPixels(make(1e5, (i) => i)).length).toBeLessThan(4e5 * 1.26));
  it("손상·크기 다름은 null", () => {
    const b = packPixels(make(100, (i) => i)).slice();
    expect(unpackPixels(b.slice(0, 40), 100)).toBeNull();
    expect(unpackPixels(b, 99)).toBeNull();
    expect(unpackPixels(b, 101)).toBeNull();
  });
});
