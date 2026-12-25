import { test, expect } from "@playwright/test";

/*
 * 연필·색연필은 종이 결이 보여야 한다(2026-12-25 — 확대하면 «매끈한 색 줄»이었다).
 * 동시에 ① 결이 도안 선처럼 둘러친 연필 동그라미를 끊어 페인트통이 새면 안 되고 ② 폴백도 결이 있어야 한다.
 */
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
test.setTimeout(240_000);
/* eslint-disable @typescript-eslint/no-explicit-any */

for (const backend of ["gl", "2d"]) {
  test(`결은 보이고 페인트통은 안 샌다 · ${backend}`, async ({ page }) => {
    await page.goto(`/draw?mode=sketch&backend=${backend}`);
    await page.getByLabel("그림 캔버스").waitFor();
    await page.waitForTimeout(800);
    const r = await page.evaluate(async () => {
      const e = (window as any).__artonEngine;
      e.armQuickShapeHold = () => {};
      e.setSketchSuggest?.(false);
      e.setOpacity(1);
      e.setStabilize(0);
      e.setColor({ r: 40, g: 40, b: 40 });
      const stroke = (pts: [number, number][]) => {
        let t = 1000;
        const P = pts.map(([x, y]) => ({ x, y, pressure: 0.7, t: (t += 12) }));
        e.strokeBegin(P[0]);
        for (let i = 1; i < P.length; i++) e.strokeMove([P[i]]);
        e.strokeEnd(P[P.length - 1]);
      };
      const ctx = () => e.layers.active.ctx as CanvasRenderingContext2D;
      // 획 가운데 띠의 고르지 않음 = 결(이웃 화소 차이의 평균 ÷ 평균 알파)
      const texture = (id: string, size: number) => {
        e.layers.clearActive();
        e.setBrush(id);
        e.setSize(size);
        stroke(Array.from({ length: 60 }, (_, i) => [200 + i * 10, 300] as [number, number]));
        const d = ctx().getImageData(300, 299, 400, 3).data;
        let diff = 0, sum = 0;
        for (let y = 0; y < 3; y++) for (let x = 1; x < 400; x++) {
          const i = (y * 400 + x) * 4 + 3;
          diff += Math.abs(d[i] - d[i - 4]);
          sum += d[i];
        }
        return +(diff / sum).toFixed(3);
      };
      const out: any = { pencil: texture("pencil", 30), colorpencil: texture("colorpencil", 24), leaks: [] as string[] };
      for (const id of ["pencil", "colorpencil"]) for (const size of [6, 14, 30]) {
        e.layers.clearActive();
        e.setBrush(id);
        e.setSize(size);
        e.setColor({ r: 40, g: 40, b: 40 });
        stroke(Array.from({ length: 121 }, (_, i) => [700 + Math.cos((i / 118) * Math.PI * 2) * 200, 560 + Math.sin((i / 118) * Math.PI * 2) * 200] as [number, number]));
        e.setBrush("fill");
        e.setColor({ r: 255, g: 0, b: 0 });
        e.strokeBegin({ x: 700, y: 560, pressure: 1, t: 1 });
        const at = (x: number, y: number) => [...ctx().getImageData(x, y, 1, 1).data];
        if (at(700, 560)[0] !== 255) out.leaks.push(`${id} ${size}: 안이 안 칠해짐`);
        if (at(60, 60)[3] !== 0) out.leaks.push(`${id} ${size}: 샜다`);
      }
      return out;
    });
    console.log("TOOTH", backend, JSON.stringify(r));
    expect(r.leaks).toEqual([]);
    // 기준 = 고치기 전과 뒤의 사이(실측 gl 연필 0.009→0.057 · 색연필 0.113→0.174 / 2d 0.016→0.060 · 0.029→0.061)
    // gl 색연필은 붓끝 난수 폭이 넓어(각 10회: 옛 0.070~0.158 · 새 0.154~0.265, 배포본 최저 0.134) 느슨하게 — 확실히 갈리는 것은 나머지 셋(옛 최대 0.014·0.041 대 새 최소 0.050·0.066)
    expect(r.pencil, "연필 결").toBeGreaterThan(0.035);
    expect(r.colorpencil, "색연필 결").toBeGreaterThan(backend === "gl" ? 0.115 : 0.045);
  });
}
