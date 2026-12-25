import { test, expect, type Page } from "@playwright/test";

/*
 * 편집기 요청 대조(2026-12-25) — 사용자가 6개월간 말한 것 가운데 기존 시험이 재지 않던 것을 배포본에서 잰다.
 * 기준은 사용자 말 그대로다. 앱이 못 맞추면 빨강으로 남긴다(기준을 앱에 맞춰 낮추지 말 것).
 * 대장 = docs/audit-2026-12/editor.md · 갤러리 제출 등 서버에 쓰는 동작은 하지 않는다.
 *   npx playwright test --config=playwright.live.config.ts --project=desktop-chrome tests/e2e/audit --workers=2
 */
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, viewport: { width: 1366, height: 768 }, hasTouch: true });
test.setTimeout(400_000); // 맥이 바쁘면 150초로는 끝까지 못 간다

const SHOT = process.env.AUDIT_SHOTS ?? "/tmp/arton/audit-editor";
const TPL = "/templates/animals/animals_high_01.webp";
const color = (t: string) => `/draw?template=${encodeURIComponent(t)}&mode=coloring`;
/* eslint-disable @typescript-eslint/no-explicit-any */

test.beforeEach(async ({ page }) => {
  // 학급 안내 토스트는 화면 판정을 가리므로 «이미 본 것»으로 둔다(안내 자체는 class-hint.spec 이 잰다)
  await page.addInitScript(() => {
    try { sessionStorage.setItem("arton.classHint.entry", "1"); sessionStorage.setItem("arton.classHint.save", "1"); } catch { /* 무시 */ }
  });
});

async function open(page: Page, url = "/draw?mode=sketch") {
  await page.goto(url);
  await page.getByLabel("그림 캔버스").waitFor();
  const fresh = page.getByRole("button", { name: "새로 시작" });
  if (await fresh.isVisible({ timeout: 1000 }).catch(() => false)) await fresh.click();
  if (url.includes("template=")) await waitLineart(page);
  await page.waitForTimeout(500);
}
/** 도안 레이어에 실제로 선이 들어올 때까지 */
const waitLineart = (page: Page) =>
  page.waitForFunction(() => {
    const la = (window as any).__artonEngine?.getLayers().lineart;
    if (!la) return false;
    const d = la.ctx.getImageData(0, 0, la.canvas.width, la.canvas.height).data;
    for (let i = 3; i < d.length; i += 64) if (d[i] > 0) return true;
    return false;
  }, null, { timeout: 30_000 });

const box = async (page: Page) => (await page.getByLabel("그림 캔버스").boundingBox())!;
async function drag(page: Page, pts: [number, number][], steps = 10) {
  const b = await box(page);
  const at = ([x, y]: [number, number]) => [b.x + b.width * x, b.y + b.height * y] as const;
  await page.mouse.move(...at(pts[0]));
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...at(p), { steps });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const size = (page: Page, n: number) => page.getByLabel("브러시 굵기", { exact: true }).fill(String(n));

/** 화면(표시 캔버스)의 비율 영역 통계: 평균 밝기 · 표준편차 · 어두운 픽셀 비율 */
const region = (page: Page, r: [number, number, number, number], sel = 'canvas[aria-label="그림 캔버스"]') =>
  page.evaluate(([x0, y0, x1, y1, s]) => {
    const el = document.querySelector(s as string) as HTMLCanvasElement;
    const X = Math.round(el.width * (x0 as number)), Y = Math.round(el.height * (y0 as number));
    const w = Math.max(1, Math.round(el.width * ((x1 as number) - (x0 as number)))), h = Math.max(1, Math.round(el.height * ((y1 as number) - (y0 as number))));
    const d = el.getContext("2d")!.getImageData(X, Y, w, h).data;
    let s1 = 0, s2 = 0, ink = 0, red = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      s1 += l; s2 += l * l;
      if (l < 200) ink++;
      if (d[i] > 180 && d[i + 1] < 140 && d[i + 2] < 140) red++;
    }
    const m = s1 / n;
    return { mean: m, std: Math.sqrt(Math.max(0, s2 / n - m * m)), ink: ink / n, red: red / n, dark: 255 - m };
  }, [...r, sel] as const);

/** 그림 파일을 «내 사진·그림» 입력에 넣는다 */
async function upload(page: Page, dataUrl: string) {
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "a.png", mimeType: "image/png", buffer: Buffer.from(dataUrl.split(",")[1], "base64"),
  });
  await expect(page.getByText("이 그림으로 어떻게 시작할까요?")).toBeVisible();
}
/** 페이지 안에서 그림 한 장을 만든다 */
const make = (page: Page, w: number, h: number, body: string) =>
  page.evaluate(([W, H, src]) => {
    const c = document.createElement("canvas"); c.width = W as number; c.height = H as number;
    new Function("x", "W", "H", src as string)(c.getContext("2d")!, W, H);
    return c.toDataURL("image/png");
  }, [w, h, body] as const);
async function toLineart(page: Page, dataUrl: string) {
  const before = page.url();
  await upload(page, dataUrl);
  await page.getByRole("button", { name: /자동 선따기/ }).click();
  await page.waitForURL((u) => u.toString() !== before, { timeout: 60_000 });
  await page.waitForTimeout(600);
  await waitLineart(page);
  await page.waitForTimeout(500);
}

/* ───────── 배치 ───────── */

for (const [name, w, h] of [["웨일북 1366×768", 1366, 768], ["웨일북 브라우저 막대 포함 1366×641", 1366, 641], ["데스크톱 1440×900", 1440, 900]] as const) {
  test(`배치: ${name} 왼쪽 도구를 스크롤 없이 다 본다 (07-10)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page);
    const m = await page.getByRole("toolbar", { name: "그리기 도구" }).evaluate((e) => ({ see: e.clientHeight, need: e.scrollHeight }));
    console.log("LEFT", name, JSON.stringify(m));
    expect(m.need, "도구 전체 높이").toBeLessThanOrEqual(m.see + 1);
  });
  test(`배치: ${name} 오른쪽 도구를 스크롤 없이 다 본다 (07-10)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page);
    const m = await page.evaluate(() => {
      const e = document.querySelector(".editor-panels")!;
      const hidden = [...e.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().width && b.getBoundingClientRect().bottom > e.getBoundingClientRect().bottom + 1);
      return { see: e.clientHeight, need: e.scrollHeight, cols: Math.max(...[...e.children].flatMap((c) => (getComputedStyle(c).display === "contents" ? [...c.children] : [c])).filter((c) => !c.matches(".panel-clear, .panel-layers")).map((c) => Math.round(e.clientWidth / c.getBoundingClientRect().width))), hidden: hidden.map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim()) };
    });
    await page.screenshot({ path: `${SHOT}/layout-${w}x${h}.png` });
    console.log("RIGHT", name, JSON.stringify(m));
    expect(m.cols, "한 줄(1열)").toBe(1);
    expect(m.hidden, `안 보이는 단추(필요 ${m.need}px · 보이는 ${m.see}px)`).toEqual([]);
  });
}

test("배치: 색칠 첫 화면 머리의 두 단추가 위아래로 어긋나지 않는다 (07-03·07-21)", async ({ page }) => {
  await page.goto("/coloring");
  const a = (await page.getByRole("button", { name: "내 사진·그림으로 도안 만들기" }).boundingBox())!;
  const b = (await page.getByRole("link", { name: "빈 캔버스" }).boundingBox())!;
  console.log("HEADBTN", JSON.stringify({ a, b }));
  expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(1);
});

test("배치: 학년 표시가 어느 도안에서도 줄바꿈되지 않는다 (07-13)", async ({ page }) => {
  for (const w of [412, 820, 1366]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto("/coloring");
    await page.getByRole("button", { name: /명화/ }).first().click();
    await page.getByTestId("theme-card").first().click();
    await page.locator('a[href*="mode=coloring"]').first().waitFor();
    const bad = await page.evaluate(() =>
      [...document.querySelectorAll('a[href*="mode=coloring"] span')].filter((e) => /^(저|중|고)학년$/.test(e.textContent ?? "")).map((e) => {
        const r = document.createRange(); r.selectNodeContents(e);
        return { t: e.textContent, lines: new Set([...r.getClientRects()].map((q) => Math.round(q.top))).size, clip: e.getBoundingClientRect().right > e.closest("a")!.getBoundingClientRect().right + 1 };
      }).filter((q) => q.lines > 1 || q.clip));
    console.log("CHIP", w, JSON.stringify(bad.slice(0, 3)), bad.length);
    expect(bad, `${w}px`).toEqual([]);
  }
});

test("배치: 학급으로 들어가도 «내 사진·그림» 단추와 가지런한 헤더 · 제목 창이 뜬다 (08-25·09-01)", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("arton.student", JSON.stringify({ token: "t.t.t", studentId: "s", classId: "c", className: "3학년 2반", nickname: "초록 거북", classCode: "ABC234" })));
  await page.goto("/draw?mode=sketch");
  await page.getByLabel("그림 캔버스").waitFor();
  await expect(page.getByRole("button", { name: "내 사진·그림으로 그리기" })).toBeVisible();
  await page.waitForTimeout(800);
  const c = await page.evaluate(() => [...document.querySelectorAll('header [role="tab"], header button, header a')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.top + r.height / 2));
  console.log("CLASS-HEAD", Math.min(...c), Math.max(...c));
  expect(Math.max(...c) - Math.min(...c), "헤더 항목의 세로 중심 차").toBeLessThanOrEqual(2);
  await page.screenshot({ path: `${SHOT}/class-header.png` });
  await page.getByRole("button", { name: "우리 반 갤러리에 보내기" }).click(); // 제목 창까지만 — 보내지 않는다
  await expect(page.getByLabel("그림 제목", { exact: true })).toBeVisible();
});

