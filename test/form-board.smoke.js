// 양식(form)을 보내 글·첨부를 여는 게시판 스모크테스트(2026-12-23) — 오피넷 유가 동향형
//  ① 글 열기: <td onclick="go_detail('2058')"> + function go_detail(b){ $("#BORD_SN").val(b); $("#ofdoptdVo").attr({"action":"/…Detail.do"}).submit(); }
//  ② 첨부: <a href="#" onclick="do_download('/opifile/doptd/','…(1).pdf')"> + function do_download(p, n){ $("#downPath").val(p); … attr({"action":"/download.do"}).submit(); }
//     양식은 POST — GET으로 같은 칸을 보내면 '파일 없음' 화면(2026-12-23 실측). 파일 이름에 괄호가 들어 있다.
// 실행: node test/form-board.smoke.js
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
const list = `<html><head><title>유가 동향</title><script>
function go_detail(bord_sn){
  $("#BORD_SN").val(bord_sn);
  NetFunnel_Action({action_id:'B6'}, function(ev, ret) { $("#ofdoptdVo").attr({"action":"/user/ofdoptd/getOfdoptdDetail.do"}).submit(); });
}
function fn_egov_link_page(pageNo){ document.frm.pageIndex.value = pageNo; document.frm.action = "/user/ofdoptd/getOfdoptdSelect.do"; document.frm.submit(); }
function do_download(filePath, fileName){ $("#downPath").val(filePath); $("#downName").val(fileName); $("#DownloadVo").attr({"action":"/download.do"}).submit(); }
function do_print(x){ window.print(); }
</script></head><body>${menu}<div id="contents">
<form id="ofdoptdVo" name="frm" action="/user/ofdoptd/getOfdoptdSelect.do" method="post"><input id="BORD_SN" name="BORD_SN" type="hidden" value="0"/><input id="pageIndex" name="pageIndex" type="hidden" value="1"/></form>
<table><tbody>
<tr><td>1553</td><td style="cursor:pointer;" onclick="go_detail('2058')" title="2026년 12월 3주 국내 유가 동향"><a href="#">2026년 12월 3주 국내 유가 동향</a></td>
<td><a href="#" onclick="do_download('/opifile/doptd/','주간국내유가동향_12월_3주(1).pdf')"><img src="/i.gif" alt="주간국내유가동향_12월_3주(1).pdf" /></a></td></tr>
<tr><td>1552</td><td><a class="t" href="javascript:go_detail(2056)">2026년 12월 2주 국내 유가 동향</a></td><td><a href="#" onclick="do_print(1)">인쇄</a></td></tr>
</tbody></table>
<a href="#" onclick="fn_egov_link_page(2)">2</a>
<form id="DownloadVo" action="/user/ofdoptd/getOfdoptdSelect.do" method="post"><input type="hidden" name="filePath" id="downPath" /><input type="hidden" name="fileName" id="downName" /></form>
</div></body></html>`;
let posted = null;
global.fetch = async (u, o) => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u === "https://www.opinet.co.kr/download.do") {
    if (o && o.method === "POST") { posted = { body: String(o.body), ct: o.headers && o.headers["Content-Type"] }; return new Response("2026년 12월 3주 보통휘발유 주간 평균 1,833.5원/리터. " + "주간 동향 본문 ".repeat(80), { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } }); }
    return new Response("<html><body>[DOWNLOAD] File does not exist.</body></html>", { status: 200, headers: { "content-type": "text/html" } });
  }
  return new Response("", { status: 404 });
};
(async () => {
  const L = await html.htmlToPage(list, "https://www.opinet.co.kr/user/ofdoptd/getOfdoptdSelect.do", true);
  const att = L.links.filter(l => l.button);
  ok(att.length === 1 && /^https:\/\/www\.opinet\.co\.kr\/download\.do\?filePath=\/opifile\/doptd\/&fileName=.+%EC%A3%BC\(1\)\.pdf#post$/.test(att[0].url), `첨부 단추 → POST 양식 주소(괄호 든 파일 이름): ${att[0] && att[0].url}`);
  ok(!L.links.some(l => /\/opifile\/doptd\/$/.test(l.url)), "경로 조각만 있는 인자를 첨부 주소로 싣지 않음");
  const d1 = L.links.find(l => /BORD_SN=2058/.test(l.url)), d2 = L.links.find(l => /BORD_SN=2056/.test(l.url));
  ok(d1 && d1.url === "https://www.opinet.co.kr/user/ofdoptd/getOfdoptdDetail.do?BORD_SN=2058&pageIndex=1#post" && /12월 3주/.test(d1.text), `글 주소(td onclick): ${d1 && d1.url}`);
  ok(d2 && /getOfdoptdDetail\.do\?BORD_SN=2056/.test(d2.url) && /12월 2주/.test(d2.text), "글 주소(javascript: 링크)");
  ok(L.links.some(l => /getOfdoptdSelect\.do\?BORD_SN=0&pageIndex=2#post$/.test(l.url)), "쪽 이동(document.frm.x.value) 주소");
  ok(!L.links.some(l => /print/i.test(l.url)), "양식을 보내지 않는 함수는 주소를 만들지 않음");
  ok(L.notes.some(n => /#post/.test(n)), "#post 안내 줄");
  ok(L.links.findIndex(l => /BORD_SN=2058/.test(l.url)) < L.links.findIndex(l => /\/menu\//.test(l.url)), "본문 글 주소가 메뉴보다 앞");
  // 클래스 클릭 처리가 data 값을 숨은 칸에 넣고 양식을 보내는 게시판(관세청 보도자료형)
  const cus = `<html><body>${menu}<div id="contents"><form id="srchForm" method="post" action="/kcs/na/ntt/selectNttList.do"><input type="hidden" id="bbsId" name="bbsId" value="1362"><input type="hidden" id="nttSn" name="nttSn" value=""><input type="hidden" id="nttSnUrl" name="nttSnUrl" value=""><input type="hidden" id="mi" name="mi" value="2891"></form>
<table><tr><td><a href="javascript:" data-mi="2891" data-bbs="1362" data-id="10187206" data-url="2f68250c" class="nttInfoBtn" title="수출입 현황">2026년 12월 1일 ~ 12월 20일 수출입 현황 [잠정치]</a></td></tr></table></div>
<script>$(".nttInfoBtn").click(function() { var mi = $(this).attr('data-mi'); var nttSn = $(this).attr('data-id'); var nttSnUrl = $(this).attr('data-url'); var bbsId = $(this).attr('data-bbs'); var orgBbsId = $("#bbsId").val(); $("#nttSn").val(nttSn); $("#nttSnUrl").val(nttSnUrl); if (orgBbsId == "1363") { $("#mi").val(miMap[bbsId]); } $("#srchForm").attr('action', "/kcs/na/ntt/selectNttInfo.do").submit(); });</script></body></html>`;
  const C = await html.htmlToPage(cus, "https://www.customs.go.kr/kcs/na/ntt/selectNttList.do?mi=2891&bbsId=1362", true);
  ok(C.links[0] && C.links[0].url === "https://www.customs.go.kr/kcs/na/ntt/selectNttInfo.do?bbsId=1362&nttSn=10187206&nttSnUrl=2f68250c&mi=2891#post" && /수출입 현황/.test(C.links[0].text), `클래스 처리 + 양식 글 주소: ${C.links[0] && C.links[0].url}`);
  // 양식이 없으면 만들지 않는다
  const N = await html.htmlToPage(list.replace(/<form id="DownloadVo"[\s\S]*?<\/form>/, ""), "https://www.opinet.co.kr/x", true);
  ok(!N.links.some(l => /download\.do/.test(l.url)), "양식이 없으면 첨부 주소를 만들지 않음");
  // fetch_page: #post 주소는 같은 칸을 POST로 보내 받는다
  const r = await web.call("fetch_page", { url: att[0].url, direct_only: true }, "test");
  const t = (r && r.content && r.content[0] && r.content[0].text) || "";
  ok(!r.isError && /1,833\.5원/.test(t), `POST로 받음: ${t.slice(0, 80).replace(/\n/g, " ")}`);
  ok(posted && /^filePath=\/opifile\/doptd\/&fileName=%EC/.test(posted.body) && posted.ct === "application/x-www-form-urlencoded", `보낸 양식 본문: ${posted && posted.body.slice(0, 60)}`);
  posted = null;
  const g = await web.call("fetch_page", { url: att[0].url.replace(/#post$/, ""), direct_only: true }, "test");
  ok(posted === null && !/1,833\.5원/.test((g.content[0] || {}).text || ""), "#post가 없으면 POST하지 않음(GET)");
  console.log(`\n${pass} 통과, ${fail} 실패`);
  process.exit(fail ? 1 : 0);
})();
