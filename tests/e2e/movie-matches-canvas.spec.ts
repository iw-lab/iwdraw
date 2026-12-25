import { test, expect, type Page } from "@playwright/test";

/*
 * 무비 = 지금 그림 (2026-07-23 사용자 «무비가 지금 현재 상태까지 안 보여주네» · 2026-12-25 대조에서 재발견).
 *  도안 선·불러온 원본·데칼코마니의 비친 쪽이 무비에 없었고, 지운 레이어의 획은 끝까지 남았다.
 *  끝 장면은 지금 그림을 그대로 보여 주므로, 여기서는 «끝나기 직전» 장면 = 다시 그린 것 자체를 잰다.
 * + 세로 도안에서 재생·저장 단추가 화면 밖으로 밀려나 무비를 틀 수 없던 것.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
test.use({ viewport: { width: 1366, height: 768 } });
test.setTimeout(150_000);

const TPL = `/draw?template=${encodeURIComponent("/templates/animals/animals_high_01.webp")}&mode=coloring`;
const W = 64, H = 48;

async function open(page: Page, url = "/draw?mode=sketch") {
  await page.goto(url);
  await page.getByLabel("그림 캔버스").waitFor();
  if (url.includes("template="))
    await page.waitForFunction(() => {
      const la = (window as any).__artonEngine?.getLayers().lineart;
      if (!la) return false;
      const d = la.ctx.getImageData(0, 0, la.canvas.width, la.canvas.height).data;
      for (let i = 0; i < d.length; i += 64) if (d[i + 3] > 200 && d[i] < 100) return true;
      return false;
    });
  await page.waitForTimeout(400);
}
async function drag(page: Page, a: [number, number], b: [number, number]) {
  const r = (await page.getByLabel("그림 캔버스").boundingBox())!;
  await page.mouse.move(r.x + r.width * a[0], r.y + r.height * a[1]);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * b[0], r.y + r.height * b[1], { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}
const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const size = (page: Page, n: number) => page.getByLabel("브러시 굵기", { exact: true }).fill(String(n));
async function marks(page: Page) {
  await btn(page, "마커");
  await btn(page, "색 5");
  await size(page, 40);
  await drag(page, [0.2, 0.3], [0.45, 0.3]);
  await btn(page, "색 14");
  await drag(page, [0.2, 0.6], [0.45, 0.7]);
}

/** 무비를 틀고 «끝나기 직전» 장면과 지금 그림을 칸으로 견준다 */
async function compare(page: Page) {
  // 맨 끝 획(왼쪽 위 구석) — 이 획이 그려지는 동안의 장면에는 앞의 획이 모두 다 그려져 있다
  await size(page, 8);
  await drag(page, [0.01, 0.02], [0.1, 0.02]);
  await page.evaluate(([w, h]) => {
    const g = (el: HTMLCanvasElement) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.imageSmoothingQuality = "high"; x.drawImage(el, 0, 0, w, h);
      return Array.from(x.getImageData(0, 0, w, h).data);
    };
    (window as any).__grid = g;
    (window as any).__now = g(document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement);
    (window as any).__late = null;
    const tick = () => {
      const dlg = document.querySelector('[role="dialog"]');
      const bar = dlg?.querySelector(".bg-coral") as HTMLElement | null;
      const p = bar ? parseFloat(bar.style.width) : 0;
      const n = (window as any).__artonEngine.getRecorder().getLog().length;
      if (p > (100 * (n - 1)) / n && p < 100) (window as any).__late = g(dlg!.querySelector("canvas") as HTMLCanvasElement);
      requestAnimationFrame(tick);
    };
    tick();
  }, [W, H] as const);
  await page.getByRole("button", { name: "무비 모드" }).click();
  await page.getByRole("button", { name: "1배속" }).evaluate((e) => (e as HTMLElement).click());
  await page.getByRole("button", { name: "▶ 재생" }).evaluate((e) => (e as HTMLElement).click());
  await expect(page.getByRole("button", { name: "▶ 재생" })).toBeEnabled({ timeout: 90_000 });
  await page.waitForTimeout(150);
  const r = await page.evaluate((w) => {
    const now = (window as any).__now as number[];
    const end = (window as any).__grid(document.querySelector('[role="dialog"] canvas')) as number[];
    const cmp = (b: number[] | null) => {
      if (!b) return null;
      const dark = (a: number[], i: number) => 255 - Math.min(a[i], a[i + 1], a[i + 2]);
      let tot = 0, miss = 0, extra = 0;
      for (let i = 0; i < now.length; i += 4) {
        const k = i / 4;
        if (k % w < 9 && k / w < 3) continue; // 맨 끝 획 자리
        const a = dark(now, i), c = dark(b, i);
        if (a > 40) { tot++; if (c < a * 0.35) miss++; } else if (a < 12 && c > 40) {
          // 붓 굵기의 반 칸 차이(획 바로 옆 칸)는 근사라 봐준다 — «없는 획»만 센다
          let near = false;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = (k + dy * w + dx) * 4; if (j >= 0 && j < now.length && dark(now, j) > 40) near = true; }
          if (!near) extra++;
        }
      }
      return { tot, miss: +(miss / Math.max(1, tot)).toFixed(3), extra };
    };
    return { late: cmp((window as any).__late), end: cmp(end) };
  }, W);
  console.log("MOVIE", test.info().title, JSON.stringify(r));
  expect(r.late, "끝나기 직전 장면을 잡았다").not.toBeNull();
  expect(r.late!.tot).toBeGreaterThan(20);
  for (const [k, v] of Object.entries(r)) {
    expect(v!.miss, `${k}: 지금 그림에 있는데 무비에 없는 칸`).toBeLessThan(0.05);
    expect(v!.extra, `${k}: 지금 그림에 없는데 무비에 있는 칸`).toBeLessThan(12);
  }
}

