import { fiber } from "./hanjiSheet";
import { workCanvas, type PxRect } from "./paper";

/*
 * 화선지 번짐 — 펜을 떼는 순간 획 둘레로 먹물이 섬유를 타고 배어난다.
 *
 * 저사양 약속(2026-12-26): 긋는 동안에는 아무 일도 안 하고(프레임 비용 0), 뗄 때 한 번, 획이 있는 곳만,
 * 1/4 크기에서 퍼뜨린다(화소 1/16). filter: blur 를 안 써서 그것이 없는 사파리(아이패드)에서도 같다.
 * 무늬는 판에 고정 — 같은 자리는 늘 같은 모양으로 번진다(되돌리기·다시 하기 뒤에도 같다).
 */
const T = 512;
const Q = 4;

/** 번짐이 닿는 거리(px) — 되돌리기 타일·합성 영역은 이만큼 넓혀야 테두리가 안 잘린다 */
export const bleedReach = (px: number): number => Math.ceil(px * 1.5) + Q * 2;

let mask: HTMLCanvasElement | null = null;
/** 물이 스미는 길 — 알파 = 그 자리가 먹물을 빨아들이는 정도(섬유 위는 멀리, 사이는 덜) */
function fiberMask(): HTMLCanvasElement {
  if (mask) return mask;
  let s = 97;
  const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
  mask = document.createElement("canvas");
  mask.width = mask.height = T;
  const ctx = mask.getContext("2d")!;
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.fillRect(0, 0, T, T);
  ctx.lineCap = "round";
  // 넓은 얼룩 — 어디는 멀리, 어디는 덜 번지게(고르면 «그림자 효과»로 읽힌다)
  ctx.strokeStyle = "rgba(0,0,0,0.12)";
  for (let i = 0; i < 260; i++) {
    ctx.lineWidth = 8 + rand() * 12;
    fiber(ctx, T, rand, 6 + rand() * 26);
  }
  for (let i = 0; i < 1700; i++) {
    ctx.strokeStyle = `rgba(0,0,0,${0.05 + rand() * 0.12})`;
    ctx.lineWidth = 1.4 + rand() * 3.2;
    fiber(ctx, T, rand, 10 + rand() * 26);
  }
  return mask;
}

/** w = 획만 담긴 작업판(왼쪽 위 = 판의 S.x, S.y). 획 «아래»에 번짐을 깐다 — 획 자체는 그대로다 */
export function applyInkBleed(w: CanvasRenderingContext2D, width: number, height: number, strength: number, px: number, S: PxRect): void {
  const qw = Math.ceil(S.w / Q);
  const qh = Math.ceil(S.h / Q);
  const small = workCanvas("bleed-a", qw, qh, width, height);
  const soft = workCanvas("bleed-b", qw, qh, width, height);
  const halo = workCanvas("tmp", S.w, S.h, width, height);
  small.setTransform(1, 0, 0, 1, 0, 0);
  small.clearRect(0, 0, qw + 1, qh + 1);
  small.imageSmoothingQuality = "medium";
  small.drawImage(w.canvas, 0, 0, qw * Q, qh * Q, 0, 0, qw, qh);

  // 두 겹의 고리로 옮겨 찍어 더한다(합 = 평균) — 상자 흐림과 같은 결과를 작은 그림 17번으로
  soft.setTransform(1, 0, 0, 1, 0, 0);
  soft.clearRect(0, 0, qw + 1, qh + 1);
  soft.globalCompositeOperation = "lighter";
  soft.globalAlpha = 1 / 17;
  for (const [n, r] of [[1, 0], [6, 0.5], [10, 1]] as const) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r;
      soft.drawImage(small.canvas, 0, 0, qw, qh, (Math.cos(a) * r * px) / Q, (Math.sin(a) * r * px) / Q, qw, qh);
    }
  }
  soft.globalAlpha = 1;
  soft.globalCompositeOperation = "source-over";

  halo.save();
  halo.setTransform(1, 0, 0, 1, 0, 0);
  halo.beginPath();
  halo.rect(0, 0, S.w, S.h);
  halo.clip(); // destination-in 이 작업판 전체를 돌지 않게
  halo.clearRect(0, 0, S.w, S.h);
  halo.drawImage(soft.canvas, 0, 0, qw, qh, 0, 0, qw * Q, qh * Q);
  const pat = halo.createPattern(fiberMask(), "repeat");
  if (pat) {
    halo.globalCompositeOperation = "destination-in";
    halo.translate(-S.x, -S.y);
    halo.fillStyle = pat;
    halo.fillRect(S.x, S.y, S.w, S.h);
  }
  halo.restore();

  w.save();
  w.globalCompositeOperation = "destination-over";
  w.globalAlpha = Math.min(1, strength);
  // 네 번 겹쳐 깐다 — 획에 닿은 쪽은 진하게 이어지고 먼 쪽만 옅다. 한 번이면 가장자리에서 뚝 떨어져 «그림자»로 읽힌다
  for (let i = 0; i < 4; i++) w.drawImage(halo.canvas, 0, 0, S.w, S.h, 0, 0, S.w, S.h);
  w.restore();
}
