/*
 * 화선지 한 장 — 화선지 모드에서 화면과 저장본에 깔리는 종이(512px 이음매 없는 타일, 불투명).
 *
 * 저사양 약속(2026-12-26): 섬유·바탕색을 전부 이 타일에 미리 굽고, 화면에서는 다른 종이와 똑같이
 * «타일 한 번 곱하기»만 한다 → 프레임 비용은 도화지와 같고 메모리는 1MB 한 장이다.
 *
 * ⚠️ 섬유는 바탕과 아주 비슷한 색으로만. 진하면 확대했을 때 «쓸데없는 선»으로 읽힌다(2026-07-13 사용자, 웨일북).
 * 곱하는 타일이라 흰 물감도 종이색을 띤다 — 실제 화선지에 흰색이 거의 안 보이는 것과 같다.
 */
const S = 512;
/** 미색 — 갤러리에서 흰 도화지 그림과 섞여도 때 탄 종이로 안 보이는 데까지만 */
const BASE = { r: 249, g: 244, b: 231 };

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 완만히 휘는 섬유 한 가닥 — 타일 밖으로 나간 쪽은 반대편에서 이어 그린다 */
export function fiber(ctx: CanvasRenderingContext2D, size: number, rand: () => number, len: number): void {
  const x = rand() * size;
  const y = rand() * size;
  const a = rand() * Math.PI * 2;
  const bend = (rand() - 0.5) * len * 0.5;
  const ex = x + Math.cos(a) * len;
  const ey = y + Math.sin(a) * len;
  const mx = (x + ex) / 2 - Math.sin(a) * bend;
  const my = (y + ey) / 2 + Math.cos(a) * bend;
  ctx.beginPath();
  for (const ox of [-size, 0, size])
    for (const oy of [-size, 0, size]) {
      if (Math.max(x, ex, mx) + ox < -2 || Math.min(x, ex, mx) + ox > size + 2) continue;
      if (Math.max(y, ey, my) + oy < -2 || Math.min(y, ey, my) + oy > size + 2) continue;
      ctx.moveTo(x + ox, y + oy);
      ctx.quadraticCurveTo(mx + ox, my + oy, ex + ox, ey + oy);
    }
  ctx.stroke();
}

export function hanjiSheetTile(): HTMLCanvasElement {
  const rand = rng(20261226);
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = `rgb(${BASE.r},${BASE.g},${BASE.b})`;
  ctx.fillRect(0, 0, S, S);
  ctx.lineCap = "round";
  // ① 바탕 섬유 — 짧고 촘촘. 밝은 올·옅은 갈색 올이 섞여 종이가 «뭉친 솜»처럼 보인다
  for (let i = 0; i < 1500; i++) {
    const light = i % 2 === 0;
    ctx.strokeStyle = light ? "rgba(255,253,246,0.34)" : "rgba(196,178,140,0.075)";
    ctx.lineWidth = 0.6 + rand() * 0.9;
    fiber(ctx, S, rand, 14 + rand() * 34);
  }
  // ② 긴 닥 섬유 — 화선지의 인상. 수를 아끼고 옅게
  for (let i = 0; i < 40; i++) {
    ctx.strokeStyle = i % 4 ? "rgba(255,254,250,0.5)" : "rgba(190,170,130,0.09)";
    ctx.lineWidth = 0.8 + rand() * 0.8;
    fiber(ctx, S, rand, 40 + rand() * 60);
  }
  return c;
}
