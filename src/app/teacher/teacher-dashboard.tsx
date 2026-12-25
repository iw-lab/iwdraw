"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button, Card } from "@/components/ui";
import { QrCode } from "@/components/QrCode";
import {
  createClass,
  deleteAccount,
  listClasses,
  regenerateCode,
  toggleClassActive,
  type ClassRow,
} from "@/lib/teacher-api";
import { ClassGallery } from "./class-gallery";
import { ShowcaseGuide } from "./showcase-guide";
import { AssignmentModal } from "./assignment-modal";
import { joinClass } from "@/lib/join-client";
import { TEACHER_NICK } from "@/lib/nickname";
import { clearStudentSession, getStudentSession } from "@/lib/student-session";

const GALLERY_PARAM = "gallery";

/* 교사 대시보드: 학급 목록·생성·코드/QR·갤러리·도안 배포 */
export function TeacherDashboard({ onSignOut }: { onSignOut: () => void }) {
  const router = useRouter();
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [big, setBig] = useState<ClassRow | null>(null);
  // 학급 갤러리를 연 상태는 주소(?gallery=<학급 id>)에 둔다 — 새로고침해도 갤러리에 남고, 뒤로 가기로 대시보드에 온다
  // (2026-10-14 사용자 «선생님 계정으로 갤러리에서 새로고침하면 자꾸 나가진다» — 화면 state 에만 있어서 날아갔다)
  const [galleryId, setGalleryId] = useState<string | null>(null);
  const galleryOf = galleryId ? (classes.find((c) => c.id === galleryId) ?? null) : null;
  const [assignOf, setAssignOf] = useState<ClassRow | null>(null);
  const [origin, setOrigin] = useState("");
  const [showDelete, setShowDelete] = useState(false);

  /* 우리 반에 그리기 — 코드를 다시 치지 않고 «선생님»으로 바로 들어간다(2026-07-16 사용자 «교사도 학급 코드를 가지고
   * 그릴 수 있게, 지금은 또 나가서 코드를 입력해야»). 저장하면 우리 반 갤러리에 걸린다.
   * 함께 그리기를 끝낼 때(2026-10-07) 이 길까지 같이 사라졌었다. */
  const [drawBusy, setDrawBusy] = useState<string | null>(null);
  const [drawError, setDrawError] = useState<{ id: string; text: string } | null>(null);
  const drawInClass = async (c: ClassRow) => {
    setDrawBusy(c.id);
    setDrawError(null);
    const res = await joinClass(c.code, TEACHER_NICK, true);
    if (res.ok) return router.push("/draw?mode=sketch");
    setDrawBusy(null);
    setDrawError({ id: c.id, text: res.error ?? "들어가지 못했어요" });
  };
  useEffect(() => {
    if (getStudentSession()?.teacher) clearStudentSession(); // 그리다 돌아왔다 — 다른 화면에서 «선생님» 학생으로 남지 않게
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    const syncFromUrl = () => {
      const id = new URLSearchParams(window.location.search).get(GALLERY_PARAM);
      if (!id) pushedRef.current = false; // 브라우저 뒤로 가기로 닫혔다
      setGalleryId(id);
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    void refresh();
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  // 주소의 학급이 목록에 없으면(삭제됨·다른 계정) 주소를 비운다
  useEffect(() => {
    if (!loading && galleryId && !galleryOf) {
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setGalleryId(null);
    }
  }, [loading, galleryId, galleryOf]);

  // 이 화면에서 연 갤러리는 기록을 한 칸 쌓았다 — 닫을 땐 그 칸을 되돌린다(안 그러면 대시보드가 기록에 두 번 남아
  // 브라우저 뒤로 가기를 한 번 더 눌러야 나간다). 새로고침으로 들어온 갤러리는 쌓은 칸이 없으니 주소만 바꾼다.
  const pushedRef = useRef(false);
  const openGallery = (c: ClassRow) => {
    window.history.pushState(window.history.state, "", `${window.location.pathname}?${GALLERY_PARAM}=${encodeURIComponent(c.id)}`);
    pushedRef.current = true;
    setGalleryId(c.id);
  };
  const closeGallery = () => {
    if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back(); // popstate → syncFromUrl 가 닫는다
      return;
    }
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setGalleryId(null);
  };

  const refresh = async () => {
    setLoading(true);
    setClasses(await listClasses());
    setLoading(false);
  };

  const add = async () => {
    setCreating(true);
    const c = await createClass(name);
    setCreating(false);
    setName("");
    if (c) {
      await refresh();
      setBig(c);
    }
  };

  if (galleryOf) {
    return <ClassGallery klass={galleryOf} onBack={closeGallery} />;
  }
  if (galleryId && loading) {
    return <p className="py-20 text-center text-ink-soft">학급 갤러리를 불러오는 중…</p>;
  }

  return (
    <div className="mx-auto w-full max-w-[1600px]">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-display text-2xl text-ink">내 학급</h1>
        <button onClick={onSignOut} className="text-sm text-ink-faint hover:text-ink-soft">
          로그아웃
        </button>
      </div>

      {/* 학급 생성 */}
      <Card className="mb-6">
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="학급 이름 (예: 3학년 2반)"
            className="flex-1 rounded-card border-2 border-cream-deep bg-cream px-4 py-3 text-ink focus:border-sky"
          />
          <Button onClick={add} disabled={creating} tone="leaf">
            {creating ? "만드는 중…" : "＋ 학급 만들기"}
          </Button>
        </div>
      </Card>

      {/* 삭제 임박 안내: 작품은 만든 지 180일 후 자동 삭제, 30일 전부터 알림 */}
      {(() => {
        const total = classes.reduce((s, c) => s + (c.expiring_soon ?? 0), 0);
        if (total === 0) return null;
        return (
          <div className="mb-6 rounded-card border-2 border-sun bg-sun-soft px-4 py-3 text-sm text-ink">
            🗓️ 곧 삭제될 작품이 <b>{total}점</b> 있어요. 작품은 만든 지 6개월(180일)이 지나면
            자동으로 삭제돼요. 남기고 싶은 작품은 각 학급 <b>갤러리 → 🖨️ 작품집 인쇄</b>로 저장해 두세요.
          </div>
        );
      })()}

      {loading ? (
        <div className="text-center text-ink-faint">불러오는 중…</div>
      ) : classes.length === 0 ? (
        <Card className="text-center text-ink-soft">
          아직 학급이 없어요. 위에서 학급을 만들어 보세요.
        </Card>
      ) : (
        <div className={`grid gap-4 ${classes.length > 1 ? "xl:grid-cols-2" : ""}`}>
          {classes.map((c) => (
            <Card key={c.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-xl text-ink">{c.name}</h2>
                    {!c.is_active && (
                      <span className="rounded-full bg-cream-deep px-2 py-0.5 text-xs text-ink-soft">비활성</span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-ink-soft">
                    학생 {c.student_count ?? 0}명
                    {(c.expiring_soon ?? 0) > 0 && (
                      <span className="ml-2 rounded-full bg-sun-soft px-2 py-0.5 text-xs font-semibold text-ink">
                        🗓️ {c.expiring_soon}점 곧 삭제
                      </span>
                    )}
                  </p>
                </div>
                <div className="text-right">
                  <div className="font-display text-3xl tracking-widest text-coral">{c.code}</div>
                  <p className="text-xs text-ink-faint">입장 코드</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="md" tone="sky" onClick={() => setBig(c)}>
                  📺 큰 화면으로 보여주기
                </Button>
                <Button
                  size="md"
                  tone="leaf"
                  onClick={() => void drawInClass(c)}
                  disabled={drawBusy !== null || !c.is_active}
                  title={c.is_active ? "학급 코드를 다시 치지 않고 «선생님»으로 들어가요 — 저장하면 우리 반 갤러리에 걸려요" : "잠근 학급이에요 — «열기»를 누르면 들어갈 수 있어요"}
                >
                  {drawBusy === c.id ? "들어가는 중…" : "🎨 우리 반에 그리기"}
                </Button>
                <Button size="md" tone="ghost" onClick={() => openGallery(c)}>
                  🖼️ 갤러리
                </Button>
                <Button size="md" tone="ghost" onClick={() => setAssignOf(c)}>
                  📋 도안 배포
                </Button>
                <Button
                  size="md"
                  tone="ghost"
                  onClick={async () => {
                    const nc = await regenerateCode(c.id);
                    if (nc) refresh();
                  }}
                >
                  🔄 코드 새로 발급
                </Button>
                <Button
                  size="md"
                  tone="ghost"
                  onClick={async () => {
                    await toggleClassActive(c.id, !c.is_active);
                    refresh();
                  }}
                >
                  {c.is_active ? "⏸️ 잠그기" : "▶️ 열기"}
                </Button>
              </div>
              {drawError?.id === c.id && (
                <p className="mt-2 text-sm font-semibold text-danger" role="status">{drawError.text}</p>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* 선행쌤 전시관 안내 — 학급 목록 아래 한 줄로 접어 둔다(2026-11-04 사용자 «첫 화면 다 차지 · 정리해줘») */}
      <div className="mt-6"><ShowcaseGuide /></div>

      <p className="mt-6 text-center text-sm text-ink-faint">
        도안 관리는 <Link href="/coloring" className="underline">색칠 도안</Link>에서 할 수 있어요.
      </p>

      {/* 계정 설정 — 회원 탈퇴(개인정보 파기) */}
      <div className="mt-10 border-t border-cream-deep pt-4 text-center">
        <button
          onClick={() => setShowDelete(true)}
          className="text-sm text-ink-faint underline hover:text-danger"
        >
          회원 탈퇴
        </button>
      </div>

      {showDelete && (
        <DeleteAccountModal onClose={() => setShowDelete(false)} onDeleted={onSignOut} />
      )}

      {/* 전자칠판 대형 표시 */}
      {big && <BigCodeModal klass={big} origin={origin} onClose={() => setBig(null)} />}
      {/* 도안 배포 */}
      {assignOf && <AssignmentModal klass={assignOf} onClose={() => setAssignOf(null)} />}
    </div>
  );
}

function BigCodeModal({
  klass,
  origin,
  onClose,
}: {
  klass: ClassRow;
  origin: string;
  onClose: () => void;
}) {
  const joinUrl = `${origin}/join?code=${klass.code}`;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      {/* 전자칠판은 크게, 폰은 화면 폭에 맞춰 — 코드 여섯 글자가 잘리면 이 창은 쓸모가 없다(2026-12-25 실측 390 화면에서 592px) */}
      <div className="max-h-[calc(100dvh-1.5rem)] max-w-full overflow-y-auto rounded-bubble bg-paper px-5 py-6 text-center shadow-lift sm:p-10" onClick={(e) => e.stopPropagation()}>
        <p className="break-keep font-display text-xl text-ink-soft sm:text-2xl">{klass.name}</p>
        <p className="mt-2 text-ink-soft sm:mt-4">아트온에 접속해서 코드를 입력하세요</p>
        {/* 글자 뒤 간격이 오른쪽에만 붙어 왼쪽으로 치우친다 — 같은 만큼 왼쪽을 민다 */}
        <div className="my-4 whitespace-nowrap pl-[0.2em] font-display text-[clamp(2rem,11.5vw,6rem)] leading-tight tracking-[0.2em] text-coral sm:my-6">{klass.code}</div>
        <div className="flex justify-center">
          <QrCode value={joinUrl} size={240} />
        </div>
        <p className="mt-4 text-ink-faint">{origin.replace(/^https?:\/\//, "")}/join</p>
        <button
          onClick={onClose}
          className="pressable mt-5 rounded-card bg-ink px-8 py-3 font-display text-white sm:mt-8"
        >
          닫기
        </button>
      </div>
    </div>
  );
}

/* 회원 탈퇴 확인 — 비밀번호 재확인 후 계정·개인정보·작품을 영구 파기. 되돌릴 수 없음. */
function DeleteAccountModal({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    const res = await deleteAccount(password);
    setBusy(false);
    if (res.ok) {
      // 교사 행이 삭제돼 이후 모든 인증 요청이 401(requireTeacher 존재확인) — 전 기기 세션 무효.
      // 현재 기기 쿠키도 서버가 지웠으니 로컬 상태만 정리하면 됨.
      onDeleted();
      return;
    }
    const map: Record<string, string> = {
      invalid_password: "비밀번호가 맞지 않아요",
      rate_limited: "잠시 후 다시 시도해 주세요",
    };
    setError(map[res.error] ?? "탈퇴 처리 중 문제가 생겼어요. 다시 시도해 주세요.");
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/80 p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md rounded-bubble bg-paper p-8 shadow-lift"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-display text-xl text-danger">회원 탈퇴</h2>
        <p className="mt-3 text-sm leading-relaxed text-ink-soft">
          탈퇴하면 <b>계정 정보와 만든 모든 학급·학생·작품</b>이 영구히 삭제되며 되돌릴 수 없어요.
          계속하려면 비밀번호를 입력해 주세요.
        </p>
        <input
          type="password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && password && !busy && confirm()}
          placeholder="비밀번호"
          autoComplete="current-password"
          className="mt-4 w-full rounded-card border-2 border-cream-deep bg-cream px-4 py-3 text-ink focus:border-danger"
        />
        {error && <p className="mt-2 text-sm font-semibold text-danger">{error}</p>}
        <div className="mt-6 flex gap-2">
          <Button onClick={onClose} tone="ghost" className="flex-1">
            취소
          </Button>
          <button
            onClick={confirm}
            disabled={!password || busy}
            className="pressable flex-1 rounded-card bg-danger py-3 font-display text-white disabled:opacity-50"
          >
            {busy ? "탈퇴 중…" : "영구 탈퇴"}
          </button>
        </div>
      </div>
    </div>
  );
}
