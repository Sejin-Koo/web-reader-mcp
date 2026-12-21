// 스크립트로 그리는 표(빈 자리)·심평원 첨부 단추·인증마크 링크·빈 렌더 3차 재시도(2026-12-21). 실행: node test/script-grid.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
require("dns").promises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
const usage = require("../lib/usage");
const kv = new Map();
usage.configured = () => true;
usage.pipeline = async cmds => cmds.map(([op, k, ...r]) => {
  if (op === "GET") return kv.get(k) ?? null;
  if (op === "SET") { kv.set(k, r[0]); return "OK"; }
  if (op === "INCR") { const n = (Number(kv.get(k)) || 0) + 1; kv.set(k, String(n)); return n; }
  if (op === "DECR") { const n = (Number(kv.get(k)) || 0) - 1; kv.set(k, String(n)); return n; }
  return 1;
});
const body = "이 통계는 매월 말에 갱신하며 시간대별 가격을 수요예측량으로 가중평균한 참고 자료입니다. ".repeat(8);
const shell = (grid) => `<html><head><title>가중평균SMP</title><script>rMateGridH5.create("grid1", "gridHolder", jsVars, "100%", "100%");</script></head><body><h1>가중평균SMP</h1><p>(단위 : 원/kWh)</p><div id="gridHolder"><!--자리-->${grid}</div><p>${body}</p></body></html>`;
const it = (x, y, t, hid) => `<span class="rMateH5__DataGridItemRenderer c" style="position: absolute; ${hid ? "visibility: hidden; " : ""}left: ${x}px; top: ${y}px;">${t}</span>`;
const hd = (x, w, y, t) => `<div class="rMateH5__DataGridHeaderRenderer h" style="position: absolute; width: ${w}px; left: ${x}px; top: ${y}px;"><span style="left: 8px; top: 0px;">${t}</span></div>`;
// 열 순서와 다르게(값 → 기간) 놓인 칸, 숨은 칸 포함
const cells = it(100, 78, "110.05") + it(300, 78, "107.28") + it(100, 109, "119.02") + it(300, 109, "118.97") + hd(100, 200, 30, "육지") + hd(300, 200, 30, "제주") + hd(100, 400, 9, "SMP") + hd(0, 100, 9, "기간") + it(0, 40, "0.00", true) + it(0, 78, "2026/10") + it(0, 109, "2026/09");
const hira = `<html><head><title>약제급여목록표</title></head><body><div class="viewCont"><p>${body}</p><li>목록표 1부 <a href="#none" onclick="downLoadBbs('1','1712','1','59');" class="btn_file">첨부파일 다운로드</a></li></div><div><a href="/images/isms.pdf" target="_blank" title="새창으로 다운로드 열기"><img src="/i/isms.png" alt="isms 마크"></a><a href="/images/ISO27001_27701.pdf"><img src="/i/iso.png" alt=""></a></div></body></html>`;
let calls = [], emptyFirst = 0;
global.fetch = async (u, o) => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u.includes("nimbleway")) {
    const b = JSON.parse(o.body); calls.push(b);
    if (b.url.includes("customs")) { const full = calls.length > emptyFirst; return new Response(JSON.stringify({ status: "success", data: { markdown: full ? "# 제목\n" + "본문 글 ".repeat(100) : "", html: "" }, url: b.url }), { status: 200 }); }
    return new Response(JSON.stringify({ status: "success", data: { markdown: "x", html: shell(b.url.includes("nogrid") ? "" : cells) }, url: b.url }), { status: 200 });
  }
  if (u.includes("tavily")) return new Response("{}", { status: 500 });
  if (u.includes("customs")) return new Response("", { status: 412 });
  if (/images\/.*\.pdf/.test(u)) throw new Error("인증마크 파일을 읽으면 안 됨");
  const h = u.includes("hira") ? hira : shell("");
  return new Response(h, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
};
const web = require("../lib/web"), html = require("../lib/html");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
(async () => {
  let r = await web.call("fetch_page", { url: "https://epsis.kpx.or.kr/a.do" }, "t"); let t = r.content[0].text;
  ok(/\| 기간 \| SMP \/ 육지 \| SMP \/ 제주 \|/.test(t) && /\| 2026\/10 \| 110\.05 \| 107\.28 \|/.test(t) && /\| 2026\/09 \| 119\.02 \| 118\.97 \|/.test(t), "렌더한 화면의 좌표 칸을 표로 맞춤");
  ok(calls.length === 1 && calls[0].browser_actions && calls[0].browser_actions[0].wait === "6s", "렌더는 한 번(6초 기다림)");
  r = await web.call("fetch_page", { url: "https://epsis.kpx.or.kr/a.do" }, "t"); ok(calls.length === 1 && /110\.05/.test(r.content[0].text), "두 번째는 보관본(다시 렌더하지 않음)");
  r = await web.call("fetch_page", { url: "https://epsis.kpx.or.kr/b.do", direct_only: true }, "t"); t = r.content[0].text;
  ok(calls.length === 1 && /표 자리 1개가 비어 있습니다\(direct_only/.test(t), "direct_only면 렌더하지 않고 빈 표를 알림");
  r = await web.call("fetch_page", { url: "https://epsis.kpx.or.kr/nogrid.do" }, "t"); ok(/렌더 화면에서도 표를 꺼내지 못함/.test(r.content[0].text), "렌더해도 표가 없으면 알림");
  ok(!(await html.emptyGrids(shell("<table><tr><td>1</td></tr></table>"))).length && !(await html.emptyGrids("<div id=gridHolder></div>")).length, "값이 있거나 만드는 호출이 없으면 빈 표로 보지 않음");
  ok(!(await html.gridTables(`<div id="g">${it(0, 1, "1")}${it(9, 1, "2")}${hd(0, 5, 0, "가")}</div>`, ["g"])).length, "이름표 없는 열이 있으면 표로 내지 않음");
  const n = calls.length;
  r = await web.call("fetch_page", { url: "https://www.hira.or.kr/bbsDummyKR.do?brdBltNo=1712" }, "t"); t = r.content[0].text;
  ok(calls.length === n && t.includes("https://www.hira.or.kr/bbs/bbsCDownLoad.do?apndNo=1&apndBrdBltNo=1712&apndBrdTyNo=1&apndBltNo=59") && !/isms\.pdf|ISO27001|이어서 읽었습니다/.test(t), "심평원 첨부 주소를 알리고 인증마크 파일은 붙이지 않음");
  ok(!html.knownAttach(hira, "https://x.go.kr/a").length, "다른 사이트의 같은 이름 함수에는 주소를 만들지 않음");
  calls = []; emptyFirst = 2;
  r = await web.call("fetch_page", { url: "http://www.customs.gov.cn/tjs/1.html" }, "t"); ok(calls.length === 3 && calls[2].browser_actions[0].wait === "8s" && !r.isError, "두 번 비면 새로 한 번 더 렌더");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
