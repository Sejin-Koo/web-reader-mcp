// 문서 파일 주소가 직접 접속에서 간헐로 시간 초과되고, 대체 경로가 파일 바이트를 깨진 글자로 돌려주는 경우(2026-12-22 해관총서 xls)
// + 한국인터넷진흥원 게시판 첨부 단추(fnPostAttachDownload) 주소 찾기
// 실행: node test/binary-fallback.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
const XLSX = require("xlsx");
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
const garbage = "\u0871&gt;  @\\\\p Windows (u7b Ba==ilo$-8X@\"" + "1\\[SO".repeat(300);
const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["국가", "11월"], ["총액", 741912.9], ["한국", 45000.5]]), "총값표");
const xls = XLSX.write(wb, { type: "buffer", bookType: "biff8" });
let failFirst = 0, calls = [];
const abort = () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; };
global.fetch = async u => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u.includes("nimbleway")) { calls.push("nimble"); return new Response(JSON.stringify({ status: "success", data: { markdown: garbage } }), { status: 200, headers: { "content-type": "application/json" } }); }
  if (u.includes("tavily")) { calls.push("tavily"); return new Response(JSON.stringify({ results: [{ url: u, raw_content: garbage }] }), { status: 200, headers: { "content-type": "application/json" } }); }
  calls.push("direct"); if (failFirst-- > 0) abort();
  return new Response(xls, { status: 200, headers: { "content-type": "application/vnd.ms-excel" } });
};
const html = require("../lib/html"), web = require("../lib/web");
const G = web._test.binaryGarbage;
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const U = "http://www.customs.gov.cn/customs/attachDir/2026/12/a.xls";
(async () => {
  ok(G(garbage) && G("PK\u0003\u0004 [Content_Types].xml") && G("%PDF-1.7 1 0 obj <</Type /Catalog>>"), "깨진 파일 글 판정");
  ok(!G("PK 마켓 2026년 매출 1조원") && !G("") && !G("关于进出口商品主要国别总值表 741,912.9") && !G("%PDF-1.7 형식 설명 글입니다"), "정상 글은 판정하지 않음");
  // 1. 첫 시도만 시간 초과 → 다시 받아 읽음, 유료 경로 없음
  failFirst = 1; calls = [];
  let r = await web.call("fetch_page", { url: U }, "tester"), t = r.content[0].text;
  ok(!r.isError && /741,?912\.9/.test(t) && calls.join() === "direct,direct", `한 번 더 받아 표를 읽음(${calls.join()})`);
  // 2. 계속 시간 초과 → 깨진 글을 본문으로 내지 않고 실패로, Nimble 안 부름, 보관 안 함
  failFirst = 9; calls = [];
  r = await web.call("fetch_page", { url: U + "?b=1" }, "tester"); t = r.content[0].text;
  ok(r.isError && /깨진 글자로 와서 쓰지 않음/.test(t) && !/\u0871/.test(t), "깨진 글을 내지 않고 실패로 알림");
  ok(!calls.includes("nimble") && /한 번 더 부를 것/.test(t), `Nimble 건너뜀·다시 부르기 안내(${calls.join()})`);
  ok(![...kv.keys()].some(k => k.startsWith("w:pc:")), "깨진 글을 보관하지 않음");
  // 3. 고치기 전에 보관된 깨진 글은 버리고 다시 받음
  const href = U + "?c=1", key = "w:pc:" + require("crypto").createHash("sha1").update(href).digest("hex").slice(0, 16);
  kv.set(key, JSON.stringify({ href, savedAt: Date.now(), via: "tavily", url: href, text: garbage })); failFirst = 0; calls = [];
  r = await web.call("fetch_page", { url: href, direct_only: true }, "tester");
  ok(!r.isError && /741,?912\.9/.test(r.content[0].text), "깨진 보관본을 버리고 직접 받음");
  // 4. 한국인터넷진흥원 첨부 단추
  const page = `<html><body><div class="board_detail_attach"><ul><li><a href="#fnPostAttachDownload" onclick="javascript:fnPostAttachDownload(403, '10977', 1, 'KO');" title="첨부파일 다운로드">입찰공고.hwpx (100KB)</a> <a href="#x" onclick="javascript:doDocumentPreview('403','10977','1');" title="입찰공고.hwpx 새창열림"><img alt="미리보기"></a></li>
<li><a href="#fnPostAttachDownload" onclick="javascript:fnPostAttachDownload(403, '10977', 2, 'KO');" title="첨부파일 다운로드">[제안요청서].hwpx (388KB)</a></li></ul></div>
<dl class="ft_data"><dd><a href="#fnPostAttachDownload" onclick="javascript:fnPostAttachDownload(99999999, 1, 1, 'KO');" title="소개자료 다운로드 국문">KR</a></dd></dl></body></html>`;
  const base = "https://www.kisa.or.kr/403/form?postSeq=10977";
  const L = await html.htmlToPage(page, base, true), b = L.links.filter(l => l.button);
  ok(b.length === 2 && b[1].url === "https://www.kisa.or.kr/post/fileDownload?menuSeq=403&postSeq=10977&attachSeq=2" && /제안요청서/.test(b[1].text), `첨부 주소 ${b.length}개: ${b[1] && b[1].url}`);
  ok(!L.notes.some(n => /찾지 못함/.test(n)), "'찾지 못함' 안내 없음(바닥글 소개 자료는 세지 않음)");
  ok(html.knownAttach(page, base).length === 2 && html.knownAttach(page, "https://www.other.or.kr/1").length === 0, "링크 목록 없이도 주소 안내, 다른 사이트에는 만들지 않음");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