/* ───────── 모드·왕복 ───────── */

test("모드: 탭을 누르면 긋지 않아도 바로 종이가 바뀐다 — 스케치·색칠 도안 둘 다 (07-03)", async ({ page }) => {
  for (const url of ["/draw?mode=sketch", color(TPL)]) {
    await open(page, url);
    const patch = () => page.evaluate(() => {
      const el = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement;
      return Array.from(el.getContext("2d")!.getImageData(Math.round(el.width * 0.45), Math.round(el.height * 0.45), 120, 90).data);
    });
    const diff = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
    const a = await patch();
    await page.getByRole("tab", { name: "유화" }).click();
    await page.waitForTimeout(300);
    const b = await patch();
    await page.getByRole("tab", { name: "스케치" }).click();
    await page.waitForTimeout(300);
    const c = await patch();
    console.log("MODE", url.slice(0, 20), diff(a, b).toFixed(2), diff(a, c).toFixed(2));
    expect(diff(a, b), "유화 캔버스가 바로 보인다").toBeGreaterThan(1);
    expect(diff(b, c), "스케치로 돌아오면 바로 돌아온다").toBeGreaterThan(1);
  }
});

test("왕복: 색칠하기에 갔다 와서 기다리지 않고 그어도 고른 색·굵기로 그려진다 (07-03 두 번)", async ({ page }) => {
  await open(page, "/draw?mode=oil");
  await drag(page, [[0.3, 0.3], [0.6, 0.3]]);
  for (let round = 0; round < 3; round++) {
    await page.getByRole("tab", { name: "색칠하기" }).click();
    await page.waitForURL(/\/coloring/);
    await page.getByRole("link", { name: "빈 캔버스" }).click();
    await page.getByLabel("그림 캔버스").waitFor();
    // 사람이 하듯 곧바로: 유화 → 유화붓 → 빨강 → 굵기 40 → 긋기
    await page.getByRole("tab", { name: "유화" }).click();
    await tool(page, "유화붓");
    await tool(page, "색 5");
    await size(page, 40);
    await drag(page, [[0.2, 0.6], [0.8, 0.6]]);
    const r = await region(page, [0.3, 0.58, 0.7, 0.62]);
    console.log("ROUND", round, JSON.stringify(r));
    expect(r.red, `${round + 1}번째 왕복 뒤 빨강이 그려진 비율`).toBeGreaterThan(0.5);
  }
});

test("새로고침: 그리다 새로고침을 거듭해도 흰 화면이 아니다 (07-10·07-13·07-23)", async ({ page }) => {
  await open(page);
  await tool(page, "마커");
  for (let i = 0; i < 4; i++) {
    await drag(page, [[0.2, 0.2 + i * 0.1], [0.8, 0.2 + i * 0.1]]);
    await page.waitForTimeout(8000); // 자동저장(5초)이 끝난 뒤 — 바로 새로고침하는 경우는 아래 시험이 따로 잰다
    await page.reload();
    await page.getByLabel("그림 캔버스").waitFor({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "연필", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "이어 그리기" })).toBeVisible({ timeout: 6000 });
    await page.getByRole("button", { name: "이어 그리기" }).click();
    await page.waitForTimeout(700);
    expect((await region(page, [0.25, 0.18 + i * 0.1, 0.75, 0.22 + i * 0.1])).ink, `${i + 1}번째 새로고침 뒤 방금 그은 획`).toBeGreaterThan(0.05);
  }
});

test("새로고침: 방금(1초 전) 그은 획도 이어 그리기로 돌아온다 (07-07 저장 유실·07-13 작업 사라짐)", async ({ page }) => {
  await open(page);
  await tool(page, "마커"); await size(page, 40);
  await drag(page, [[0.2, 0.3], [0.8, 0.3]]);
  await page.waitForTimeout(1000);
  await page.reload();
  await page.getByLabel("그림 캔버스").waitFor();
  await page.getByRole("button", { name: "이어 그리기" }).click({ timeout: 8000 });
  await page.waitForTimeout(900);
  expect((await region(page, [0.3, 0.28, 0.7, 0.32])).ink).toBeGreaterThan(0.5);
});

test("이어 그리기: 여러 번 이어도 레이어가 쌓이지 않고 그림이 그대로다 (07-08)", async ({ page }) => {
  await open(page);
  await tool(page, "마커");
  const seen: number[] = [];
  for (let i = 0; i < 9; i++) {
    await size(page, 20);
    await drag(page, [[0.2, 0.1 + i * 0.08], [0.8, 0.1 + i * 0.08]]);
    await page.waitForTimeout(7000);
    await page.reload();
    await page.getByRole("button", { name: "이어 그리기" }).click({ timeout: 15_000 });
    await page.waitForTimeout(900);
    seen.push(await page.evaluate(() => (window as any).__artonEngine.getLayers().list.length));
    await tool(page, "마커");
    for (let k = 0; k <= i; k++) expect((await region(page, [0.3, 0.09 + k * 0.08, 0.7, 0.11 + k * 0.08])).ink, `${i + 1}번 이은 뒤 ${k + 1}번째 획`).toBeGreaterThan(0.3);
  }
  console.log("RESUME-LAYERS", seen.join(" "));
  expect(Math.max(...seen), "한 장에만 그렸는데 레이어 수").toBeLessThanOrEqual(1);
});

test("안전 새로고침: 여러 번 저절로 새로고침돼도 그림이 남는다 (10-14 «15분마다 작업 그대로»)", async ({ page }) => {
  let loads = 0;
  await open(page, "/draw?mode=sketch&softRefreshMs=3000"); // 실사용 15분 간격을 3초로
  page.on("load", () => loads++);
  await tool(page, "마커"); await size(page, 40);
  await drag(page, [[0.2, 0.3], [0.8, 0.3]]);
  let seen = 0;
  while (seen < 9) {
    await expect.poll(() => loads, { timeout: 30_000 }).toBeGreaterThan(seen);
    seen = loads;
    // 맥이 바쁘면 그림을 되살리기 전에 재거나 재는 중에 또 새로고침된다 — 한 번 사라진 그림은 다시 안 나오니 나올 때까지 기다린다
    await expect.poll(() => region(page, [0.3, 0.28, 0.7, 0.32]).then((r) => r.ink, () => 0), { message: `${seen}번째 새로고침 뒤 그림`, timeout: 20_000 }).toBeGreaterThan(0.5);
  }
});

/* ───────── 색 ───────── */

test("색: 직접 고르기 원판은 밝기 최대로 시작 · 밝기만 움직이면 최근 색이 안 늘어난다 (07-04·07-07)", async ({ page }) => {
  await open(page);
  await page.getByTitle("원하는 색 직접 만들기").click();
  const wheel = page.getByRole("slider", { name: /컬러휠/ });
  await wheel.scrollIntoViewIfNeeded();
  const w = (await wheel.boundingBox())!;
  await page.mouse.click(w.x + w.width * 0.93, w.y + w.height / 2);
  const now = () => page.getByLabel("지금 고른 색").evaluate((e) => getComputedStyle(e).backgroundColor.match(/\d+/g)!.map(Number));
  const picked = await now();
  await page.locator(".editor-panels").screenshot({ path: `${SHOT}/picker.png` });
  console.log("PICK", picked);
  expect(Math.max(...picked), "고른 색의 밝기").toBeGreaterThanOrEqual(250);
  expect(picked[0]).toBeGreaterThan(picked[1] + 150);
  await drag(page, [[0.3, 0.3], [0.6, 0.3]]);
  const recents = () => page.getByRole("button", { name: /^최근 색/ }).count();
  const n = await recents();
  expect(n, "그린 색은 최근 색에 남는다").toBe(1);
  const bright = page.locator("label", { hasText: "밝기" }).locator("input");
  for (let v = 95; v >= 40; v -= 5) await bright.fill(String(v));
  expect(await recents(), "밝기만 움직였을 때 최근 색 수").toBe(n);
  expect(Math.max(...(await now())), "밝기를 내리면 지금 색이 따라온다").toBeLessThan(120);
});

test("필압: 끄면 살살·세게가 같은 굵기, 켜면 다르다 (07-07)", async ({ page }) => {
  await open(page);
  await tool(page, "붓펜");
  await size(page, 40);
  const pen = (y: number, p: number) => page.evaluate(async ([fy, pr]) => {
    const el = document.querySelector('canvas[aria-label="그림 캔버스"]')!; const r = el.getBoundingClientRect();
    const f = (t: string, x: number, b: number) => el.dispatchEvent(new PointerEvent(t, { pointerId: 5, pointerType: "pen", isPrimary: true, bubbles: true, cancelable: true, buttons: b, pressure: b ? pr : 0, clientX: r.left + r.width * x, clientY: r.top + r.height * fy }));
    f("pointerdown", 0.2, 1);
    for (let i = 1; i <= 40; i++) { f("pointermove", 0.2 + 0.015 * i, 1); await new Promise((q) => setTimeout(q, 8)); }
    f("pointerup", 0.8, 0);
  }, [y, p] as const);
  await pen(0.15, 0.1); await pen(0.35, 0.95);
  const sw = page.getByRole("switch", { name: "필압 켜기/끄기" });
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await sw.click();
  await pen(0.6, 0.1); await pen(0.82, 0.95);
  await page.waitForTimeout(300);
  const v = [];
  for (const y of [0.15, 0.35, 0.6, 0.82]) v.push((await region(page, [0.35, y - 0.09, 0.65, y + 0.09])).ink);
  console.log("PRESSURE", v.map((q) => q.toFixed(3)).join(" "));
  expect(v[1] / v[0], "켬: 센 획/약한 획").toBeGreaterThan(2);
  expect(v[3] / v[2], "끔: 센 획/약한 획").toBeLessThan(1.1);
  expect(v[3] / v[2]).toBeGreaterThan(0.9);
});

