// 거래소 해설서 PDF 받기 입구 — 신분증·주소 제한·응답 판정(네트워크 없음)
const crypto = require("crypto"), http = require("http");
process.env.NIMBLE_API_KEY = "x";
const { verifyOidc, AUD, REPO, WORKFLOW, ISS } = require("../lib/oidc");
let bad = 0; const ok = (c, m) => { console.log(`${c ? "OK " : "NG "} ${m}`); if (!c) bad++; };
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "t" };
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const tok = c => { const h = `${b64({ alg: "RS256", kid: "t" })}.${b64({ iss: ISS, aud: AUD, repository: REPO, ref: "refs/heads/main", workflow_ref: WORKFLOW, exp: Date.now() / 1000 + 200, ...c })}`; return `${h}.${crypto.sign("RSA-SHA256", Buffer.from(h), privateKey).toString("base64url")}`; };
const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), crypto.randomBytes(6_000_000)]);
let reply = { status: "success", data: { html: pdf.toString("base64") }, url: "https://kind.krx.co.kr/external/dst/a.pdf" }, real = fetch, sent = null;
global.fetch = async (u, o) => { u = String(u); if (u.includes("jwks")) return new Response(JSON.stringify({ keys: [jwk] })); if (u.includes("nimbleway")) { sent = JSON.parse(o.body); return new Response(JSON.stringify(reply)); } return real(u, o); };
(async () => {
  ok(await verifyOidc(tok({})), "맞는 신분증");
  for (const [k, v] of [["aud", "pdf-vector-db-mcp"], ["repository", "x/y"], ["ref", "refs/heads/dev"], ["workflow_ref", "x"], ["exp", 1]]) ok(!(await verifyOidc(tok({ [k]: v }))), `${k}가 다르면 거절`);
  ok(!(await verifyOidc(tok({}).slice(0, -8) + "AAAAAAAA")), "서명이 다르면 거절");
  const h = require("../api/krx-pdf"), s = http.createServer(h).listen(0); await new Promise(r => s.once("listening", r));
  const go = (url, t = tok({})) => real(`http://127.0.0.1:${s.address().port}/`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify({ url }) });
  const U = "https://kind.krx.co.kr/external/dst/reference/1/%EA%B0%80.pdf";
  ok((await go(U, "a.b.c")).status === 401, "신분증 없으면 401");
  for (const u of ["https://evil.com/external/dst/a.pdf", "http://kind.krx.co.kr/external/dst/a.pdf", "https://kind.krx.co.kr/a.pdf", "https://kind.krx.co.kr/external/dst/../../a.pdf", "x"]) ok((await go(u)).status === 422, `다른 주소 거절 ${u}`);
  const r = await go(U), b = Buffer.from(await r.arrayBuffer()); ok(r.status === 200 && b.equals(pdf), "6MB 원본이 그대로 나옴"); ok(sent.driver === "vx6" && sent.country === "KR", "국내 접속·일반 드라이버");
  reply = { status: "success", data: { html: "<html>없음</html>" }, url: "https://kind.krx.co.kr/error404.jsp" }; ok(/404/.test((await (await go(U)).json()).error), "없는 파일이면 404로 알림");
  reply = { status: "success", data: { html: "<html>확인</html>" } }; ok(/PDF가 아닌/.test((await (await go(U)).json()).error), "안내 화면이면 PDF로 내지 않음");
  s.close(); process.exit(bad ? 1 : 0);
})();
