// 압축 묶음(zip) 첨부·엑셀 백분율 서식·읽을 수 없는 바이너리의 대체 경로 생략 스모크테스트. 실행: node test/archive.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
const JSZip = require("jszip");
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
const docs = require("../lib/docs");
let paidCalls = 0, zipBuf = null;
global.fetch = async (u) => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u.includes("nimbleway") || u.includes("tavily")) { paidCalls++; return new Response("{}", { status: 500 }); }
  if (u.includes("/bundle")) return new Response(zipBuf, { status: 200, headers: { "content-type": "application/x-msdownload", "content-disposition": "attachment; filename=\"bundle.zip\"" } });
  if (u.includes("/program")) return new Response(Buffer.from("MZ\x90\x00" + "x".repeat(500)), { status: 200, headers: { "content-type": "application/x-msdownload", "content-disposition": "attachment; filename=\"setup.exe\"" } });
  return new Response("<html><body></body></html>", { status: 200, headers: { "content-type": "text/html" } });
};
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
function xlsx(cells) {
  const z = new JSZip();
  z.file("xl/workbook.xml", '<workbook><sheets><sheet name="표" sheetId="1" r:id="rId1"/></sheets></workbook>');
  z.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  z.file("xl/styles.xml", '<styleSheet><numFmts><numFmt numFmtId="180" formatCode="0.0%"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="10"/><xf numFmtId="180"/></cellXfs></styleSheet>');
  z.file("xl/worksheets/sheet1.xml", `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`);
  return z.generateAsync({ type: "nodebuffer" });
}
(async () => {
  // 엑셀 서식
  const x = await docs.fileToText(await xlsx('<c r="A1"><v>1.5459723352318959E-2</v></c><c r="B1" s="1"><v>-0.04</v></c><c r="C1" s="2"><v>0.155</v></c><c r="D1"><v>3501.811699</v></c>'));
  ok(/\| 0\.01546 \|/.test(x.text), "지수 표기 값은 일반 소수로");
  ok(/\| -4\.00% \|/.test(x.text) && /\| 15\.5% \|/.test(x.text), "백분율 서식 칸은 %로(기본 10·사용자 0.0%)");
  ok(/\| 3501\.811699 \|/.test(x.text), "보통 수는 그대로");
  // zip 묶음
  const inner = new JSZip(); inner.file("word/document.xml", '<w:document><w:body><w:p><w:r><w:t>건설업종 표준하도급계약서</w:t></w:r></w:p></w:body></w:document>');
  const z = new JSZip();
  z.file("서식/건설업.docx", await inner.generateAsync({ type: "nodebuffer" }));
  z.file("서식/요율.xlsx", await xlsx('<c r="A1" s="2"><v>0.031</v></c>'));
  z.file("__MACOSX/._건설업.docx", "x"); z.file("logo.png", Buffer.from([1, 2]));
  zipBuf = await z.generateAsync({ type: "nodebuffer" });
  const r = await docs.fileToText(zipBuf);
  ok(r.kind === "zip" && /문서 2개를 읽음/.test(r.text), "묶음 안 문서 2개를 읽음");
  ok(/### 파일 1: 서식\/건설업\.docx \(워드 문서\)\n\n건설업종 표준하도급계약서/.test(r.text) && /3\.1%/.test(r.text), "파일마다 제목 아래 본문(워드·엑셀)");
  { const m = [...r.text.matchAll(/- (파일 \d+: [^\n]*?) — start=(\d+)/g)];
    ok(m.length === 2 && m.every(x => r.text.slice(Number(x[2])).startsWith("### " + x[1])), "목차의 start 위치가 각 파일 제목을 가리킴"); }
  ok(!/MACOSX/.test(r.text) && r.notes.some(n => /logo\.png/.test(n)), "맥 찌꺼기는 빼고 그림 파일은 알림만");
  const w = await web.call("fetch_page", { url: "https://www.ftc.go.kr/bundle?atchmnflNo=1" }, "koo");
  ok(!w.isError && /\[압축 묶음\]/.test(w.content[0].text) && /건설업종 표준하도급계약서/.test(w.content[0].text) && paidCalls === 0, "fetch_page가 zip 첨부를 직접 읽음(유료 호출 0)");
  // 읽을 수 없는 바이너리는 대체 경로를 부르지 않는다
  const e = await web.call("fetch_page", { url: "https://www.ftc.go.kr/program?id=1" }, "koo");
  ok(e.isError && /대체 경로도 파일은 읽지 못하므로/.test(e.content[0].text) && paidCalls === 0, `읽을 수 없는 바이너리는 유료 대체 경로 생략(유료 호출 ${paidCalls}회)`);
  ok(![...kv.keys()].some(k => /paidfetch/.test(k) && Number(kv.get(k)) > 0), "유료 읽기 한도를 쓰지 않음");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
