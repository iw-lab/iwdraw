// 맥이 바쁠 때 쓰는 설정 — 배포본 설정과 같고, 숨긴 브라우저가 맥 GPU 로 그린다(소프트웨어 렌더링은 부하 100+ 에서 시간 초과가 잦다).
//   E2E_BASE_URL=http://127.0.0.1:8935 npx playwright test --config=playwright.gpu.config.ts --project=desktop-chrome <시험>
// ⚠️ 저사양 흉내(프레임 비용) 시험의 합격은 이 설정으로 판정하지 않는다 — GPU 가 빨라 너그럽다.
import live from "./playwright.live.config";

export default { ...live, use: { ...live.use, channel: "chromium" } };