test("색: 컬러휠을 손가락으로 문질러 고르면 손을 따라온다 (07-04, 웨일북은 터치)", async ({ page, context }) => {
  await open(page);
  await page.getByTitle("원하는 색 직접 만들기").click();
  const wheel = page.getByRole("slider", { name: /컬러휠/ });
  await wheel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const w = (await wheel.boundingBox())!;
  const cx = w.x + w.width / 2, cy = w.y + w.height / 2;
  const hue = () => page.getByLabel("지금 고른 색").evaluate((e) => getComputedStyle(e).backgroundColor.match(/\d+/g)!.map(Number));
  // 답 = 같은 자리를 톡 눌렀을 때의 색
  await page.touchscreen.tap(cx, cy + w.height * 0.4);
  const want = await hue();
  await page.touchscreen.tap(cx, cy - w.height * 0.4);
  const start = await hue();
  const cdp = await context.newCDPSession(page);
  const send = (type: string, y?: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: y === undefined ? [] : [{ x: cx, y }] });
  await send("touchStart", cy - w.height * 0.4);
  for (let i = 1; i <= 12; i++) { await send("touchMove", cy - w.height * 0.4 + (w.height * 0.8 * i) / 12); await page.waitForTimeout(40); }
  await send("touchEnd");
  await page.waitForTimeout(200);
  const got = await hue();
  console.log("WHEEL-TOUCH", start, got, want);
  expect(got.reduce((s, v, i) => s + Math.abs(v - want[i]), 0), "문질러 간 자리의 색과 차이").toBeLessThan(40);
});

test("굵기·진하기 슬라이더도 손가락으로 끝까지 끌린다 (웨일북은 터치)", async ({ page, context }) => {
  await open(page);
  const cdp = await context.newCDPSession(page);
  for (const [label, read] of [["브러시 굵기 슬라이더", "브러시 굵기"], ["진하기", "진하기"]] as const) {
    const el = page.getByLabel(label, { exact: true });
    await el.scrollIntoViewIfNeeded();
    const b = (await el.boundingBox())!;
    const v = async () => Number(await page.getByLabel(read, { exact: true }).inputValue());
    const y = b.y + b.height / 2;
    const send = (type: string, x?: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: x === undefined ? [] : [{ x, y }] });
    await send("touchStart", b.x + b.width * 0.9);
    for (let i = 1; i <= 10; i++) { await send("touchMove", b.x + b.width * (0.9 - 0.07 * i)); await page.waitForTimeout(30); }
    await send("touchEnd");
    await page.waitForTimeout(200);
    const got = await v();
    console.log("RANGE-TOUCH", label, got);
    expect(got, label).toBeLessThan(label === "진하기" ? 35 : 15);
  }
});

/* ───────── 대칭·도형 ───────── */

for (const [what, title] of [["dark", "손을 떼도 그은 쪽만 진해지지 않는다 — 도구 6종 (07-03)"], ["shape", "비친 쪽 선 굵기도 같다 — 도구 6종 (07-03)"]] as const)
  test(`데칼코마니: ${title}`, async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "좌우", exact: true }).click();
    const bad: string[] = [];
    for (const t of ["연필", "크레용", "마커", "유화붓", "수채붓", "에어브러시"]) {
      await tool(page, t); await tool(page, "색 5"); await size(page, 36);
      await drag(page, [[0.15, 0.25], [0.35, 0.35], [0.2, 0.7]], 14);
      await page.waitForTimeout(300);
      const m = await page.evaluate(() => { // 왼쪽/오른쪽 반의 잉크: 칠한 자리의 평균 진하기 · 칠한 넓이
        const l = (window as any).__artonEngine.getLayers().active; const W = l.canvas.width, H = l.canvas.height; const d = l.ctx.getImageData(0, 0, W, H).data; const a = [0, 0], n = [0, 0];
        for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] > 8) { const s = i % W < W / 2 ? 0 : 1; a[s] += d[i * 4 + 3]; n[s]++; }
        return { dark: a[0] / n[0] / (a[1] / n[1]), shape: n[0] / n[1] };
      });
      console.log("MIRROR", t, m.dark.toFixed(3), m.shape.toFixed(3));
      if (Math.abs(m[what] - 1) > 0.05) bad.push(`${t} ${m[what].toFixed(2)}`);
      await page.getByRole("button", { name: "되돌리기" }).click();
      await page.waitForTimeout(200);
    }
    expect(bad, "그은 쪽 ÷ 비친 쪽").toEqual([]);
  });

test("데칼코마니: 대칭선이 연하게 보인다 (07-09)", async ({ page }) => {
  await open(page);
  const mid = () => region(page, [0.497, 0.1, 0.503, 0.4]);
  const a = await mid();
  await page.getByRole("button", { name: "좌우", exact: true }).click();
  await page.waitForTimeout(300);
  const b = await mid();
  console.log("AXIS", a.dark.toFixed(2), b.dark.toFixed(2));
  expect(b.dark - a.dark, "가운데 세로선").toBeGreaterThan(3);
  expect(b.ink, "연한 선(진한 검정 아님)").toBeLessThan(0.5);
});

test("도형: 고른 도형이 끈 자리·크기 그대로 그려진다 — 6종 (07-04·07-09)", async ({ page }) => {
  await open(page);
  await tool(page, "마커");
  await size(page, 8);
  const D = { x0: 0.3, y0: 0.25, x1: 0.6, y1: 0.7 };
  // 도형이 자기 네모칸에서 차지하는 넓이(기하) — 다른 도형이 나오면 여기서 갈린다
  const want: Record<string, [number, number]> = { 직선: [0, 0.03], 네모: [0.96, 1.01], 동그라미: [0.75, 0.82], 세모: [0.46, 0.54], 별: [0.24, 0.46], 하트: [0.55, 0.78] };
  for (const [k, [lo, hi]] of Object.entries(want)) {
    await page.getByRole("button", { name: k, exact: true }).click();
    await drag(page, [[D.x0, D.y0], [D.x1, D.y1]]);
    const m = await page.evaluate(() => {
      const e = (window as any).__artonEngine; const c = e.getLayers().active.canvas; const W = c.width, H = c.height;
      const d = e.getLayers().active.ctx.getImageData(0, 0, W, H).data;
      let x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 60) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      // 바깥에서 물을 부어 안 닿은 곳 = 도형 안쪽 + 선
      const seen = new Uint8Array(W * H); const st = [0];
      while (st.length) { const i = st.pop()!; if (seen[i] || d[i * 4 + 3] > 60) continue; seen[i] = 1; const x = i % W, y = (i / W) | 0; if (x) st.push(i - 1); if (x < W - 1) st.push(i + 1); if (y) st.push(i - W); if (y < H - 1) st.push(i + W); }
      let inside = 0; for (let i = 0; i < W * H; i++) if (!seen[i]) inside++;
      return { x0: x0 / W, y0: y0 / H, x1: x1 / W, y1: y1 / H, fill: inside / ((x1 - x0) * (y1 - y0)) };
    });
    console.log("SHAPE", k, JSON.stringify(m));
    for (const q of ["x0", "y0", "x1", "y1"] as const) expect(Math.abs(m[q] - D[q]), `${k} ${q}`).toBeLessThan(0.02);
    expect(m.fill, `${k} 모양(칸을 채운 비율)`).toBeGreaterThanOrEqual(lo);
    expect(m.fill, `${k} 모양(칸을 채운 비율)`).toBeLessThanOrEqual(hi);
    await page.getByRole("button", { name: "되돌리기" }).click();
  }
});

/* ───────── 확대 ───────── */

async function zoom(page: Page, fx = 0.5, fy = 0.5, n = 6) {
  const b = await box(page);
  await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
  await page.keyboard.down("Control");
  for (let i = 0; i < n; i++) await page.mouse.wheel(0, -40);
  await page.keyboard.up("Control");
  await page.waitForTimeout(300);
  return page.evaluate(() => (window as any).__artonEngine.view.scale as number);
}

test("확대: 확대한 뒤 작은 도형도 그려진다 (07-13)", async ({ page }) => {
  await open(page);
  const s = await zoom(page);
  expect(s).toBeGreaterThan(3);
  await size(page, 2);
  await page.getByRole("button", { name: "네모", exact: true }).click();
  const b = await box(page);
  await drag(page, [[0.5, 0.5], [0.5 + 14 / b.width, 0.5 + 14 / b.height]]);
  const n = await page.evaluate(() => { const l = (window as any).__artonEngine.getLayers().active; const d = l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) k++; return k; });
  console.log("ZOOM-SHAPE", s, n);
  expect(n, "화면 14px 네모의 픽셀 수").toBeGreaterThan(10);
});

