// 내려받기 표시(content-disposition) 없이 제 형식 이름으로 주는 메일·압축 파일을 파일로 받아 읽는지(2026-12-27).
// 전에는 '글로 읽을 수 없는 형식'으로 거절하고 유료 경로로 넘어가 메일 원문(base64)이 그대로 나왔다. 실행: node test/inline-file-types.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
const JSZip = require("jszip");
const usage = require("../lib/usage"); usage.configured = () => false;
const files = {}; let paid = 0;
global.fetch = async (u) => {
  u = new URL(String(u));
  if (u.pathname === "/robots.txt") return new Response("", { status: 404 });
  if (/nimbleway|tavily/.test(u.hostname)) { paid++; return new Response("{}", { status: 500 }); }
  const f = files[u.pathname]; if (!f) return new Response("nf", { status: 404, headers: { "content-type": "text/html" } });
  return new Response(f.body, { status: 200, headers: f.ct ? { "content-type": f.ct } : {} });
};
require("dns").promises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m, t) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m + (c ? "" : " | " + String(t).slice(0, 220))); };
(async () => {
  const eml = Buffer.from(["Subject: test", "From: a@example.com", "To: b@example.com", "Date: Sun, 27 Dec 2026 10:00:00 +0900", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", Buffer.from("메일 본문 확인용 문장입니다.").toString("base64")].join("\r\n"));
  const z = new JSZip(); z.file("안내.txt", "묶음 안 글 확인용 문장입니다."); const zip = await z.generateAsync({ type: "nodebuffer" });
  files["/m1.eml"] = { body: eml, ct: "message/rfc822" };
  files["/m2.eml"] = { body: eml, ct: "text/plain; charset=utf-8" };
  files["/dl"] = { body: eml, ct: "message/rfc822" };
  files["/m3.eml"] = { body: "<html><body><p>" + "로그인이 필요합니다. ".repeat(40) + "</p></body></html>", ct: "text/html" };
  files["/z1.zip"] = { body: zip, ct: "application/zip" };
  files["/z2.zip"] = { body: zip, ct: "application/x-zip-compressed" };
  files["/z3"] = { body: zip, ct: "application/zip" };
  files["/none.eml"] = { body: eml, ct: "" };
  const read = async p => { const r = await web.call("fetch_page", { url: "https://s.example.or.kr" + p, direct_only: true }, "koo"); return (r.content && r.content[0] && r.content[0].text) || ""; };
  for (const p of ["/m1.eml", "/m2.eml", "/dl", "/none.eml"]) { const t = await read(p); ok(t.includes("메일 본문 확인용"), "메일 " + p, t); }
  for (const p of ["/z1.zip", "/z2.zip", "/z3"]) { const t = await read(p); ok(t.includes("묶음 안 글 확인용"), "묶음 " + p, t); }
  { const t = await read("/m3.eml"); ok(t.includes("로그인이 필요합니다") && !t.includes("[메일"), "이름만 .eml인 HTML 화면은 글로", t); }
  ok(paid === 0, "유료 경로를 부르지 않음");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})();
