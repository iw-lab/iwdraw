import { buildBarrierFromLineart, floodFill } from "../brushes/FillTool";
import { createBrush } from "../brushes";
import { blendToComposite } from "../core/backend";
import type { Layer, LayerStack } from "../core/LayerStack";
import { drawPaperTint, type PaperKind } from "../core/paper";
import { smearSegment } from "../tools/SmudgeTool";
import { drawStampOnCtx, getStamp } from "../tools/StampTool";
import { mirrorDab, mirrorPoint } from "../tools/Symmetry";
import { drawTextOnCtx } from "../tools/TextInsert";
import { mulberry32, type RecordedStroke, type StrokePoint } from "../types";
import type { ReplayHandle } from "./TimelapseExporter";

/*
 * 무비 무대 — 기록(StrokeRecorder)을 «레이어째» 다시 그린다.
 *
 * 2026-12-25 까지는 흰 캔버스 한 장에 획만 그려서, 무비가 지금 그림과 달랐다(편집기 요청 대조):
 *  도안 선·불러온 원본이 아예 없음 · 데칼코마니의 비친 쪽이 없음 · 지운 레이어의 획이 끝까지 남음.
 *  → 레이어마다 재생 캔버스를 두고 엔진과 같은 순서·불투명도·섞기로 합성한다.
 *
 * 붓 질감은 가벼운 근사(동그란 dab)라 획 하나하나는 진짜와 조금 다르다. 그래서 끝 장면(finish)은 근사가 아니라
 * «지금 그림 그 자체»를 보여 준다 — 기록 상한(3MB)을 넘겨 앞부분이 버려진 긴 그림도 끝은 늘 맞는다.
 * 🔒 tests/e2e/movie-matches-canvas.spec.ts
 */
export function createMovieStage(
  display: HTMLCanvasElement,
  layers: LayerStack,
  width: number,
  height: number,
  paper?: PaperKind,
): ReplayHandle {
  const out = display.getContext("2d")!;
  /** 획이 있는 레이어만 재생 캔버스를 갖는다(layerId → 캔버스). 지금은 지워진 레이어의 획도 지워질 때까지 보인다 */
  const drawn = new Map<string, CanvasRenderingContext2D>();
  let barrier: Uint8Array | null | undefined;
  let current: RecordedStroke | null = null;
  let before: HTMLCanvasElement | null = null;

  const newCtx = () => {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return c.getContext("2d")!;
  };
  const free = (c: HTMLCanvasElement) => {
    c.width = c.height = 0; // 저사양 기기 메모리를 바로 돌려준다
  };
  const reset = () => {
    for (const c of drawn.values()) free(c.canvas);
    drawn.clear();
    if (before) free(before);
    before = null;
    current = null;
  };

  const paint = (l: Pick<Layer, "visible" | "opacity" | "blend"> | null, src: HTMLCanvasElement) => {
    if (l && (!l.visible || l.opacity === 0)) return;
    out.save();
    out.globalAlpha = l ? l.opacity : 1;
    out.globalCompositeOperation = l ? blendToComposite(l.blend) : "source-over";
    out.drawImage(src, 0, 0);
    out.restore();
  };
  /** 흰 종이 → 원본 → 그린 레이어 → (지금은 없는 레이어) → 도안 선. real = 재생본 대신 지금 그림 */
  const compose = (real: boolean) => {
    out.save();
    out.globalAlpha = 1;
    out.globalCompositeOperation = "source-over";
    out.fillStyle = "#ffffff";
    out.fillRect(0, 0, width, height);
    out.restore();
    const known = new Set(layers.list.map((l) => l.id));
    for (const l of layers.list) {
      if (l.isLineart) continue;
      if (real || l.isBase) paint(l, l.view ?? l.canvas);
      else if (drawn.has(l.id)) paint(l, drawn.get(l.id)!.canvas);
    }
    if (!real) for (const [id, c] of drawn) if (!known.has(id)) paint(null, c.canvas);
    const la = layers.lineart;
    if (la) paint(la, la.view ?? la.canvas);
    if (paper) {
      out.save();
      out.globalCompositeOperation = "multiply"; // 화면(compositeBody)과 같은 순서 — 종이는 맨 위에 곱한다
      drawPaperTint(out, width, height, paper);
      out.restore();
    }
  };

  /** 페인트통이 칸을 찾는 그림 — 엔진 doFill 처럼 도안 선만 빼고 «그때 보이던 층»을 모두 합친 것 */
  const seenForFill = (): Uint8ClampedArray => {
    const scratch = newCtx();
    scratch.fillStyle = "#fff";
    scratch.fillRect(0, 0, width, height);
    for (const l of layers.list) {
      const src = l.isLineart || !l.visible ? null : l.isBase ? (l.view ?? l.canvas) : drawn.get(l.id)?.canvas;
      if (!src) continue;
      scratch.globalAlpha = l.opacity;
      scratch.globalCompositeOperation = blendToComposite(l.blend);
      scratch.drawImage(src, 0, 0);
    }
    const known = new Set(layers.list.map((l) => l.id));
    scratch.globalAlpha = 1;
    scratch.globalCompositeOperation = "source-over";
    for (const [id, c] of drawn) if (!known.has(id)) scratch.drawImage(c.canvas, 0, 0);
    const px = scratch.getImageData(0, 0, width, height).data;
    free(scratch.canvas);
    return px;
  };

  return {
    displayCanvas: display,
    clearCanvas: () => {
      reset();
      compose(false);
    },
    replayStroke: (stroke, progress) => {
      if (stroke.extra?.layerDelete) {
        if (progress < 1) return;
        const gone = drawn.get(stroke.layerId);
        if (gone) free(gone.canvas);
        drawn.delete(stroke.layerId);
        return compose(false);
      }
      let ctx = drawn.get(stroke.layerId);
      if (!ctx) drawn.set(stroke.layerId, (ctx = newCtx()));
      /* 한 획을 여러 번에 나눠 보여 줄 때는 매번 «획을 긋기 전»으로 되돌리고 처음부터 그린다 —
       * 겹쳐 그리면 반투명 붓이 걸음 수만큼 진해지고 번짐은 이미 뭉갠 자리를 또 뭉갠다. */
      if (stroke !== current) {
        current = stroke;
        if (progress < 1) {
          before ??= newCtx().canvas;
          const b = before.getContext("2d")!;
          b.clearRect(0, 0, width, height);
          b.drawImage(ctx.canvas, 0, 0);
        }
      } else if (before) {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(before, 0, 0);
      }
      replayOne(ctx, ctx.canvas, stroke, progress, () => {
        if (barrier === undefined) {
          const la = layers.lineart;
          barrier = la ? buildBarrierFromLineart(la.ctx.getImageData(0, 0, width, height).data, width, height) : null;
        }
        return barrier;
      }, seenForFill);
      compose(false);
    },
    finish: () => {
      compose(true);
      reset();
    },
  };
}

