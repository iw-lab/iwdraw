/*
 * 번짐(스머지): 레이어의 기존 픽셀을 손가락으로 문질러 끌고 가는 도구.
 * dab 브러시가 아니라 "레이어 직접 편집"(지우개의 Canvas2D 경로와 같은 부류) —
 * 이전 위치의 원형 패치를 떠서 진행 방향의 픽셀과 «섞으면»(보간) 색이 끌려간다.
 * ⚠️ 패치를 source-over 로 덧찍지 말 것 — 반투명한 곳의 알파가 1로 쌓여 연한 색을 계속
 * 문지르면 진해진다(실측 25 → 255). 덮는 몫만큼 먼저 빼고(destination-out) 같은 몫을 더한다
 * (lighter) = 새값 = 옛값×(1−m) + 패치×m. 물감은 옮겨질 뿐 늘지 않는다. 백엔드(GL/2D) 무관, 레이어는 항상 2D.
 * ArtEngine과 무비 재생(MovieModal)이 같은 함수를 쓴다 — 재생 정합.
 */

let patchCtx: CanvasRenderingContext2D | null = null;
let maskCtx: CanvasRenderingContext2D | null = null;

function scratch(cur: CanvasRenderingContext2D | null, d: number): CanvasRenderingContext2D {
  if (cur && cur.canvas.width >= d) return cur;
  const c = document.createElement("canvas");
  c.width = c.height = Math.ceil(d);
  return c.getContext("2d")!;
}

/**
 * from→to 구간을 문지른다. 반환값 = 마지막으로 패치를 뜬 위치(다음 세그먼트의 from).
 * @param strength 0~1 — 끌려가는 정도(진하기 슬라이더 연동)
 * @param onStamp 더티 트래킹 콜백(선택)
 */
export function smearSegment(
  layerCtx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  size: number,
  strength: number,
  onStamp?: (x: number, y: number, d: number) => void,
): { x: number; y: number } {
  const d = Math.round(Math.max(8, size));
  const step = Math.max(1.5, d * 0.14);
  const segLen = Math.hypot(to.x - from.x, to.y - from.y);
  if (segLen < 0.5) return from;
  const px = (patchCtx = scratch(patchCtx, d));
  const mk = (maskCtx = scratch(maskCtx, d));
  const { width: W, height: H } = layerCtx.canvas;
  const alpha = Math.min(0.85, 0.3 + strength * 0.5);
  const g = mk.createRadialGradient(d / 2, d / 2, 0, d / 2, d / 2, d / 2);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(0.6, "rgba(0,0,0,0.85)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  mk.fillStyle = g;
  let prev = from;
  for (let off = step; off <= segLen; off += step) {
    const k = off / segLen;
    const cur = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
    // 정수 좌표로 뜨고 찍는다 — 소수면 확대축소 보간이 끼어 문지를 때마다 물감이 샌다
    const sx = Math.round(prev.x - d / 2);
    const sy = Math.round(prev.y - d / 2);
    // 섞는 몫(원형 소프트 마스크). 캔버스 밖은 «빈 물감»이 아니라 «없는 곳»이라 몫에서 뺀다
    // — 넣으면 가장자리에서 문지를 때 색이 지워진다.
    const x0 = Math.max(0, -sx);
    const y0 = Math.max(0, -sy);
    const x1 = Math.min(d, W - sx);
    const y1 = Math.min(d, H - sy);
    if (x1 > x0 && y1 > y0) {
      mk.clearRect(0, 0, mk.canvas.width, mk.canvas.height);
      mk.fillRect(x0, y0, x1 - x0, y1 - y0);
      // 이전 위치의 패치 × 몫
      px.clearRect(0, 0, px.canvas.width, px.canvas.height);
      px.drawImage(layerCtx.canvas, sx, sy, d, d, 0, 0, d, d);
      px.globalCompositeOperation = "destination-in";
      px.drawImage(mk.canvas, 0, 0);
      px.globalCompositeOperation = "source-over";
      // 현재 위치 = 옛값×(1−몫) + 패치×몫
      const dx = Math.round(cur.x - d / 2);
      const dy = Math.round(cur.y - d / 2);
      layerCtx.save();
      layerCtx.globalAlpha = alpha;
      layerCtx.globalCompositeOperation = "destination-out";
      layerCtx.drawImage(mk.canvas, dx, dy);
      layerCtx.globalCompositeOperation = "lighter";
      layerCtx.drawImage(px.canvas, dx, dy);
      layerCtx.restore();
      onStamp?.(cur.x, cur.y, d);
    }
    prev = cur;
  }
  return prev;
}
