import { test, expect, type Page } from "@playwright/test";

/*
 * 그리자마자 새로고침·닫기를 하면 마지막 획이 없어지던 결함(2026-12-25 배포본 실측).
 * 저장은 5초를 모았다가 PNG 로 구워 넣는데, 닫히는 순간에는 굽기가 끝나기 전에 페이지가 사라졌다.
 */
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, viewport: { width: 1366, height: 768 } });
test.setTimeout(240_000);
/* eslint-disable @typescript-eslint/no-explicit-any */

const ink = (page: Page) =>
  page.evaluate(() =>
    ((window as any).__artonEngine.layers.list as any[]).map((l) => {
      const d = l.canvas.getContext("2d").getImageData(0, 0, l.canvas.width, l.canvas.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++;
      return n;
    }),
  );
async function line(page: Page, y: number) {
  const b = (await page.getByLabel("그림 캔버스").boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.15, b.y + b.height * y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.85, b.y + b.height * y, { steps: 15 });
  await page.mouse.up();
}

for (const layers of [1, 6]) {
  test(`층 ${layers}개: 긋고 바로 새로고침해도 마지막 획까지 돌아온다`, async ({ page }) => {
    await page.goto("/draw?mode=sketch&backend=gl");
    await page.getByLabel("그림 캔버스").waitFor();
    await page.getByRole("button", { name: "마커", exact: true }).click();
    await line(page, 0.1);
    for (let i = 1; i < layers; i++) {
      await page.evaluate((n) => (window as any).__artonEngine.addLayer("층" + n), i);
      await line(page, 0.1 + i * 0.12);
    }
    await page.waitForTimeout(700); // 5초 모으기가 끝나기 한참 전
    const before = await ink(page);
    expect(Math.min(...before.slice(-1))).toBeGreaterThan(1000);
    await page.reload();
    await page.getByLabel("그림 캔버스").waitFor();
    const go = page.getByRole("button", { name: "이어 그리기", exact: true });
    await go.waitFor({ timeout: 20_000 });
    await go.click();
    await expect.poll(() => ink(page), { timeout: 20_000 }).toEqual(before);
  });
}
