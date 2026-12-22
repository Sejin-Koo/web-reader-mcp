// 게시글 주소에 pdf_pages·zip_entry를 넣은 경우(2026-12-22) — 가리킨 첨부가 하나로 정해지면 그 첨부를 읽고, 아니면 첨부 목록과 고칠 방법을 안내.
// 실행: node test/page-attach.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
const fs = require("fs"), path = require("path");
const usage = require("../lib/usage");
usage.configured = () => false;
const pdf = fs.readFileSync(path.join(__dirname, "fixtures", "attach-text.pdf"));
const log = [];
const board = (files) => `<html><head><title>보도자료</title></head><body><main><h1>설탕 담합 제재</h1>${"<p>보도자료 본문 문장입니다.</p>".repeat(20)}<ul>${files}</ul></main></body></html>`;
const pages = {
  "/view/one": board(`<li><a href="/dl.do?no=1">260213(조간) 3개 설탕 제조판매 사업자들의 부당한 공동행위 제재.hwp (hwp, 1,012.0KB)</a> <a href="/preview.do?no=1">문서뷰어</a></li><li><a href="/dl.do?no=3">260213(조간) 3개 설탕 제조판매 사업자들의 부당한 공동행위 제재.pdf (pdf, 524.5KB)</a> <a href="/preview.do?no=3">문서뷰어</a></li>`),
  "/view/two": board(`<li><a href="/dl.do?no=3">자료1.pdf</a></li><li><a href="/dl.do?no=4">자료2.pdf</a></li>`),
  "/view/none": `<html><body><div id="app"></div><script src="/app.js"></script></body></html>`
};
global.fetch = async (u, opt) => {
  u = new URL(String(u)); const h = (opt && opt.headers) || {};
  log.push(`${u.pathname}${u.search}|${h.Referer || ""}`);
  if (u.pathname === "/robots.txt") return new Response("", { status: 404 });
  if (/nimbleway|tavily/.test(u.hostname)) return new Response("{}", { status: 500 });
  if (pages[u.pathname]) return new Response(pages[u.pathname], { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  if (u.pathname === "/dl.do" && u.searchParams.get("no") === "3") return new Response(pdf, { status: 200, headers: { "content-type": "application/pdf", "content-disposition": "attachment; filename=\"a.pdf\"" } });
  return new Response("nf", { status: 404, headers: { "content-type": "text/html" } });
};
require("dns").promises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const read = (p, extra) => web.call("fetch_page", Object.assign({ url: "https://s.example.or.kr" + p }, extra || {}), "koo");
const text = r => (r.content && r.content[0] && r.content[0].text) || "";
(async () => {
  let r = await read("/view/one", { zip_entry: "260213(조간) 3개 설탕 제조판매 사업자들의 부당한 공동행위 제재.pdf" });
  ok(!r.isError && /\[게시글 첨부\]/.test(text(r)) && r.structuredContent && r.structuredContent.attach_url === "https://s.example.or.kr/dl.do?no=3" && /첨부 계약서 요약/.test(text(r)), `zip_entry=첨부 이름: 그 첨부 글을 읽음 — ${text(r).slice(0, 90).replace(/\n/g, " ")}`);
  log.length = 0;
  r = await read("/view/one", { pdf_pages: [1] });
  ok(!r.isError && /\[게시글 첨부\]/.test(text(r)) && (r.content || []).some(c => c.type === "image"), `pdf_pages: PDF 첨부가 하나면 그 첨부 쪽 그림 — ${text(r).slice(0, 60).replace(/\n/g, " ")}`);
  r = await read("/view/two", { pdf_pages: [1] });
  ok(r.isError && /웹페이지/.test(text(r)) && /자료1\.pdf → https:\/\/s\.example\.or\.kr\/dl\.do\?no=3/.test(text(r)) && /자료2\.pdf/.test(text(r)), "PDF 첨부가 둘 이상이면 고르지 않고 첨부 목록 안내");
  r = await read("/view/none", { pdf_pages: [1] });
  ok(r.isError && /웹페이지/.test(text(r)) && /links=true/.test(text(r)), "첨부가 없는 화면은 links=true로 찾으라는 안내");
  r = await read("/view/one", { zip_entry: "없는파일이름.pdf" });
  ok(r.isError && /웹페이지/.test(text(r)) && /이 페이지의 첨부/.test(text(r)), "이름이 맞는 첨부가 없으면 첨부 목록 안내");
  r = await read("/dl.do?no=3", { pdf_pages: [1] });
  ok(!r.isError && !/\[게시글 첨부\]/.test(text(r)), "파일 주소는 전과 같음");
  console.log(`\n통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})();
