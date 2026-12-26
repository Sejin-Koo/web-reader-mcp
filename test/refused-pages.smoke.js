// 서버 접속을 거절하는 사이트의 PDF 쪽 그림 안내(2026-12-27). 실행: node test/refused-pages.smoke.js
let status = 403;
global.fetch = async u => String(u).endsWith("/robots.txt") ? new Response("", { status: 404 }) : new Response("거절", { status });
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
(async () => {
  const go = async url => (await web.call("fetch_page", { url, pdf_pages: [4] }, "tester")).content[0].text;
  let t = await go("https://open.krx.co.kr/a.pdf");
  ok(/거절했습니다/.test(t) && /되풀이하지/.test(t) && /get_krx_rule_fulltext/.test(t), "거래소 403: 거절·되풀이 금지·정식 경로");
  t = await go("https://example.com/a.pdf");
  ok(/거절했습니다/.test(t) && !/거래소/.test(t), "다른 사이트 403: 거래소 안내 없음");
  status = 404; t = await go("https://example.com/b.pdf");
  ok(!/거절했습니다/.test(t) && /HTTP 404/.test(t), "404는 종전 안내");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})();
