/*
 * AutoSave: IndexedDB에 5초 디바운스로 캔버스 상태 저장 + 복구.
 * 브라우저 API 결합 모듈 — 순수 로직 아님(테스트는 fake-indexeddb 또는 E2E).
 */
import { packPixels, unpackPixels } from "./pixelRuns";

const DB_NAME = "arton";
const STORE = "autosave";
const KEY = "current";
/** 닫히는 순간 넣은 저장본(머리 + 화소 조각들) — 평소 저장이 한 번 되면 지운다 */
const LAST = "last";
const LAST_RANGE = () => IDBKeyRange.bound(`${LAST}:`, `${LAST}:\uffff`);
/** 이보다 큰 값은 브라우저가 «나중에 가져갈 파일»로 바꿔 두는데, 닫히는 페이지는 그 나중이 없다(2026-12-25 실측: 새로고침 8번 중 3번 유실) */
const PIECE = 48 * 1024;

export interface SavedState {
  savedAt: number;
  width: number;
  height: number;
  mode: string;
  /** 레이어별 PNG blob(합성 전 원본 보존). isLineart/isBase는 복원 시 역할(잠금·위치·blend) 재현용 */
  layers: {
    id: string;
    name: string;
    visible: boolean;
    opacity: number;
    blend: string;
    isLineart?: boolean;
    isBase?: boolean;
    lineWeight?: number;
    lineDark?: number;
    png?: Blob;
    /** 페이지가 닫히는 순간의 화소 그대로(PNG 로 구울 틈이 없다) — 다음 평소 저장 때 PNG 로 바뀐다 */
    raw?: ImageData;
    /** 저장소 안에서만: raw 를 압축해 나눈 조각 수 */
    pieces?: number;
  }[];
  /** 무비 모드용 스트로크 로그 JSON */
  recorder: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB 미지원"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dropLast(store: IDBObjectStore): void {
  store.delete(LAST);
  store.delete(LAST_RANGE());
}

/** 조각을 이어 층마다 화소로 — 하나라도 모자라면 null(평소 저장본을 쓴다) */
function unpackLast(state: SavedState, keys: string[], vals: Uint8Array[]): SavedState | null {
  const at = new Map(keys.map((k, i) => [k, vals[i]]));
  const layers: SavedState["layers"] = [];
  for (const [i, l] of state.layers.entries()) {
    const parts = Array.from({ length: l.pieces ?? 0 }, (_, k) => at.get(`${LAST}:${i}:${k}`));
    if (!parts.length || parts.some((p) => !p)) return null;
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p!.length, 0));
    let o = 0;
    for (const p of parts) {
      bytes.set(p!, o);
      o += p!.length;
    }
    const px = unpackPixels(bytes, state.width * state.height);
    if (!px) return null;
    layers.push({ ...l, raw: new ImageData(px, state.width, state.height) });
  }
  return { ...state, layers };
}

export class AutoSave {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private pending: (() => SavedState | Promise<SavedState>) | null = null;
  private saving = false;
  /** 첫 schedule 시각 — 디바운스가 계속 리셋돼도 maxWait을 넘기면 강제 플러시 */
  private pendingSince = 0;

  constructor(debounceMs = 5000, maxWaitMs = 15000) {
    this.debounceMs = debounceMs;
    this.maxWaitMs = maxWaitMs;
  }

