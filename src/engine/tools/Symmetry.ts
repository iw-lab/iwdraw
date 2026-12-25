import type { Dab, StrokePoint, SymmetryMode } from "../types";

/*
 * 대칭 그리기: 한 점을 대칭축 기준으로 미러링해 여러 개로 복제.
 * 세로(vertical): 좌우 대칭 / 가로(horizontal): 상하 / 4방(quad): 상하좌우 4장.
 * 축은 캔버스 중앙 고정이 아니라 사용자가 드래그로 옮길 수 있다(2026-07-13 요청) —
 * 호출부가 축 좌표(캔버스 좌표계)를 넘긴다.
 */
export function mirrorPoint(
  p: StrokePoint,
  mode: SymmetryMode,
  axisX: number,
  axisY: number,
): StrokePoint[] {
  const base = { ...p };
  switch (mode) {
    case "none":
      return [base];
    case "vertical":
      return [base, { ...p, x: 2 * axisX - p.x }];
    case "horizontal":
      return [base, { ...p, y: 2 * axisY - p.y }];
    case "quad":
      return [
        base,
        { ...p, x: 2 * axisX - p.x },
        { ...p, y: 2 * axisY - p.y },
        { ...p, x: 2 * axisX - p.x, y: 2 * axisY - p.y },
      ];
    default:
      return [base];
  }
}

/**
 * dab 을 대칭 가지마다 하나씩 — 자리뿐 아니라 각도와 이음 띠의 앞 단면까지 뒤집는다.
 * 자리만 뒤집으면 ① 띠 붓(납작붓)은 앞 단면이 원래 쪽에 남아 두 획 사이를 통째로 칠하고
 * ② 납작한 촉(마커)은 비친 쪽 굵기가 26% 달랐다(2026-12-25 실측).
 * 각도 규칙 = 폭 방향 법선 n(−sin, cos) 이 거울상이 되게: 좌우 −r · 상하 π−r · 둘 다 r+π.
 */
export function mirrorDab(d: Dab, mode: SymmetryMode, axisX: number, axisY: number): Dab[] {
  if (mode === "none") return [d];
  const flip = (fx: boolean, fy: boolean): Dab => {
    const x = (v: number) => (fx ? 2 * axisX - v : v);
    const y = (v: number) => (fy ? 2 * axisY - v : v);
    const rot = (r: number) => (fx && fy ? r + Math.PI : fx ? -r : fy ? Math.PI - r : r);
    const seg = d.slice?.seg;
    return {
      ...d,
      x: x(d.x),
      y: y(d.y),
      rotation: rot(d.rotation),
      ...(d.slice && seg ? { slice: { ...d.slice, seg: { ...seg, x: x(seg.x), y: y(seg.y), rot: rot(seg.rot) } } } : {}),
    };
  };
  if (mode === "vertical") return [d, flip(true, false)];
  if (mode === "horizontal") return [d, flip(false, true)];
  return [d, flip(true, false), flip(false, true), flip(true, true)];
}
