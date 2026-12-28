// 거래소 자료실(kind.krx.co.kr) 해설서 PDF 원본 받기 — 해설서 새 판 자동 교체(agent-relay-monitor book-update 작업)만 부른다.
// 자료실은 우리 서버의 직접 요청을 403으로 거절하므로 Nimble(국내 접속, 화면을 그리지 않는 vx6)로 받는다. 책 한 권이 1년에 한 번꼴이다.
// 2026-12-28 실측: Nimble이 PDF를 base64로 그대로 돌려주며, 두 권의 sha256이 브라우저로 받은 원본과 같았다. 이 파일을 어디에도 보관하지 않는다.
// 호출: POST { "url": "https://kind.krx.co.kr/external/dst/….pdf" }, Authorization: Bearer <GitHub 신분증(aud=web-reader-mcp)>
const web = require("../lib/web");
const { verifyOidc } = require("../lib/oidc");
function send(res, status, obj) { res.statusCode = status; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(obj)); }
function kindPdf(u) {
  let x; try { x = new URL(u); } catch (e) { return null; }
  return x.protocol === "https:" && x.hostname === "kind.krx.co.kr" && !x.port && x.pathname.startsWith("/external/dst/") && /\.pdf$/i.test(x.pathname) && !x.search ? x.href : null;
}
async function body(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; if (req.body) chunks.push(Buffer.from(req.body)); else for await (const c of req) chunks.push(Buffer.from(c));
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
module.exports = async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, error: "POST만 받습니다" });
  let ok = false;
  try { ok = await verifyOidc(String(req.headers.authorization || "").replace(/^Bearer /, "")); } catch (e) { console.log(`[krx-pdf] 신분증 확인 오류: ${e.message}`); }
  if (!ok) return send(res, 401, { ok: false, error: "허용되지 않은 호출" });
  const t0 = Date.now();
  try {
    const url = kindPdf((await body(req)).url);
    if (!url) return send(res, 422, { ok: false, error: "거래소 자료실(kind.krx.co.kr) PDF 주소만 받습니다" });
    const buf = await web.nimblePdf(url, 240000);
    console.log(`[krx-pdf] ${buf.length}바이트 ${Date.now() - t0}ms`);
    res.statusCode = 200; res.setHeader("Content-Type", "application/pdf"); res.setHeader("Cache-Control", "no-store");
    for (let i = 0; i < buf.length; i += 262144) if (!res.write(buf.subarray(i, i + 262144))) await new Promise(r => res.once("drain", r));   // 4.5MB가 넘어도 나가게 흘려보낸다
    res.end();
  } catch (e) { console.log(`[krx-pdf] 실패: ${e.message} ${Date.now() - t0}ms`); send(res, 422, { ok: false, error: e.message }); }
};
module.exports.kindPdf = kindPdf;
