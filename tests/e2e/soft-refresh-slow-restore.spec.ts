import { test, expect } from "@playwright/test";
test.setTimeout(200_000);
/* eslint-disable @typescript-eslint/no-explicit-any */
/* 되살리는 동안 안전 새로고침이 빈 판을 저장본 위에 덮어 그림이 통째로 사라지던 결함(2026-12-25: 잉크 18745 → 0) */
for (const slow of [0, 9000]) test(`되살리기가 ${slow}ms 걸려도 안전 새로고침이 그림을 안 지운다`, async ({ page }) => {
  await page.addInitScript((ms) => {
    if (!ms || !sessionStorage.getItem("slow")) return;
    const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", { ...d, set(v: string) { if (String(v).startsWith("blob:")) setTimeout(() => d.set!.call(this, v), ms); else d.set!.call(this, v); } });
  }, slow);
  await page.goto("/draw?mode=sketch&softRefreshMs=3000");
  const el = page.getByLabel("그림 캔버스"); await el.waitFor(); await page.waitForTimeout(500);
  await page.getByRole("button", { name: "마커", exact: true }).click();
  const b = (await el.boundingBox())!;
  await page.mouse.move(b.x + 100, b.y + 200); await page.mouse.down(); await page.mouse.move(b.x + 600, b.y + 200, { steps: 10 }); await page.mouse.up();
  await page.evaluate(() => sessionStorage.setItem("slow", "1"));
  const ink = () => page.evaluate(() => { const e = (window as any).__artonEngine; let n = 0; for (const l of e.getLayers().list) { const d = l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; } return n; }).catch(() => -1);
  let loads = 0; page.on("load", () => { loads++; });
  const seen: string[] = [];
  for (let i = 0; i < 45; i++) { await page.waitForTimeout(1000); seen.push(`${loads}:${await ink()}`); }
  console.log("SLOW", slow, seen.join(" "));
  await page.evaluate(() => sessionStorage.removeItem("slow")).catch(() => {});
  await expect.poll(ink, { timeout: 25_000 }).toBeGreaterThan(1000);
});
