// 거래소 해설 수집 입구 — 신원 토큰 검사, 주소 제한, 한도, 원본 조각 추출. 실행: node test/krx-pages.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.KRX_PAGES_MONTHLY_MAX = "3";
const crypto = require("crypto");
const usage = require("../lib/usage");
const kv = new Map();
usage.configured = () => true; usage.recordPath = async () => {};
usage.pipeline = async cmds => cmds.map(([op, k]) => {
  if (op === "INCR" || op === "DECR") { const n = (kv.get(k) || 0) + (op === "INCR" ? 1 : -1); kv.set(k, n); return n; }
  return 1;
});
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const calls = [];
const PAGE = `<html><title>Regulation | 가 | 나</title><nav>메뉴</nav><h1>제목</h1><article class="body-content"><p>본문&nbsp;내용입니다</p></article><footer>끝</footer></html>`;
global.fetch = async (u, o) => {
  u = String(u);
  if (u.endsWith("/jwks")) return new Response(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" }] }));
  if (u.endsWith("/robots.txt")) return new Response("User-Agent : *\nAllow : /", { headers: { "content-type": "text/plain" } });
  if (u.includes("nimbleway")) { const b = JSON.parse(o.body); calls.push(b); return new Response(JSON.stringify({ status: "success", status_code: 200, data: { html: PAGE } })); }
  throw new Error("예상 밖 호출 " + u);
};
const h = require("../api/krx-pages.js");
const base = () => ({ iss: "https://token.actions.githubusercontent.com", aud: h._test.WANT.aud, repository: h._test.WANT.repository, repository_owner_id: h._test.WANT.ownerId, event_name: "schedule", exp: Date.now() / 1000 + 300 });
const jwt = (c, key = privateKey, head = { alg: "RS256", kid: "k1" }) => { const e = x => Buffer.from(JSON.stringify(x)).toString("base64url"); const s = `${e(head)}.${e(c)}`; return `${s}.${head.alg === "none" ? "" : crypto.sign("RSA-SHA256", Buffer.from(s), key).toString("base64url")}`; };
const post = async (tok, body, method = "POST") => { let out; const res = { setHeader() {}, end(t) { out = JSON.parse(t); } }; await h({ method, headers: tok ? { authorization: "Bearer " + tok } : {}, body }, res); return { s: res.statusCode, o: out }; };
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const P = "/contents/RGL/03/03010301/RGL03010301.jsp", B = { paths: [P] };
(async () => {
  ok((await post("", B)).s === 401, "토큰 없음 401");
  ok((await post(jwt(base(), other.privateKey), B)).s === 401, "다른 키 서명 401");
  ok((await post(jwt(base(), privateKey, { alg: "none", kid: "k1" }), B)).s === 401, "서명 없는 토큰 401");
  for (const [k, v] of [["repository", "someone/krx-regulation-mcp"], ["repository_owner_id", "1"], ["aud", "x"], ["iss", "https://evil"], ["event_name", "pull_request"], ["exp", 1]])
    ok((await post(jwt({ ...base(), [k]: v }), B)).s === 401, `${k} 다르면 401`);
  const t = jwt(base());
  for (const p of ["https://example.com/", "/contents/LST/04/x.jsp", "/contents/RGL/../../x.jsp", "/contents/RGL/a.jsp?u=1"]) ok((await post(t, { paths: [p] })).s === 400, `주소 거절 ${p}`);
  ok((await post(t, { paths: Array.from({ length: 11 }, (_, i) => `/contents/RGL/${i}.jsp`) })).s === 400, "11쪽 거절");
  ok(calls.length === 0, "거절된 호출은 Nimble을 부르지 않음");
  const r = await post(t, B);
  ok(r.s === 200 && r.o.pages[0].ok && /본문&nbsp;내용입니다/.test(r.o.pages[0].html) && !/메뉴|끝/.test(r.o.pages[0].html), "제목·본문 조각만 돌려줌");
  ok(calls[0].driver === "vx6" && calls[0].url === "https://regulation.krx.co.kr" + P, "vx6로 해설 주소를 부름");
  const m = await post(t, { paths: [1, 2, 3].map(i => `/contents/RGL/${i}.jsp`) });
  ok(m.o.pages.filter(p => p.ok).length === 2 && /한도/.test(m.o.pages[2].error), "월 한도(3)에서 멈춤");
  console.log(`\n${pass} 통과, ${fail} 실패`); process.exit(fail ? 1 : 0);
})();