/** 그 획을 그을 때의 대칭축 — 옛 기록에는 없다(그때는 가운데로 본다) */
function axisOf(stroke: RecordedStroke, canvas: HTMLCanvasElement): { x: number; y: number } {
  return stroke.axis ?? { x: canvas.width / 2, y: canvas.height / 2 };
}

/** 점 목록을 대칭 가지별 점 목록으로(대칭이 없으면 한 가지) */
function mirrorBranches(pts: StrokePoint[], stroke: RecordedStroke, canvas: HTMLCanvasElement): StrokePoint[][] {
  if (stroke.symmetry === "none") return [pts];
  const axis = axisOf(stroke, canvas);
  const per = pts.map((p) => mirrorPoint(p, stroke.symmetry, axis.x, axis.y));
  return per[0].map((_, k) => per.map((m) => m[k]));
}

/** 획 하나를 그 획이 그려진 레이어에 progress(0~1)만큼 그린다 */
function replayOne(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  stroke: RecordedStroke,
  progress: number,
  barrier: () => Uint8Array | null,
  seen: () => Uint8ClampedArray,
): void {
  if (stroke.extra?.stamp) {
    // 뚝딱그림 스탬프: progress 100%에서 한 번에(스케치 획들 뒤에 "뿅" 등장)
    if (progress < 1) return;
    const st = stroke.extra.stamp as { id: string; cx: number; cy: number; size: number };
    const def = getStamp(st.id);
    if (def) drawStampOnCtx(ctx, def, st.cx, st.cy, st.size, stroke.settings.color);
    return;
  }
  if (stroke.extra?.text) {
    // 글씨: 스탬프와 같이 progress 100%에서 한 번에 등장
    if (progress < 1) return;
    const tx = stroke.extra.text as {
      value: string;
      family: string;
      outline?: { color: { r: number; g: number; b: number }; ratio: number } | null;
      cx: number;
      cy: number;
      size: number;
    };
    drawTextOnCtx(
      ctx,
      { value: tx.value, family: tx.family, outline: tx.outline ?? null },
      tx.cx,
      tx.cy,
      tx.size,
      stroke.settings.color,
    );
    return;
  }
  if (stroke.extra?.clear) {
    // 전체 지우기 — 그 레이어만 비운다(도안·원본·다른 레이어는 남는다)
    if (progress < 1) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  if (stroke.extra?.fill) {
    // 페인트통 재생: 전체 다시 채우기(간이 — progress 100%에서만)
    if (progress < 1) return;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const p = stroke.points[0];
    floodFill(seen(), canvas.width, canvas.height, p.x, p.y, stroke.settings.color, {
      tolerance: 32,
      barrier: barrier(),
      target: img.data,
    });
    ctx.putImageData(img, 0, 0);
    return;
  }
  if (stroke.extra?.shape) {
    // QuickShape: 엔진(applyQuickShape)과 동일한 폴리라인 스트로크로 재생
    const pts = stroke.points.slice(0, Math.max(2, Math.ceil(stroke.points.length * progress)));
    const c = stroke.settings.color;
    ctx.save();
    ctx.strokeStyle = `rgb(${c.r},${c.g},${c.b})`;
    ctx.globalAlpha = stroke.settings.opacity;
    ctx.lineWidth = stroke.settings.size;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const poly of mirrorBranches(pts, stroke, canvas)) {
      ctx.beginPath();
      poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (stroke.brush === "smudge") {
    // 번짐: 엔진과 동일한 smearSegment로 재생(레이어 직접 편집 도구)
    const pts = stroke.points.slice(0, Math.max(2, Math.ceil(stroke.points.length * progress)));
    const lanes = mirrorBranches(pts, stroke, canvas);
    const lasts = lanes.map((l) => ({ x: l[0].x, y: l[0].y }));
    for (let i = 1; i < pts.length; i++)
      for (let k = 0; k < lanes.length; k++)
        lasts[k] = smearSegment(ctx, lasts[k], lanes[k][i], stroke.settings.size * 1.6, stroke.settings.opacity);
    return;
  }
  // 시드 고정 — 같은 스트로크의 prefix를 progress 스텝마다 다시 그리므로, 브러시가
  // Math.random()이면(글리터 입자 등) 스텝마다 배치가 달라져 이전 스텝 위에 누적된다
  // (에디터보다 훨씬 빽빽·재생마다 다름 — 교차검증 발견). 같은 시드면 동일 위치에 덮여 무해.
  const brush = createBrush(stroke.brush, mulberry32(7));
  const pts = stroke.points.slice(0, Math.max(2, Math.ceil(stroke.points.length * progress)));
  if (pts.length < 1) return;
  const color = stroke.settings.color;
  ctx.save();
  ctx.fillStyle = `rgb(${color.r},${color.g},${color.b})`;
  if (stroke.brush === "eraser") ctx.globalCompositeOperation = "destination-out";
  else if (stroke.brush === "marker") ctx.globalCompositeOperation = "darken";
  else if (stroke.brush === "watercolor") ctx.globalCompositeOperation = "multiply";
  else if (stroke.brush === "glow") ctx.globalCompositeOperation = "lighter";

  let dabs = brush.begin(pts[0], stroke.settings);
  for (let i = 1; i < pts.length; i++) dabs = dabs.concat(brush.move(pts[i]));
  dabs = dabs.concat(brush.end()); // rotationFollows 브러시의 보류 첫 dab(탭 점) 회수
  // 데칼코마니 — 엔진(expandDabs)처럼 dab 을 대칭 자리마다 복제한다
  if (stroke.symmetry !== "none") {
    const axis = axisOf(stroke, canvas);
    dabs = dabs.flatMap((d) => mirrorDab(d, stroke.symmetry, axis.x, axis.y));
  }
  // wash 브러시는 flow=1(진하기는 합성 시 1회)이라 재생 시 washOpacity를 반영해야 비슷한 농도
  const washK =
    brush.cfg.strokeBlend === "wash" ? brush.cfg.washOpacity * stroke.settings.opacity : 1;
  for (const d of dabs) {
    ctx.globalAlpha = d.alpha * washK;
    const c = d.color ?? color;
    ctx.fillStyle = `rgb(${c.r},${c.g},${c.b})`;
    if (d.tip === "sparkle" && d.size > 6) {
      // 글리터 별 글린트 — 원으로 그리면 "기포"가 된다(에디터와 동일한 지각 원리)
      const r2 = d.size / 2;
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.rotation);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const a0 = (k * Math.PI) / 2;
        ctx.moveTo(0, 0);
        // 갈래: 끝점 + 양옆 짧은 허리(오목한 4각 별)
        ctx.lineTo(Math.cos(a0 - 0.35) * r2 * 0.18, Math.sin(a0 - 0.35) * r2 * 0.18);
        ctx.lineTo(Math.cos(a0) * r2, Math.sin(a0) * r2);
        ctx.lineTo(Math.cos(a0 + 0.35) * r2 * 0.18, Math.sin(a0 + 0.35) * r2 * 0.18);
        ctx.closePath();
      }
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, r2 * 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}