test("확대: «화면 맞춤»으로 원래 크기로 돌아오고, 줄여도 종이 밖 빈 곳이 안 생긴다 (07-07)", async ({ page }) => {
  await open(page);
  expect(await zoom(page)).toBeGreaterThan(3);
  await page.getByRole("button", { name: "화면 맞춤" }).click();
  expect(await page.evaluate(() => (window as any).__artonEngine.view.scale)).toBe(1);
  await zoom(page);
  const b = await box(page);
  await page.mouse.move(b.x + 40, b.y + 40);
  await page.keyboard.down("Control");
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 60);
  await page.keyboard.up("Control");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__artonEngine.view), "끝까지 줄이면 원래 화면").toEqual({ scale: 1, ox: 0, oy: 0 });
  await tool(page, "마커"); await tool(page, "색 5"); await size(page, 40);
  for (const [x, y] of [[0.02, 0.03], [0.98, 0.03], [0.98, 0.97], [0.5, 0.97]] as const) {
    await drag(page, [[x, y], [Math.abs(x - 0.03), y]]);
    expect((await region(page, [Math.max(0, x - 0.02), Math.max(0, y - 0.02), Math.min(1, x + 0.02), Math.min(1, y + 0.02)])).red, `구석 ${x},${y}`).toBeGreaterThan(0.2);
  }
});

test("확대: 스케치 빈 종이를 끝까지 키워도 쓸데없는 선이 안 보인다 (07-13)", async ({ page }) => {
  await open(page);
  const s = await zoom(page, 0.5, 0.5, 14);
  const r = await region(page, [0.05, 0.05, 0.95, 0.85]);
  await page.getByLabel("그림 캔버스").screenshot({ path: `${SHOT}/zoom8-blank.png` });
  console.log("ZOOM8", s, JSON.stringify(r));
  expect(s).toBeGreaterThan(7.5);
  expect(r.std, "빈 종이 밝기 얼룩(표준편차)").toBeLessThan(2.5);
});

/* ───────── 페인트통·지우개 ───────── */

const FILL_TPL = [
  TPL, "/templates/animals/animals_low_01.webp", "/templates/sea/sea_mid_01.webp", "/templates/patterns/patterns_mid_01.webp", "/templates/vehicles/vehicles_low_01.webp",
  "/templates/food/food_high_01.webp", "/templates/dinosaurs/dinosaurs_mid_01.webp", "/templates/princess_fantasy/princess_fantasy_high_01.webp",
];
test("페인트통: 도안 8장 × 칸 4곳, 선을 넘지 않는다 (07-06)", async ({ page }) => {
  const bad: string[] = []; let tested = 0;
  for (const t of FILL_TPL) {
    const head = await page.request.head(t);
    if (!head.ok()) { console.log("FILL skip(없는 도안)", t); continue; }
    await open(page, color(t));
    // 도안의 흰 칸(어두운 선으로 갈린 조각)을 크기순으로 — 시험이 따로 계산한다
    const cells = await page.evaluate(() => {
      const la = (window as any).__artonEngine.getLayers().lineart; const W = la.canvas.width, H = la.canvas.height; const d = la.ctx.getImageData(0, 0, W, H).data;
      const lab = new Int32Array(W * H).fill(-1); const out: { id: number; n: number; seed: [number, number] }[] = [];
      const light = (i: number) => d[i * 4 + 3] < 10 || 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2] > 200;
      for (let s = 0; s < W * H; s++) {
        if (lab[s] >= 0 || !light(s)) continue;
        const id = out.length; const st = [s]; lab[s] = id; let n = 0; const px: number[] = [];
        while (st.length) { const i = st.pop()!; n++; px.push(i); const x = i % W, y = (i / W) | 0; for (const [q, ok] of [[i - 1, x > 0], [i + 1, x < W - 1], [i - W, y > 0], [i + W, y < H - 1]] as const) if (ok && lab[q] < 0 && light(q)) { lab[q] = id; st.push(q); } }
        // 씨앗 = 선에서 떨어진 점(가로로 가장 긴 흰 줄의 가운데)
        let best = 0, seed: [number, number] = [0, 0], run = 0, prev = -2; const sorted = Int32Array.from(px).sort();
        for (const i of sorted) { run = i === prev + 1 && i % W !== 0 ? run + 1 : 1; prev = i; if (run > best) { best = run; const m = i - (run >> 1); seed = [(m % W) / W, ((m / W) | 0) / H]; } }
        out.push({ id, n, seed });
      }
      (window as any).__lab = lab; return out.filter((c) => c.n > 1500 && c.seed[1] < 0.97).sort((a, b) => b.n - a.n).slice(0, 4);
    });
    await tool(page, "페인트통"); await tool(page, "색 5");
    for (const c of cells) {
      const b = await box(page);
      await page.mouse.click(b.x + b.width * c.seed[0], b.y + b.height * c.seed[1]);
      await page.waitForTimeout(350);
      const m = await page.evaluate((id) => {
        const l = (window as any).__artonEngine.getLayers().active; const d = l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height).data; const lab = (window as any).__lab as Int32Array;
        let own = 0, ownAll = 0, leak = 0;
        for (let i = 0; i < lab.length; i++) { const on = d[i * 4 + 3] > 128; if (lab[i] === id) { ownAll++; if (on) own++; } else if (lab[i] >= 0 && on) leak++; }
        return { cover: own / ownAll, leak };
      }, c.id);
      tested++;
      if (m.cover < 0.97 || m.leak > 60) bad.push(`${t.split("/").pop()} 칸${c.id} 채움 ${(m.cover * 100).toFixed(1)}% · 옆 칸으로 샌 ${m.leak}px`);
      await page.getByRole("button", { name: "되돌리기" }).click().catch(() => {});
      await page.waitForTimeout(150);
    }
  }
  console.log("FILL", tested, JSON.stringify(bad));
  expect(tested).toBeGreaterThanOrEqual(20);
  expect(bad).toEqual([]);
});

test("페인트통: 내가 그린 동그라미 안만 칠해진다 — 펜 5종 (07-06 «선을 벗어나면 안되지»)", async ({ page }) => {
  await open(page);
  const bad: string[] = [];
  for (const t of ["연필", "색연필", "크레용", "사인펜", "마커"]) {
    await tool(page, t); await tool(page, "색 1"); await size(page, 18);
    await page.getByRole("button", { name: "동그라미", exact: true }).click();
    await drag(page, [[0.3, 0.25], [0.7, 0.75]]);
    await tool(page, "페인트통"); await tool(page, "색 5");
    const b = await box(page);
    await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5);
    await page.waitForTimeout(400);
    const inside = (await region(page, [0.45, 0.45, 0.55, 0.55])).red, out = (await region(page, [0.02, 0.02, 0.15, 0.15])).red;
    console.log("FILL-OWN", t, inside.toFixed(2), out.toFixed(2));
    if (inside < 0.9 || out > 0.01) bad.push(`${t} 안 ${inside.toFixed(2)} 밖 ${out.toFixed(2)}`);
    await page.getByRole("button", { name: "전체 지우기" }).click();
    await page.getByRole("button", { name: "정말 지울래요" }).click();
    await page.waitForTimeout(200);
  }
  expect(bad).toEqual([]);
});

const HOUSE = `x.fillStyle="#fff";x.fillRect(0,0,W,H);x.strokeStyle="#111";x.lineWidth=8;x.strokeRect(W*.3,H*.4,W*.4,H*.4);x.beginPath();x.moveTo(W*.25,H*.4);x.lineTo(W*.5,H*.15);x.lineTo(W*.75,H*.4);x.closePath();x.stroke();`;

test("페인트통: «그대로 이어 그리기»로 불러온 그림에서도 선을 넘지 않는다 (07-06·07-07)", async ({ page }) => {
  await open(page);
  await upload(page, await make(page, 800, 600, HOUSE));
  await page.getByRole("button", { name: /그대로 이어 그리기/ }).click();
  await page.waitForURL(/base=custom/);
  await page.waitForTimeout(1500);
  await tool(page, "페인트통"); await tool(page, "색 5");
  const b = await box(page);
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.6);
  await page.waitForTimeout(600);
  const inside = await region(page, [0.4, 0.5, 0.6, 0.7]), out = await region(page, [0.02, 0.05, 0.15, 0.9]);
  await page.getByLabel("그림 캔버스").screenshot({ path: `${SHOT}/fill-base.png` });
  console.log("FILL-BASE", inside.red, out.red);
  expect(inside.red, "집 안").toBeGreaterThan(0.9);
  expect(out.red, "집 밖").toBeLessThan(0.01);
});

test("페인트통: 다른 레이어에 그린 선도 넘지 않는다", async ({ page }) => {
  await open(page);
  await tool(page, "사인펜"); await size(page, 20);
  await page.getByRole("button", { name: "네모", exact: true }).click();
  await drag(page, [[0.3, 0.25], [0.7, 0.75]]);
  await page.getByRole("button", { name: /^레이어/ }).click();
  await page.getByRole("button", { name: "새 레이어" }).click();
  await tool(page, "페인트통"); await tool(page, "색 5");
  const b = await box(page);
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await page.waitForTimeout(500);
  const out = (await region(page, [0.02, 0.02, 0.15, 0.15])).red;
  console.log("FILL-LAYER2", out);
  expect(out, "네모 밖").toBeLessThan(0.01);
});

