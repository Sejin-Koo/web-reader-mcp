// 올려 둔 첨부 원본이 지워졌을 때(2026-12-18) — 번역 서버 첨부 주소가 404면 'HTTP 404'만 주지 않고 지워진 사유와 할 일을 알린다.
// 실행: node test/private-gone.smoke.js
const usage = require("../lib/usage");
usage.configured = () => false;
let calls = 0;
global.fetch = async (u) => {
  u = String(u); calls++;
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u.includes("translate-layout-mcp.vercel.app")) return new Response("not found", { status: 404 });
  if (u.includes("example-gone.test")) return new Response("not found", { status: 404 });
  return new Response("x", { status: 500 });
};
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const LINK = "https://translate-layout-mcp.vercel.app/api/mcp?f=eyJtIjoiZ2V0dXAifQ&s=abc";
(async () => {
  const r1 = await web.call("fetch_page", { url: LINK, pdf_pages: [6, 7] }, "koo");
  ok(r1.isError && /원본이 서버에서 지워져/.test(r1.content[0].text) && /keep_hours/.test(r1.content[0].text) && !r1.content[0].text.includes("eyJ"), "쪽 그림: 지워진 사유·할 일을 알리고 주소는 싣지 않음");
  const r2 = await web.call("fetch_page", { url: LINK, start: 0 }, "koo");
  ok(r2.isError && /원본이 서버에서 지워져/.test(r2.content[0].text), "글 읽기: 같은 안내");
  const r3 = await web.call("fetch_page", { url: "https://www.fsc.go.kr/example-gone.test/x.pdf", pdf_pages: [1], direct_only: true }, "koo");
  ok(r3.isError && !/원본이 서버에서 지워져/.test(r3.content[0].text), "다른 사이트의 404는 종전대로");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
