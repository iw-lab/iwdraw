import { test, expect } from "@playwright/test";

/*
 * 저사양 렉(2026-12-25) — 획을 긋는 중에는 «그림판 크기» 작업 캔버스에 다시 그리지 않는다.
 * 크롬 캔버스는 다른 캔버스로 넘긴 뒤 다시 고치면 통째로 복사본을 뜬다. 작업판이 그림판 크기(1536×1152)면
 * 붓 자국이 50px 여도 프레임마다 수백만 화소가 헛돌았다. 화면(표시 캔버스)만 예외다.
 */
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
test.setTimeout(240_000);
/* eslint-disable @typescript-eslint/no-explicit-any */

const CASES = [
  { mode: "sketch", brush: "pencil" },
  { mode: "sketch", brush: "eraser" },
  { mode: "watercolor", brush: "watercolor" },
  { mode: "oil", brush: "oil" },
  { mode: "oil", brush: "oilribbon" },
];

for (const { mode, brush } of CASES) {
  test(`긋는 중 큰 작업판을 안 쓴다 · ${brush}`, async ({ page }) => {
    await page.goto(`/draw?mode=${mode}&backend=gl`);
    await page.getByLabel("그림 캔버스").waitFor();
    await page.waitForTimeout(800);
    const r = await page.evaluate(async (id) => {
      const e = (window as any).__artonEngine;
      e.armQuickShapeHold = () => {};
      e.setBrush(id);
      e.setSize(30);
      await new Promise((ok) => setTimeout(ok, 1200)); // 미리 만들기(prewarm)가 끝나게
      const raf = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      let t = 1000;
      const at = (i: number) => ({ x: 300 + i * 6, y: 500 + Math.sin(i / 5) * 30, pressure: 0.7, t: (t += 8) });
      e.strokeBegin(at(0));
      for (let i = 1; i < 12; i++) { e.strokeMove([at(i)]); await raf(); }
      // 여기부터가 «긋는 중» — 첫 프레임(통째 합성)은 뺀다
      const doc = e.width * e.height;
      const big = new Map<string, number>();
      let writes = 0;
      const P = CanvasRenderingContext2D.prototype;
      const own = P.drawImage;
      P.drawImage = function (this: CanvasRenderingContext2D, ...a: any[]) {
        writes++;
        const c = this.canvas;
        if (c !== e.cm.display && c.width * c.height >= doc * 0.9) {
          const src = a[0] as HTMLCanvasElement;
          const k = `${src.width}×${src.height} → ${c.width}×${c.height}`;
          big.set(k, (big.get(k) ?? 0) + 1);
        }
        return (own as any).apply(this, a);
      } as typeof own;
      for (let i = 12; i < 32; i++) { e.strokeMove([at(i)]); await raf(); }
      P.drawImage = own;
      e.strokeEnd(at(32));
      const gl = e.cm.backend.glCanvas as HTMLCanvasElement | undefined;
      return { gl: e.cm.usingWebGL2, writes, big: Object.fromEntries(big), glArea: gl ? gl.width * gl.height : 0, doc };
    }, brush);
    expect(r.gl, "GPU 경로에서 재야 한다").toBe(true);
    expect(r.writes, "프레임이 정말 그려졌다").toBeGreaterThan(20);
    expect(r.big, "그림판 크기 작업판에 그린 횟수").toEqual({});
    expect(r.glArea, "GL 창 크기").toBeLessThan(r.doc * 0.3);
  });
}