test("지우개: 도안·불러온 원본은 안 지워지고 내가 칠한 것만 지워진다 (07-07)", async ({ page }) => {
  const run = async (label: string) => {
    const A: [number, number, number, number] = [0.25, 0.35, 0.75, 0.6];
    const before = await region(page, A);
    await tool(page, "크레용"); await tool(page, "색 5"); await size(page, 90);
    await drag(page, [[0.2, 0.45], [0.8, 0.45], [0.8, 0.52], [0.2, 0.52]]);
    const painted = await region(page, A);
    await tool(page, "지우개"); await size(page, 128);
    for (const y of [0.3, 0.37, 0.44, 0.5, 0.56, 0.62, 0.68]) await drag(page, [[0.05, y], [0.95, y]]);
    const after = await region(page, A);
    console.log("ERASE", label, before.ink.toFixed(4), painted.red.toFixed(3), after.ink.toFixed(4), after.red.toFixed(4));
    expect(painted.red, `${label}: 칠해졌다`).toBeGreaterThan(0.04);
    expect(after.red, `${label}: 칠은 지워졌다`).toBeLessThan(0.005);
    expect(Math.abs(after.ink - before.ink), `${label}: 원래 선은 그대로`).toBeLessThan(0.002);
  };
  await open(page, color(TPL));
  await run("도안");
  await open(page);
  await upload(page, await make(page, 800, 600, HOUSE));
  await page.getByRole("button", { name: /그대로 이어 그리기/ }).click();
  await page.waitForURL(/base=custom/);
  await page.waitForTimeout(1500);
  await run("불러온 원본");
});

/* ───────── 저장·이어 그리기 ───────── */

test("자동저장: 쉬지 않고 그리다 탭이 죽어도(화면 꺼짐) 그림이 살아난다 (07-07)", async ({ page, context }) => {
  await open(page);
  const b = await box(page);
  await tool(page, "마커");
  const t0 = Date.now(); let k = 0;
  while (Date.now() - t0 < 24_000) { // 5초 쉬는 틈이 한 번도 없게
    const y = b.y + b.height * (0.1 + 0.035 * (k % 22));
    await page.mouse.move(b.x + b.width * 0.1, y); await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.9, y, { steps: 12 }); await page.mouse.up(); k++;
  }
  const drawn = (await region(page, [0, 0, 1, 1])).ink;
  const cdp = await context.newCDPSession(page);
  const dead = page.waitForEvent("crash", { timeout: 120_000 });
  void cdp.send("Page.crash").catch(() => {}); // 답이 안 오는 명령이라 기다리지 않는다 · 마지막 저장 기회(pagehide) 없이 죽인다
  await dead; // 다 죽기 전에 새 탭을 열면 같은 프로세스에 얹혀 새 탭까지 멎는다
  const p2 = await context.newPage();
  await p2.goto("/draw?mode=sketch");
  await p2.getByRole("button", { name: "이어 그리기" }).click({ timeout: 20_000 });
  await p2.waitForTimeout(1000);
  const back = (await region(p2, [0, 0, 1, 1])).ink;
  console.log("CRASH", k, drawn, back);
  expect(back, "살아난 그림(쉬지 않고 24초 그린 것의 절반 넘게)").toBeGreaterThan(drawn * 0.5);
});

test("이어 그리기: 배너로 두 번 연속 이어도 매번 그림이 돌아온다 (07-08)", async ({ page }) => {
  await open(page);
  await tool(page, "마커"); await tool(page, "색 5"); await size(page, 40);
  await drag(page, [[0.2, 0.3], [0.8, 0.3]]);
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(6500);
    await page.getByRole("link", { name: "나가기" }).click();
    await page.getByRole("link", { name: /바로 그리기/ }).click();
    await page.getByRole("button", { name: "이어 그리기" }).click({ timeout: 15_000 });
    await page.waitForTimeout(900);
    const r = (await region(page, [0.3, 0.28, 0.7, 0.32])).red;
    console.log("RESUME", i, r);
    expect(r, `${i + 1}번째 이어 그리기`).toBeGreaterThan(0.5);
    await drag(page, [[0.2, 0.45 + i * 0.1], [0.8, 0.45 + i * 0.1]]);
  }
});

test("이어 그리기: 그리기 화면 안에서 두 번 연속 불러와도 두 번째 그림이 열린다 (07-08)", async ({ page }) => {
  await open(page);
  for (const [c, r, g] of [["#dd3333", 1, 0], ["#22aa22", 0, 1]] as const) {
    await upload(page, await make(page, 400, 300, `x.fillStyle="${c}";x.fillRect(0,0,W,H)`));
    await page.getByRole("button", { name: /그대로 이어 그리기/ }).click();
    await page.waitForTimeout(2500);
    const px = await page.evaluate(() => { const el = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement; return Array.from(el.getContext("2d")!.getImageData(el.width >> 1, el.height >> 1, 1, 1).data); });
    console.log("TWICE", c, px);
    expect(px[r ? 0 : 1]).toBeGreaterThan(140);
    expect(px[g ? 0 : 1]).toBeLessThan(90);
  }
});

