// GitHub Actions가 발급하는 단기 신원 토큰(OIDC, RS256)을 확인한다. 저장소에 비밀값을 두지 않고 특정 저장소의 자동 작업만 받기 위함(2026-12-26).
const crypto = require("crypto");
const ISS = "https://token.actions.githubusercontent.com";
let jwks = { at: 0, keys: [] };
async function keys(force) {
  if (!force && jwks.keys.length && Date.now() - jwks.at < 3600e3) return jwks.keys;
  const r = await fetch(`${ISS}/.well-known/jwks`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`GitHub 공개키 응답 HTTP ${r.status}`);
  jwks = { at: Date.now(), keys: (await r.json()).keys || [] };
  return jwks.keys;
}
const part = s => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
// want: { aud, repository, ownerId, events } — 하나라도 다르면 오류
async function verify(token, want, getKeys = keys) {
  const seg = String(token || "").split(".");
  if (seg.length !== 3) throw new Error("토큰 형식 오류");
  const head = part(seg[0]), c = part(seg[1]);
  if (head.alg !== "RS256") throw new Error("서명 방식 오류");
  let k = (await getKeys(false)).find(x => x.kid === head.kid);
  if (!k) k = (await getKeys(true)).find(x => x.kid === head.kid);
  if (!k) throw new Error("서명 키를 찾지 못함");
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${seg[0]}.${seg[1]}`), crypto.createPublicKey({ key: k, format: "jwk" }), Buffer.from(seg[2], "base64url"));
  if (!ok) throw new Error("서명 불일치");
  const now = Date.now() / 1000;
  if (!(c.exp > now - 30) || (c.nbf && c.nbf > now + 60)) throw new Error("토큰 기간 만료");
  if (c.iss !== ISS || c.aud !== want.aud) throw new Error("발급자·대상 불일치");
  if (c.repository !== want.repository || String(c.repository_owner_id) !== want.ownerId) throw new Error("허용하지 않은 저장소");
  if (!want.events.includes(c.event_name)) throw new Error("허용하지 않은 실행 방식");
  return c;
}
module.exports = { verify };
