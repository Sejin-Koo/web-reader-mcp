// 삽입 개체 읽기(2026-12-14) — 시험 파일을 그 자리에서 만든다: 워드 안에 Word 문서(내장 .docx)·패키지 첨부(Ole10Native PDF)·구형 워드(.doc 자리),
// 파워포인트 슬라이드 안에 엑셀 개체
const fs = require("fs"), path = require("path"), JSZip = require("jszip"), CFB = require("cfb");
const { fileToText } = require("../lib/docs");
const { ole10Native } = require("../lib/embedded");
const fx = (n) => fs.readFileSync(path.join(__dirname, "fixtures", n));
function ole10(name, data) {
  const nb = Buffer.isBuffer(name) ? name : Buffer.from(name, "latin1");
  const head = Buffer.concat([Buffer.from([2, 0]), nb, Buffer.from([0]), Buffer.from("C:\\tmp\\", "latin1"), nb, Buffer.from([0, 0, 0, 3, 0])]);
  const tmp = Buffer.concat([Buffer.from("C:\\tmp\\", "latin1"), nb, Buffer.from([0])]), tl = Buffer.alloc(4); tl.writeUInt32LE(tmp.length);
  const dl = Buffer.alloc(4); dl.writeUInt32LE(data.length);
  const body = Buffer.concat([head, tl, tmp, dl, data]); const tot = Buffer.alloc(4); tot.writeUInt32LE(body.length);
  return Buffer.concat([tot, body]);
}
function cfbWith(streams) { const c = CFB.utils.cfb_new(); for (const [n, b] of Object.entries(streams)) CFB.utils.cfb_add(c, "/" + n, b); return Buffer.from(CFB.write(c, { type: "buffer" })); }
const objXml = (rid, prog) => `<w:p><w:r><w:object w:dxaOrig="1440" w:dyaOrig="720"><v:shape id="_x${rid}" type="#_x0000_t75" style="width:72pt;height:36pt" o:ole=""><v:imagedata o:title=""/></v:shape><o:OLEObject Type="Embed" ProgID="${prog}" ShapeID="_x${rid}" DrawAspect="Icon" ObjectID="_1${rid.slice(3)}" r:id="${rid}"/></w:object></w:r></w:p>`;
(async () => {
  let ok = 0, bad = 0; const chk = (c, m) => { if (c) ok++; else { bad++; console.log("  실패", m); } };
  // 패키지 구조 해석
  const p = ole10Native(ole10("a.pdf", Buffer.from("%PDF-x")));
  chk(p && p.name === "a.pdf" && p.data.toString() === "%PDF-x", "Ole10Native 해석");
  // 워드
  const z = await JSZip.loadAsync(fx("docx-stylenum.docx"));
  z.file("word/embeddings/Microsoft_Word_Document.docx", fx("docx-stylenum.docx"));
  z.file("word/embeddings/oleObject1.bin", cfbWith({ "\u0001Ole10Native": ole10(Buffer.from("bdbac4b52e706466", "hex") /* '스캔.pdf' CP949 */, fx("attach-text.pdf")) }));
  z.file("word/embeddings/oleObject2.bin", cfbWith({ WordDocument: Buffer.alloc(600, 1) }));
  let rels = await z.file("word/_rels/document.xml.rels").async("string");
  rels = rels.replace("</Relationships>", '<Relationship Id="rIdE1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="embeddings/Microsoft_Word_Document.docx"/><Relationship Id="rIdE2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject1.bin"/><Relationship Id="rIdE3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject2.bin"/></Relationships>');
  z.file("word/_rels/document.xml.rels", rels);
  let doc = await z.file("word/document.xml").async("string");
  doc = doc.replace("<w:body>", "<w:body>" + objXml("rIdE1", "Word.Document.12") + objXml("rIdE2", "Package") + objXml("rIdE3", "Word.Document.8"));
  if (!/xmlns:o=/.test(doc)) doc = doc.replace("<w:document ", '<w:document xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:v="urn:schemas-microsoft-com:vml" ');
  z.file("word/document.xml", doc);
  const r = await fileToText(await z.generateAsync({ type: "nodebuffer" }), "embed.docx");
  chk(/\[삽입 개체 1 — Word 문서\(Word\.Document\.12\)의 내용[\s\S]*1\.1 배경[\s\S]*\[삽입 개체 끝\]/.test(r.text), "내장 Word 문서 내용");
  chk(/\[삽입 개체 2 — 첨부 파일 '스캔\.pdf'\(Package\)의 내용[\s\S]*1,250,000/.test(r.text), "패키지 첨부 PDF");
  chk(/\[삽입 개체 3 — 구형 Word 문서\(Word\.Document\.8\) — \.doc 형식은 읽지 못함\]/.test(r.text), "구형 .doc 개체 표시");
  // 파워포인트 — 슬라이드에 엑셀 개체(내장 .xlsx 대신 워드 문서로 시험: 형식 판별은 확장자)
  const pz = new JSZip();
  pz.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  pz.file("ppt/slides/slide1.xml", '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>실적 요약</a:t></a:r></a:p></p:txBody></p:sp><p:graphicFrame><a:graphic><a:graphicData><p:oleObj progId="Word.Document.12" r:id="rId9"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>');
  pz.file("ppt/slides/_rels/slide1.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../embeddings/Microsoft_Word_Document1.docx"/></Relationships>');
  pz.file("ppt/embeddings/Microsoft_Word_Document1.docx", fx("docx-stylenum.docx"));
  const pr = await fileToText(await pz.generateAsync({ type: "nodebuffer" }), "embed.pptx");
  chk(/\[슬라이드 1\][\s\S]*실적 요약[\s\S]*\[삽입 개체 1 — Word 문서의 내용[\s\S]*2\. 분석/.test(pr.text), "PPT 슬라이드 삽입 개체");
  console.log(`통과 ${ok} / 실패 ${bad}`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