test("이어 그리기: 세로 사진을 선따서 저장한 것도 확대·잘림 없이 돌아온다 (07-14)", async ({ page }) => {
  await open(page);
  await toLineart(page, await make(page, 500, 1000, `x.fillStyle="#fff";x.fillRect(0,0,W,H);x.fillStyle="#3a7bd5";x.fillRect(60,60,380,880);x.fillStyle="#ffd84d";x.beginPath();x.arc(250,500,120,0,7);x.fill()`));
  await tool(page, "마커"); await tool(page, "색 5"); await size(page, 30);
  await drag(page, [[0.4, 0.5], [0.6, 0.5]]);
  await page.waitForTimeout(6500);
  await page.goto("/draw?mode=sketch");
  await page.getByRole("button", { name: "이어 그리기" }).click({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOT}/restore-portrait.png` });
  const m = await page.evaluate(() => {
    const el = document.querySelector('canvas[aria-label="그림 캔버스"]') as HTMLCanvasElement; const d = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data; let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
    for (let y = 0; y < el.height; y++) for (let x = 0; x < el.width; x++) { const i = (y * el.width + x) * 4; if (d[i + 1] < 150) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
    return { w: (x1 - x0) / (y1 - y0), top: y0 / el.height, bottom: y1 / el.height };
  });
  console.log("RESTORE-P", JSON.stringify(m));
  expect(m.w, "네모의 가로/세로(원래 380/880)").toBeGreaterThan(0.4);
  expect(m.w).toBeLessThan(0.46);
  expect(m.top, "위쪽이 안 잘렸다").toBeGreaterThan(0.02);
  expect(m.bottom, "아래쪽이 안 잘렸다").toBeLessThan(0.98);
});

/* ───────── 선따기 ───────── */

/** 도안 레이어의 잉크 지도와 «기대 윤곽»(원본에서 색이 바뀌는 금)을 견준다 */
const lineStats = (page: Page) => page.evaluate(() => {
  const la = (window as any).__artonEngine.getLayers().lineart; const d = la.ctx.getImageData(0, 0, la.canvas.width, la.canvas.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] < 128) n++;
  return n / (d.length / 4);
});

test("선따기: 이미 딴 도안을 또 따도 진해지지 않는다 (07-07)", async ({ page }) => {
  await open(page);
  await toLineart(page, await make(page, 900, 700, `x.fillStyle="#cfe8ff";x.fillRect(0,0,W,H);x.fillStyle="#f2b134";x.fillRect(280,280,320,240);x.fillStyle="#e2574c";x.beginPath();x.moveTo(250,285);x.lineTo(440,160);x.lineTo(630,285);x.fill();x.fillStyle="#f7e967";x.beginPath();x.arc(760,130,70,0,7);x.fill()`));
  const one = await lineStats(page);
  const again = await page.evaluate(() => { const la = (window as any).__artonEngine.getLayers().lineart; const c = document.createElement("canvas"); c.width = la.canvas.width; c.height = la.canvas.height; const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(la.canvas, 0, 0); return c.toDataURL("image/png"); });
  await toLineart(page, again);
  const two = await lineStats(page);
  console.log("RELINE", one, two);
  expect(two / one, "두 번째 선 넓이 / 첫 번째").toBeLessThan(1.1);
  expect(two / one).toBeGreaterThan(0.85);
});

test("선따기: 검은 선이 없는 노랑·금색 로고도 점선이 되지 않는다 (07-07)", async ({ page }) => {
  await open(page);
  await toLineart(page, await make(page, 600, 600, `x.fillStyle="#fff";x.fillRect(0,0,W,H);x.strokeStyle="#f5c842";x.lineWidth=16;x.beginPath();x.arc(300,320,200,0,7);x.stroke();x.strokeStyle="#e8b923";x.lineWidth=10;x.beginPath();x.moveTo(180,320);x.lineTo(420,320);x.stroke();x.fillStyle="#222";x.font="bold 40px sans-serif";x.fillText("R M",260,430)`));
  const cont = await page.evaluate(() => {
    const la = (window as any).__artonEngine.getLayers().lineart; const W = la.canvas.width, H = la.canvas.height; const d = la.ctx.getImageData(0, 0, W, H).data; const k = Math.min(W, H) / 600;
    let hit = 0;
    for (let a = 0; a < 720; a++) { const t = (a / 720) * 2 * Math.PI; let on = false; for (let r = 184; r <= 216 && !on; r += 0.5) { const x = Math.round((300 + r * Math.cos(t)) * k), y = Math.round((320 + r * Math.sin(t)) * k), i = (y * W + x) * 4; if (d[i + 3] > 128 && d[i] < 140) on = true; } if (on) hit++; }
    return hit / 720;
  });
  await page.getByLabel("그림 캔버스").screenshot({ path: `${SHOT}/lineart-gold.png` });
  console.log("GOLD", cont);
  expect(cont, "고리 둘레에서 선이 이어진 비율").toBeGreaterThan(0.99);
});

test("선따기: 작은 글씨 카드의 글씨가 안 깨지고 선 굵기가 고르다 (07-21 여섯 번)", async ({ page }) => {
  await open(page);
  const body = `x.fillStyle="#d8372c";x.fillRect(0,0,W,H);x.fillStyle="#fff";x.textAlign="center";x.font="900 86px 'Apple SD Gothic Neo','Noto Sans KR',sans-serif";x.fillText("기쁨 행복",W/2,130);x.font="800 44px 'Apple SD Gothic Neo','Noto Sans KR',sans-serif";x.fillText("새해 복 많이",W/2,220);x.fillStyle="#ffd84d";x.beginPath();x.arc(250,310,56,0,7);x.fill();`;
  const src = await make(page, 500, 400, body);
  const expectEdge = await page.evaluate(([B]) => { // 기대 윤곽: 같은 카드를 출력 크기로 다시 그려 색이 바뀌는 금을 구한다
    const c = document.createElement("canvas"); c.width = 1536; c.height = 1229; const x = c.getContext("2d")!; x.scale(1536 / 500, 1536 / 500); new Function("x", "W", "H", B)(x, 500, 400);
    const d = x.getImageData(0, 0, 1536, 1229).data; const e: number[] = [];
    for (let y = 1; y < 1228; y++) for (let q = 1; q < 1535; q++) { const i = (y * 1536 + q) * 4; const s = (j: number) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]); if (s(i + 4) > 150 || s(i + 1536 * 4) > 150) e.push(y * 1536 + q); }
    return e;
  }, [body]);
  await toLineart(page, src);
  const m = await page.evaluate((edge) => {
    const la = (window as any).__artonEngine.getLayers().lineart; const c = document.createElement("canvas"); c.width = 1536; c.height = 1229; const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, 1536, 1229); x.drawImage(la.canvas, 0, 0, 1536, 1229);
    const d = x.getImageData(0, 0, 1536, 1229).data, W = 1536, H = 1229; const ink = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) ink[i] = d[i * 4] < 140 ? 1 : 0;
    const E = new Uint8Array(W * H); for (const i of edge) E[i] = 1;
    const near = (map: Uint8Array, i: number, r: number) => { const X = i % W, Y = (i / W) | 0; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const a = X + dx, b = Y + dy; if (a >= 0 && b >= 0 && a < W && b < H && map[b * W + a]) return true; } return false; };
    let rec = 0; for (const i of edge) if (near(ink, i, 5)) rec++;
    let inkN = 0, prec = 0; for (let i = 0; i < W * H; i++) if (ink[i]) { inkN++; if (near(E, i, 7)) prec++; }
    // 굵기 = 원(동그라미) 둘레에서 각도별로 잰 선 폭
    const w: number[] = []; const k = 1536 / 500; for (let a = 0; a < 180; a++) { const t = (a / 90) * Math.PI; let n = 0; for (let r = 56 * k - 14; r <= 56 * k + 14; r += 0.25) { const q = (Math.round(310 * k + r * Math.sin(t)) * W + Math.round(250 * k + r * Math.cos(t))); if (ink[q]) n += 0.25; } w.push(n); }
    const mean = w.reduce((a, b) => a + b, 0) / w.length; const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / w.length);
    return { recall: rec / edge.length, precision: prec / inkN, width: mean, cv: sd / mean, min: Math.min(...w), max: Math.max(...w) };
  }, expectEdge);
  await page.getByLabel("그림 캔버스").screenshot({ path: `${SHOT}/lineart-card.png` });
  console.log("CARD", JSON.stringify(m));
  expect(m.recall, "글씨 윤곽 가운데 선으로 나온 비율").toBeGreaterThan(0.98);
  expect(m.precision, "선 가운데 진짜 윤곽 위에 있는 비율").toBeGreaterThan(0.98);
  expect(m.cv, "선 굵기 흔들림(표준편차/평균)").toBeLessThan(0.15);
});

test("선따기: 내 사진으로 딴 도안에서도 페인트통이 선을 안 넘는다 (07-06·07-07)", async ({ page }) => {
  await open(page);
  await toLineart(page, await make(page, 900, 700, `x.fillStyle="#cfe8ff";x.fillRect(0,0,W,H);x.fillStyle="#f2b134";x.fillRect(280,280,320,240);x.fillStyle="#f7e967";x.beginPath();x.arc(760,130,70,0,7);x.fill()`));
  await tool(page, "페인트통"); await tool(page, "색 5");
  const b = await box(page);
  await page.mouse.click(b.x + b.width * (440 / 900), b.y + b.height * (400 / 700));
  await page.waitForTimeout(500);
  const f = await page.evaluate(() => { const l = (window as any).__artonEngine.getLayers().active; const d = l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++; return n / (d.length / 4); });
  console.log("FILL-PHOTO", f); // 네모 넓이 = 320×240 / 900×700 = 0.122
  expect(f).toBeGreaterThan(0.11);
  expect(f).toBeLessThan(0.125);
});

/* ───────── 뚝딱그림·클릭펜 ───────── */

const rough = (pts: [number, number][]) => pts;
const SK: Record<string, { strokes: [number, number][][]; ok: RegExp }> = {
  집: { strokes: [rough([[0.35, 0.45], [0.5, 0.25], [0.66, 0.46], [0.35, 0.45]]), rough([[0.38, 0.46], [0.38, 0.72], [0.63, 0.71], [0.63, 0.46]])], ok: /집/ },
  "집(문·창문)": { strokes: [rough([[0.35, 0.45], [0.5, 0.25], [0.66, 0.46], [0.35, 0.45]]), rough([[0.38, 0.46], [0.38, 0.72], [0.63, 0.71], [0.63, 0.46]]), rough([[0.47, 0.71], [0.47, 0.58], [0.54, 0.58], [0.54, 0.71]]), rough([[0.41, 0.5], [0.45, 0.5], [0.45, 0.55], [0.41, 0.55], [0.41, 0.5]])], ok: /집/ },
  하트: { strokes: [rough([[0.5, 0.4], [0.44, 0.31], [0.36, 0.33], [0.34, 0.44], [0.41, 0.57], [0.5, 0.68], [0.6, 0.56], [0.66, 0.43], [0.63, 0.32], [0.55, 0.31], [0.5, 0.4]])], ok: /하트/ },
  별: { strokes: [rough([[0.4, 0.7], [0.5, 0.26], [0.61, 0.7], [0.34, 0.43], [0.66, 0.42], [0.4, 0.7]])], ok: /별/ },
  물고기: { strokes: [rough([[0.66, 0.38], [0.56, 0.5], [0.45, 0.6], [0.34, 0.5], [0.45, 0.39], [0.56, 0.49], [0.66, 0.61], [0.66, 0.38]])], ok: /물고기|금붕어/ },
  나무: { strokes: [rough([[0.47, 0.72], [0.47, 0.52]]), rough([[0.53, 0.72], [0.53, 0.52]]), rough([[0.5, 0.52], [0.4, 0.5], [0.38, 0.4], [0.43, 0.29], [0.52, 0.26], [0.61, 0.32], [0.63, 0.43], [0.58, 0.51], [0.5, 0.52]])], ok: /나무/ },
  해: { strokes: [rough([[0.56, 0.48], [0.54, 0.55], [0.49, 0.57], [0.44, 0.53], [0.43, 0.46], [0.47, 0.4], [0.53, 0.41], [0.56, 0.48]]), ...([[0.5, 0.36, 0.5, 0.28], [0.58, 0.41, 0.63, 0.34], [0.59, 0.5, 0.66, 0.5], [0.56, 0.58, 0.61, 0.65], [0.5, 0.61, 0.5, 0.69], [0.43, 0.58, 0.38, 0.65], [0.41, 0.49, 0.34, 0.49], [0.43, 0.4, 0.38, 0.33]].map(([a, b, c, d]) => [[a, b], [c, d]] as [number, number][]))], ok: /해|태양/ },
  꽃: { strokes: [...Array.from({ length: 5 }, (_, i) => { const a = (i / 5) * 6.283 - 1.57, cx = 0.5 + 0.07 * Math.cos(a), cy = 0.42 + 0.093 * Math.sin(a); return Array.from({ length: 9 }, (_, k) => [cx + 0.045 * Math.cos(k * 0.785), cy + 0.06 * Math.sin(k * 0.785)] as [number, number]); }), rough([[0.5, 0.56], [0.5, 0.76]])], ok: /꽃|튤립|해바라기/ },
  자동차: { strokes: [rough([[0.32, 0.58], [0.32, 0.48], [0.4, 0.47], [0.44, 0.37], [0.57, 0.37], [0.61, 0.47], [0.69, 0.49], [0.69, 0.58], [0.32, 0.58]]), Array.from({ length: 9 }, (_, k) => [0.41 + 0.035 * Math.cos(k * 0.785), 0.6 + 0.047 * Math.sin(k * 0.785)] as [number, number]), Array.from({ length: 9 }, (_, k) => [0.6 + 0.035 * Math.cos(k * 0.785), 0.6 + 0.047 * Math.sin(k * 0.785)] as [number, number])], ok: /자동차|버스|택시|트럭|경찰차|소방차/ },
  고양이: { strokes: [rough([[0.4, 0.42], [0.38, 0.27], [0.45, 0.34], [0.55, 0.34], [0.62, 0.27], [0.6, 0.42], [0.62, 0.54], [0.56, 0.64], [0.5, 0.66], [0.43, 0.63], [0.38, 0.53], [0.4, 0.42]]), rough([[0.45, 0.45], [0.455, 0.47]]), rough([[0.55, 0.45], [0.555, 0.47]])], ok: /고양이/ },
};

test("뚝딱그림: 처음엔 꺼져 있고, 켜면 대충 그린 그림을 알아본다 (07-09·07-10)", async ({ page }) => {
  test.setTimeout(400_000); // 그림 열 장을 사람 속도로 — 바쁜 기계에서 150초를 넘긴다
  await open(page);
  const btn = page.getByRole("button", { name: /뚝딱그림/ });
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await size(page, 8);
  const draw = async (s: [number, number][][]) => { for (const q of s) await drag(page, q, 6); };
  await draw(SK["집"].strokes);
  await page.waitForTimeout(1500);
  await expect(page.getByRole("dialog", { name: "뚝딱그림 제안" }), "꺼져 있으면 제안하지 않는다").toHaveCount(0);
  await btn.click();
  const miss: string[] = [];
  for (const [k, v] of Object.entries(SK)) {
    await page.getByRole("button", { name: "전체 지우기" }).click();
    await page.getByRole("button", { name: "정말 지울래요" }).click();
    await draw(v.strokes);
    await page.waitForTimeout(1700);
    const got = await page.getByRole("dialog", { name: "뚝딱그림 제안" }).getByRole("button").evaluateAll((e) => e.map((b) => b.textContent!.trim()).filter((t) => t !== "✕")).catch(() => []);
    const ok = got.some((g) => v.ok.test(g));
    console.log("SKETCH", k, ok, JSON.stringify(got));
    if (!ok) miss.push(`${k} → ${got.join("/") || "제안 없음"}`);
  }
  expect(miss, "다섯 후보 안에 못 든 그림").toEqual([]);
});

test("뚝딱그림: 골라 넣은 그림은 선만(색 없음) · 크기를 바꿀 수 있다 (07-09·07-13)", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /뚝딱그림/ }).click();
  await size(page, 8);
  for (const q of SK["집"].strokes) await drag(page, q, 6);
  await page.getByRole("dialog", { name: "뚝딱그림 제안" }).getByRole("button").first().click({ timeout: 5000 });
  const p0 = await page.evaluate(() => { const p = (window as any).__artonEngine.pending; const e = (window as any).__artonEngine; return { x: p.cx / e.width, y: p.cy / e.height, w: p.size / 2 / e.width, h: p.size / 2 / e.height, size: p.size }; });
  await drag(page, [[p0.x + p0.w, p0.y + p0.h], [p0.x + p0.w * 1.5, p0.y + p0.h * 1.5]]);
  const s1 = await page.evaluate(() => (window as any).__artonEngine.pending.size);
  console.log("STAMP-SIZE", p0.size, s1);
  expect(s1, "모서리를 끌면 커진다").toBeGreaterThan(p0.size * 1.3);
  await page.getByRole("button", { name: "놓기 확인" }).click();
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => { const l = (window as any).__artonEngine.getLayers().active; const d = l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height).data; let ink = 0, other = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { if (Math.abs(d[i] - 45) + Math.abs(d[i + 1] - 42) + Math.abs(d[i + 2] - 38) < 30) ink++; else other++; } return { ink, other, cover: ink / (d.length / 4) }; });
  console.log("STAMP-COLOR", JSON.stringify(m));
  expect(m.ink).toBeGreaterThan(500);
  expect(m.other, "선 색 말고 다른 색 픽셀").toBe(0);
  expect(m.cover, "속을 칠하지 않은 선 그림").toBeLessThan(0.08);
});

test("클릭 도구로는 아무리 눌러도 그려지지 않는다 (07-09)", async ({ page }) => {
  await open(page);
  await tool(page, "클릭");
  await drag(page, [[0.2, 0.2], [0.8, 0.8]]);
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeDisabled();
});

/* ───────── 글씨 ───────── */

test("글씨: 글꼴 6종 모두 한글·영문이 저마다 다르게 나오고, 모서리로 크기를 바꾼다 (07-14)", async ({ page }) => {
  await open(page);
  const inks: string[] = [];
  for (const f of ["동글", "연필", "펜글씨", "굵은", "명조", "제목"]) {
    await page.getByRole("button", { name: "글씨 넣기" }).click();
    await page.getByLabel("넣을 글").fill("봄날 Art");
    await page.getByRole("button", { name: `글씨체 ${f}` }).click();
    await page.getByRole("button", { name: "캔버스에 넣기" }).click();
    await page.getByRole("button", { name: "놓기 확인" }).waitFor({ timeout: 15_000 });
    if (f === "동글") {
      const p = await page.evaluate(() => { const e = (window as any).__artonEngine, q = e.pending; return { x: q.cx / e.width, y: q.cy / e.height, w: (q.size * q.aspect) / 2 / e.width, h: (q.size * (q.tall ?? 1)) / 2 / e.height, size: q.size }; });
      await drag(page, [[p.x + p.w, p.y + p.h], [p.x + p.w * 1.4, p.y + p.h * 1.4]]);
      const s = await page.evaluate(() => (window as any).__artonEngine.pending.size);
      console.log("TEXT-SIZE", p.size, s);
      expect(s).toBeGreaterThan(p.size * 1.2);
    }
    await page.getByRole("button", { name: "놓기 확인" }).click();
    await page.waitForTimeout(300);
    await page.getByLabel("그림 캔버스").screenshot({ path: `${SHOT}/font-${f}.png` });
    if (f !== "동글") inks.push((await region(page, [0, 0, 1, 1])).ink.toFixed(5));
    await page.getByRole("button", { name: "되돌리기" }).click();
  }
  console.log("FONTS", inks.join(" "));
  expect(new Set(inks).size, "서로 다른 글꼴 수").toBe(5);
});

for (const [name, value] of [["한 줄", "봄날 Art"], ["두 줄", "우리 반\n운동회 최고"]] as const) {
  test(`글씨: ${name} 글씨를 넣고 되돌리면 흔적이 안 남고, 틀이 글씨를 감싼다 (07-14)`, async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "글씨 넣기" }).click();
    await page.getByLabel("넣을 글").fill(value);
    await page.getByRole("button", { name: "캔버스에 넣기" }).click();
    await page.getByRole("button", { name: "놓기 확인" }).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(400);
    await page.getByLabel("그림 캔버스").screenshot({ path: `${SHOT}/text-frame-${name.replace(" ", "")}.png` });
    const frame = await page.evaluate(() => { const q = (window as any).__artonEngine.pending; return { w: q.size * q.aspect, h: q.size * (q.tall ?? 1) }; });
    await page.getByRole("button", { name: "놓기 확인" }).click();
    await page.waitForTimeout(400);
    const ink = () => page.evaluate(() => { const l = (window as any).__artonEngine.getLayers().active; const W = l.canvas.width, H = l.canvas.height; const d = l.ctx.getImageData(0, 0, W, H).data; let n = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] > 20) { n++; const x = i % W, y = (i / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { n, w: x1 - x0, h: y1 - y0 }; });
    const put = await ink();
    await page.getByRole("button", { name: "되돌리기" }).click();
    await page.waitForTimeout(400);
    const left = await ink();
    await page.getByLabel("그림 캔버스").screenshot({ path: `${SHOT}/text-undo-${name.replace(" ", "")}.png` });
    console.log("TEXT-UNDO", name, JSON.stringify({ frame, put, left: left.n }));
    expect.soft(left.n, "되돌린 뒤 남은 글씨 픽셀").toBe(0);
    expect.soft(put.w, "글씨 폭이 틀 폭 안").toBeLessThanOrEqual(frame.w * 1.05);
    expect.soft(put.h, "글씨 높이가 틀 높이 안").toBeLessThanOrEqual(frame.h * 1.05);
  });
}

test("글씨: 긴 글·여러 줄도 종이 밖으로 안 잘린다 — 글꼴 6종 · 테두리 (07-14)", async ({ page }) => {
  await open(page);
  for (const [value, font] of [["우리 가족 여름 바다 여행 정말 즐거웠어요", "동글"], ["우리 가족 여름 바다 여행 정말 즐거웠어요 또 가고 싶어요", "펜글씨"], ["가을 운동회\n우리 반 최고\n청군 이겨라\n백군 이겨라\n와아", "제목"], ["fly high Jpg", "연필"], ["높이 나는 연 gypsy", "명조"], ["우리 반 체육 대회 응원 구호", "굵은"]] as const) {
    await page.getByRole("button", { name: "글씨 넣기" }).click();
    await page.getByLabel("넣을 글").fill(value);
    await page.getByRole("button", { name: `글씨체 ${font}` }).click();
    if (font === "제목" || font === "굵은") { // 테두리는 글자 밖으로 번진다 — 가장 굵게
      await page.getByLabel("테두리 켜기").click();
      await page.getByLabel("테두리 굵게").click();
    }
    await page.getByRole("button", { name: "캔버스에 넣기" }).click();
    await page.getByRole("button", { name: "놓기 확인" }).click({ timeout: 15_000 });
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => { const l = (window as any).__artonEngine.getLayers().active; const W = l.canvas.width, H = l.canvas.height; const d = l.ctx.getImageData(0, 0, W, H).data; let n = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] > 20) { n++; const x = i % W, y = (i / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { n, left: x0, right: W - 1 - x1, top: y0, bottom: H - 1 - y1 }; });
    console.log("TEXT-LONG", font, JSON.stringify(m));
    expect.soft(Math.min(m.left, m.right, m.top, m.bottom), `${font}: 종이 가장자리까지 남은 여백`).toBeGreaterThan(8);
    await page.getByRole("button", { name: "되돌리기", exact: true }).click();
    await page.waitForTimeout(300);
    const left = await page.evaluate(() => { const l = (window as any).__artonEngine.getLayers().active; const d = l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; });
    expect.soft(left, `${font}: 되돌린 뒤 남은 픽셀`).toBe(0);
  }
});

/* ───────── 무비 ───────── */

/** 무비를 끝까지 틀고, 마지막 장면과 지금 그림을 64×48 칸으로 견준다 */
async function movieVsNow(page: Page, name: string) {
  const grid = (sel: string) => page.evaluate((s) => {
    const el = document.querySelector(s) as HTMLCanvasElement; const c = document.createElement("canvas"); c.width = 64; c.height = 48; const x = c.getContext("2d")!; x.imageSmoothingQuality = "high"; x.fillStyle = "#fff"; x.fillRect(0, 0, 64, 48); x.drawImage(el, 0, 0, 64, 48); return Array.from(x.getImageData(0, 0, 64, 48).data);
  }, sel);
  const now = await grid('canvas[aria-label="그림 캔버스"]');
  await page.getByRole("button", { name: "무비 모드" }).click();
  // 세로 그림은 단추가 화면 밖이라 마우스로 못 누른다(아래 «무비: 세로 도안» 시험이 따로 잰다) — 여기선 끝 장면만 본다
  await page.getByRole("button", { name: "4배속" }).evaluate((e) => (e as HTMLElement).click());
  await page.getByRole("button", { name: "▶ 재생" }).evaluate((e) => (e as HTMLElement).click());
  await expect(page.getByRole("button", { name: "▶ 재생" })).toBeEnabled({ timeout: 90_000 });
  await page.waitForTimeout(200);
  const end = await grid('[role="dialog"] canvas');
  await page.screenshot({ path: `${SHOT}/movie-${name}.png` });
  await page.getByRole("dialog").getByRole("button", { name: "닫기" }).click();
  const dark = (a: number[], i: number) => 255 - Math.min(a[i], a[i + 1], a[i + 2]);
  let miss = 0, extra = 0, tot = 0;
  for (let i = 0; i < now.length; i += 4) { const a = dark(now, i), b = dark(end, i); if (a > 40) { tot++; if (b < a * 0.35) miss++; } else if (a < 12 && b > 40) extra++; }
  const r = { cells: tot, missing: +(miss / Math.max(1, tot)).toFixed(3), extra };
  console.log("MOVIE", name, JSON.stringify(r));
  return r;
}
const paint3 = async (page: Page) => { await tool(page, "마커"); await tool(page, "색 5"); await size(page, 40); await drag(page, [[0.2, 0.3], [0.45, 0.3]]); await tool(page, "색 14"); await drag(page, [[0.2, 0.6], [0.45, 0.7]]); };

const MOVIES: Record<string, (p: Page) => Promise<void>> = {
  "빈 종이 그림": async (p) => { await open(p); await paint3(p); },
  "색칠 도안": async (p) => { await open(p, color(TPL)); await paint3(p); },
  "데칼코마니": async (p) => { await open(p); await p.getByRole("button", { name: "좌우", exact: true }).click(); await paint3(p); await p.getByRole("button", { name: "없음", exact: true }).click(); await p.waitForTimeout(300); },
  "지운 레이어": async (p) => { await open(p); await paint3(p); await p.getByRole("button", { name: /^레이어/ }).click(); await p.getByRole("button", { name: "새 레이어" }).click(); await size(p, 60); await drag(p, [[0.6, 0.2], [0.9, 0.8]]); await p.getByRole("button", { name: "레이어 삭제" }).first().click(); await p.waitForTimeout(300); },
  "불러온 그림 이어 그리기": async (p) => { await open(p); await upload(p, await make(p, 800, 600, HOUSE)); await p.getByRole("button", { name: /그대로 이어 그리기/ }).click(); await p.waitForURL(/base=custom/); await p.waitForTimeout(1500); await paint3(p); },
  "이어 그리기 뒤": async (p) => { await open(p); await paint3(p); await p.waitForTimeout(6500); await p.reload(); await p.getByRole("button", { name: "이어 그리기" }).click({ timeout: 15_000 }); await p.waitForTimeout(900); await drag(p, [[0.6, 0.2], [0.9, 0.8]]); },
  "도형·도장·글씨": async (p) => {
    await open(p); await tool(p, "마커"); await size(p, 20); await p.getByRole("button", { name: "네모", exact: true }).click(); await drag(p, [[0.1, 0.1], [0.35, 0.4]]);
    await p.getByRole("button", { name: "글씨 넣기" }).click(); await p.getByLabel("넣을 글").fill("안녕"); await p.getByRole("button", { name: "캔버스에 넣기" }).click(); await p.getByRole("button", { name: "놓기 확인" }).click({ timeout: 15_000 }); await p.waitForTimeout(300);
  },
};
for (const [name, prep] of Object.entries(MOVIES)) {
  test(`무비: 끝 장면이 지금 그림과 같다 — ${name} (07-23)`, async ({ page }) => {
    await prep(page);
    const r = await movieVsNow(page, name.replace(/[ ·]/g, "_"));
    expect(r.cells).toBeGreaterThan(20);
    expect(r.missing, "지금 그림에 있는데 무비 끝에 없는 칸 비율").toBeLessThan(0.05);
    expect(r.extra, "지금 그림에 없는데 무비 끝에 남은 칸 수").toBeLessThan(12);
  });
}

for (const [w, h] of [[1366, 768], [1440, 900]] as const) {
  test(`무비: 세로 도안에서 재생 단추를 누를 수 있다 — ${w}×${h} (07-23)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page, color(TPL));
    await paint3(page);
    await page.getByRole("button", { name: "무비 모드" }).click();
    const b = (await page.getByRole("button", { name: "▶ 재생" }).boundingBox())!;
    console.log("MOVIE-BTN", h, b.y);
    expect(b.y + b.height, "재생 단추 아래끝").toBeLessThanOrEqual(h);
  });
}

