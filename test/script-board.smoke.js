// 스크립트로 글·첨부 주소를 만드는 게시판 스모크테스트(2026-12-21) — 한국부동산원 보도자료형
//  ① 목록: <a href="javascript:" class="nttInfoBtn" data-id="N"> + $(".nttInfoBtn").click(… attr('data-id') … "/view.do?…&nttSn="+nttSn)
//  ② 글 보기: 문서 뷰어 iframe + 업로드 부품 RAONKUPLOAD.AddUploadedFile(순번, 이름, 경로, 크기, 키) — 첨부 주소가 html에 없음
// 실행: node test/script-board.smoke.js
const usage = require("../lib/usage");
const kv = new Map();
usage.configured = () => true;
usage.pipeline = async cmds => cmds.map(([op, k, ...r]) => {
  if (op === "GET") return kv.get(k) ?? null;
  if (op === "SET") { kv.set(k, r[0]); return "OK"; }
  if (op === "INCR") { const n = (Number(kv.get(k)) || 0) + 1; kv.set(k, String(n)); return n; }
  return 1;
});
const html = require("../lib/html");
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const menu = `<header><nav><ul>${Array.from({ length: 90 }, (_, i) => `<li><a href="/menu/${i}.do">메뉴 ${i}</a></li>`).join("")}</ul></nav></header>`;
const list = `<html><head><title>보도자료</title></head><body>${menu}<div id="contents"><table><tbody>
<tr><td>1</td><td class="al"><a href="javascript:" data-id="118864" class="nttInfoBtn">주간아파트가격동향(20261214기준)</a></td><td><a href='javascript:' class="listFileDown" data-id="118864"><img alt="첨부파일" src="/i.gif"></a></td></tr>
<tr><td>2</td><td class="al"><a href="javascript:" data-id="118850" class="nttInfoBtn">수상 소식</a></td><td></td></tr>
</tbody></table></div>
<script>
$(".nttInfoBtn").click(function() { var nttSn = $(this).attr('data-id'); $("#srchForm").attr('action', "/reb/na/ntt/selectNttInfo.do?mi=9565&bbsId=1154&nttSn="+nttSn).submit(); });
$(".listFileDown").click(function(){ var nttSn = $(this).attr("data-id"); $.ajax({ url: "/reb/na/ntt/fileDownChk.do", success: function(d){ html += "<a href='/reb/common/nttFileDownload.do?fileKey="+item.dwldUrl+"'>"; } }); });
</script></body></html>`;
const view = `<html><head><title>보도자료</title></head><body>${menu}<div id="contents"><h2>보도자료</h2>
<table><tr><td>주간아파트가격동향(20261214기준)</td></tr><tr><td>등록일 2026.12.17.</td></tr></table>
<div class="nttDocViewer"><iframe id="nttDocViewer" src="https://www.reb.or.kr/docview/view/sd" title="첨부파일 문서 뷰어"></iframe></div></div>
<script>function RAONKUPLOAD_CreationComplete(uploadID) {
RAONKUPLOAD.AddUploadedFile('1', '!261217(보도자료)_주간아파트가격동향(20261214기준).hwpx', '', '1108415', '860174588bea5c94d3d20490f96ce2a6', uploadID);
RAONKUPLOAD.AddUploadedFile('2', '!261217(보도자료)_주간아파트가격동향(20261214기준).pdf', '', '1385515', 'e20797cdb0aa32cebbfd0725ebaa00bf', uploadID); }</script>
<footer>저작권 Copyright 한국부동산원</footer></body></html>`;
let gotAttach = "";
global.fetch = async (u) => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u.includes("selectNttInfo.do")) return new Response(view, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  if (u.includes("nttFileDownload.do")) { gotAttach = u; return new Response("전국 아파트 매매가격 변동률 0.00%. " + "주간 동향 본문 ".repeat(80), { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } }); }
  return new Response("", { status: 404 });
};
(async () => {
  // 1. 목록: 클래스 클릭 처리로 여는 글 주소 — 메뉴 링크 80개보다 앞에
  const L = await html.htmlToPage(list, "https://www.reb.or.kr/reb/na/ntt/selectNttList.do?mi=9565&bbsId=1154", true);
  ok(L.links[0] && L.links[0].url === "https://www.reb.or.kr/reb/na/ntt/selectNttInfo.do?mi=9565&bbsId=1154&nttSn=118864" && L.links[0].text === "주간아파트가격동향(20261214기준)", `목록 글 주소: ${L.links[0] && L.links[0].url}`);
  ok(L.links.filter(l => /selectNttInfo/.test(l.url)).length === 2, "글 2개 모두 실음");
  ok(!L.links.some(l => /fileDownChk|nttFileDownload/.test(l.url)), "ajax로 받는 첨부 팝오버 단추는 주소를 지어내지 않음");
  ok(L.notes.some(n => /클릭 처리/.test(n)), "안내 줄");
  // 2. 처리 함수가 없는 클래스는 만들지 않음
  const N = await html.htmlToPage(list.replace(/\$\("\.nttInfoBtn"\)[^\n]*\n/, ""), "https://www.reb.or.kr/x", true);
  ok(!N.links.some(l => /selectNttInfo/.test(l.url)), "클릭 처리 정의가 없으면 글 주소를 만들지 않음");
  // 3. 업로드 부품 첨부: 사이트 틀로 주소, 모르는 사이트는 이름만(못 찾음 안내)
  const V = await html.htmlToPage(view, "https://www.reb.or.kr/reb/na/ntt/selectNttInfo.do?nttSn=118864", true);
  const bt = V.links.filter(l => l.button);
  ok(bt.length === 2 && bt[1].url === "https://www.reb.or.kr/reb/common/nttFileDownload.do?fileKey=e20797cdb0aa32cebbfd0725ebaa00bf" && /\.pdf$/.test(bt[1].text), `부품 첨부 주소: ${bt[1] && bt[1].url}`);
  const O = await html.htmlToPage(view, "https://www.other.go.kr/view.do", true);
  ok(!O.links.some(l => l.button) && O.notes.some(n => /2개는 주소를 스크립트가/.test(n)), "틀 모르는 사이트는 '못 찾음' 2개");
  ok(html.kuploadFiles("RAONKUPLOAD.AddUploadedFile('1', 'a.pdf', '/files/2026/a.pdf', '10', 'k', id);", "https://x.go.kr/v").files[0].url === "https://x.go.kr/files/2026/a.pdf", "경로 칸이 주소면 그 주소");
  // 4. fetch_page: 글이 짧은 뷰어+부품 게시물 → 직접 접속 결과로 첫 첨부를 이어 읽음(렌더 경로로 가지 않음)
  const r = await web.call("fetch_page", { url: "https://www.reb.or.kr/reb/na/ntt/selectNttInfo.do?mi=9565&bbsId=1154&nttSn=118864", direct_only: true }, "test");
  const t = r && r.content && r.content[0] && r.content[0].text || "";
  ok(!r.isError && /첨부 '첨부 파일 .*hwpx'를 이어서 읽었습니다/.test(t) && /0\.00%/.test(t), `첨부 이어 읽기: ${t.slice(0, 120).replace(/\n/g, " ")}`);
  ok(/fileKey=860174588bea5c94d3d20490f96ce2a6/.test(gotAttach), "첨부 받기 주소(부품 키)");
  console.log(`\n${pass} 통과, ${fail} 실패`);
  process.exit(fail ? 1 : 0);
})();
