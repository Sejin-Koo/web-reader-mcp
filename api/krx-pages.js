// 거래소 제도 해설(regulation.krx.co.kr) 수집 입구 — krx-regulation-mcp의 GitHub 자동 작업(recrawl.yml)이 부른다(2026-12-26).
// 그 사이트는 서버 직접 접속을 거절(HTTP 403)해 Nimble로 받는다. robots.txt는 전체 허용.
// Nimble 키를 GitHub에 따로 두지 않으려고 이 서버를 거친다. 인증은 GitHub Actions 신원 토큰(lib/gha-oidc.js) — 그 저장소의 예약·수동 실행만 받는다.
// 받는 주소는 해설 쪽과 사이트맵뿐이다(임의 주소 불가). 한 번에 MAX_BATCH쪽, 한 달 KRX_PAGES_MONTHLY_MAX(기본 900)쪽.
// POST /api/krx-pages  Authorization: Bearer <토큰>  { "paths": ["/contents/RGL/…jsp"] | ["/contents/COM/Sitemap.jsp"] }
// 응답 { ok, pages: [{ path, ok, html } | { path, ok:false, error }] } — html은 제목·h1·본문(article)만 남긴 조각(사이트맵은 링크만)
const { verify } = require("../lib/gha-oidc");
const { _nimble: N } = require("../lib/web");
const usage = require("../lib/usage");
const SITE = "https://regulation.krx.co.kr", SITEMAP = "/contents/COM/Sitemap.jsp";
const PATH_OK = /^\/contents\/RGL\/[A-Za-z0-9_\/]+\.jsp$/;
const WANT = { aud: "web-reader-krx-pages", repository: "Sejin-Koo/krx-regulation-mcp", ownerId: "79016493", events: ["schedule", "workflow_dispatch"] };
const MAX_BATCH = 10;
const DEAD = ["법규사이트로 이동", "KRX 법규사이트 바로가기"]; // krx-regulation-mcp scripts/crawl_krx.py DEAD_MARKERS와 같게

// 원본 HTML에서 수집기(crawl_krx.py)가 쓰는 부분만 남긴다 — 원본에 같은 추출 규칙을 적용한 결과와 같아야 한다
function trim(html, path) {
  const h = String(html || "");
  if (path === SITEMAP) return [...new Set(h.match(/href="(?:https?:\/\/listing\.krx\.co\.kr)?\/contents\/(?:RGL|LST)\/[^"]+\.jsp"/g) || [])].join("\n");
  const pick = re => (h.match(re) || [""])[0];
  return [pick(/<title>[\s\S]*?<\/title>/), pick(/<h1[^>]*>[\s\S]*?<\/h1>/), pick(/<article class="body-content">[\s\S]*?<\/article>/), DEAD.find(d => h.includes(d)) || ""].filter(Boolean).join("\n");
}
async function one(path) {
  const month = usage.kstDate().slice(0, 7), mine = `w:krxpages:${month}`;
  const cap = Number(process.env.KRX_PAGES_MONTHLY_MAX) || 900;
  if (!(await N.take(mine, cap, 40 * 86400))) return { path, ok: false, error: "이번 달 수집 한도 도달" };
  if (!(await N.take(N.nimbleKey(), N.LIMITS().nimbleMonth, 40 * 86400))) { await N.giveBack(mine); return { path, ok: false, error: "이번 달 Nimble 한도 도달" }; }
  try {
    // 정적 페이지라 화면을 그리지 않는 드라이버(vx6)로 충분하다(2026-12-26 실측 — 저장본과 글자까지 같음)
    const j = await N.postJson("https://sdk.nimbleway.com/v2/extract", process.env.NIMBLE_API_KEY, { url: SITE + path, driver: "vx6", formats: ["html"], country: "KR", locale: "ko-KR" }, 40000);
    if (j.status !== "success" || (j.status_code && j.status_code >= 400)) throw new Error(`실패(status=${j.status || "?"}, 사이트 응답 ${j.status_code || "?"})`);
    const html = trim(j.data && j.data.html, path);
    if (!html) throw new Error("본문 없음");
    return { path, ok: true, html };
  } catch (e) { return { path, ok: false, error: String(e.message).slice(0, 200) }; }
}
module.exports = async (req, res) => {
  const send = (s, o) => { res.statusCode = s; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(o)); };
  if (req.method !== "POST") return send(405, { ok: false, error: "POST만 받습니다" });
  try { await verify(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""), WANT); }
  catch (e) { console.log(`[krx-pages] 거절: ${e.message}`); return send(401, { ok: false, error: "unauthorized" }); }
  if (!process.env.NIMBLE_API_KEY) return send(500, { ok: false, error: "Nimble 키 미설정" });
  if (!usage.configured()) return send(500, { ok: false, error: "한도 카운터 저장소 미설정" });
  let b = req.body; if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  const paths = b && Array.isArray(b.paths) ? [...new Set(b.paths.map(String))] : [];
  if (!paths.length || paths.length > MAX_BATCH || paths.some(p => p !== SITEMAP && !PATH_OK.test(p))) return send(400, { ok: false, error: `해설 주소 1~${MAX_BATCH}개만 받습니다` });
  if (!(await N.robotsAllowed(new URL(SITE + paths[0])))) return send(403, { ok: false, error: "robots.txt가 수집을 막습니다" });
  const pages = await N.CTX.run({ caller: "krx-collect", channel: "account" }, () => Promise.all(paths.map(one)));
  console.log(`[krx-pages] 요청 ${paths.length} 성공 ${pages.filter(p => p.ok).length}`);
  send(200, { ok: true, pages });
};
module.exports._test = { trim, WANT };
