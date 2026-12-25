"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PRIVACY_EFFECTIVE } from "./privacy-notice-date";

/** 처리방침이 바뀐다는 공지 — 시행 전부터 시행 뒤 2주까지만 보이고 저절로 사라진다(정적 페이지라 날짜는 화면에서 본다) */
const HIDE_AFTER = Date.parse("2027-01-16T00:00:00+09:00");

export function PrivacyNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => setShow(Date.now() < HIDE_AFTER), []);
  if (!show) return null;
  return (
    <p className="mx-auto max-w-6xl break-keep px-6 py-3 text-center text-sm text-ink-soft" data-testid="privacy-notice">
      📢 개인정보처리방침이 {PRIVACY_EFFECTIVE}부터 바뀌어요 — 전시관에 공개되는 내용과 자동으로 기록되는 항목을 더 자세히 적었어요.{" "}
      <Link href="/privacy#changes" className="font-semibold text-ink underline">
        바뀐 내용 보기
      </Link>
    </p>
  );
}
