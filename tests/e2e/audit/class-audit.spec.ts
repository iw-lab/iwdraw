import { test, expect, type Browser, type Page, type APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

/*
 * 학급·교사·갤러리 요청 실측 대조(2026-12-25). 기준 = 사용자 말. 로컬 D1/R2 에서만 돈다.
 */
const BASE = process.env.E2E_BASE_URL ?? "";
test.skip(!/localhost|127\.0\.0\.1/.test(BASE), "쓰기 시험 — 로컬에서만");
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, viewport: { width: 1366, height: 768 } });
test.setTimeout(240_000);

const SHOT = process.env.AUDIT_SHOTS ?? "test-results/audit-shots";
/** wrangler dev --persist-to 폴더(기본 .wrangler-class) */
const STATE = process.env.AUDIT_STATE ?? ".wrangler-class";
const D1DIR = path.resolve(STATE + "/v3/d1/miniflare-D1DatabaseObject");
const dbFile = () => path.join(D1DIR, readdirSync(D1DIR).find((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))!);
const sql = (q: string) => execFileSync("sqlite3", ["-cmd", ".timeout 20000", dbFile(), q], { encoding: "utf8" }).trim();
const r2has = (prefix: string) =>
  Number(execFileSync("sqlite3", ["-cmd", ".timeout 20000", path.resolve(STATE + "/v3/r2/miniflare-R2BucketObject", readdirSync(path.resolve(STATE + "/v3/r2/miniflare-R2BucketObject")).find((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))!), `SELECT count(*) FROM _mf_objects WHERE key LIKE '${prefix}%'`], { encoding: "utf8" }).trim());

let ipN = Math.floor(Math.random() * 60000);
const newIp = () => { ipN++; return `10.${(ipN >> 16) & 255}.${(ipN >> 8) & 255}.${ipN & 255}`; };
const log = (k: string, v: unknown) => console.log(`AUDIT ${k} ${JSON.stringify(v)}`);

async function mkTeacher(browser: Browser, name = "감사반") {
  const ctx = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: { "cf-connecting-ip": newIp() }, viewport: { width: 1366, height: 768 }, serviceWorkers: "block", acceptDownloads: true });
  const email = `aud${Date.now()}${Math.floor(Math.random() * 1e6)}@test.local`;
  const r = await ctx.request.post("/api/teacher/signup", { data: { email, password: "pass12345!", agreed: true } });
  expect(r.ok(), await r.text()).toBe(true);
  const cls = await (await ctx.request.post("/api/classes", { data: { name } })).json();
  return { ctx, email, cls: cls as { id: string; code: string; name: string } };
}
async function mkStudentCtx(browser: Browser, opts: Parameters<Browser["newContext"]>[0] = {}) {
  return browser.newContext({ baseURL: BASE, extraHTTPHeaders: { "cf-connecting-ip": newIp() }, viewport: { width: 1366, height: 768 }, serviceWorkers: "block", acceptDownloads: true, ...opts });
}
async function joinUi(page: Page, code: string, nick: string, next = "/draw?mode=sketch") {
  await page.goto(`/join?next=${encodeURIComponent(next)}`);
  await page.getByLabel("학급 코드").fill(code);
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel("닉네임").fill(nick);
  await page.getByRole("button", { name: /그리러 가기/ }).click();
  await page.waitForURL((u) => u.pathname === new URL(next, "http://x").pathname);
}
async function joinApi(req: APIRequestContext, code: string, nickname: string) {
  return req.post("/api/join", { data: { code, nickname } });
}
/** 한 색으로 칠한 그림을 낸다(색 = 어느 판인지 알아보는 표식) */
async function submit(page: Page, token: string, color: string, draft: string, extra: { w?: number; h?: number; title?: string; mode?: string } = {}) {
  return page.evaluate(async ({ token, color, draft, extra }) => {
    const w = extra.w ?? 1200, h = extra.h ?? 800;
    const mk = async (w: number, h: number) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d")!; g.fillStyle = color; g.fillRect(0, 0, w, h);
      g.fillStyle = "#111"; g.font = `${Math.round(h / 8)}px sans-serif`; g.fillText(draft.slice(0, 6), w * 0.1, h * 0.2);
      return new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/webp", 0.9));
    };
    const f = new FormData();
    f.set("mode", extra.mode ?? "sketch"); f.set("image", await mk(w, h), "a.webp"); f.set("thumb", await mk(w / 3, h / 3), "t.webp");
    f.set("draft_id", draft); if (extra.title) f.set("title", extra.title);
    const r = await fetch("/api/artwork", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: f });
    return { status: r.status, body: await r.json() };
  }, { token, color, draft, extra });
}
/** 다른 선생님 반의 작품을 «가린 사본»으로 전시해 둔다 — 남의 삭제에 휩쓸리지 않는지 본다 */
async function hangCopy(browser: Browser) {
  const t = await mkTeacher(browser, "옆 반");
  const p = await (await mkStudentCtx(browser)).newPage();
  await joinUi(p, t.cls.code, "옆반아이");
  const tok = await p.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  const id = (await submit(p, tok, "#838", "keepme")).body.id as string;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  expect((await t.ctx.request.put(`/api/artworks/${id}/showcase-image`, { data: png })).ok()).toBe(true);
  expect((await t.ctx.request.patch(`/api/artworks/${id}/showcase`, { data: { on: true, checked: true } })).ok()).toBe(true);
  return {
    async stillThere() {
      expect(r2has(`showcase/${id}`), "다른 반에서 전시 중인 사본은 남는다").toBe(1);
      expect((await p.request.get(`/api/showcase/${id}`)).status()).toBe(200);
      expect((await artsOf(t)).length).toBe(1);
    },
  };
}
const imgRgb = (page: Page, sel: string) =>
  page.evaluate((sel) => {
    const i = document.querySelector(sel) as HTMLImageElement;
    const c = document.createElement("canvas"); c.width = 10; c.height = 10;
    const g = c.getContext("2d")!; g.drawImage(i, 0, 0, 10, 10);
    return Array.from(g.getImageData(5, 8, 1, 1).data.slice(0, 3));
  }, sel);
async function stroke(page: Page, colorN: number, y: number) {
  await page.getByRole("button", { name: `색 ${colorN}`, exact: true }).click();
  const b = (await page.getByLabel("그림 캔버스").boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(b.x + b.width * (0.2 + i * 0.05), b.y + b.height * y);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
}
async function sendToGallery(page: Page, title: string | null) {
  await page.getByRole("button", { name: "우리 반 갤러리에 보내기" }).click();
  if (title) await page.getByLabel("그림 제목", { exact: true }).fill(title);
  await page.getByRole("button", { name: title ? "이 제목으로 저장" : "그냥 저장" }).click();
  await expect(page.getByText(/갤러리에 전시했어요/)).toBeVisible({ timeout: 40_000 });
}
const artsOf = async (t: { ctx: Awaited<ReturnType<typeof mkTeacher>>["ctx"]; cls: { id: string } }) =>
  (await (await t.ctx.request.get(`/api/classes/${t.cls.id}/artworks`)).json()) as { id: string; title: string | null; created_at: number; image_path: string; thumb_path: string; nickname: string }[];

test("A1 코드 칸: 한글이면 «한/영» 안내 · 소문자는 대문자로", async ({ page }) => {
  await page.goto("/");
  const c = page.locator("#class-code");
  await c.pressSequentially("ㅁㅠㅊ");
  await expect(page.getByText(/한글로는 쓸 수 없어요/)).toBeVisible();
  await page.screenshot({ path: `${SHOT}/a1-landing-hangul.png` });
  await c.fill("");
  await c.pressSequentially("abc234");
  await expect(c).toHaveValue("ABC234");
  await expect(page.getByText(/한글로는 쓸 수 없어요/)).toHaveCount(0);
  await page.goto("/join");
  await page.getByLabel("학급 코드").pressSequentially("ㅁㅠㅊ");
  await expect(page.getByText(/한글로는 쓸 수 없어요/)).toBeVisible();
  await page.screenshot({ path: `${SHOT}/a1-join-hangul.png` });
});

test("A2 웨일북을 껐다 켜도 코드·별명이 채워지고, 다섯 번 드나들어도 인원 1명", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const s = await mkStudentCtx(browser);
  let page = await s.newPage();
  await joinUi(page, t.cls.code, "초록여우");
  await page.waitForTimeout(500);
  let state = await s.storageState(); // localStorage 만 — sessionStorage 는 안 담긴다 = 브라우저를 껐다 켬
  await s.close();
  for (let k = 0; k < 5; k++) {
    const c = await mkStudentCtx(browser, { storageState: state });
    page = await c.newPage();
    await page.goto("/");
    await expect(page.locator("#class-code"), "첫 화면 코드 자동 채움").toHaveValue(t.cls.code);
    await page.getByRole("button", { name: "학급 코드로 입장하기" }).click();
    await expect(page.getByLabel("닉네임"), "별명 자동 채움").toHaveValue("초록여우");
    if (k === 0) await page.screenshot({ path: `${SHOT}/a2-rejoin.png` });
    await page.getByRole("button", { name: /이어서 그리러 가기/ }).click();
    await page.waitForURL(/\/draw/);
    state = await c.storageState();
    await c.close();
  }
  const cls = (await (await t.ctx.request.get("/api/classes")).json())[0];
  expect(cls.student_count, "다섯 번 다시 들어와도 1명").toBe(1);
  // 다른 별명으로 바꾸면 경고
  const c = await mkStudentCtx(browser, { storageState: state });
  page = await c.newPage();
  await page.goto(`/join?code=${t.cls.code}`);
  await page.getByLabel("닉네임").fill("새별명");
  await expect(page.getByText(/새 학생으로 등록/)).toBeVisible();
  await page.screenshot({ path: `${SHOT}/a2-newnick.png` });
});

