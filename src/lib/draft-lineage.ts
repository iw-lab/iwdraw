import { genDraftId } from "./draft-id";

/*
 * «지금 판이 어느 작품인가» — 저장(갤러리 제출) 때 보내는 draft 토큰을 고른다.
 *
 * 서버는 같은 토큰이면 그 작품을 덮어쓰고(중간 저장이 여러 점으로 안 쌓인다), 다른 토큰이면 새 작품으로 남긴다.
 * [새 그림]만 토큰을 갈면, [전체 지우기]·[모두 쓸기]로 판을 비우고 아예 새로 그린 그림이 먼저 낸 작품을
 * 덮어써 사라진다(2026-12-25 실측 · 사용자 07-22 «아예 새로 그려서 다른 작품이면 2개로 남기는거지?»).
 *
 * 그래서 판이 통째로 비워진 자리(기록 항목)마다 새 토큰을 단다. 단 되돌리기로 그 비움이 취소되면 앞 토큰으로
 * 돌아간다 — 실수로 지웠다 되살린 그림은 같은 작품이다.
 */

/** 비움 기록의 지금 상태 — in: 살아 있음 · undone: 되돌려짐 · gone: 기록에서 사라짐(오래돼 밀려남·새 획에 잘림) */
export type MarkState = "in" | "undone" | "gone";

export class DraftLineage<M extends object> {
  private root: string;
  private marks: { key: M; draft: string; on: boolean }[] = [];

  constructor(root: string = genDraftId()) {
    this.root = root;
  }

  /** 지금 판의 토큰 */
  get current(): string {
    for (let i = this.marks.length - 1; i >= 0; i--) if (this.marks[i].on) return this.marks[i].draft;
    return this.root;
  }

  /** 판이 새로 시작됐다(새 그림·재마운트·이어 그리기) */
  reset(root: string = genDraftId()): string {
    this.root = root;
    this.marks = [];
    return root;
  }

  has(key: M): boolean {
    return this.marks.some((m) => m.key === key);
  }

  /** 판이 통째로 비워졌다 — 이 뒤에 그리는 것은 새 작품 */
  cleared(key: M): string {
    if (!this.has(key)) this.marks.push({ key, draft: genDraftId(), on: true });
    return this.current;
  }

  /** 되돌리기·다시·새 획 뒤에 부른다. 기록이 «바뀐 뒤»의 상태를 줘야 한다 */
  sync(stateOf: (key: M) => MarkState): string {
    for (const m of [...this.marks]) {
      const st = stateOf(m.key);
      if (st === "in") m.on = true;
      else if (st === "undone") m.on = false;
      else if (!m.on) this.marks = this.marks.filter((x) => x !== m); // 되돌린 뒤 새로 그렸다 — 비움은 없던 일
      else {
        // 살아 있던 비움이 오래돼 기록에서 밀려났다 — 이제 되돌릴 수 없으니 그 토큰을 굳힌다
        this.root = m.draft;
        this.marks = this.marks.slice(this.marks.indexOf(m) + 1);
      }
    }
    return this.current;
  }
}
