import { test, expect, type Page } from "@playwright/test";

test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

/*
 * 번짐은 «있는 물감을 옮기는» 도구다 — 물감을 새로 만들면 안 된다.
 * 패치를 source-over 로 겹쳐 찍던 때는 반투명한 곳의 알파가 문지를 때마다 1로 쌓여
 * 연한 색을 계속 문지르면 점점 진해졌다(2026-12-24 사용자 실측).
 * 반대쪽 실패(계속 문지르면 물감이 사라짐)도 같이 막는다.
 */
async function open(page: Page) {
  await page.goto("/draw?mode=sketch&backend=gl");
  const canvas = page.getByLabel("그림 캔버스");
  await canvas.waitFor();
  const fresh = page.getByRole("button", { name: /새로 시작/ });
  if (await fresh.isVisible().catch(() => false)) await fresh.click();
  await page.waitForTimeout(300);
  return (await canvas.boundingBox())!;
}

/** 화면 비율 영역의 «진하기»(255-초록): 평균·상위 1% */
const ink = (page: Page, r: [number, number, number, number]) =>
  page.evaluate(([x0, y0, x1, y1]) => {
    const el = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement;
    const x = Math.round(el.width * x0), y = Math.round(el.height * y0);
    const w = Math.round(el.width * (x1 - x0)), h = Math.round(el.height * (y1 - y0));
    const d = el.getContext("2d")!.getImageData(x, y, w, h).data;
    const v: number[] = [];
    for (let i = 0; i < d.length; i += 4) v.push(255 - d[i + 1]);
    v.sort((a, b) => a - b);
    return { mean: v.reduce((a, b) => a + b, 0) / v.length, p99: v[Math.floor(v.length * 0.99)] };
  }, r);

async function band(page: Page, box: { x: number; y: number; width: number; height: number }, opacity: string, x0 = 0.35, x1 = 0.65) {
  await page.getByRole("button", { name: "마커", exact: true }).click();
  await page.getByRole("button", { name: "색 1", exact: true }).click();
  await page.getByLabel("브러시 굵기", { exact: true }).fill("60");
  await page.getByLabel("진하기", { exact: true }).fill(opacity);
  await page.mouse.move(box.x + box.width * x0, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * x1, box.y + box.height * 0.5, { steps: 20 });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

async function rub(page: Page, box: { x: number; y: number; width: number; height: number }, times: number, x0: number, x1: number, strength = "100") {
  await page.getByRole("button", { name: "번짐", exact: true }).click();
  await page.getByLabel("브러시 굵기", { exact: true }).fill("40");
  await page.getByLabel("진하기", { exact: true }).fill(strength);
  await page.mouse.move(box.x + box.width * x0, box.y + box.height * 0.5);
  await page.mouse.down();
  for (let i = 0; i < times; i++)
    await page.mouse.move(box.x + box.width * (i % 2 ? x0 : x1), box.y + box.height * 0.5, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

const AREA: [number, number, number, number] = [0.2, 0.25, 0.8, 0.75];

for (const [paint, strength, times] of [["30", "100", 30], ["30", "30", 30], ["12", "100", 60], ["60", "60", 30]] as const) {
  test(`연한 색(${paint}%)을 번짐 ${strength}%로 ${times}번 문질러도 진해지지 않고, 사라지지도 않는다`, async ({ page }) => {
    const box = await open(page);
    await band(page, box, paint);
    const b = await ink(page, AREA);
    await rub(page, box, times, 0.42, 0.58, strength);
    const a = await ink(page, AREA);
    if (process.env.SMUDGE_SHOT) await page.getByLabel("그림 캔버스").screenshot({ path: `${process.env.SMUDGE_SHOT}/light-${paint}-${strength}.png` });
    console.log("SMUDGE-LIGHT", paint, strength, times, JSON.stringify({ before: b, after: a }));
    expect(b.p99).toBeGreaterThan(8);
    expect(a.p99).toBeLessThanOrEqual(b.p99 + 4);
    expect(a.mean).toBeLessThanOrEqual(b.mean * 1.05);
    expect(a.mean).toBeGreaterThanOrEqual(b.mean * 0.9);
  });
}

test("색 끝에서 빈 곳으로 문지르면 색이 끌려 나온다(번짐 기능 자체)", async ({ page }) => {
  const box = await open(page);
  await band(page, box, "60", 0.35, 0.5);
  const out: [number, number, number, number] = [0.56, 0.47, 0.6, 0.53];
  const b = await ink(page, out);
  await rub(page, box, 1, 0.45, 0.62);
  const a = await ink(page, out);
  console.log("SMUDGE-DRAG", JSON.stringify({ before: b, after: a }));
  expect(a.mean).toBeGreaterThan(b.mean + 8);
});

test("캔버스 가장자리에서 문질러도 색이 지워지지 않는다", async ({ page }) => {
  const box = await open(page);
  await band(page, box, "60", 0.005, 0.3);
  const edge: [number, number, number, number] = [0, 0.48, 0.05, 0.52];
  const b = await ink(page, edge);
  await rub(page, box, 20, 0.004, 0.12);
  const a = await ink(page, edge);
  console.log("SMUDGE-EDGE", JSON.stringify({ before: b, after: a }));
  expect(a.mean).toBeGreaterThan(b.mean * 0.85);
  expect(a.p99).toBeLessThanOrEqual(b.p99 + 10);
});