test("A4 정원: 같은 교실 IP 로 100명까지 · 101번째만 거절 · 있던 아이는 다시 들어온다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const s = await mkStudentCtx(browser);
  const st: number[] = [];
  for (let i = 0; i < 100; i += 10) st.push(...(await Promise.all(Array.from({ length: 10 }, (_, k) => joinApi(s.request, t.cls.code, `아이${i + k}`).then((r) => r.status())))));
  expect(st.filter((x) => x === 200).length).toBe(100);
  const over = await joinApi(s.request, t.cls.code, "아이100");
  expect(over.status()).toBe(409);
  expect((await joinApi(s.request, t.cls.code, "아이3")).status()).toBe(200);
  const cls = (await (await t.ctx.request.get("/api/classes")).json())[0];
  expect(cls.student_count).toBe(100);
});

test("A4b 같은 오답을 여럿이 쳐도 맞는 코드는 들어간다 · 서로 다른 코드를 찍는 것은 8번에 막힌다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const s = await mkStudentCtx(browser);
  for (let i = 0; i < 30; i++) expect((await joinApi(s.request, "ZZZZZ9", `오타${i}`)).status()).toBe(404);
  expect((await joinApi(s.request, t.cls.code, "맞는코드")).status(), "같은 오답 30번 뒤").toBe(200);
  const g = await mkStudentCtx(browser);
  const st: number[] = [];
  for (let i = 0; i < 10; i++) st.push((await joinApi(g.request, `ZZZZ${2 + i > 9 ? "A" : 2 + i}${"BCDEFGHJKM"[i]}`, "찍기")).status());
  log("A4b", st);
  expect(st.filter((x) => x === 429).length, "다른 코드 찍기는 여전히 막힌다").toBe(2);
});

