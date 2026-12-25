import { describe, expect, it } from "vitest";
import { DraftLineage, type MarkState } from "@/lib/draft-lineage";

/** 기록 흉내 — log[0..cursor) 가 살아 있고 그 뒤는 되돌려진 것 */
class Log {
  live: object[] = [];
  redo: object[] = [];
  push(o: object = {}) { this.live.push(o); this.redo = []; return o; }
  undo() { this.redo.push(this.live.pop()!); }
  redoOne() { this.live.push(this.redo.pop()!); }
  state = (o: object): MarkState => (this.live.includes(o) ? "in" : this.redo.includes(o) ? "undone" : "gone");
}

describe("DraftLineage — 지우고 새로 그리면 새 작품", () => {
  it("비우면 새 토큰, 되돌리면 앞 토큰, 다시 하면 그 새 토큰", () => {
    const l = new DraftLineage<object>("A");
    const g = new Log();
    g.push();
    const c = g.push();
    const b = l.cleared(c);
    expect(b).not.toBe("A");
    g.undo();
    expect(l.sync(g.state)).toBe("A");
    g.redoOne();
    expect(l.sync(g.state)).toBe(b);
  });
  it("되돌린 뒤 새로 그리면 계속 앞 작품", () => {
    const l = new DraftLineage<object>("A");
    const g = new Log();
    g.push();
    l.cleared(g.push());
    g.undo();
    l.sync(g.state);
    g.push();
    expect(l.sync(g.state)).toBe("A");
    for (let i = 0; i < 3; i++) { g.push(); l.sync(g.state); }
    expect(l.sync(g.state)).toBe("A");
  });
  it("두 번 비우고 하나씩 되돌리면 차례로 돌아간다", () => {
    const l = new DraftLineage<object>("A");
    const g = new Log();
    g.push();
    const b = l.cleared(g.push());
    g.push();
    const c = l.cleared(g.push());
    expect(new Set(["A", b, c]).size).toBe(3);
    g.undo();
    expect(l.sync(g.state)).toBe(b);
    g.undo();
    g.undo();
    expect(l.sync(g.state)).toBe("A");
  });
  it("비움 기록이 오래돼 밀려나도 앞 작품으로 돌아가지 않는다", () => {
    const l = new DraftLineage<object>("A");
    const g = new Log();
    g.push();
    const b = l.cleared(g.push());
    g.push();
    g.live.splice(0, 2); // 용량 상한 — 앞에서부터 버린다
    expect(l.sync(g.state)).toBe(b);
    g.undo();
    expect(l.sync(g.state)).toBe(b);
  });
  it("새 그림·이어 그리기는 표식을 모두 버린다", () => {
    const l = new DraftLineage<object>("A");
    const g = new Log();
    l.cleared(g.push());
    l.reset("R");
    expect(l.sync(g.state)).toBe("R");
  });
});
