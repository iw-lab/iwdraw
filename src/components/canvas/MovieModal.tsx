"use client";

import { useEffect, useRef, useState } from "react";
import type { ArtEngine } from "@/engine/ArtEngine";
import { ensureTextFontsLoaded } from "@/engine/tools/TextInsert";
import { createMovieStage } from "@/engine/export/MovieStage";
import { playMovie, recordMovie, type MovieSpeed, type ReplayHandle } from "@/engine/export/TimelapseExporter";
import { Button } from "@/components/ui";

/*
 * 무비 모드: 내 그림이 그려지는 과정을 재생/녹화.
 * 별도 재생 캔버스에서 StrokeRecorder 로그를 순서대로 다시 그린다(원본 훼손 없음 · 그리는 법 = engine/export/MovieStage).
 */
export function MovieModal({ engine, onClose }: { engine: ArtEngine; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [speed, setSpeed] = useState<MovieSpeed>(2);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const strokes = engine.getRecorder().getLog();
  const empty = strokes.length === 0;

  const makeHandle = (): ReplayHandle | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    /* 캔버스 크기는 JSX 의 width/height 속성이 처음부터 맞춰 둔다. 여기나 effect 에서 다시 넣으면
     * **캔버스가 통째로 지워진다** = 무비가 빈 화면(2026-09-04 라이브 실측: 재생 후 세 획 모두 0). */
    return createMovieStage(canvas, engine.getLayers(), engine.width, engine.height, engine.exportPaper);
  };

  /* 무비는 글씨 획을 drawTextOnCtx 로 다시 그린다 — 글씨 도구를 안 연 세션(복구 후 바로
   * 무비)에서는 글꼴 CSS 가 없어 고딕으로 그려진다.
   *
   * ⚠️ 확보는 **모달을 열 때** 한다. 재생 버튼을 누른 뒤에 기다리면, 눌렸는데 아직 아무것도
   * 안 그려진 빈 창이 생긴다 — 그 사이에 화면을 보면 "재생이 끝났는데 빈 화면"으로 보인다
   * (2026-09-04 프로덕션 빌드 실측: 무비가 통째로 비어 있었다. 모달을 지연 로딩으로 돌리면서
   * 그 틈이 눈에 띄게 벌어졌다). 사람이 버튼을 누를 때쯤이면 이미 끝나 있다. */
  const fontsReadyRef = useRef(false);
  useEffect(() => {
    let alive = true;
    void ensureTextFontsLoaded()
      .then(() => document.fonts?.ready)
      .catch(() => undefined)
      .then(() => {
        if (alive) fontsReadyRef.current = true;
      });
    return () => {
      alive = false;
    };
  }, []);
  const ensureFonts = async () => {
    if (fontsReadyRef.current) return; // 이미 확보 — 여기서 한 틱도 쉬지 않는다
    await ensureTextFontsLoaded();
    await document.fonts?.ready.catch(() => {});
    fontsReadyRef.current = true;
  };

  const play = async () => {
    const handle = makeHandle();
    if (!handle) return;
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    // ⚠️ 재생 중 표시를 글꼴 대기 **앞에** 세운다 — 뒤에 두면 버튼이 "▶ 재생" 인 채로
    //    한 틱 남아, 밖에서 보면 "재생이 벌써 끝났다"로 읽힌다(무비 스펙이 그걸로 판정한다).
    setPlaying(true);
    await ensureFonts();
    await playMovie(strokes, handle, speed, setProgress, abortRef.current.signal);
    setPlaying(false);
  };

  const record = async () => {
    const handle = makeHandle();
    if (!handle) return;
    setRecording(true);
    await ensureFonts();
    try {
      const blob = await recordMovie(strokes, handle, speed, setProgress);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `arton-movie-${Date.now()}.webm`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setRecording(false);
    }
  };

  useEffect(() => {
    // 틀기 전 첫 장면 — 빈 칸 대신 도안·원본이 깔린 종이를 보여 준다
    makeHandle()?.clearCanvas();
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/80 p-3" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl rounded-bubble bg-paper p-4 shadow-lift sm:p-5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-display text-2xl text-ink">🎬 무비 모드</h2>
          <button onClick={onClose} className="pressable touch-target text-xl" aria-label="닫기">
            ✕
          </button>
        </div>

        {empty ? (
          <p className="py-10 text-center text-ink-soft">아직 그린 그림이 없어요. 먼저 그림을 그려 보세요!</p>
        ) : (
          <>
            {/* 화면 높이에서 제목·단추 몫을 뺀 만큼만 — 세로 도안에서 재생·저장 단추가 화면 밖으로
                밀려나 무비를 틀 수 없었다(2026-12-25 실측: 768px 화면에서 단추 y 1022). 좁은 화면은 단추가 두 줄. */}
            <canvas
              ref={canvasRef}
              width={engine.width}
              height={engine.height}
              className="mx-auto block h-auto max-h-[calc(100dvh-17.5rem)] w-auto max-w-full rounded-card border border-cream-deep bg-white sm:max-h-[calc(100dvh-13.5rem)]"
            />

            <div className="mt-3 h-2 overflow-hidden rounded-full bg-cream-deep">
              <div className="h-full bg-coral transition-[width]" style={{ width: `${progress * 100}%` }} />
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <div className="flex gap-1.5">
                {([1, 2, 4] as MovieSpeed[]).map((s) => (
                  <button
                    key={s}
                    onClick={() => setSpeed(s)}
                    aria-pressed={speed === s}
                    className={`pressable rounded-full px-3 py-1.5 text-sm font-semibold ${
                      speed === s ? "bg-sky text-white" : "bg-cream text-ink-soft"
                    }`}
                  >
                    {s}배속
                  </button>
                ))}
              </div>
              <div className="flex-1" />
              <Button onClick={play} disabled={playing || recording} tone="sky">
                {playing ? "재생 중…" : "▶ 재생"}
              </Button>
              <Button onClick={record} disabled={playing || recording} tone="coral">
                {recording ? "저장 중…" : "⬇ 영상 저장"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