test("A5·A6·A7 그려서 보내기 → 바로 전시 · 여러 번 저장 = 최신만 · 새 그림 = 따로 · 친구가 원본으로 본다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const s = await mkStudentCtx(browser);
  const page = await s.newPage();
  await joinUi(page, t.cls.code, "그린이");
  await page.getByLabel("그림 캔버스").waitFor();
  await expect(page.getByText(/다 그리면/), "입장하면 «갤러리로 보내기» 안내").toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${SHOT}/a5-submit-hint.png` });
  await stroke(page, 3, 0.3);
  await sendToGallery(page, "우리 강아지");
  let arts = await artsOf(t);
  expect(arts.length, "승인 없이 바로 보인다").toBe(1);
  expect(arts[0].title).toBe("우리 강아지");
  const first = arts[0].created_at;
  await page.waitForTimeout(4000);
  await stroke(page, 5, 0.5);
  await sendToGallery(page, null);
  await page.waitForTimeout(4000);
  await stroke(page, 7, 0.7);
  await sendToGallery(page, null);
  arts = await artsOf(t);
  expect(arts.length, "같은 그림 3번 저장 = 1점").toBe(1);
  expect(arts[0].created_at).toBeGreaterThan(first);
  expect(arts[0].title, "제목 없이 다시 저장해도 제목 유지").toBe("우리 강아지");
  // 새 그림 → 따로
  await page.waitForTimeout(4000);
  await page.getByRole("button", { name: "새 그림" }).click();
  await page.getByRole("button", { name: "새 그림" }).click();
  await page.waitForTimeout(600);
  await stroke(page, 4, 0.4);
  await sendToGallery(page, "두 번째");
  arts = await artsOf(t);
  expect(arts.length, "새 그림 = 2점").toBe(2);

  // 친구 = 갤러리에서 보고 원본으로 크게
  const f = await mkStudentCtx(browser);
  const fp = await f.newPage();
  await joinUi(fp, t.cls.code, "친구");
  await fp.goto("/gallery");
  await expect(fp.getByAltText("그린이 작품")).toHaveCount(2);
  await expect(fp.getByText("두 번째")).toBeVisible();
  await fp.screenshot({ path: `${SHOT}/a7-friend-gallery.png` });
  const thumbW = await fp.getByAltText("그린이 작품").first().evaluate((i: HTMLImageElement) => i.naturalWidth);
  await fp.getByRole("button", { name: /그린이 작품 크게 보기/ }).first().click();
  const big = fp.getByRole("dialog").locator("img");
  await expect(big).toBeVisible();
  const m = await big.evaluate((i: HTMLImageElement) => ({ nw: i.naturalWidth, nh: i.naturalHeight, w: i.clientWidth, h: i.clientHeight }));
  log("A7", { thumbW, ...m });
  expect(m.nw, "썸네일이 아니라 원본").toBeGreaterThan(thumbW);
  expect(Math.abs(m.nw / m.nh - m.w / m.h), "안 잘리고 비율 그대로").toBeLessThan(0.02);
  await fp.screenshot({ path: `${SHOT}/a7-big.png` });
  await fp.reload();
  await expect(fp.getByAltText("그린이 작품"), "학생 갤러리 새로고침 유지").toHaveCount(2);
});

test("A6b 같은 그림: 저장 → 새로고침 → 이어 그리기 → 저장 = 여전히 1점", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "이어그림");
  await stroke(page, 3, 0.3);
  await sendToGallery(page, "이어");
  await page.waitForTimeout(3500);
  await page.reload();
  await page.getByRole("button", { name: "이어 그리기" }).click({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await stroke(page, 5, 0.6);
  await sendToGallery(page, null);
  expect((await artsOf(t)).length).toBe(1);
});

test("A6c 재어 보기: «전체 지우기»로 지우고 아예 새로 그려 내면 2점으로 남나", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "지우고새로");
  await stroke(page, 3, 0.3);
  await sendToGallery(page, "첫 그림");
  await page.waitForTimeout(4000);
  await page.getByRole("button", { name: "전체 지우기" }).click();
  await page.getByRole("button", { name: "정말 지울래요" }).click();
  await stroke(page, 7, 0.7);
  await sendToGallery(page, "완전히 다른 그림");
  const arts = await artsOf(t);
  log("A6c", arts.map((a) => a.title));
  expect(arts.length, "아예 새로 그린 다른 작품은 따로 남아야 한다(2026-07-22)").toBe(2);
});

test("A8·A9 크기 조절·기억 · 날짜별 묶음", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const s = await mkStudentCtx(browser);
  const page = await s.newPage();
  await joinUi(page, t.cls.code, "날짜");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  const cols = ["#d33", "#3a3", "#33d", "#dd3"];
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) ids.push((await submit(page, tok, cols[i], `day${i}xx`)).body.id);
  const now = Date.now(), D = 86400e3;
  sql(`UPDATE artworks SET created_at=${now - D} WHERE id='${ids[1]}'; UPDATE artworks SET created_at=${now - 9 * D} WHERE id='${ids[2]}'; UPDATE artworks SET created_at=${now - 9 * D + 1000} WHERE id='${ids[3]}';`);
  await page.goto("/gallery");
  await expect(page.getByAltText("날짜 작품")).toHaveCount(4);
  const heads = await page.locator("section h2").allInnerTexts();
  log("A9", heads);
  expect(heads.length).toBe(3);
  expect(heads[0]).toContain("오늘"); expect(heads[1]).toContain("어제"); expect(heads[2]).toMatch(/\d+월 \d+일/);
  const w = async () => (await page.getByAltText("날짜 작품").first().boundingBox())!.width;
  const md = await w();
  await page.getByRole("button", { name: "크게", exact: true }).click(); const lg = await w();
  await page.getByRole("button", { name: "작게", exact: true }).click(); const sm = await w();
  log("A8", { sm, md, lg });
  expect(lg).toBeGreaterThan(md); expect(md).toBeGreaterThan(sm);
  await page.reload();
  await expect(page.getByAltText("날짜 작품")).toHaveCount(4);
  expect(Math.abs((await w()) - sm)).toBeLessThan(2);
  const tp = await t.ctx.newPage();
  await tp.goto(`/teacher?gallery=${t.cls.id}`);
  await expect(tp.getByAltText("날짜 작품")).toHaveCount(4);
  expect((await tp.locator("section h2").allInnerTexts()).length).toBe(3);
  await tp.getByRole("button", { name: "크게", exact: true }).click();
  await tp.screenshot({ path: `${SHOT}/a9-teacher-gallery.png`, fullPage: true });
});

test("A10·A13 교사: 삭제(두 번 눌러) → 친구 갤러리·저장소에서도 사라짐 · 별명 명단", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const s = await mkStudentCtx(browser);
  const page = await s.newPage();
  await joinUi(page, t.cls.code, "별명하나");
  await joinApi(s.request, t.cls.code, "별명둘");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  await submit(page, tok, "#d33", "deldel");
  const tp = await t.ctx.newPage();
  await tp.goto("/teacher");
  await tp.getByRole("button", { name: /갤러리/ }).first().click();
  await tp.getByRole("button", { name: /우리 반 별명/ }).click();
  await expect(tp.getByRole("listitem").filter({ hasText: "별명하나" })).toContainText("1점");
  await expect(tp.getByRole("listitem").filter({ hasText: "별명둘" })).toContainText("0점");
  await tp.screenshot({ path: `${SHOT}/a13-roster.png` });
  const a = (await artsOf(t))[0];
  expect(r2has(a.image_path.replace(/\.\w+$/, ""))).toBeGreaterThanOrEqual(2);
  await tp.getByRole("button", { name: "🗑 삭제" }).click();
  await tp.getByRole("button", { name: "정말 삭제할까요?" }).click();
  await expect(tp.getByText("아직 작품이 없어요")).toBeVisible();
  await page.goto("/gallery");
  await expect(page.getByText(/아직 전시된 작품이 없어요/)).toBeVisible();
  expect(r2has(a.image_path.replace(/\.\w+$/, "")), "저장소 파일도 삭제").toBe(0);
});

test("A11 보관 180일 · 한 달 전부터 알림 · 지난 것만 삭제", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "보관");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  const id: Record<string, string> = {};
  for (const [k, c] of [["d149", "#d33"], ["d151", "#3a3"], ["d179", "#33d"], ["d181", "#dd3"]] as const) id[k] = (await submit(page, tok, c, `${k}xx`)).body.id;
  const now = Date.now(), D = 86400e3;
  for (const [k, d] of [["d149", 149], ["d151", 151], ["d179", 179], ["d181", 181]] as const) sql(`UPDATE artworks SET created_at=${now - d * D} WHERE id='${id[k]}'`);
  await t.ctx.request.get("/__scheduled");
  await expect.poll(async () => (await artsOf(t)).length, { timeout: 20_000 }).toBe(3);
  expect((await artsOf(t)).some((a) => a.id === id.d181)).toBe(false);
  const tp = await t.ctx.newPage();
  await tp.goto("/teacher");
  await expect(tp.getByText(/곧 삭제될 작품이/)).toContainText("2점");
  await tp.screenshot({ path: `${SHOT}/a11-dashboard.png` });
  await tp.getByRole("button", { name: /갤러리/ }).first().click();
  await expect(tp.getByText(/일 후 삭제/)).toHaveCount(2);
  log("A11", await tp.getByText(/일 후 삭제/).allInnerTexts());
  await tp.screenshot({ path: `${SHOT}/a11-gallery.png` });
});

test("A12a 교사: 작품 하나 인쇄·저장(원본)", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "인쇄");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  await submit(page, tok, "#d33", "prtprt");
  await t.ctx.addInitScript(() => { window.print = () => { (window as unknown as { __p: number }).__p = 1; }; });
  const tp = await t.ctx.newPage();
  await tp.goto(`/teacher?gallery=${t.cls.id}`);
  await tp.getByAltText("인쇄 작품").waitFor();
  const [dl] = await Promise.all([tp.waitForEvent("download"), tp.getByRole("button", { name: "인쇄 작품 저장" }).click()]);
  log("A12a", { file: dl.suggestedFilename() });
  expect(dl.suggestedFilename()).toMatch(/인쇄_\d{4}-\d\d-\d\d\.webp/);
  const [pop] = await Promise.all([tp.waitForEvent("popup"), tp.getByRole("button", { name: "인쇄 작품 인쇄" }).click()]);
  await pop.locator("img").waitFor();
  expect(await pop.locator("img").evaluate(async (i: HTMLImageElement) => { await i.decode(); return i.naturalWidth; }), "원본 해상도로 인쇄").toBe(1200);
  await pop.emulateMedia({ media: "print" });
  const pdf = (await pop.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect((pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length, "A4 한 장").toBe(1);
});

test("A12b 교사: 작품집 인쇄에 반 작품이 모두 들어간다(10점)", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const s = await mkStudentCtx(browser);
  const page = await s.newPage();
  await joinUi(page, t.cls.code, "작품집");
  const cols = ["#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231", "#911eb4", "#46f0f0", "#f032e6", "#9a6324", "#808000"];
  for (let i = 0; i < 10; i++) {
    const j = await (await joinApi(s.request, t.cls.code, `아이${i}`)).json();
    expect((await submit(page, j.token, cols[i], `book${i}x`)).status).toBe(200);
  }
  await t.ctx.addInitScript(() => { window.print = () => {}; });
  const tp = await t.ctx.newPage();
  await tp.goto(`/teacher?gallery=${t.cls.id}`);
  await expect(tp.locator("section img")).toHaveCount(10);
  const [pop] = await Promise.all([tp.waitForEvent("popup"), tp.getByRole("button", { name: /작품집 인쇄/ }).click()]);
  await pop.locator("img").first().waitFor();
  await pop.setViewportSize({ width: 827, height: 1170 });
  const count = () => pop.evaluate((cols) => {
    const hit = new Set<string>();
    for (const i of document.querySelectorAll("img")) {
      const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight;
      const g = c.getContext("2d")!; g.drawImage(i, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      for (let k = 0; k < d.length; k += 4 * 501) for (const col of cols) {
        const [r, gg, b] = [1, 3, 5].map((o) => parseInt(col.slice(o, o + 2), 16));
        if (Math.abs(d[k] - r) + Math.abs(d[k + 1] - gg) + Math.abs(d[k + 2] - b) < 30) hit.add(col);
      }
    }
    return hit.size;
  }, cols);
  let found = 0;
  for (let k = 0; k < 40 && found < 10; k++) { await pop.waitForTimeout(500); found = await count().catch(() => 0); }
  await pop.screenshot({ path: `${SHOT}/a12-book.png`, fullPage: true });
  log("A12b", { works: 10, printed: found });
  expect(found, "10점 모두 인쇄").toBe(10);
});

test("A14 도안 배포 → 학생 화면에 안내 → 그 도안으로 색칠", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const tp = await t.ctx.newPage();
  await tp.goto("/teacher");
  await tp.getByRole("button", { name: /도안 배포/ }).click();
  await tp.getByPlaceholder(/한 줄 안내/).fill("오늘은 이거!");
  const card = tp.getByRole("dialog").locator("button:has(img)").first();
  await card.waitFor({ timeout: 30_000 });
  await tp.screenshot({ path: `${SHOT}/a14-assign.png` });
  await card.click();
  await expect(tp.getByText(/지금 배포 중/)).toBeVisible();
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "도안");
  await expect(page.getByText("선생님이 내주신 도안")).toBeVisible();
  await expect(page.getByText(/오늘은 이거!/)).toBeVisible();
  await page.screenshot({ path: `${SHOT}/a14-student.png` });
  await page.getByRole("button", { name: "시작하기" }).click();
  await page.waitForURL(/template=/);
  await expect(page.getByRole("tab", { name: "색칠하기" })).toHaveAttribute("aria-selected", "true");
  await tp.getByRole("button", { name: "배포 해제" }).click();
  await expect(tp.getByText(/아직 배포한 도안이 없어요/)).toBeVisible();
});

test("A15 교사가 대시보드에서 코드 재입력 없이 우리 반으로 바로 그린다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const tp = await t.ctx.newPage();
  await tp.goto("/teacher");
  await tp.getByText("입장 코드").waitFor();
  await tp.screenshot({ path: `${SHOT}/a15-dashboard.png`, fullPage: true });
  const labels = (await tp.locator("main button, main a").allInnerTexts()).map((s) => s.trim()).filter(Boolean);
  log("A15", labels);
  expect(labels.some((l) => /그리기|그리러/.test(l)), "학급 카드에 그리기로 가는 단추").toBe(true);
});

test("A16 탈퇴: 틀린 비번 거절 · 계정·학급·학생·작품·저장 파일·전시용 사본까지 남지 않는다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "탈퇴반아이");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  const id = (await submit(page, tok, "#d33", "quitqq")).body.id as string;
  const a = (await artsOf(t))[0];
  // 이름 가린 전시용 사본까지 건다
  const cover = await page.evaluate(async () => { const c = document.createElement("canvas"); c.width = c.height = 40; c.getContext("2d")!.fillRect(0, 0, 40, 40); const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/png")); return Array.from(new Uint8Array(await b.arrayBuffer())); });
  expect((await t.ctx.request.put(`/api/artworks/${id}/showcase-image`, { data: Buffer.from(cover) })).ok()).toBe(true);
  expect((await t.ctx.request.patch(`/api/artworks/${id}/showcase`, { data: { on: true, checked: true } })).ok()).toBe(true);
  const keep = await hangCopy(browser); // 다른 선생님이 전시 중인 사본
  const other = await mkStudentCtx(browser);
  await other.request.post("/api/teacher/login", { data: { email: t.email, password: "pass12345!" } }); // 다른 기기 로그인
  const tp = await t.ctx.newPage();
  await tp.goto("/teacher");
  await tp.getByRole("button", { name: "회원 탈퇴" }).click();
  await tp.getByPlaceholder("비밀번호").fill("wrongpass");
  await tp.getByRole("button", { name: "영구 탈퇴" }).click();
  await expect(tp.getByText("비밀번호가 맞지 않아요")).toBeVisible();
  await tp.screenshot({ path: `${SHOT}/a16-quit.png` });
  await tp.getByPlaceholder("비밀번호").fill("pass12345!");
  await tp.getByRole("button", { name: "영구 탈퇴" }).click();
  await expect(tp.getByText("선생님, 환영해요")).toBeVisible({ timeout: 20_000 });
  expect((await other.request.get("/api/classes")).status(), "다른 기기 세션도 끊김").toBe(401);
  expect(sql(`SELECT (SELECT count(*) FROM teachers WHERE email='${t.email}')||'/'||(SELECT count(*) FROM classes WHERE id='${t.cls.id}')||'/'||(SELECT count(*) FROM students WHERE class_id='${t.cls.id}')||'/'||(SELECT count(*) FROM artworks WHERE class_id='${t.cls.id}')`)).toBe("0/0/0/0");
  expect(r2has(a.image_path.replace(/\.\w+$/, "")), "원본·썸네일 삭제").toBe(0);
  const left = { copy: r2has(`showcase/${id}`), publicImg: (await page.request.get(`/api/showcase/${id}`)).status() };
  log("A16", left);
  expect(left.copy, "전시용 사본(R2 showcase/)도 삭제").toBe(0);
  await keep.stillThere();
});

test("A16b 교사 작품 삭제·만료 삭제: 전시용 사본도 저장소에서 지워진다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "사본");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const a = (await submit(page, tok, "#d33", "copyaa")).body.id, b = (await submit(page, tok, "#3a3", "copybb")).body.id;
  const near = (await submit(page, tok, "#33d", "copycc")).body.id; // 같은 반 · 계속 전시 중
  const keep = await hangCopy(browser);
  expect((await t.ctx.request.patch(`/api/artworks/${near}/showcase`, { data: { on: true, checked: true } })).ok()).toBe(true);
  for (const id of [a, b, near]) expect((await t.ctx.request.put(`/api/artworks/${id}/showcase-image`, { data: png })).ok()).toBe(true);
  expect((await t.ctx.request.delete(`/api/artworks/${a}`)).ok()).toBe(true);
  sql(`UPDATE artworks SET created_at=${Date.now() - 181 * 86400e3} WHERE id='${b}'`);
  await t.ctx.request.get("/__scheduled");
  await expect.poll(async () => (await artsOf(t)).length, { timeout: 20_000 }).toBe(1);
  const left = { afterDelete: r2has(`showcase/${a}`), afterPurge: r2has(`showcase/${b}`) };
  log("A16b", left);
  expect(left).toEqual({ afterDelete: 0, afterPurge: 0 });
  expect(r2has(`showcase/${near}`), "같은 반에서 전시 중인 다른 작품의 사본은 남는다").toBe(1);
  expect((await page.request.get(`/api/showcase/${near}`)).status()).toBe(200);
  await keep.stillThere();
});

test("A17b 처리방침이 실제와 맞고, 바뀐다는 공지가 첫 화면·교사 화면에 2주만 보인다 · IP 해시는 7일 안에 지워진다", async ({ browser }) => {
  const c = await mkStudentCtx(browser);
  const p = await c.newPage();
  await p.clock.setFixedTime(new Date("2026-12-28T10:00:00+09:00"));
  for (const u of ["/", "/teacher"]) { await p.goto(u); await expect(p.getByTestId("privacy-notice")).toBeVisible(); }
  await p.getByRole("link", { name: "바뀐 내용 보기" }).click();
  await expect(p.locator("#changes")).toContainText("시행 2027년 1월 2일");
  const t = (await p.locator("main").innerText()).replace(/\s+/g, " ");
  for (const w of ["교사가 고른 시·도", "그리는 과정도 공개", "기기 성능 기록", "마지막으로 저장(제출)한 날부터 180일", "가린 사본도 함께 삭제"]) expect(t).toContain(w);
  expect(t).not.toContain("그림만 보이며");
  await p.clock.setFixedTime(new Date("2027-01-17T10:00:00+09:00"));
  await p.goto("/teacher"); await p.waitForTimeout(1500);
  await expect(p.getByTestId("privacy-notice")).toHaveCount(0);
  const day = Math.floor((Date.now() + 9 * 3600e3) / 86400e3), k = `t${Date.now()}`;
  sql(`INSERT INTO showcase_like_caps (day, iph, n) VALUES (${day - 7}, '${k}', 1), (${day}, '${k}', 1)`);
  await c.request.get("/__scheduled");
  await expect.poll(() => sql(`SELECT group_concat(day) FROM showcase_like_caps WHERE iph='${k}'`), { timeout: 20_000 }).toBe(String(day));
});

test("A17 개인정보: 동의 없이 가입 불가 · 처리방침 링크 · 보안 헤더 · 쿠키", async ({ browser }) => {
  const c = await mkStudentCtx(browser);
  const page = await c.newPage();
  await page.goto("/teacher");
  await page.getByRole("button", { name: /회원가입/ }).click();
  await page.getByPlaceholder("이메일 주소").fill(`ui${Date.now()}@test.local`);
  await page.getByPlaceholder(/비밀번호/).fill("pass12345!");
  await expect(page.getByRole("button", { name: "회원가입", exact: true })).toBeDisabled();
  await expect(page.getByRole("link", { name: "개인정보처리방침" })).toBeVisible();
  await page.screenshot({ path: `${SHOT}/a17-signup.png` });
  await page.getByRole("checkbox").check();
  const [res] = await Promise.all([page.waitForResponse(/signup/), page.getByRole("button", { name: "회원가입", exact: true }).click()]);
  const ck = (await res.allHeaders())["set-cookie"] ?? "";
  expect(ck).toMatch(/HttpOnly/); expect(ck).toMatch(/SameSite=Lax/);
  expect((await c.request.post("/api/teacher/signup", { data: { email: "x@y.zz", password: "pass12345!" } })).status()).toBe(400);
  for (const p of ["/", "/teacher", "/draw", "/api/teacher/me"]) {
    const h = (await c.request.get(p)).headers();
    expect(h["x-content-type-options"], p).toBe("nosniff");
    expect(h["x-frame-options"], p).toBeTruthy();
    expect(h["referrer-policy"], p).toBeTruthy();
  }
  for (const p of ["/privacy", "/terms"]) expect((await c.request.get(p)).status()).toBe(200);
  expect((await c.request.get("/pricing")).status(), "요금제 화면은 숨김").toBe(404);
});

test("A18 함께 그리기 종료 — 화면 어디에도 입구가 없고 서버는 410", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  expect((await page.request.get("/api/collab/abc")).status()).toBe(410);
  const seen: string[] = [];
  const scan = async (p: Page, tag: string) => { const n = await p.locator('button:has-text("함께 그리기"),a:has-text("함께 그리기"),button:has-text("모둠"),button:has-text("다 같이")').count(); if (n) seen.push(tag); };
  await page.goto("/"); await scan(page, "landing");
  await joinUi(page, t.cls.code, "협동"); await page.getByLabel("그림 캔버스").waitFor(); await scan(page, "draw");
  const tp = await t.ctx.newPage(); await tp.goto("/teacher"); await tp.getByText("입장 코드").waitFor(); await scan(tp, "teacher");
  expect(seen).toEqual([]);
});

test("A19 학급 없이 샌드아트·갤러리: 학급 안내", async ({ browser }) => {
  const page = await (await mkStudentCtx(browser)).newPage();
  await page.goto("/gallery");
  await expect(page.getByText("학급에 먼저 입장해 주세요")).toBeVisible();
  await page.goto("/sand");
  await page.getByTestId("sand-canvas").waitFor();
  await page.waitForTimeout(3000);
  const hint = await page.getByText(/학급/).count();
  log("A19", { sandClassHint: hint });
  await page.screenshot({ path: `${SHOT}/a19-sand-guest.png` });
  expect(hint, "샌드아트도 학급 코드로 들어오면 전시할 수 있다고 알려 준다").toBeGreaterThan(0);
});

test("A21 그리는 중 학급 연결(토큰)이 끊겨도 저장되고 그림이 안 사라진다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "끊김");
  await stroke(page, 3, 0.4);
  await page.evaluate(() => { const s = JSON.parse(sessionStorage.getItem("arton.student")!); s.token = "expired.token.x"; sessionStorage.setItem("arton.student", JSON.stringify(s)); });
  await sendToGallery(page, "끊겨도");
  expect((await artsOf(t)).length).toBe(1);
  expect(page.url()).toContain("/draw");
  expect((await (await t.ctx.request.get("/api/classes")).json())[0].student_count).toBe(1);
});

test("A22 다시 낸 그림: 교사 갤러리·전시 확인 창이 최신 그림을 보여 준다", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "다시냄");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  const id = (await submit(page, tok, "#ff0000", "resave")).body.id as string;
  const tp = await t.ctx.newPage();
  await tp.goto(`/teacher?gallery=${t.cls.id}`);
  const sel = "section img";
  await tp.waitForFunction((s) => (document.querySelector(s) as HTMLImageElement)?.naturalWidth > 0, sel);
  const c1 = await imgRgb(tp, sel);
  await page.waitForTimeout(2000);
  expect((await submit(page, tok, "#0000ff", "resave")).status).toBe(200);
  await tp.reload();
  await tp.waitForFunction((s) => (document.querySelector(s) as HTMLImageElement)?.naturalWidth > 0, sel);
  const c2 = await imgRgb(tp, sel);
  await tp.getByRole("button", { name: /작품 크게 보기/ }).click();
  await tp.waitForFunction(() => (document.querySelector('[role="dialog"] img') as HTMLImageElement)?.naturalWidth > 0);
  const c3 = await imgRgb(tp, '[role="dialog"] img');
  await tp.getByRole("button", { name: "닫기" }).click();
  // 전시 확인 창이 보여 주는 그림 vs 실제로 밖에 걸리는 그림
  await tp.locator(`[data-showcase-art="${id}"]`).click();
  await tp.waitForFunction(() => (document.querySelector("[data-cover-box] img") as HTMLImageElement)?.naturalWidth > 0);
  const c4 = await imgRgb(tp, "[data-cover-box] img");
  await tp.screenshot({ path: `${SHOT}/a22-dialog.png` });
  await tp.locator("[data-showcase-check]").check();
  await tp.locator("[data-showcase-confirm]").click();
  await expect(tp.locator(`[data-showcase-art="${id}"]`)).toHaveAttribute("data-showcase", "on");
  await page.goto("/");
  const pub = await page.evaluate(async (id) => { const b = await (await fetch(`/api/showcase/${id}`)).blob(); const m = await createImageBitmap(b); const c = document.createElement("canvas"); c.width = c.height = 10; const g = c.getContext("2d")!; g.drawImage(m, 0, 0, 10, 10); return Array.from(g.getImageData(5, 8, 1, 1).data.slice(0, 3)); }, id);
  log("A22", { first: c1, listAfterResave: c2, bigAfterResave: c3, confirmDialog: c4, published: pub });
  expect(c2[2], "목록 = 파란 새 그림").toBeGreaterThan(200);
  expect(c4[2], "확인 창 = 실제로 걸리는 그림").toBeGreaterThan(200);
});

test("A23 폰 세로: 학급 학생이 갤러리로 가고, 기기 저장도 할 수 있다(그리기·샌드)", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const c = await mkStudentCtx(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await c.newPage();
  await joinUi(page, t.cls.code, "폰아이");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  await submit(page, tok, "#d33", "phone1", { title: "폰 그림" });
  await page.getByLabel("그림 캔버스").waitFor();
  const draw = { gallery: await page.locator('a[href="/gallery"]:visible').count(), saveDirect: await page.getByRole("button", { name: "내 컴퓨터에 저장" }).isVisible() };
  await page.getByRole("button", { name: "더보기" }).click();
  await page.screenshot({ path: `${SHOT}/a23-phone-draw-more.png` });
  const drawMore = { gallery: await page.locator('a[href="/gallery"]:visible').count(), save: await page.getByRole("button", { name: "내 컴퓨터에 저장" }).isVisible() };
  await page.goto("/sand");
  await page.getByTestId("sand-canvas").waitFor();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOT}/a23-phone-sand.png` });
  const more = page.getByRole("button", { name: "더보기" });
  if (await more.isVisible().catch(() => false)) await more.click();
  await page.screenshot({ path: `${SHOT}/a23-phone-sand-more.png` });
  const sand = { gallery: await page.locator('a[href="/gallery"]:visible').count(), save: await page.getByRole("button", { name: "내 기기에 저장" }).isVisible() };
  await page.goto("/gallery");
  await expect(page.getByAltText("폰아이 작품")).toHaveCount(1);
  const ov = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  await page.screenshot({ path: `${SHOT}/a23-phone-gallery.png` });
  await page.getByRole("button", { name: /크게 보기/ }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOT}/a23-phone-big.png` });
  log("A23", { draw, drawMore, sand, ov });
  expect(ov[0]).toBeLessThanOrEqual(ov[1]);
  expect(drawMore.gallery + draw.gallery, "폰 그리기 화면에서 우리 반 갤러리로 가는 길").toBeGreaterThan(0);
  expect(drawMore.save, "폰 그리기: 내 기기에 저장").toBe(true);
  expect(sand.gallery, "폰 샌드: 갤러리로 가는 길").toBeGreaterThan(0);
  expect(sand.save, "폰 샌드: 내 기기에 저장").toBe(true);
});

test("A24 폰 세로: 교사 대시보드·갤러리가 넘치지 않는다", async ({ browser }) => {
  const t = await mkTeacher(browser, "3학년 2반");
  const s = await (await mkStudentCtx(browser)).newPage();
  await joinUi(s, t.cls.code, "폰교사용");
  const tok = await s.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  await submit(s, tok, "#3a3", "tphone", { title: "아주아주 긴 제목을 붙인 그림 열두글자 넘게" });
  const tp = await t.ctx.newPage();
  await tp.setViewportSize({ width: 390, height: 844 });
  await tp.goto("/teacher");
  await tp.getByText("입장 코드").waitFor();
  await tp.screenshot({ path: `${SHOT}/a24-phone-dash.png`, fullPage: true });
  const o1 = await tp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await tp.getByRole("button", { name: /큰 화면으로/ }).click();
  await tp.waitForTimeout(600);
  await tp.screenshot({ path: `${SHOT}/a24-phone-bigcode.png` });
  const o3 = await tp.getByRole("dialog").evaluate((e) => { const b = e.firstElementChild!.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), innerWidth]; });
  await tp.getByRole("button", { name: "닫기" }).click();
  await tp.goto(`/teacher?gallery=${t.cls.id}`);
  await tp.getByAltText("폰교사용 작품").waitFor();
  await tp.waitForTimeout(800);
  const o2 = await tp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await tp.screenshot({ path: `${SHOT}/a24-phone-gallery.png`, fullPage: true });
  log("A24", { dash: o1, gallery: o2, bigCode: o3 });
  expect(o1).toBeLessThanOrEqual(1); expect(o2).toBeLessThanOrEqual(1);
  expect(o3[1]).toBeLessThanOrEqual(o3[2]);
});

test("A26 반에서 들어가도 «내 사진·그림»으로 시작할 수 있다(그리기·색칠)", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "사진아이");
  await expect(page.getByRole("button", { name: "내 사진·그림으로 그리기" })).toBeVisible();
  await page.screenshot({ path: `${SHOT}/a26-class-header.png` });
  await page.goto("/coloring");
  await expect(page.getByRole("button", { name: /내 사진·그림으로/ }).first()).toBeVisible();
});

/* ───────── 2차(B) ───────── */
for (const wait of [1000, 3500, 9000]) {
  test(`B1 이어 그리기 배너 — 저장 뒤 ${wait}ms 에 새로고침`, async ({ browser }) => {
    const t = await mkTeacher(browser);
    const page = await (await mkStudentCtx(browser)).newPage();
    await joinUi(page, t.cls.code, "이어그림");
    await stroke(page, 3, 0.3);
    await sendToGallery(page, "이어");
    await page.waitForTimeout(wait);
    await page.reload();
    const btn = page.getByRole("button", { name: "이어 그리기", exact: true });
    const ok = await btn.waitFor({ timeout: 45_000 }).then(() => true, () => false);
    await page.screenshot({ path: `${SHOT}/b1-${wait}.png` });
    log("B1", { wait, banner: ok, url: page.url() });
    expect(ok).toBe(true);
    await btn.click();
    await page.waitForTimeout(3000);
    await stroke(page, 5, 0.6);
    await sendToGallery(page, null);
    const a = await artsOf(t);
    log("B1", { wait, count: a.length, title: a[0]?.title });
    expect(a.length).toBe(1);
  });
}

test("B3 샌드: 새 그림 = 2점 · 모두 쓸기 뒤 새로 그리면?", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "모래", "/sand");
  await expect(page.getByText("모래판을 깔고 있어요")).toHaveCount(0);
  const b = (await page.getByTestId("sand-canvas").boundingBox())!;
  const line = async (y: number) => {
    await page.getByTestId("sand-tool-pour").click({ force: true });
    await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * y); await page.mouse.down();
    for (let i = 0; i < 12; i++) await page.mouse.move(b.x + b.width * (0.3 + i * 0.03), b.y + b.height * y);
    await page.mouse.up(); await page.waitForTimeout(600);
  };
  const send = async (title: string) => {
    await page.getByRole("button", { name: "우리 반 갤러리에 보내기" }).click();
    await page.getByLabel("그림 제목", { exact: true }).fill(title);
    await page.getByRole("button", { name: "이 제목으로 저장" }).click();
    await expect(page.getByText(/전시했어요/).first()).toBeVisible({ timeout: 40_000 });
    await page.waitForTimeout(4500);
  };
  await line(0.3); await send("모래1");
  await page.getByRole("button", { name: "새 그림", exact: true }).click();
  await page.waitForTimeout(800);
  await line(0.5); await send("모래2");
  const n1 = (await artsOf(t)).length;
  await page.getByTestId("sand-sweep").click();
  await page.waitForTimeout(800);
  await line(0.7); await send("모래3");
  const arts = await artsOf(t);
  log("B3", { afterNew: n1, afterSweep: arts.length, titles: arts.map((a) => a.title) });
  expect(n1).toBe(2);
  expect(arts.length).toBe(3);
});

test("B4 샌드: 빛 밝기·빛 색이 화면·무비·낸 그림에 그대로", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "빛", "/sand");
  await expect(page.getByText("모래판을 깔고 있어요")).toHaveCount(0);
  const px = (sel: string) => page.evaluate((sel) => { const c = document.querySelector(sel) as HTMLCanvasElement; return Array.from(c.getContext("2d")!.getImageData(c.width >> 1, c.height >> 1, 1, 1).data.slice(0, 3)); }, sel);
  const C = '[data-testid="sand-canvas"]';
  const b100 = await px(C);
  const wide = await page.getByTestId("sand-bright").isVisible();
  const num = page.getByTestId(wide ? "sand-bright-num" : "sand-bright-num-m");
  await num.fill("40"); await num.press("Enter"); await page.waitForTimeout(500);
  const b40 = await px(C);
  await page.getByTestId("sand-light-pink").click({ force: true });
  await page.waitForTimeout(500);
  const pink = await px(C);
  const b = (await page.getByTestId("sand-canvas").boundingBox())!;
  await page.getByTestId("sand-tool-pour").click({ force: true });
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.2); await page.mouse.down();
  for (let i = 0; i < 12; i++) await page.mouse.move(b.x + b.width * (0.2 + i * 0.03), b.y + b.height * 0.2);
  await page.mouse.up(); await page.waitForTimeout(700);
  const cur = await px(C);
  await page.screenshot({ path: `${SHOT}/b4-pink40.png` });
  await page.getByTestId("sand-movie-btn").click({ force: true });
  await expect(page.getByTestId("sand-movie-progress")).toHaveAttribute("data-progress", "1.000", { timeout: 60_000 });
  const mov = await px('[data-testid="sand-movie-canvas"]');
  await page.screenshot({ path: `${SHOT}/b4-movie.png` });
  await page.getByRole("button", { name: "닫기" }).click({ force: true });
  await page.getByRole("button", { name: "우리 반 갤러리에 보내기" }).click();
  await page.getByRole("button", { name: "그냥 저장" }).click();
  await expect(page.getByText(/전시했어요/).first()).toBeVisible({ timeout: 40_000 });
  const a = (await artsOf(t))[0];
  const tp = await t.ctx.newPage();
  await tp.goto("/teacher/");
  const sent = await tp.evaluate(async (p) => {
    const s = await (await fetch(`/api/artwork/sign?path=${encodeURIComponent(p)}`)).json().catch(() => null);
    if (!s?.url) return s;
    const im = await createImageBitmap(await (await fetch(s.url)).blob());
    const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d")!; g.drawImage(im, 0, 0);
    return Array.from(g.getImageData(im.width >> 1, im.height >> 1, 1, 1).data.slice(0, 3));
  }, a.image_path);
  log("B4", { b100, b40, pink, cur, mov, sent });
  const L = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  expect(L(b40)).toBeLessThan(L(b100) - 40);
  for (let i = 0; i < 3; i++) expect(Math.abs(mov[i] - cur[i])).toBeLessThanOrEqual(6);
});

test("B5 샌드: 얇은 선이 안 떨린다(굵기 3)", async ({ page }) => {
  await page.goto("/sand");
  await expect(page.getByText("모래판을 깔고 있어요")).toHaveCount(0);
  const b = (await page.getByTestId("sand-canvas").boundingBox())!;
  const num = page.getByTestId("sand-size-num");
  const out: Record<string, unknown> = {};
  for (const [tool, y] of [["pour", 0.3], ["finger", 0.6]] as const) {
    if (tool === "finger") { await page.getByTestId("sand-fill").click({ force: true }); await page.waitForTimeout(600); }
    await page.getByTestId(`sand-tool-${tool}`).click({ force: true });
    await num.fill("3"); await num.press("Enter");
    await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * y); await page.mouse.down();
    for (let i = 0; i <= 60; i++) { await page.mouse.move(b.x + b.width * (0.2 + i * 0.01), b.y + b.height * y); }
    await page.mouse.up(); await page.waitForTimeout(900);
    out[tool] = await page.evaluate(({ y }) => {
      const c = document.querySelector('[data-testid="sand-canvas"]') as HTMLCanvasElement; const g = c.getContext("2d")!;
      const H = Math.round(c.height * 0.12), y0 = Math.round(c.height * y - H / 2), x0 = Math.round(c.width * 0.25), W = Math.round(c.width * 0.5);
      const d = g.getImageData(x0, y0, W, H).data; const cen: number[] = [], wid: number[] = [];
      for (let x = 0; x < W; x += 3) {
        const l: number[] = []; for (let r = 0; r < H; r++) { const i = (r * W + x) * 4; l.push(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]); }
        const bg = (l[0] + l[H - 1]) / 2; let s = 0, m = 0, n = 0; l.forEach((v, r) => { const w = Math.abs(v - bg); if (w > 25) { s += w; m += w * r; n++; } });
        if (s) { cen.push(m / s); wid.push(n); }
      }
      const sd = (a: number[]) => { const m = a.reduce((p, q) => p + q, 0) / a.length; return Math.sqrt(a.reduce((p, q) => p + (q - m) ** 2, 0) / a.length); };
      return { canvas: [c.width, c.height], cols: cen.length, total: Math.ceil(W / 3), centerSd: +sd(cen).toFixed(2), widthMean: +(wid.reduce((p, q) => p + q, 0) / wid.length).toFixed(1), widthSd: +sd(wid).toFixed(2) };
    }, { y });
    await page.screenshot({ path: `${SHOT}/b5-thin-${tool}.png` });
  }
  log("B5", out);
});

test("B6 샌드: 오래 그려도 느려지지 않는다(초반 대 후반, 획 150개)", async ({ page }) => {
  await page.goto("/sand");
  await expect(page.getByText("모래판을 깔고 있어요")).toHaveCount(0);
  const r = await page.evaluate(async () => {
    const el = document.querySelector('[data-testid="sand-canvas"]') as HTMLCanvasElement; const R = el.getBoundingClientRect();
    const fire = (t: string, x: number, y: number) => el.dispatchEvent(new PointerEvent(t, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: R.left + x, clientY: R.top + y, buttons: t === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
    const raf = () => new Promise<number>((r) => requestAnimationFrame(r));
    const per: number[] = []; const tools = ["pour", "finger", "palm"];
    for (let s = 0; s < 150; s++) {
      (document.querySelector(`[data-testid="sand-tool-${tools[s % 3]}"]`) as HTMLElement).click();
      const y = R.height * (0.15 + (s % 15) * 0.05); fire("pointerdown", R.width * 0.15, y); const fr: number[] = [];
      let l = await raf();
      for (let i = 0; i < 25; i++) { fire("pointermove", R.width * (0.15 + i * 0.028), y + Math.sin(i / 3) * 20); const n = await raf(); fr.push(n - l); l = n; }
      fire("pointerup", R.width * 0.85, y); fr.sort((a, b) => a - b); per.push(fr[12]);
    }
    const med = (a: number[]) => +[...a].sort((p, q) => p - q)[a.length >> 1].toFixed(1);
    return { first30: med(per.slice(0, 30)), mid30: med(per.slice(60, 90)), last30: med(per.slice(-30)), heapMB: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6) };
  });
  log("B6", r);
  await page.screenshot({ path: `${SHOT}/b6-long.png` });
  expect(r.last30).toBeLessThan(r.first30 * 1.6 + 5);
});

test("B7 샌드: 손가락 얇은 선 굵기별 끊김", async ({ page }) => {
  await page.goto("/sand");
  await expect(page.getByText("모래판을 깔고 있어요")).toHaveCount(0);
  const b = (await page.getByTestId("sand-canvas").boundingBox())!;
  const num = page.getByTestId("sand-size-num"); const out: unknown[] = [];
  await page.getByTestId("sand-fill").click({ force: true }); await page.waitForTimeout(600);
  await page.getByTestId("sand-tool-finger").click({ force: true });
  for (const [k, size] of [3, 4, 5, 6, 8, 12, 22].entries()) {
    const y = 0.12 + k * 0.12;
    await num.fill(String(size)); await num.press("Enter");
    await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * y); await page.mouse.down();
    for (let i = 0; i <= 60; i++) await page.mouse.move(b.x + b.width * (0.2 + i * 0.01), b.y + b.height * y);
    await page.mouse.up(); await page.waitForTimeout(700);
    out.push(await page.evaluate(({ y, size }) => {
      const c = document.querySelector('[data-testid="sand-canvas"]') as HTMLCanvasElement; const g = c.getContext("2d")!;
      const H = Math.round(c.height * 0.08), y0 = Math.round(c.height * y - H / 2), x0 = Math.round(c.width * 0.25), W = Math.round(c.width * 0.5);
      const d = g.getImageData(x0, y0, W, H).data; let lit = 0; let peak = 0;
      for (let x = 0; x < W; x++) { let m = 0; for (let r = 0; r < H; r++) { const i = (r * W + x) * 4; m = Math.max(m, 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]); } if (m > 90) lit++; peak += m; }
      return { size, litPct: Math.round((lit / W) * 100), meanPeak: Math.round(peak / W) };
    }, { y, size }));
  }
  log("B7", out);
  for (const o of out as { size: number; litPct: number }[]) expect(o.litPct, `굵기 ${o.size} 이어짐`).toBeGreaterThanOrEqual(97);
  await page.screenshot({ path: `${SHOT}/b7-finger-sizes.png` });
});

test("B8 화면 모습: 반 학생 헤더(데스크톱·1366·폰) · 교사 대시보드 · 도안 인쇄 단추", async ({ browser }) => {
  const t = await mkTeacher(browser, "3학년 2반");
  for (const [w, h] of [[1920, 1080], [1366, 768], [390, 844]] as const) {
    const c = await mkStudentCtx(browser, { viewport: { width: w, height: h } }); const p = await c.newPage();
    await joinUi(p, t.cls.code, "모습"); await p.waitForTimeout(2500);
    const rows = await p.evaluate(() => { const hd = document.querySelector("header")!; const bs = [...hd.querySelectorAll("a,button")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0); const mid = bs.map((r) => Math.round(r.top + r.height / 2)); return { n: bs.length, midMin: Math.min(...mid), midMax: Math.max(...mid), over: document.documentElement.scrollWidth - innerWidth, tall: bs.filter((r) => r.height > 72).length }; });
    log("B8", { w, ...rows });
    await p.screenshot({ path: `${SHOT}/b8-header-${w}.png` });
    await p.goto("/gallery/"); await p.waitForTimeout(1500); await p.screenshot({ path: `${SHOT}/b8-gallery-${w}.png` });
    await c.close();
  }
  for (const [w, h] of [[1920, 1080], [1366, 768]] as const) { const p = await t.ctx.newPage(); await p.setViewportSize({ width: w, height: h }); await p.goto("/teacher/"); await p.waitForTimeout(2000); await p.screenshot({ path: `${SHOT}/b8-teacher-${w}.png` }); await p.close(); }
  const p = await t.ctx.newPage(); await p.goto("/teacher/"); await p.getByRole("link", { name: "색칠 도안" }).or(p.getByText("색칠 도안")).first().click(); await p.waitForTimeout(3500);
  log("B8", { url: p.url(), print: await p.getByRole("button", { name: /인쇄/ }).count() });
  await p.screenshot({ path: `${SHOT}/b8-coloring-teacher.png` });
});

/* ───────── 3차(C) — 고친 것 확인 ───────── */
const clearAll = async (page: Page) => {
  await page.getByRole("button", { name: "전체 지우기" }).click();
  await page.getByRole("button", { name: "정말 지울래요" }).click();
};
test("C2a 그리기: 지웠다가 되돌린 그림은 같은 작품 · 지우고 새로 그린 그림은 따로 · 새로고침 뒤에도", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "지움이");
  await stroke(page, 3, 0.3);
  await sendToGallery(page, "첫 그림");
  await page.waitForTimeout(4000);
  const first = (await artsOf(t))[0];
  // 지우기 → 되돌리기 → 저장 = 같은 작품
  await clearAll(page);
  await page.getByRole("button", { name: "되돌리기" }).click();
  await page.waitForTimeout(300);
  await sendToGallery(page, null);
  await page.waitForTimeout(4000);
  expect((await artsOf(t)).map((a) => a.id), "되돌린 그림 = 같은 작품").toEqual([first.id]);
  // 지우고 새로 그린 뒤 «보내기 전에» 새로고침 → 이어 그리기 → 저장 = 앞 작품은 그대로
  await clearAll(page);
  await stroke(page, 7, 0.7);
  await page.waitForTimeout(12_000);
  await page.reload();
  await page.getByRole("button", { name: "이어 그리기", exact: true }).click({ timeout: 60_000 });
  await page.waitForTimeout(2500);
  await stroke(page, 5, 0.5);
  await sendToGallery(page, "둘째 그림");
  await page.waitForTimeout(9000);
  let arts = await artsOf(t);
  expect(arts.map((a) => a.title).sort(), "앞 작품이 안 덮인다").toEqual(["둘째 그림", "첫 그림"].sort());
  expect(arts.find((a) => a.id === first.id)!.title).toBe("첫 그림");
  // 둘째 그림을 새로고침 뒤 이어 그려 저장 = 여전히 2점
  await page.reload();
  await page.getByRole("button", { name: "이어 그리기", exact: true }).click({ timeout: 60_000 });
  await page.waitForTimeout(2500);
  await stroke(page, 9, 0.4);
  await sendToGallery(page, null);
  arts = await artsOf(t);
  log("C2a", arts.map((a) => a.title));
  expect(arts.length).toBe(2);
});

test("C2b 샌드: 쓸었다 되돌리면 같은 작품 · 모래를 새로 쏟고 그리면 따로", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "모래둘", "/sand");
  await expect(page.getByText("모래판을 깔고 있어요")).toHaveCount(0);
  const b = (await page.getByTestId("sand-canvas").boundingBox())!;
  const line = async (y: number) => {
    await page.getByTestId("sand-tool-finger").click({ force: true });
    await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * y); await page.mouse.down();
    for (let i = 0; i < 12; i++) await page.mouse.move(b.x + b.width * (0.3 + i * 0.03), b.y + b.height * y);
    await page.mouse.up(); await page.waitForTimeout(500);
  };
  const send = async (title: string) => {
    await page.getByRole("button", { name: "우리 반 갤러리에 보내기" }).click();
    await page.getByLabel("그림 제목", { exact: true }).fill(title);
    await page.getByRole("button", { name: "이 제목으로 저장" }).click();
    await expect(page.getByText(/전시했어요/).first()).toBeVisible({ timeout: 40_000 });
    await page.waitForTimeout(4500);
  };
  await page.getByTestId("sand-fill").click(); await line(0.3); await send("모래1");
  await page.getByTestId("sand-sweep").click(); await page.waitForTimeout(400);
  await page.getByTestId("sand-undo").click(); await page.waitForTimeout(400);
  await line(0.4); await send("모래1");
  const same = (await artsOf(t)).length;
  await page.getByTestId("sand-fill").click(); await line(0.6); await send("모래2");
  const arts = await artsOf(t);
  log("C2b", { afterSweepUndo: same, afterRefill: arts.length });
  expect(same, "쓸었다 되돌린 판 = 같은 작품").toBe(1);
  expect(arts.length, "새로 쏟아 그린 판 = 새 작품").toBe(2);
});

test("C3 확인한 판이 아니면 가린 사본도 안 붙는다(그 사이 다시 낸 그림)", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "판번호");
  const tok = await page.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  const id = (await submit(page, tok, "#ff0000", "verver")).body.id as string;
  const old = (await artsOf(t))[0].created_at;
  await page.waitForTimeout(2000);
  await submit(page, tok, "#0000ff", "verver");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const st = (await t.ctx.request.put(`/api/artworks/${id}/showcase-image?ver=${old}`, { data: png })).status();
  const path = sql(`SELECT ifnull(showcase_path,'-') FROM artworks WHERE id='${id}'`);
  log("C3", { st, path });
  expect(st).toBe(409);
  expect(path, "옛 그림을 가린 사본이 새 그림에 안 붙는다").toBe("-");
  const now = (await artsOf(t))[0].created_at;
  const up = (v: number) => t.ctx.request.put(`/api/artworks/${id}/showcase-image?ver=${v}`, { data: png }).then((r) => r.status());
  expect(await up(now)).toBe(200);
  // 겹친 올리기: 붙은 하나의 파일은 반드시 남고, 나머지 파일은 안 남는다(이름이 하나일 땐 진 요청이 전시 중인 사본을 지웠다)
  const many = await Promise.all(Array.from({ length: 8 }, () => up(now)));
  log("C3 겹침", many);
  expect(many.filter((x) => x !== 200 && x !== 409)).toEqual([]);
  expect(many).toContain(200);
  const kept = sql(`SELECT showcase_path FROM artworks WHERE id='${id}'`);
  await expect.poll(() => r2has(`showcase/${id}`)).toBe(1);
  expect(r2has(kept)).toBe(1);
});

test("C5 교사 «우리 반에 그리기»: 코드 없이 그리고 저장하면 우리 반 갤러리에 · 학생 수는 안 늘고 · 뒤로 = 대시보드", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const tp = await t.ctx.newPage();
  await tp.goto("/teacher");
  await tp.getByRole("button", { name: /우리 반에 그리기/ }).click({ timeout: 10_000 });
  await tp.waitForURL(/\/draw/);
  await tp.getByLabel("그림 캔버스").waitFor();
  await stroke(tp, 5, 0.4);
  await sendToGallery(tp, "선생님 본보기");
  const arts = await artsOf(t);
  expect(arts.map((a) => [a.nickname, a.title])).toEqual([["선생님", "선생님 본보기"]]);
  expect((await (await t.ctx.request.get("/api/classes")).json())[0].student_count, "선생님은 학생 수에 안 센다").toBe(0);
  expect(await tp.evaluate(() => [localStorage.getItem("arton.lastCode.v1"), localStorage.getItem("arton.lastNick.v1")]), "이 기기에 «선생님» 별명을 남기지 않는다").toEqual([null, null]);
  await tp.getByRole("link", { name: "나가기" }).click();
  await tp.waitForURL(/\/teacher/);
  await expect(tp.getByText("입장 코드")).toBeVisible();
});

test("C7 폰 360·390: 교사 갤러리·큰 코드 창이 화면 안", async ({ browser }) => {
  const t = await mkTeacher(browser, "우리 학교 3학년 2반 미술 동아리");
  const tp = await t.ctx.newPage();
  for (const w of [360, 390]) {
    await tp.setViewportSize({ width: w, height: 740 });
    await tp.goto("/teacher");
    await tp.getByText("입장 코드").waitFor();
    await tp.getByRole("button", { name: /큰 화면으로/ }).click();
    await tp.waitForTimeout(500);
    const r = await tp.getByRole("dialog").evaluate((e) => {
      const q = (el: Element) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), Math.round(b.top), Math.round(b.bottom)]; };
      const code = [...e.querySelectorAll("div")].find((d) => /^[A-Z0-9]{6}$/.test(d.textContent ?? ""))!;
      const range = document.createRange(); range.selectNodeContents(code); const tr = range.getBoundingClientRect();
      return { card: q(e.firstElementChild!), codeText: [Math.round(tr.left), Math.round(tr.right), Math.round(tr.height)], vw: innerWidth, vh: innerHeight };
    });
    await tp.screenshot({ path: `${SHOT}/c7-code-${w}.png` });
    await tp.goto(`/teacher?gallery=${t.cls.id}`);
    await tp.getByRole("button", { name: "뒤로" }).waitFor();
    await tp.waitForTimeout(500);
    const over = await tp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await tp.screenshot({ path: `${SHOT}/c7-gallery-${w}.png` });
    log("C7", { w, over, ...r });
    expect(over).toBeLessThanOrEqual(0);
    expect(r.card[0]).toBeGreaterThanOrEqual(0); expect(r.card[1]).toBeLessThanOrEqual(w);
    expect(r.card[2]).toBeGreaterThanOrEqual(0); expect(r.card[3]).toBeLessThanOrEqual(740);
    expect(r.codeText[0]).toBeGreaterThanOrEqual(r.card[0]); expect(r.codeText[1]).toBeLessThanOrEqual(r.card[1]);
  }
});

test("C8 교사 화면 폭: 1366·1920 에서 화면을 넓게 쓴다", async ({ browser }) => {
  const t = await mkTeacher(browser, "넓게반");
  const s = await (await mkStudentCtx(browser)).newPage();
  await joinUi(s, t.cls.code, "폭");
  const tok = await s.evaluate(() => JSON.parse(sessionStorage.getItem("arton.student")!).token as string);
  for (const c of ["#d33", "#3a3", "#33d", "#dd3"]) await submit(s, tok, c, `w${c}`);
  await t.ctx.request.post("/api/classes", { data: { name: "둘째 반" } });
  const tp = await t.ctx.newPage();
  const out: unknown[] = [];
  for (const [w, h] of [[1366, 768], [1920, 1080]] as const) {
    await tp.setViewportSize({ width: w, height: h });
    await tp.goto("/teacher"); await tp.getByText("입장 코드").first().waitFor();
    const dash = await tp.evaluate(() => { const e = document.querySelector("main h1")!.parentElement!.getBoundingClientRect(); return Math.round((e.width / innerWidth) * 100); });
    await tp.screenshot({ path: `${SHOT}/c8-dash-${w}.png` });
    await tp.goto(`/teacher?gallery=${t.cls.id}`); await tp.locator("section img").first().waitFor(); await tp.waitForTimeout(600);
    const gal = await tp.evaluate(() => { const e = document.querySelector("main section .grid")!.getBoundingClientRect(); const card = document.querySelector("main section .grid > div")!.getBoundingClientRect(); return [Math.round((e.width / innerWidth) * 100), Math.round(card.width)]; });
    await tp.screenshot({ path: `${SHOT}/c8-gallery-${w}.png` });
    out.push({ w, dash, gal });
  }
  log("C8", out);
  for (const o of out as { dash: number; gal: number[] }[]) { expect(o.dash).toBeGreaterThanOrEqual(80); expect(o.gal[0]).toBeGreaterThanOrEqual(80); }
});

test("C9 반 학생 헤더: 어느 폭에서도 아이콘이 안 찌그러진다", async ({ browser }) => {
  const t = await mkTeacher(browser, "3학년 2반");
  const out: unknown[] = []; let worst = 99;
  for (const w of [768, 1024, 1280, 1366, 1440, 1920]) {
    const c = await mkStudentCtx(browser, { viewport: { width: w, height: 768 } });
    const p = await c.newPage();
    await joinUi(p, t.cls.code, "초록거북이12");
    await p.waitForTimeout(2500);
    for (const url of ["/draw", "/sand"]) {
      if (url === "/sand") { await p.goto("/sand"); await p.getByTestId("sand-canvas").waitFor(); await p.waitForTimeout(1200); }
      const r = await p.evaluate(() => {
        const hd = document.querySelector("header")!;
        const ic = [...hd.querySelectorAll("button svg, a svg, button img, a img")].map((e) => e.getBoundingClientRect()).filter((b) => b.height > 0).map((b) => Math.round(b.width));
        const save = document.querySelector(".editor-save")!.getBoundingClientRect();
        return { min: Math.min(...ic), over: hd.scrollWidth - hd.clientWidth, saveRight: Math.round(save.right), gallery: [...document.querySelectorAll('a[href="/gallery"]')].filter((a) => a.getBoundingClientRect().width > 0).length };
      });
      worst = Math.min(worst, r.min); out.push({ w, url, ...r });
      await p.screenshot({ path: `${SHOT}/c9-${url.slice(1)}-${w}.png`, clip: { x: 0, y: 0, width: w, height: 80 } });
    }
    await c.close();
  }
  log("C9", out);
  expect(worst, "가장 좁은 아이콘(정상 20)").toBeGreaterThanOrEqual(18);
  for (const o of out as { w: number; saveRight: number; gallery: number }[]) { expect(o.saveRight, `${o.w} 저장 단추`).toBeLessThanOrEqual(o.w); expect(o.gallery).toBeGreaterThan(0); }
});

test("A27 화선지로 바꿔 그린 그림은 갤러리에도 화선지로 걸린다 (12-26)", async ({ browser }) => {
  const t = await mkTeacher(browser);
  const page = await (await mkStudentCtx(browser)).newPage();
  await joinUi(page, t.cls.code, "먹물이"); // 주소는 ?mode=sketch
  await page.getByRole("tab", { name: "화선지" }).click();
  await page.getByRole("button", { name: "진한 먹" }).click();
  await stroke(page, 1, 0.4);
  await sendToGallery(page, "난초");
  const [a] = await artsOf(t);
  expect(sql(`SELECT mode FROM artworks WHERE id='${a.id}'`)).toBe("hanji");
  await page.goto("/gallery");
  await page.locator("img[alt*='난초'], main img").first().waitFor();
  const rgb = await page.evaluate(async (src) => {
    const i = new Image(); i.src = src; await i.decode();
    const c = document.createElement("canvas"); c.width = 10; c.height = 10;
    const g = c.getContext("2d")!; g.drawImage(i, 0, 0, 10, 10);
    return Array.from(g.getImageData(5, 8, 1, 1).data.slice(0, 3));
  }, await page.locator("main img").first().getAttribute("src").then((s) => s!));
  expect(rgb[0] - rgb[2], `갤러리 그림의 빈 종이 ${rgb}`).toBeGreaterThan(8);
});
