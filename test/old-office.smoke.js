// 구형 .doc·.ppt 읽기(2026-12-16): 종류 판별과, 변환 서버(LibreOffice to=docx)를 흉내 낸 로컬 서버로 읽기 흐름을 본다.
// 실제 변환 서버 시험: HWP_RENDER_URL·HWP_RENDER_KEY를 주고 OLD_OFFICE_LIVE=1로 돌린다.
const assert = require("assert");
const fs = require("fs"), path = require("path"), http = require("http");
const JSZip = require("jszip");
(async () => {
  const doc = fs.readFileSync(path.join(__dirname, "fixtures", "old-word-table.doc"));
  const docs = require("../lib/docs");
  assert.strictEqual(docs.oleKind(doc), "doc");
  assert.strictEqual(docs.oleKind(Buffer.from("PK\x03\x04")), null);
  let srv = null;
  if (!process.env.OLD_OFFICE_LIVE) {
    // 흉내 서버: to=docx 요청에 작은 docx(표 1개)를 돌려준다
    const z = new JSZip();
    z.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    z.file("word/document.xml", '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>현장설명회 안내</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>주차</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>32면</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
    const out = await z.generateAsync({ type: "nodebuffer" });
    srv = http.createServer((req, res) => { const ok = /to=docx/.test(req.url) && /k=tk/.test(req.url); req.resume(); req.on("end", () => { res.writeHead(ok ? 200 : 400); res.end(ok ? out : "{}"); }); });
    await new Promise(r => srv.listen(0, r));
    process.env.HWP_RENDER_URL = `http://127.0.0.1:${srv.address().port}`; process.env.HWP_RENDER_KEY = "tk";
  }
  const r = await docs.fileToText(doc);
  assert.strictEqual(r.kind, "doc");
  assert.ok(/구형 워드/.test(r.notes[0]), "구형 안내");
  assert.ok(/\| 주차 \| 32면 \|/.test(r.text), "표: " + r.text);
  if (srv) srv.close();
  console.log("old-office ok");
})().catch(e => { console.error(e); process.exit(1); });
