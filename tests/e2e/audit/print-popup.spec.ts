import { test, expect } from "@playwright/test";
/* 작품집 인쇄 새 창이 팝업 차단에 막히는지 — 진짜 크롬 바이너리(new headless)·차단 켠 상태 */
test.use({ channel: "chromium", launchOptions: { ignoreDefaultArgs: ["--disable-popup-blocking"] }, viewport: { width: 1366, height: 768 } });
test.setTimeout(240_000);
test.skip(!/localhost|127\.0\.0\.1/.test(process.env.E2E_BASE_URL ?? ""), "쓰기 시험 — 로컬에서만");
for (const delay of [0, 900]) test(`B2 작품집 인쇄 · 그림 한 장 ${delay}ms`, async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, serviceWorkers: "block", extraHTTPHeaders: { "cf-connecting-ip": `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  // 새 창의 인쇄는 «불렸는지»만 센다 — 진짜로 열리면 아래 쪽 수를 재는 pdf() 가 «이미 인쇄 중»으로 막힌다
  await ctx.addInitScript(() => { window.print = () => { (window as any).__printed = ((window as any).__printed ?? 0) + 1; }; });
  const j = { password: "pass12345!", agreed: true, email: `pp${Date.now()}${delay}@test.local` };
  expect((await ctx.request.post("/api/teacher/signup", { data: j })).ok()).toBe(true);
  const cls = await (await ctx.request.post("/api/classes", { data: { name: "인쇄반" } })).json();
  const page = await ctx.newPage(); await page.goto("/teacher/");
  // 대조군: 손짓 없이 연 창은 막혀야 이 시험이 뜻이 있다
  // evaluate 는 사용자 손짓을 흉내 낸다(5초) — 7초 뒤에 열고, 그동안 페이지를 건드리지 않는다
  await page.evaluate(() => { setTimeout(() => { const w = window.open(""); (window as any).__c = !!w; w?.close(); }, 7000); });
  await page.waitForTimeout(8500);
  const control = await page.evaluate(() => (window as any).__c);
  for (let i = 0; i < 8; i++) {
    const tk = (await (await ctx.request.post("/api/join", { data: { code: cls.code, nickname: `아이${i}` } })).json()).token;
    await page.evaluate(async ({ tk, i }) => { const c = document.createElement("canvas"); c.width = 900; c.height = 600; const g = c.getContext("2d")!; g.fillStyle = `hsl(${i * 40} 80% 50%)`; g.fillRect(0, 0, 900, 600); const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/webp")); const f = new FormData(); f.set("mode", "sketch"); f.set("image", b, "a.webp"); f.set("thumb", b, "t.webp"); f.set("draft_id", `d${i}`); await fetch("/api/artwork", { method: "POST", headers: { authorization: `Bearer ${tk}` }, body: f }); }, { tk, i });
  }
  await page.reload();
  await page.getByRole("button", { name: /갤러리/ }).first().click();
  await expect(page.getByRole("button", { name: /작품집 인쇄/ })).toBeVisible();
  await page.waitForTimeout(3000);
  await page.route(/\/api\/artwork\/file/, async (r) => { await new Promise((s) => setTimeout(s, delay)); await r.continue(); });
  let pop: import("@playwright/test").Page | null = null; ctx.on("page", (p) => { pop = p; });
  const t0 = Date.now();
  await page.getByRole("button", { name: /작품집 인쇄/ }).click();
  await page.waitForTimeout(delay * 9 + 6000); // 여기서 화면을 들여다보면 손짓이 되살아난다
  const took = Date.now() - t0; await page.waitForTimeout(1500);
  const win = pop as import("@playwright/test").Page | null;
  const sheets = win ? await win.locator("img").count() : 0;
  const printed = win ? await win.evaluate(() => (window as any).__printed ?? 0) : 0;
  const pages = win ? ((await win.pdf({ preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length : 0;
  console.log(`AUDIT B2 ${JSON.stringify({ delay, control, popup: !!win, took, sheets, pages, printed })}`);
  expect(control, "대조군 — 손짓 없는 창은 막힌다").toBe(false);
  expect(!!win, "인쇄 창이 막히지 않는다").toBe(true);
  expect({ sheets, pages }, "8점 = A4 두 쪽(빈 쪽 없음)").toEqual({ sheets: 2, pages: 2 });
  expect(printed, "인쇄 창을 한 번 띄운다").toBe(1);
});

test("B2c 창이 아예 막히면 알리고, 못 받은 그림이 있으면 몇 점인지 알린다", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, serviceWorkers: "block", extraHTTPHeaders: { "cf-connecting-ip": `10.78.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  await ctx.addInitScript(() => { window.print = () => {}; });
  expect((await ctx.request.post("/api/teacher/signup", { data: { password: "pass12345!", agreed: true, email: `pq${Date.now()}@test.local` } })).ok()).toBe(true);
  const cls = await (await ctx.request.post("/api/classes", { data: { name: "인쇄반" } })).json();
  const page = await ctx.newPage(); await page.goto("/teacher/");
  for (let i = 0; i < 3; i++) {
    const tk = (await (await ctx.request.post("/api/join", { data: { code: cls.code, nickname: `아이${i}` } })).json()).token;
    await page.evaluate(async ({ tk, i }) => { const c = document.createElement("canvas"); c.width = 90; c.height = 60; c.getContext("2d")!.fillRect(0, 0, 90, 60); const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/webp")); const f = new FormData(); f.set("mode", "sketch"); f.set("image", b, "a.webp"); f.set("thumb", b, "t.webp"); f.set("draft_id", `d${i}`); await fetch("/api/artwork", { method: "POST", headers: { authorization: `Bearer ${tk}` }, body: f }); }, { tk, i });
  }
  await page.goto(`/teacher?gallery=${cls.id}`);
  await expect(page.locator("section img")).toHaveCount(3);
  await page.evaluate(() => { (window as any).__open = window.open; window.open = () => null; });
  const dlg = page.waitForEvent("dialog", { timeout: 15_000 });
  void page.getByRole("button", { name: /작품집 인쇄/ }).click();
  const d = await dlg; expect(d.message()).toMatch(/팝업/); await d.accept();
  await page.evaluate(() => { window.open = (window as any).__open; });
  let n = 0;
  await page.route(/\/api\/artwork\/file/, (r) => (/thumb/.test(r.request().url()) || n++ > 0 ? r.continue() : r.abort()));
  const [w] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: /작품집 인쇄/ }).click()]);
  await expect(page.getByText(/1점은 불러오지 못해/)).toBeVisible({ timeout: 20_000 });
  await expect(w.locator("img")).toHaveCount(1);
});