  /** 상태 스냅샷 팩토리를 등록 — 디바운스 후 1회만 실제 저장 */
  schedule(snapshot: () => SavedState | Promise<SavedState>): void {
    if (!this.pending) this.pendingSince = Date.now();
    this.pending = snapshot;
    this.warm();
    if (this.timer) clearTimeout(this.timer);
    // 쉼 없이 그리면 디바운스가 무한 리셋 → 세션 내내 저장 0회(실측: 웨일북 화면 꺼짐 통유실).
    // 대기 시작 후 maxWait을 넘기면 디바운스를 무시하고 즉시 저장.
    const elapsed = Date.now() - this.pendingSince;
    const delay = elapsed >= this.maxWaitMs ? 0 : Math.min(this.debounceMs, this.maxWaitMs - elapsed);
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  /** 저장 진행 중에 들어온 flush 요청 — 끝나고 한 번 더 저장한다(대기분 유실 방지) */
  private queued = false;

  /* 되살리는 동안은 쓰지 않는다 — 판이 아직 비어 있어, 그때 저장하면 되살리려던 그림을 빈 판이 덮는다
   * (2026-12-25 재현: 그림 풀기가 9초 걸리면 안전 새로고침이 잉크 18745 → 0). 기다리던 것은 풀릴 때 다시 건다 */
  private holds = 0;
  get held(): boolean {
    return this.holds > 0;
  }
  async whileHeld<T>(work: () => Promise<T>): Promise<T> {
    this.holds++;
    try {
      return await work();
    } finally {
      this.holds--;
      if (!this.held && this.pending) this.schedule(this.pending);
    }
  }

  async flush(): Promise<void> {
    if (!this.pending || this.held) return;
    // ⚠️ 진행 중이라고 그냥 return하면, 그때 쌓인 최신 획이 통째로 날아간다
    // (언마운트·탭 전환 flush와 겹치면 "예전 저장본만 남는" 사고 — 2026-07-13).
    if (this.saving) {
      this.queued = true;
      return;
    }
    this.saving = true;
    const snap = this.pending;
    this.pending = null;
    try {
      const seq = this.rawSeq;
      const state = await snap();
      const db = await openDb();
      if (seq !== this.rawSeq) {
        db.close(); // 그 사이 더 새것이 날것으로 들어갔다 — 옛 상태로 덮지 않는다
        this.lastOk = true;
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(state, KEY);
        dropLast(tx.objectStore(STORE));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      this.lastOk = true;
    } catch {
      /* 저장 실패(쿼터 초과 등) — 스냅샷을 되살려 다음 flush에서 재시도 */
      this.lastOk = false;
      if (!this.pending) this.pending = snap;
    } finally {
      this.saving = false;
      if (this.queued) {
        this.queued = false;
        await this.flush(); // 저장 중에 쌓인 최신 상태를 이어서 저장
      }
    }
  }

  /** 닫힐 때 쓸 연결을 미리 열어 둔다 — 닫히는 순간에는 여는 것을 기다릴 수 없다 */
  private db: IDBDatabase | null = null;
  private opening = false;
  private rawSeq = 0;
  private warm(): void {
    if (this.db || this.opening) return;
    this.opening = true;
    openDb()
      .then((db) => {
        this.db = db;
        db.onclose = () => (this.db = null);
        db.onversionchange = () => {
          db.close();
          this.db = null;
        };
      })
      .catch(() => {})
      .finally(() => (this.opening = false));
  }

  /** 페이지를 떠난다 — 아직 못 쓴 것이 있으면 기다림 없이 지금 넣는다(beforeunload·pagehide 전용) */
  flushRaw(snapshot: () => SavedState): void {
    if ((!this.pending && !this.saving) || !this.db || this.held) return;
    try {
      const state = snapshot();
      const tx = this.db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      dropLast(store);
      state.layers = state.layers.map(({ raw, ...l }, i) => {
        const bytes = packPixels(raw!.data);
        const pieces = Math.ceil(bytes.length / PIECE);
        // slice = 조각만 담긴 새 버퍼(subarray 는 뒤의 큰 버퍼까지 통째로 실린다)
        for (let k = 0; k < pieces; k++) store.put(bytes.slice(k * PIECE, (k + 1) * PIECE), `${LAST}:${i}:${k}`);
        return { ...l, pieces };
      });
      store.put(state, LAST);
      tx.commit?.();
      this.rawSeq++;
      const kept = this.pending ?? snapshot;
      // 떠나려다 말았는데(이동 취소) 저장도 취소됐다면 평소 저장으로 다시 건다
      tx.onabort = () => {
        if (!this.pending) this.schedule(kept);
      };
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.pending = null;
      this.queued = false;
    } catch {
      /* 용량 초과·연결 끊김 — 평소 저장본이 남아 있다 */
    }
  }

  private lastOk = false;

  /**
   * 지금 상태를 저장하고 «정말 써질 때까지» 기다린다 — 안전 새로고침 직전용.
   * flush() 는 저장 중이면 예약만 걸고 바로 돌아오므로, 새로고침이 그 사이에 끼면 최근 획이 날아간다.
   * false = 시간 안에 못 썼다(쿼터·IDB 오류) → 호출부는 새로고침하지 않는다.
   */
  async saveAndWait(snapshot: () => SavedState | Promise<SavedState>, timeoutMs = 8000): Promise<boolean> {
    if (this.held) return false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending = snapshot;
    this.pendingSince = 0;
    this.lastOk = false;
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (!this.saving && !this.pending && !this.queued) return this.lastOk;
      if (!this.saving) await this.flush();
      else await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }

  async restore(): Promise<SavedState | null> {
    try {
      const db = await openDb();
      const state = await new Promise<SavedState | null>((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const store = tx.objectStore(STORE);
        const cur = store.get(KEY);
        const last = store.get(LAST);
        const keys = store.getAllKeys(LAST_RANGE());
        const vals = store.getAll(LAST_RANGE());
        tx.oncomplete = () => {
          const usual = (cur.result as SavedState) ?? null;
          const l = (last.result as SavedState) ?? null;
          const newer = l && (!usual || l.savedAt >= usual.savedAt) ? unpackLast(l, keys.result as string[], vals.result) : null;
          resolve(newer ?? usual);
        };
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return state;
    } catch {
      return null;
    }
  }

  /** 대기 중인 저장 예약을 버린다 — "이전 상태를 저장할 이유가 사라진" 경우(새 그림)에만.
   * ⚠️ 이게 없으면 새 그림 직후 언마운트(캔버스 재마운트)의 flush 가 방금 지운 상태를 다시
   * 써 넣어, 새로 뜬 캔버스가 **빈 그림으로 [이어 그리기]를 권한다**(2026-09-01 교차검증). */
  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending = null;
    this.queued = false;
    this.pendingSince = 0;
  }

  async purge(): Promise<void> {
    try {
      const db = await openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
    } catch {
      /* noop */
    }
  }

  destroy(): void {
    this.db?.close();
    this.db = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
