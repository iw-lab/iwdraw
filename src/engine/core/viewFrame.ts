/*
 * 확대 화면의 틀(순수 계산) — 확대하면 표시 캔버스가 종이 자리를 벗어나 작업대 전체를 쓴다(크롬 캔버스 방식, 2026-12-30 요청).
 * view(scale·ox·oy)의 뜻은 그대로다: «화면 맞춤 때의 종이 자리»를 원점으로 한 판 좌표 단위. 틀은 그 자리가 작업대 어디인지만 안다.
 */
export interface ViewFrame {
  /** 작업대 크기(CSS px) */
  sw: number;
  sh: number;
  /** 화면 맞춤 때의 종이 왼쪽 위(작업대 기준 CSS px) */
  x: number;
  y: number;
  /** 판 1px = 화면 몇 CSS px (배율 1에서) */
  u: number;
  /** CSS 1px = 백킹 몇 px */
  density: number;
}

/**
 * @param pad 작업대 안쪽 여백(CSS px)
 * @param maxArea 백킹 넓이 상한 — 합성 비용은 넓이에 비례하므로, 화면 맞춤 때 허용하던 넓이를 넘지 않는다(저사양 약속)
 */
export function zoomFrame(
  stage: { w: number; h: number },
  pad: { l: number; r: number; t: number; b: number },
  doc: { w: number; h: number },
  deviceRatio: number,
  maxArea: number,
): ViewFrame {
  const cw = stage.w - pad.l - pad.r;
  const ch = stage.h - pad.t - pad.b;
  const u = Math.max(0.01, Math.min(cw / doc.w, ch / doc.h, 1)); // CanvasStage 의 max-width·max-height 와 같은 규칙
  return {
    sw: stage.w,
    sh: stage.h,
    x: pad.l + (cw - doc.w * u) / 2,
    y: pad.t + (ch - doc.h * u) / 2,
    u,
    density: Math.min(deviceRatio, Math.sqrt(maxArea / (stage.w * stage.h))),
  };
}

/**
 * 한 축의 이동 한계. 종이가 작업대보다 크면 가장자리가 안으로 못 들어오고(빈 곳 없음), 작으면 가운데.
 * 두 경우가 만나는 배율에서 값이 이어져 확대 도중 화면이 튀지 않는다.
 */
export function clampPan(o: number, docLen: number, scale: number, stageLen: number, start: number, u: number): number {
  const lo = -start / u;
  const hi = (stageLen - start) / u;
  const len = docLen * scale;
  if (len <= hi - lo) return (lo + hi - len) / 2;
  return Math.min(lo, Math.max(hi - len, o));
}
