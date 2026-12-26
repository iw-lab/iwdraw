import type { StrokeContext } from "./backend";
import { applyInkBleed, bleedReach } from "./inkBleed";
import { applyImpastoRelief, applyWetEdge, compositeGlaze, growRect, IMPASTO_REACH, workCanvas, type PxRect } from "./paper";

/*
 * 획 → 대상(미리보기 버퍼·레이어) 합성. WebGL2·Canvas2D 백엔드가 같이 쓴다(프리뷰 = 최종).
 *
 * 저사양 렉(2026-12-25): 임파스토·수채·종이 결을 그림판 크기 캔버스에서 처리하면, 크롬이 «그려 넣은 뒤 다시 고친»
 * 캔버스를 매번 통째로 복사해 한 프레임에 수백만 화소가 헛돌았다. 바뀐 곳 R 만 작은 작업판에 떠서 처리한다.
 * 모든 이동이 정수라 화소는 통째 처리와 같다(🔒 tests/e2e/partial-composite.spec.ts · stroke-small-windows.spec.ts).
 */
export interface StrokeSource {
  /** 획 버퍼의 S 영역을 dst 의 (0,0) 에 옮긴다 — dst 는 비어 있다. 표시 전용 꼬리도 여기서 덧그린다 */
  grab(dst: CanvasRenderingContext2D, S: PxRect): void;
  /** 후처리가 없는 획 — 버퍼에서 대상으로 바로. 대상의 변환·합성 모드는 이미 걸려 있다 */
  direct(target: CanvasRenderingContext2D, R: PxRect): void;
  /** 버퍼 단계에서 못 넣은 종이 결(Canvas2D 폴백만) */
  grain?(dst: CanvasRenderingContext2D, S: PxRect): void;
}

const OPS: Partial<Record<StrokeContext["composite"], GlobalCompositeOperation>> = {
  "destination-out": "destination-out",
  multiply: "multiply",
  darken: "darken",
  lighter: "lighter",
};

export function composeStroke(
  target: CanvasRenderingContext2D,
  ctx: StrokeContext,
  src: StrokeSource,
  R: PxRect,
  width: number,
  height: number,
  opt: { final: boolean; origin?: { x: number; y: number }; tail?: boolean },
): void {
  if (R.w <= 0 || R.h <= 0) return;
  const eraser = ctx.composite === "destination-out";
  const glaze = ctx.composite === "glaze";
  const relief = ctx.impasto > 0 && !eraser;
  const wet = opt.final && ctx.wetEdge > 0 && !eraser; // «펜을 떼면 물감이 마르며 배어난다» — 최종에만
  const bleed = opt.final && ctx.bleed > 0 && !eraser; // 화선지 — 최종에만(긋는 동안 프레임 비용 0)
  const paint = (draw: () => void) => {
    target.save();
    target.globalAlpha = ctx.strokeOpacity; // wash 획 전체 불투명도(프리뷰 = 최종)
    target.globalCompositeOperation = OPS[ctx.composite] ?? "source-over";
    draw();
    target.restore();
  };
  if (!glaze && !relief && !wet && !bleed && !src.grain && !opt.tail) {
    paint(() => src.direct(target, R));
    return;
  }
  // 최종은 R 이 획 전체라 밖이 비어 있다. 미리보기는 릴리프가 둘레를 읽으므로 그만큼 넓혀 뜬다
  const S = relief && !opt.final ? growRect(R, IMPASTO_REACH, width, height) : R;
  const w = workCanvas("stroke", S.w, S.h, width, height);
  w.setTransform(1, 0, 0, 1, 0, 0);
  w.clearRect(0, 0, w.canvas.width, w.canvas.height);
  src.grab(w, S);
  if (wet) applyWetEdge(w, width, height, ctx.wetEdge, ctx.paperKind, { x: 0, y: 0, w: S.w, h: S.h }, S.x, S.y);
  if (bleed) applyInkBleed(w, width, height, ctx.bleed, ctx.bleedPx, S);
  if (relief)
    applyImpastoRelief(w, width, height, ctx.impasto, ctx.impastoShadow, { x: R.x - S.x, y: R.y - S.y, w: R.w, h: R.h });
  src.grain?.(w, S);
  if (glaze) {
    // 수채 글레이징(겹침 1단계 진해짐 + 포화)
    compositeGlaze(target, w.canvas, width, height, R, S, opt.origin);
    return;
  }
  paint(() => target.drawImage(w.canvas, R.x - S.x, R.y - S.y, R.w, R.h, R.x, R.y, R.w, R.h));
}

/** 획 둘레로 후처리가 닿는 거리(px) — 번짐은 최종에만 */
export function strokeReach(ctx: StrokeContext, final: boolean): number {
  return Math.max(ctx.impasto > 0 ? IMPASTO_REACH + 2 : 2, final && ctx.bleed > 0 ? bleedReach(ctx.bleedPx) : 0);
}

/** 두 영역의 겹치는 곳 — 없으면 null */
export function intersect(a: PxRect, b: PxRect): PxRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
