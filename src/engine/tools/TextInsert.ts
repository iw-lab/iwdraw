import { rgbToCss, type RGB } from "../types";

/*
 * 글씨 넣기 — 캔버스에 텍스트를 래스터화한다(스탬프와 같은 "떠 있는 배치" 파이프라인).
 * size = 글자 높이(px). 여러 줄은 \n. 프리뷰와 커밋이 같은 함수를 쓰므로 보이는 대로 굳는다.
 */
export interface TextItem {
  /** 넣을 글 (여러 줄은 \n) */
  value: string;
  /** CSS font-family 문자열(next/font가 준 실제 패밀리명) */
  family: string;
  /** 테두리(외곽선) — 없으면 글자만. 두께는 글자 높이에 비례해 크기를 바꿔도 비율이 유지된다 */
  outline?: { color: RGB; /** 글자 높이 대비 두께(0~0.2) */ ratio: number } | null;
}

const LINE_H = 1.28;

/** 줄 나누기 — 앞뒤의 빈 줄만 버리고 가운데 빈 줄(일부러 띄운 간격)은 살린다 */
function lines(value: string): string[] {
  const ls = value.split("\n");
  while (ls.length > 1 && ls[0].trim() === "") ls.shift();
  while (ls.length > 1 && ls[ls.length - 1].trim() === "") ls.pop();
  return ls;
}

function setFont(ctx: CanvasRenderingContext2D, item: TextItem, size: number): void {
  ctx.font = `${Math.max(4, Math.round(size))}px ${item.family}, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
}

/**
 * 글씨 상자 — 글자 크기(size) 1 을 단위로 한 폭·높이. 떠 있는 배치의 틀·크기조절·되돌리기 영역이 모두 이 상자를 쓴다.
 * ⚠️ size 는 «글자 하나의 높이»이지 상자 높이가 아니다. 예전엔 폭÷(줄 수×줄 간격)을 비율로 주고 size 를 상자
 * 높이로 써서, 틀이 한 줄은 1.28배·두 줄은 2.56배 작았다 → 글씨가 틀 밖으로 나가고 되돌려도 끝이 남고
 * 긴 글은 종이 밖으로 잘렸다(2026-12-25 실측: 두 줄 틀 275 / 글씨 697 · 되돌린 뒤 13,397px).
 */
export function textBox(ctx: CanvasRenderingContext2D, item: TextItem, size: number): { w: number; h: number } {
  ctx.save();
  setFont(ctx, item, size);
  const ls = lines(item.value);
  const step = size * LINE_H;
  let halfW = 0.5;
  let halfH = (ls.length * step) / 2;
  ls.forEach((l, i) => {
    const m = ctx.measureText(l);
    // 가운데 맞춤이라 좌우 중 더 튀어나온 쪽의 두 배가 폭이다(손글씨 글꼴은 획이 글자 폭 밖으로 나간다)
    halfW = Math.max(halfW, m.width / 2, m.actualBoundingBoxLeft || 0, m.actualBoundingBoxRight || 0);
    const y = (i - (ls.length - 1) / 2) * step;
    halfH = Math.max(halfH, (m.actualBoundingBoxAscent || 0) - y, (m.actualBoundingBoxDescent || 0) + y);
  });
  ctx.restore();
  const edge = item.outline && item.outline.ratio > 0 ? size * item.outline.ratio : 0;
  return { w: (2 * (halfW + edge)) / size, h: (2 * (halfH + edge)) / size };
}

/** 프리뷰·커밋 공용 — 중심(cx,cy)에 글자 높이 size로 그린다 */
export function drawTextOnCtx(
  ctx: CanvasRenderingContext2D,
  item: TextItem,
  cx: number,
  cy: number,
  size: number,
  ink: RGB,
): void {
  const ls = lines(item.value);
  if (ls.length === 0) return;
  ctx.save();
  setFont(ctx, item, size);
  const step = size * LINE_H;
  const top = cy - ((ls.length - 1) * step) / 2;
  // 테두리 먼저(글자 뒤로 깔리게) — 획을 굵게 그리면 글자 바깥으로 반만 삐져나온다
  const ol = item.outline;
  if (ol && ol.ratio > 0) {
    ctx.strokeStyle = rgbToCss(ol.color);
    ctx.lineWidth = Math.max(1, size * ol.ratio * 2); // 절반이 바깥 = 실제 테두리 두께
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    for (let i = 0; i < ls.length; i++) ctx.strokeText(ls[i], cx, top + i * step);
  }
  ctx.fillStyle = rgbToCss(ink);
  for (let i = 0; i < ls.length; i++) ctx.fillText(ls[i], cx, top + i * step);
  ctx.restore();
}

/*
 * 글씨 글꼴(@/lib/fonts)의 CSS 를 확실히 페이지에 올린다.
 *
 * TextPalette 를 지연 로딩으로 돌리면서 next/font 의 @font-face 규칙도 그 청크로 따라갔다.
 * 그래서 **글씨 도구를 한 번도 안 연 세션**에서는 @font-face 자체가 없고, 그 상태로
 * document.fonts.load 를 불러 봐야 아무것도 못 찾아 폴백(고딕)으로 그려진다.
 * 실제로 그런 경로가 있다: 새로고침 복구 직후 바로 [무비] 재생 — 그림엔 글씨가 있는데
 * 글씨 도구는 안 열린 상태다(2026-09-02 교차검증 Grok).
 * 동적 import 는 캐시되므로 두 번째 호출부터는 공짜다.
 */
let fontsChunk: Promise<unknown> | null = null;
export function ensureTextFontsLoaded(): Promise<unknown> {
  fontsChunk ??= import("@/lib/fonts").catch(() => null);
  return fontsChunk;
}

/** 글꼴이 실제로 로드된 뒤에 그려야 폴백(고딕)으로 굳는 사고가 없다 */
export async function ensureFontReady(item: TextItem, size: number): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    await ensureTextFontsLoaded();
    await document.fonts.load(`${Math.round(size)}px ${item.family}`, item.value.slice(0, 40));
    await document.fonts.ready;
  } catch {
    /* 로드 실패 — 폴백 글꼴로 그린다 */
  }
}
