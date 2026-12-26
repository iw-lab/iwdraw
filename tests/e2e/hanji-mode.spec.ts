import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/*
 * 화선지 모드(2026-12-26 사용자 «화선지모드도 만들까? 기기에 부담안되면» · «저사양최적화도 지켜야해»)
 * 저사양 약속: 긋는 동안은 스케치와 같은 비용, 번짐은 펜을 뗄 때 한 번.
 */
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, viewport: { width: 1366, height: 768 } });
test.setTimeout(240_000);
/* eslint-disable @typescript-eslint/no-explicit-any */

async function open(page: Page, url = "/draw?mode=hanji&backend=gl") {
  await page.addInitScript(() => {
    try { sessionStorage.setItem("arton.classHint.entry", "1"); sessionStorage.setItem("arton.classHint.save", "1"); } catch { /* 무시 */ }
  });
  await page.goto(url);
  await page.getByLabel("그림 캔버스").waitFor();
  const fresh = page.getByRole("button", { name: "새로 시작" });
  if (await fresh.isVisible({ timeout: 1000 }).catch(() => false)) await fresh.click();
  await page.waitForFunction(() => !!(window as any).__artonEngine);
}
/** 획 하나 — 가로로 곧게(판 좌표) */
const line = (page: Page, brush: string, o: { water?: number; size?: number; y?: number } = {}) =>
  page.evaluate(([b, w, s, y]) => {
    const e = (window as any).__artonEngine;
    e.setBrush(b); e.setColor("#1c1b1e"); e.setSize(s); e.setOpacity(1); e.setWater(w); e.setStabilize(0);
    const at = (i: number) => ({ x: 300 + i * 15, y, pressure: 0.7, t: 1000 + i * 16 });
    e.strokeBegin(at(0));
    for (let i = 1; i < 50; i++) e.strokeMove([at(i)]);
    e.strokeEnd(at(50));
  }, [brush, o.water ?? 0.6, o.size ?? 40, o.y ?? 500] as const);
/** 활성 레이어에서 획 둘레에 묻은 양(알파 합/획 길이) — 번짐의 넓이 */
const inkWidth = (page: Page, y = 500) =>
  page.evaluate((cy) => {
    const e = (window as any).__artonEngine;
    const d = e.getLayers().active.ctx.getImageData(500, cy - 120, 300, 240).data;
    let a = 0;
    for (let i = 3; i < d.length; i += 4) a += d[i];
    return a / 255 / 300;
  }, y);
const layerHash = (page: Page) =>
  page.evaluate(() => {
    const e = (window as any).__artonEngine;
    const d = e.getLayers().active.ctx.getImageData(0, 0, e.width, e.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
    return n;
  });

for (const backend of ["gl", "2d"]) {
  test(`먹은 물 양만큼 번지고, 되돌리면 번진 자국까지 사라진다 (${backend})`, async ({ page }) => {
    await open(page, `/draw?mode=hanji&backend=${backend}`);
    await line(page, "inkbrush", { water: 0 });
    const dry = await inkWidth(page);
    await page.evaluate(() => (window as any).__artonEngine.undo());
    expect(await layerHash(page), "되돌리면 빈 레이어").toBe(0);
    await line(page, "inkbrush", { water: 0.6 });
    const wet = await inkWidth(page);
    await page.evaluate(() => (window as any).__artonEngine.undo());
    expect(await layerHash(page), "번진 자국까지 되돌아간다").toBe(0);
    await line(page, "inkbrush", { water: 1 });
    const soaked = await inkWidth(page);
    await page.evaluate(() => (window as any).__artonEngine.undo());
    // 되돌리기는 256px 타일 단위 — 획은 경계(512) 안쪽인데 번짐만 넘어가는 자리들. 범위를 안 넓히면 여기서 자국이 남는다
    for (const y of [470, 476, 482, 488]) {
      await line(page, "inkbrush", { water: 1, y });
      await page.evaluate(() => (window as any).__artonEngine.undo());
      expect(await layerHash(page), `y=${y} 되돌린 뒤 남은 자국`).toBe(0);
    }
    expect(dry).toBeGreaterThan(5);
    expect(wet, "물 60%").toBeGreaterThan(dry * 1.15);
    expect(soaked, "물 100%").toBeGreaterThan(wet * 1.05);
  });
}

test("마른 도구는 안 번지고, 스케치 모드의 붓펜도 전과 같이 안 번진다", async ({ page }) => {
  await open(page);
  for (const b of ["pencil", "crayon", "oil"]) {
    await line(page, b, { water: 0 });
    const a = await inkWidth(page);
    await page.evaluate(() => (window as any).__artonEngine.undo());
    await line(page, b, { water: 1 });
    expect(Math.abs((await inkWidth(page)) - a), b).toBeLessThan(Math.max(1, a * 0.08));
    await page.evaluate(() => (window as any).__artonEngine.undo());
  }
  await page.getByRole("tab", { name: "스케치" }).click();
  await line(page, "inkbrush", { water: 0 });
  const dry = await inkWidth(page);
  await page.evaluate(() => (window as any).__artonEngine.undo());
  await line(page, "inkbrush", { water: 1 });
  expect(Math.abs((await inkWidth(page)) - dry)).toBeLessThan(dry * 0.03);
});

test("종이는 미색이고 최대로 키워도 섬유가 «선»으로 안 보인다", async ({ page }) => {
  await open(page);
  await page.waitForTimeout(600);
  const stat = () =>
    page.evaluate(() => {
      const el = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement;
      const d = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data;
      const s = [0, 0, 0];
      let min = 255;
      for (let i = 0; i < d.length; i += 4) { for (let k = 0; k < 3; k++) s[k] += d[i + k]; min = Math.min(min, d[i + 1]); }
      return { mean: s.map((v) => v / (d.length / 4)), min };
    });
  const one = await stat();
  expect(one.mean[0] - one.mean[2], "미색(노란 기운)").toBeGreaterThan(8);
  expect(one.mean[1], "때 탄 종이가 아니게 밝다").toBeGreaterThan(236);
  await page.evaluate(() => { const e = (window as any).__artonEngine; for (let i = 0; i < 12; i++) e.zoomBy(1.4, 600, 400); });
  await page.waitForTimeout(400);
  const big = await stat();
  expect(big.mean[1] - big.min, "8배에서 가장 진한 올과 바탕의 차이").toBeLessThan(26);
});

test("저장한 그림은 화면과 같은 화선지다", async ({ page }) => {
  await open(page);
  await line(page, "inkbrush");
  await page.waitForTimeout(700);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "저장하기" }).click()]);
  const b64 = readFileSync((await dl.path())!).toString("base64");
  const diff = await page.evaluate(async (b) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b;
    await img.decode();
    const el = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement;
    const px = (src: CanvasImageSource) => {
      const c = document.createElement("canvas");
      c.width = 384; c.height = 288;
      const x = c.getContext("2d")!;
      x.drawImage(src, 0, 0, 384, 288);
      return x.getImageData(0, 0, 384, 288).data;
    };
    const A = px(img), B = px(el);
    let s = 0;
    for (let i = 0; i < A.length; i++) s += Math.abs(A[i] - B[i]);
    return s / A.length;
  }, b64);
  expect(diff).toBeLessThan(1.5);
});

