import { test, expect, type Page } from "@playwright/test";
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

/* 확대하면 종이 자리에 갇히지 않고 작업대 상하좌우 전체를 쓴다(크롬 캔버스처럼 — 2026-12-30 요청). */
type V = { scale: number; ox: number; oy: number };
type Eng = { view: V; width: number; height: number; zoomBy(f: number, x: number, y: number): void; resetView(): void; getLayers(): { active: { ctx: CanvasRenderingContext2D } } };
type W = { __artonEngine: Eng };

async function open(page: Page) {
  await page.goto(`/draw?mode=sketch&backend=gl`);
  await page.getByLabel("그림 캔버스").waitFor();
  const fresh = page.getByRole("button", { name: /새로 시작/ });
  if (await fresh.isVisible().catch(() => false)) await fresh.click();
  await page.waitForTimeout(400);
}
const rects = (page: Page) =>
  page.evaluate(() => {
    const r = (s: string) => {
      const b = document.querySelector(s)!.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    };
    const c = document.querySelector(".canvas-surface") as HTMLCanvasElement;
    return { stage: r(".canvas-stage"), canvas: r(".canvas-surface"), area: c.width * c.height, doc: 1536 * 1152 * 4 };
  });
const zoom = async (page: Page, f: number, x: number, y: number) => {
  await page.evaluate(([f, x, y]) => (window as unknown as W).__artonEngine.zoomBy(f, x, y), [f, x, y]);
  await page.waitForTimeout(200);
};
/** 작업대 안 상대 자리들의 표시 화소 불투명도 */
const alphas = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector(".canvas-surface") as HTMLCanvasElement;
    const g = c.getContext("2d")!;
    return [[0.01, 0.5], [0.99, 0.5], [0.5, 0.01], [0.5, 0.99], [0.01, 0.01], [0.99, 0.99]].map(
      ([x, y]) => g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data[3],
    );
  });

test("확대하면 상하좌우 끝까지 종이로 찬다 · 화면 맞춤이면 원래대로", async ({ page }) => {
  await open(page);
  const a = await rects(page);
  await zoom(page, 4, a.stage.x + a.stage.w / 2, a.stage.y + a.stage.h / 2);
  const z = await rects(page);
  for (const k of ["x", "y", "w", "h"] as const) expect(Math.abs(z.canvas[k] - z.stage[k]), k).toBeLessThan(1);
  expect(await alphas(page), "가장자리까지 불투명한 종이").toEqual([255, 255, 255, 255, 255, 255]);
  expect(z.area, "백킹 넓이 상한").toBeLessThanOrEqual(z.doc * 1.01);
  // 끝까지 밀어도 빈 곳이 안 생긴다
  for (const [x, y] of [[a.stage.x + 1, a.stage.y + 1], [a.stage.x + a.stage.w - 1, a.stage.y + a.stage.h - 1]]) {
    await zoom(page, 1.8, x, y);
    expect(await alphas(page)).toEqual([255, 255, 255, 255, 255, 255]);
  }
  await page.getByRole("button", { name: "화면 맞춤" }).click();
  await page.waitForTimeout(200);
  expect((await rects(page)).canvas).toEqual(a.canvas);
});

test("확대 순간 종이가 튀지 않는다 — 잡은 자리가 손끝에 붙어 있다", async ({ page }) => {
  await open(page);
  const { canvas: c } = await rects(page);
  const px = c.x + c.w * 0.4, py = c.y + c.h * 0.4;
  await zoom(page, 4, px, py);
  const d = await page.evaluate(([x, y]) => {
    const e = (window as unknown as { __artonEngine: Eng & { toCanvas(x: number, y: number): { x: number; y: number } } }).__artonEngine;
    const p = e.toCanvas(x, y);
    return [p.x / e.width, p.y / e.height];
  }, [px, py]);
  expect(d[0]).toBeCloseTo(0.4, 2);
  expect(d[1]).toBeCloseTo(0.4, 2);
});

test("종이 밖이던 자리에 그은 선이 손끝 바로 아래에 남는다", async ({ page }) => {
  await open(page);
  const { stage: s } = await rects(page);
  await zoom(page, 5, s.x + s.w / 2, s.y + s.h / 2);
  const x = s.x + s.w - 12; // 화면 맞춤 때는 작업대 여백이던 곳
  const y0 = s.y + s.h * 0.3;
  await page.mouse.move(x, y0);
  await page.mouse.down();
  for (let i = 1; i <= 15; i++) await page.mouse.move(x, y0 + i * 6);
  await page.mouse.up();
  await page.waitForTimeout(400);
  const cx = await page.evaluate(() => {
    const c = document.querySelector(".canvas-surface") as HTMLCanvasElement;
    const y = Math.floor(c.height * 0.3 + (45 * c.height) / c.getBoundingClientRect().height);
    const d = c.getContext("2d")!.getImageData(0, y, c.width, 1).data;
    let n = 0, sum = 0;
    for (let i = 0; i < c.width; i++) if (d[i * 4 + 3] > 200 && d[i * 4] < 170) { n++; sum += i; }
    const r = c.getBoundingClientRect();
    return n ? r.x + (sum / n / c.width) * r.width : -1;
  });
  expect(Math.abs(cx - x), `선 ${cx} · 손끝 ${x}`).toBeLessThan(5);
});

test("조금만 확대해 종이 밖이 남으면 거기서는 안 그려진다", async ({ page }) => {
  await open(page);
  /* 세로 종이로 — 좁은 화면에선 방향 버튼이 ⋯ 안에 있다 */
  const rotate = page.getByRole("button", { name: "캔버스 방향 바꾸기" });
  if (!(await rotate.isVisible())) await page.locator(".editor-more-toggle").click();
  await rotate.click();
  await page.waitForTimeout(300);
  if (await rotate.getByText("지워요?").isVisible().catch(() => false)) await rotate.click();
  await page.waitForFunction(() => {
    const e = (window as unknown as W).__artonEngine;
    return e.height > e.width;
  });
  await page.waitForTimeout(300);
  const { stage: s, canvas: c } = await rects(page);
  await zoom(page, 1.05, s.x + s.w / 2, s.y + s.h / 2);
  const right = c.x + c.w / 2 + (c.w * 1.05) / 2;
  test.skip(right + 20 > s.x + s.w, "이 화면에는 남는 여백이 없다(세로로 긴 태블릿)");
  await page.mouse.move(right + 14, s.y + s.h * 0.3);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(right + 14 - i * 10, s.y + s.h * 0.3);
  await page.mouse.up();
  await page.waitForTimeout(300);
  const ink = await page.evaluate(() => {
    const e = (window as unknown as W).__artonEngine;
    const d = e.getLayers().active.ctx.getImageData(0, 0, e.width, e.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++;
    return n;
  });
  expect(ink).toBe(0);
});

test("확대한 채 창 크기가 바뀌어도 꽉 찬다", async ({ page }) => {
  await open(page);
  const { stage: s } = await rects(page);
  await zoom(page, 5, s.x + 5, s.y + 5);
  const v = page.viewportSize()!;
  await page.setViewportSize({ width: v.width - 120, height: v.height - 60 });
  await page.waitForTimeout(400);
  const z = await rects(page);
  expect(Math.abs(z.canvas.w - z.stage.w)).toBeLessThan(1);
  expect(await alphas(page)).toEqual([255, 255, 255, 255, 255, 255]);
});