test("색칠 도안: 도안 선이 무비에 나온다", async ({ page }) => {
  await open(page, TPL);
  await marks(page);
  await compare(page);
});

test("데칼코마니: 비친 쪽도 나온다 — 옮긴 축·도형·번짐까지", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "4방", exact: true }).click();
  await page.evaluate(() => { (window as any).__artonEngine.symAxis = { x: 900, y: 600 }; });
  await marks(page);
  await page.getByRole("button", { name: "별", exact: true }).click();
  await drag(page, [0.35, 0.05], [0.5, 0.25]);
  await btn(page, "번짐");
  await size(page, 40);
  await drag(page, [0.3, 0.3], [0.3, 0.45]);
  await btn(page, "마커");
  await page.getByRole("button", { name: "없음", exact: true }).click();
  await compare(page);
});

test("지운 레이어의 획은 지운 순간 사라지고, 전체 지우기는 그 레이어만 지운다", async ({ page }) => {
  await open(page);
  await marks(page);
  await page.getByRole("button", { name: /^레이어/ }).click();
  await btn(page, "새 레이어");
  await size(page, 60);
  await drag(page, [0.6, 0.2], [0.9, 0.8]);
  await page.getByRole("button", { name: "레이어 삭제" }).first().click();
  await page.waitForTimeout(300);
  await btn(page, "새 레이어");
  await drag(page, [0.6, 0.8], [0.9, 0.2]);
  await btn(page, "전체 지우기");
  await btn(page, "정말 지울래요");
  await compare(page);
});

test("페인트통: 다른 층의 선 안쪽만 칠한 것이 무비에서도 안쪽만 칠해진다", async ({ page }) => {
  await open(page);
  await btn(page, "마커");
  await btn(page, "색 5");
  await size(page, 30);
  await btn(page, "네모");
  await drag(page, [0.3, 0.3], [0.6, 0.7]);
  await page.getByRole("button", { name: /^레이어/ }).click();
  await btn(page, "새 레이어");
  await btn(page, "페인트통");
  await btn(page, "색 14");
  const r = (await page.getByLabel("그림 캔버스").boundingBox())!;
  await page.mouse.click(r.x + r.width * 0.45, r.y + r.height * 0.5);
  await page.waitForTimeout(400);
  await btn(page, "마커");
  await compare(page);
});

test("불러온 그림: 원본이 무비에 나온다", async ({ page }) => {
  await open(page);
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 800; c.height = 600;
    const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, 800, 600); x.strokeStyle = "#111"; x.lineWidth = 14; x.strokeRect(300, 200, 320, 300);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator('input[type="file"]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("button", { name: /그대로 이어 그리기/ }).click();
  await page.waitForURL(/base=custom/);
  await page.waitForTimeout(1500);
  await marks(page);
  await compare(page);
});

for (const [w, h] of [[1366, 768], [1366, 641], [1440, 900], [412, 780], [780, 360]] as const) {
  test(`세로 도안에서도 재생·저장 단추가 화면 안에 있다 — ${w}×${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page, TPL);
    await drag(page, [0.3, 0.3], [0.6, 0.3]);
    const movie = page.getByRole("button", { name: "무비 모드" });
    if (!(await movie.isVisible())) await page.getByRole("button", { name: /더보기|더 보기/ }).click();
    await movie.click();
    const dlg = page.getByRole("dialog");
    const at: Record<string, number> = {};
    for (const n of ["4배속", "▶ 재생", "⬇ 영상 저장"]) {
      const b = (await dlg.getByRole("button", { name: n }).boundingBox())!;
      at[n] = Math.round(b.y + b.height);
      expect.soft(b.y + b.height, n).toBeLessThanOrEqual(h);
    }
    const c = (await dlg.locator("canvas").boundingBox())!;
    const ratio = await page.evaluate(() => { const e = (window as any).__artonEngine; return e.width / e.height; });
    console.log("MOVIE-BTN", w, h, JSON.stringify({ at, canvas: [Math.round(c.width), Math.round(c.height)] }));
    expect(c.height, "그림이 알아볼 만한 크기").toBeGreaterThan(90);
    expect(Math.abs(c.width / c.height / ratio - 1), "그림 비율 그대로").toBeLessThan(0.03);
  });
}
