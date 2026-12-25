import { test, expect, type Page } from "@playwright/test";

/*
 * 이어 그리기를 되풀이하면 그림이 통째로 사라지던 결함(2026-12-25 배포본 실측: 8번째에 잉크 32508 → 0).
 * 새 엔진의 층 id 는 매번 새로 만들어져 저장본과 안 맞는다 → 이을 때마다 빈 층이 하나씩 늘고,
 * 층 상한(8)에 닿으면 맨 뒤 = 그림이 있는 층이 버려졌다. 15분 안전 새로고침이 이걸 저절로 되풀이한다.
 */
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, viewport: { width: 1366, height: 768 } });
test.setTimeout(300_000);
/* eslint-disable @typescript-eslint/no-explicit-any */

async function open(page: Page) {
  await page.goto("/draw?mode=sketch&backend=gl");
  await page.getByLabel("그림 캔버스").waitFor();
  const fresh = page.getByRole("button", { name: /새로 시작/ });
  if (await fresh.isVisible({ timeout: 1500 }).catch(() => false)) await fresh.click();
  await page.waitForTimeout(400);
}
async function line(page: Page, y: number) {
  const b = (await page.getByLabel("그림 캔버스").boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.15, b.y + b.height * y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.85, b.y + b.height * y, { steps: 15 });
  await page.mouse.up();
  await page.waitForTimeout(500);
}
const state = (page: Page) =>
  page.evaluate(() => {
    const ls = (window as any).__artonEngine.layers.list as any[];
    const inks = ls.map((l) => {
      const d = l.canvas.getContext("2d").getImageData(0, 0, l.canvas.width, l.canvas.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++;
      return n;
    });
    return { count: ls.length, names: ls.map((l) => l.name as string), inks, ink: inks.reduce((a, b) => a + b, 0) };
  });
/** 탭이 숨으면 저장이 바로 나간다 — 안전 새로고침과 같은 길 */
async function saveAndResume(page: Page) {
  await page.evaluate(async () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 1200));
  });
  await page.reload();
  await page.getByLabel("그림 캔버스").waitFor();
  const go = page.getByRole("button", { name: "이어 그리기", exact: true });
  await go.waitFor({ timeout: 20_000 });
  await go.click();
  await page.waitForTimeout(1200);
}

test("이어 그리기를 10번 되풀이해도 층이 안 늘고 그림이 그대로다", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "마커", exact: true }).click();
  await line(page, 0.5);
  const first = await state(page);
  expect(first.ink, "처음 획").toBeGreaterThan(3000);
  for (let i = 1; i <= 10; i++) {
    await saveAndResume(page);
    const s = await state(page);
    expect(s.count, `${i}번째 층 수`).toBe(first.count);
    expect(s.ink, `${i}번째 잉크`).toBe(first.ink);
  }
});

test("그린 층이 여럿이면 순서와 그림이 그대로 돌아온다", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "마커", exact: true }).click();
  await line(page, 0.3);
  await page.evaluate(() => (window as any).__artonEngine.addLayer("둘째"));
  await line(page, 0.6);
  const a = await state(page);
  await saveAndResume(page);
  await saveAndResume(page);
  const b = await state(page);
  expect(b.inks).toEqual(a.inks);
  expect(b.names).toEqual(a.names);
});

test("층이 꽉 찬 그림을 이어도 새로 그린 획까지 남는다", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "마커", exact: true }).click();
  await line(page, 0.1);
  for (let i = 1; i < 8; i++) {
    await page.evaluate((n) => (window as any).__artonEngine.addLayer("층" + n), i);
    await line(page, 0.1 + i * 0.1);
  }
  const a = await state(page);
  expect(a.count).toBe(8);
  await page.evaluate(async () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 1500));
  });
  await page.reload();
  await page.getByLabel("그림 캔버스").waitFor();
  // 이어받기 전에 이미 한 획 그었다면(층이 비어 있지 않다) 8장이 다 들어갈 자리가 없다
  const own = await page.evaluate(async () => {
    const e = (window as any).__artonEngine;
    const l = e.layers.list[e.layers.list.length - 1];
    l.ctx.fillStyle = "#000";
    l.ctx.fillRect(10, 10, 300, 40);
    const before = 300 * 40;
    await e.restore();
    return before;
  });
  const b = await state(page);
  expect(b.count).toBeLessThanOrEqual(8);
  expect(b.ink, "저장본 8장 + 새 획이 모두 남는다").toBeGreaterThan(a.ink * 0.97 + own * 0.9);
});
