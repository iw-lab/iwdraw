import { BrushBase } from "./BrushBase";

/** 연필: 가는 흑연 선(sizeScale 0.45) + 종이결 텍스처 — 필압은 진하기 위주 */
export class Pencil extends BrushBase {
  constructor(rng?: () => number) {
    super(
      {
        id: "pencil",
        tip: "grain",
        sizeScale: 0.45,
        spacing: 0.09,
        flow: 1, // 0.8은 진하기 100%에서도 연함(2026-07-06 사용자 실측)
        jitter: 0.03,
        sizePressure: 0.3,
        alphaPressure: 0.6, // 필압 반응은 남기되 빠른 획(저필압)이 반투명해지는 낙폭 축소
        minSizeRatio: 0.7,
        composite: "source-over",
        tooth: 0.6, // 도화지 골에는 흑연이 덜 묻는다 — 없으면 «매끈한 회색 줄»(2026-12-25 확대 실측)
        // 가는 연필선은 종이 결을 타고 옅어졌다 진해진다 — 얇을수록 이게 유일한 정체성
        thinGrain: 0.55,
        // 흑연은 빨리 그으면 덜 묻는다(필기 실물) — 필압 없는 기기의 주 표현 수단
        speedAlpha: 0.22,
        speedSize: 0.1,
      },
      rng,
    );
  }
}