/* ───────── 레이어 ───────── */

test("레이어: 손가락으로 끌어도 순서가 바뀐다 (07-14, 웨일북은 터치)", async ({ page, context }) => {
  await open(page);
  await page.getByRole("button", { name: /^레이어/ }).click();
  await page.getByRole("button", { name: "새 레이어" }).click();
  await page.waitForTimeout(300);
  const names = () => page.locator("[data-layer-id]").evaluateAll((e) => e.map((q) => q.getAttribute("data-layer-id")));
  const a = await names();
  const h = page.locator("[data-layer-id]").first().getByRole("button", { name: /순서 바꾸기/ });
  await h.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const f = (await h.boundingBox())!, t = (await page.locator("[data-layer-id]").nth(1).boundingBox())!;
  const cdp = await context.newCDPSession(page);
  const x = f.x + f.width / 2, y0 = f.y + f.height / 2, y1 = t.y + t.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= 8; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 8 }] }); await page.waitForTimeout(30); }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(300);
  const b = await names();
  console.log("LAYER-TOUCH", a, b);
  expect(b).toEqual([...a].reverse());
});

/* ───────── 도안 목록 ───────── */

const HIDDEN = ["animals_low_07", "pirates_low_02", "birds_low_05", "birds_low_12", "sea_low_07", "weather_nature_low_05", "space_low_04", "food_low_10", "seasons_low_14", "school_low_06"];
test("도안: 거의 같은 그림은 목록에 한 장만, 숨긴 도안 주소는 그대로 열린다", async ({ page }) => {
  await open(page);
  const listed = await page.evaluate(async (ids) => {
    const m = await (await fetch("/templates/manifest.json", { cache: "no-store" })).json();
    const all = new Set(Object.values(m.themes as Record<string, { items: { id: string }[] }>).flatMap((t) => t.items.map((i) => i.id)));
    return ids.filter((i) => all.has(i));
  }, HIDDEN);
  console.log("TPL-HIDE", listed.length);
  expect.soft(listed, "목록에 아직 있는 것").toEqual([]);
  for (const id of ["animals_low_07", "school_low_06"]) {
    await open(page, color(`/templates/${id.replace(/_low_\d+$/, "")}/${id}.webp`));
    await waitLineart(page);
  }
});