test("먹 단추는 붓펜과 농담을 한 번에 고르고, 새로고침 뒤에도 화선지로 되살아난다", async ({ page }) => {
  await open(page, "/draw?mode=sketch&backend=gl");
  await page.getByRole("tab", { name: "화선지" }).click();
  await page.getByRole("button", { name: "연한 먹" }).click();
  await expect(page.getByRole("button", { name: "붓펜", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("진하기", { exact: true })).toHaveValue("22");
  await line(page, "inkbrush");
  expect(await page.evaluate(() => (window as any).__artonEngine.saveNow())).toBe(true);
  await page.reload(); // 주소는 여전히 ?mode=sketch
  await page.getByRole("button", { name: "이어 그리기" }).click();
  await expect(page.getByRole("tab", { name: "화선지" })).toHaveAttribute("aria-selected", "true");
});

test("저사양 약속: 긋는 동안 번짐 계산 0번, 뗄 때 작은 판으로 한 번 · 표시 배율 1 이면 번지는 움직임도 없다", async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const e = (window as any).__artonEngine;
    const P = CanvasRenderingContext2D.prototype as any;
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    let area = 0;
    const di = P.drawImage;
    P.drawImage = function (this: CanvasRenderingContext2D, ...a: any[]) {
      area += a.length >= 9 ? Math.abs(a[7] * a[8]) : a.length >= 5 ? Math.abs(a[3] * a[4]) : a[0].width * a[0].height;
      return di.apply(this, a);
    };
    /** 긋는 60프레임 동안 옮긴 화소 · 떼는 순간 옮긴 화소 */
    const run = async (mode: string, water: number) => {
      e.setMode(mode); e.setBrush("inkbrush"); e.setSize(30); e.setWater(water); e.setStabilize(0);
      await raf(); await raf(); await raf();
      const at = (i: number) => ({ x: 400 + i * 5, y: 500 + (i % 7), pressure: 0.7, t: 1000 + i * 16 });
      e.strokeBegin(at(0));
      await raf(); await raf();
      area = 0;
      for (let i = 1; i < 60; i++) { e.strokeMove([at(i)]); await raf(); }
      const move = area / 59;
      e.dprCap = 1;
      area = 0;
      e.strokeEnd(at(60));
      const soak = !!e.soak;
      return { move, end: area, soak };
    };
    const out = { sketch: await run("sketch", 0.6), hanji: await run("hanji", 0.6) };
    P.drawImage = di;
    return out;
  });
  console.log(JSON.stringify(r));
  expect(r.hanji.move, "프레임마다 옮기는 화소").toBeLessThan(r.sketch.move * 1.05 + 1);
  expect(r.hanji.end, "떼는 순간 — 판 두 장(3.5M 화소) 안").toBeLessThan(3_500_000);
  expect(r.hanji.soak).toBe(false);
});

