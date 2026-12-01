/*
 * 저지연 표시(크롬 캔버스 실측 2026-12-01) — 크롬 캔버스는 `desynchronized` 캔버스를 지원하는
 * 기기(크롬OS·윈도)에서 화면 합성기를 건너뛰어 붓이 한두 프레임 일찍 보이게 한다.
 * 맥에서는 지원되지 않아(요청해도 false) 이 기기로는 효과·부작용을 잴 수 없다 → 기본은 끔.
 * 켜기 `?lowlat=1`(기기에 기억) · 끄기 `?lowlat=0`. 지원 여부·켜짐은 렉 비콘 `ll` 로 모인다.
 */
const LOWLAT_KEY = "arton.lowlat";
export function wantLowLatency(): boolean {
  try {
    const q = new URLSearchParams(location.search).get("lowlat");
    if (q === "1") localStorage.setItem(LOWLAT_KEY, "1");
    if (q === "0") localStorage.removeItem(LOWLAT_KEY);
    return localStorage.getItem(LOWLAT_KEY) === "1";
  } catch {
    return false;
  }
}
/** 0 = 이 브라우저는 저지연 캔버스를 못 쓴다 · 1 = 쓸 수 있지만 꺼 둠 · 2 = 지금 켜져 있음 */
export function lowLatencyState(display: HTMLCanvasElement): 0 | 1 | 2 {
  try {
    const on = display.getContext("2d")?.getContextAttributes?.() as { desynchronized?: boolean } | undefined;
    if (on?.desynchronized) return 2;
    const probe = document.createElement("canvas").getContext("2d", { desynchronized: true });
    const ok = (probe?.getContextAttributes?.() as { desynchronized?: boolean } | undefined)?.desynchronized;
    return ok ? 1 : 0;
  } catch {
    return 0;
  }
}

