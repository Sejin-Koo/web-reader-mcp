// GitHub Actions가 작업에 발급하는 신분증(OIDC) 확인 — 비공개 저장소 agent-relay-monitor의 book-update 작업(main)만 통과한다.
// 등록·보관할 비밀 키가 없다. PDF-vectorDB-MCP lib/ingest.js의 verifyOidc와 같은 규칙이고 aud만 이 서버 것이다.
const crypto = require("crypto");
const AUD = "web-reader-mcp", REPO = "Sejin-Koo/agent-relay-monitor", ISS = "https://token.actions.githubusercontent.com";
const WORKFLOW = `${REPO}/.github/workflows/book-update.yml@refs/heads/main`;
let jwks = null, jwksAt = 0;
async function keyFor(kid, f) {
  if (!jwks || Date.now() - jwksAt > 3600e3 || !jwks.some(k => k.kid === kid)) {
    const r = await f(`${ISS}/.well-known/jwks`);
    if (!r.ok) throw new Error("GitHub 공개키를 받지 못함");
    jwks = (await r.json()).keys; jwksAt = Date.now();
  }
  return jwks.find(k => k.kid === kid);
}
async function verifyOidc(token, { f = fetch, now = Date.now() / 1000 } = {}) {
  const p = String(token || "").split(".");
  if (p.length !== 3) return false;
  let h, c;
  try { h = JSON.parse(Buffer.from(p[0], "base64url")); c = JSON.parse(Buffer.from(p[1], "base64url")); } catch (e) { return false; }
  if (h.alg !== "RS256" || !h.kid) return false;
  const jwk = await keyFor(h.kid, f);
  if (!jwk) return false;
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${p[0]}.${p[1]}`), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(p[2], "base64url"));
  return ok && c.iss === ISS && c.aud === AUD && c.repository === REPO && c.ref === "refs/heads/main" && c.workflow_ref === WORKFLOW && (c.job_workflow_ref === undefined || c.job_workflow_ref === WORKFLOW) && c.exp > now - 30 && (c.nbf || 0) < now + 60;
}
module.exports = { verifyOidc, AUD, REPO, WORKFLOW, ISS };
