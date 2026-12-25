import { renderPrintSheet, type PrintItem } from "@/engine/export/PrintSheet";

/*
 * 학급 작품집 인쇄 — 반 작품 «전부»를 A4 한 쪽에 여섯 점씩 나눠 새 창에 차례로 넣고 인쇄 창을 띄운다.
 * 한 쪽씩 그림을 받아 그리고 바로 파일(blob)로 넘긴다 — 원본을 몇십 장 한꺼번에 들고 있지 않는다.
 */
const COLS = 2;
const ROWS = 3;
export const PER_PAGE = COLS * ROWS;

export interface BookItem {
  nickname: string;
  url: () => Promise<string | null>;
}

/** 인쇄 창 열기 — 반드시 클릭 처리 안에서 바로(await 앞) 부른다. 막히면 알리고 null */
export function openPrintWindow(title: string): Window | null {
  const win = window.open("", "_blank");
  if (!win) {
    alert("팝업이 차단되어 인쇄 창을 열 수 없어요. 브라우저에서 팝업을 허용한 뒤 다시 눌러 주세요.");
    return null;
  }
  const d = win.document;
  d.documentElement.lang = "ko";
  d.title = title;
  const css = d.createElement("style");
  // 쪽 그림은 여백까지 그려진 A4 한 장이다. 297mm 딱 맞추면 반올림으로 빈 쪽이 하나 더 나와 조금 줄인다
  css.textContent =
    "@page{size:A4;margin:0}html,body{margin:0;padding:0;background:#fff}" +
    "img{display:block;width:210mm;max-width:100%;height:auto;margin:0 auto}" +
    "#wait{font:600 20px sans-serif;text-align:center;padding:40px;color:#2d2a26}" +
    "@media print{#wait{display:none}img{height:296mm;width:auto;break-after:page}img:last-child{break-after:auto}}";
  d.head.append(css);
  const wait = d.createElement("p");
  wait.id = "wait";
  wait.textContent = "작품집을 준비하고 있어요…";
  d.body.append(wait);
  return win;
}

/** 작품을 모두 넣고 인쇄 창을 띄운다. failed = 못 받아 빠진 작품 수 */
export async function printBook(win: Window, title: string, items: BookItem[]): Promise<{ failed: number }> {
  const d = win.document;
  const wait = d.getElementById("wait");
  const urls: string[] = [];
  const loaded: Promise<unknown>[] = [];
  // 받은 작품만 모아 쪽을 채운다 — 못 받은 자리가 빈칸으로 남지 않게
  let page: PrintItem[] = [];
  let failed = 0;
  let seen = 0;
  const pages = Math.ceil(items.length / PER_PAGE);
  const flush = async () => {
    if (page.length === 0) return;
    const n = urls.length + 1;
    const canvas = renderPrintSheet(page, { title: pages > 1 ? `${title} · ${n}` : title, cols: COLS, rows: ROWS });
    page = [];
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error("쪽 그림을 만들지 못했다");
    const url = URL.createObjectURL(blob);
    urls.push(url);
    const img = d.createElement("img");
    img.alt = `${title} ${n}쪽`;
    loaded.push(
      new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error("쪽 그림을 열지 못했다"));
      }),
    );
    img.src = url;
    d.body.append(img);
  };
  const revoke = () => urls.forEach((u) => URL.revokeObjectURL(u));
  try {
    for (const it of items) {
      if (win.closed) break; // 선생님이 창을 닫았다
      if (wait) wait.textContent = `작품집을 준비하고 있어요… ${++seen}/${items.length}`;
      try {
        const u = await it.url();
        if (!u) throw new Error("주소 없음");
        page.push({ image: await loadImg(u), nickname: it.nickname });
      } catch {
        failed++;
        continue;
      }
      if (page.length === PER_PAGE) await flush();
    }
    if (win.closed) {
      revoke();
      return { failed: 0 };
    }
    await flush();
    await Promise.all(loaded);
  } catch (e) {
    revoke();
    throw e;
  }
  if (urls.length === 0) {
    win.close();
    return { failed };
  }
  wait?.remove();
  win.addEventListener("pagehide", revoke, { once: true }); // 창을 닫으면 메모리를 돌려준다
  win.focus();
  win.print();
  return { failed };
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("이미지 로드 실패"));
    img.src = url;
  });
}
