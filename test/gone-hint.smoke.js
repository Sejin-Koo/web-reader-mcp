// 404 안내 스모크테스트 — 없는 주소면 같은 사이트에서 실제로 열리는 주소를 붙이는지. 실행: node test/gone-hint.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
const H = b => new Response(b, { status: 200, headers: { "content-type": "text/html" } });
const nav = "<html><head><title>홈</title></head><body><nav><a href='/ko/project'>PROJECTS</a><a href='/ko/about'>ABOUT</a><a href='https://other.example.org/x'>외부</a></nav><p>" + "소개 ".repeat(200) + "</p></body></html>";
global.fetch = async u => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u.includes("nimbleway") || u.includes("tavily")) return new Response(JSON.stringify({ detail: "404 page not found" }), { status: 404, headers: { "content-type": "application/json" } });
  if (u === "https://www.krx.co.kr/ko") return H(nav);
  if (u === "https://www.fsc.go.kr/forbidden") return new Response("no", { status: 403 });
  return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
};
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
(async () => {
  const t1 = (await web.call("fetch_page", { url: "https://www.krx.co.kr/ko/work" }, "koo")).content[0].text;
  ok(/페이지가 없습니다\(HTTP 404/.test(t1) && /PROJECTS — https:\/\/www\.krx\.co\.kr\/ko\/project/.test(t1), "404면 윗단 페이지의 실제 주소를 붙임");
  ok(!/other\.example\.org/.test(t1) && !/브라우저로 이 주소/.test(t1), "다른 사이트 링크·브라우저로 다시 열라는 안내는 빼기");
  const t2 = (await web.call("fetch_page", { url: "https://www.krx.co.kr/ko/none", direct_only: true }, "koo")).content[0].text;
  ok(/\/ko\/about/.test(t2) && /direct_only/.test(t2), "direct_only 실패에도 같은 안내");
  const r3 = await web.call("fetch_page", { url: "https://www.fsc.go.kr/gone" }, "koo");
  ok(r3.isError && /페이지가 없습니다/.test(r3.content[0].text) && !/실제로 걸려 있는/.test(r3.content[0].text), "윗단도 못 열면 없는 주소라는 안내만");
  const t4 = (await web.call("fetch_page", { url: "https://www.fsc.go.kr/forbidden" }, "koo")).content[0].text;
  ok(!/페이지가 없습니다/.test(t4) && /브라우저/.test(t4), "403은 종전 안내 그대로");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
