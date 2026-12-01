import { test, expect, type Page } from "@playwright/test";

/*
 * 붓끝이 손(포인터)을 얼마나 뒤따라오는가 — 크롬 캔버스 실측 비교(2026-12-01)에서 나온 지표.
 * 프레임 간격(렉 비콘)은 60fps여도, 획 머리가 포인터보다 뒤에 있으면 «끌려온다»로 느낀다.
 * 일정 속도로 긋다 **떼지 않고 멈춘** 뒤, 잉크의 맨 앞과 포인터 사이 거리를 CSS px 로 잰다.
 */
test.use({ viewport: { width: 1366, height: 768 } });

async function headGap(page: Page, step: number, row = 0.5): Promise<number> {
  const el = page.getByLabel("그림 캔버스");
  const box = (await el.boundingBox())!;
  const y = box.y + box.height * row;
  const x0 = box.x + box.width * 0.2;
  const n = Math.floor((box.width * 0.5) / step);
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= n; i++) {
    await page.mouse.move(x0 + i * step, y);
    await page.waitForTimeout(16);
  }
  const xEnd = x0 + n * step;
  await page.waitForTimeout(250); // 떼지 않고 멈춤
  const inkX = await page.evaluate(
    ({ yy }) => {
      const c = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement;
      const r = c.getBoundingClientRect();
      const sx = c.width / r.width;
      const cy = Math.round((yy - r.top) * (c.height / r.height));
      const g = c.getContext("2d")!;
      const band = g.getImageData(0, Math.max(0, cy - 3), c.width, 7).data;
      let max = -1;
      for (let x = 0; x < c.width; x++) {
        for (let row = 0; row < 7; row++) {
          const i = (row * c.width + x) * 4;
          if (band[i] + band[i + 1] + band[i + 2] < 420) { max = x; break; }
        }
      }
      return r.left + max / sx;
    },
    { yy: y },
  );
  await page.mouse.up();
  return xEnd - inkX;
}

/** 움직이는 **도중** 프레임마다 (포인터 − 잉크 맨 앞) 을 재 중앙값을 낸다. */
async function movingGap(page: Page, step: number, row: number): Promise<number> {
  const el = page.getByLabel("그림 캔버스");
  const box = (await el.boundingBox())!;
  const y = box.y + box.height * row;
  const x0 = box.x + box.width * 0.2;
  await page.evaluate((yy) => {
    const c = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement;
    const g = c.getContext("2d")!;
    const w = window as unknown as { __gaps: number[]; __px: number; __run: boolean };
    w.__gaps = [];
    w.__px = -1;
    w.__run = true;
    let seen = -1;
    window.addEventListener("pointermove", (e) => { w.__px = e.clientX; }, true);
    const tick = () => {
      if (!w.__run) return;
      if (w.__px !== seen && w.__px > 0) {
        seen = w.__px;
        const r = c.getBoundingClientRect();
        const cy = Math.round((yy - r.top) * (c.height / r.height));
        const band = g.getImageData(0, Math.max(0, cy - 3), c.width, 7).data;
        let max = -1;
        for (let x = 0; x < c.width; x++)
          for (let k = 0; k < 7; k++) {
            const i = (k * c.width + x) * 4;
            if (band[i] + band[i + 1] + band[i + 2] < 420) { max = x; break; }
          }
        if (max >= 0) w.__gaps.push(seen - (r.left + max / (c.width / r.width)));
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, y);
  const n = Math.floor((box.width * 0.5) / step);
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= n; i++) {
    await page.mouse.move(x0 + i * step, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  const gaps = await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __run: boolean };
    w.__run = false;
    return w.__gaps;
  });
  const mid = gaps.slice(3).sort((a, b) => a - b);
  return mid[Math.floor(mid.length / 2)];
}

for (const backend of ["gl", "2d"]) {
  test(`획 머리가 포인터를 바로 따라온다 (${backend})`, async ({ page }) => {
    await page.goto(`/draw?mode=sketch&backend=${backend}`);
    await page.getByLabel("그림 캔버스").waitFor();
    const fresh = page.getByRole("button", { name: /새로 시작/ });
    if (await fresh.isVisible().catch(() => false)) await fresh.click();
    await page.waitForTimeout(500);
    const slow = await headGap(page, 6, 0.3);
    const fast = await headGap(page, 30, 0.6);
    const moving = await movingGap(page, 30, 0.8);
    console.log(`HEADGAP ${backend} slow=${slow.toFixed(1)} fast=${fast.toFixed(1)} moving=${moving.toFixed(1)}`);
    // 긋는 도중에도 잉크가 손 밑까지 이어져 있어야 한다(GL — 2D 폴백은 비용 때문에 이음 없음)
    if (backend === "gl") expect(moving).toBeLessThan(5);
    // 멈춘 뒤엔 붓끝이 손 밑에 와 있어야 한다(선 굵기 절반 정도의 오차만 허용)
    expect(fast).toBeLessThan(4);
    expect(slow).toBeLessThan(4);
  });
}