test("스르르 번지는 움직임: 떼는 순간엔 안 번진 모습 → 끝나면 다시 그린 화면과 화소까지 같고, 이어 그으면 바로 끝난다", async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const e = (window as any).__artonEngine;
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const shot = () => e.cm.displayCtx.getImageData(0, 0, e.cm.display.width, e.cm.display.height).data as Uint8ClampedArray;
    const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1) n++; return n; };
    const draw = (y: number) => {
      const at = (i: number) => ({ x: 400 + i * 10, y, pressure: 0.7, t: 1000 + i * 16 });
      e.strokeBegin(at(0)); for (let i = 1; i < 40; i++) e.strokeMove([at(i)]); e.strokeEnd(at(40));
    };
    e.dprCap = 2; e.setBrush("inkbrush"); e.setSize(40); e.setWater(1);
    draw(300);
    const started = !!e.soak;
    draw(600); // 번지는 중에 다음 획
    // 맥이 바쁘면 밀린 프레임이 움직임을 일찍 끝낸다 — 첫 프레임만 손으로 돌려 «덮개가 얹힌 모습»을 본다
    e.compositeNow(); e.needsComposite = false; e.stepSoak(performance.now(), 16, true);
    const first = shot();
    for (let i = 0; i < 200 && e.soak; i++) await raf();
    await raf();
    const last = shot();
    e.requestComposite(); await raf(); await raf();
    return { started, ended: !e.soak, moved: diff(first, last), left: diff(last, shot()) };
  });
  expect(r.started).toBe(true);
  expect(r.ended).toBe(true);
  expect(r.moved, "처음과 끝이 다르다(번짐이 보인다)").toBeGreaterThan(2000);
  expect(r.left, "남은 덮개").toBe(0);
});

for (const [w, h] of [[768, 1024], [820, 1180], [1366, 641]]) {
  test(`${w}px: 탭 여섯이어도 헤더가 옆으로 안 넘친다`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);
    const m = await page.evaluate(() => { const e = document.querySelector("header")!; return [e.scrollWidth, e.clientWidth]; });
    expect(m[0]).toBeLessThanOrEqual(m[1] + 1);
  });
}

test("폰: 화선지는 ⋯ 메뉴에서 켜고, 저학년에게도 붓펜이 보인다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/draw?mode=sketch&backend=gl");
  await page.getByRole("button", { name: "더보기" }).click();
  await page.getByRole("button", { name: "저학년 모드" }).click();
  await expect(page.getByRole("button", { name: "붓펜", exact: true })).toHaveCount(0);
  await page.getByTestId("more-hanji").click();
  await page.getByRole("button", { name: "붓펜", exact: true }).click();
  expect(await page.evaluate(() => (window as any).__artonEngine.exportPaper)).toBe("hanji");
  await page.getByRole("tab", { name: "유화" }).click();
  await expect(page.getByRole("button", { name: "연필", exact: true }), "유화로 가면 숨은 붓펜 대신 연필").toHaveAttribute("aria-pressed", "true");
});

test("그림판이 준비되기 전에 고른 종이도, 가로↔세로로 돌린 뒤에도 그대로다", async ({ page }) => {
  // 탭이 살아나는 첫 순간에 누른다 — 맥이 바빠도 늘 «준비 전»이 되게 종이 결 파일은 누른 뒤에 보내 준다
  let clicked = () => {};
  const tapped = new Promise<void>((r) => (clicked = r));
  await page.exposeFunction("__tapped", () => clicked());
  await page.route("**/textures/**", async (r) => { await tapped; await r.continue(); });
  await page.addInitScript(() => {
    const w = window as any;
    const tick = () => {
      const t = document.querySelector('[data-mode="hanji"]') as HTMLElement | null;
      if (t && t.getAttribute("aria-selected") !== "true" && !w.__early) t.click();
      if (t?.getAttribute("aria-selected") === "true" && !w.__early) { w.__early = w.__artonEngine ? "늦음" : "준비 전"; w.__tapped(); }
      if (!w.__early) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto("/draw?mode=sketch&backend=gl");
  const tab = page.getByRole("tab", { name: "화선지" });
  await page.waitForFunction(() => !!(window as any).__early);
  expect(await page.evaluate(() => (window as any).__early)).toBe("준비 전");
  await page.waitForFunction(() => !!(window as any).__artonEngine);
  await page.waitForTimeout(500);
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.evaluate(() => { (window as any).__old = (window as any).__artonEngine; });
  await page.getByRole("button", { name: "캔버스 방향 바꾸기" }).click();
  await page.waitForFunction(() => (window as any).__artonEngine !== (window as any).__old);
  await page.waitForTimeout(300);
  await expect(tab).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => (window as any).__artonEngine.mode)).toBe("hanji");
});
