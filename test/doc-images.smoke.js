// 문서 안 그림 자리 표시 [이미지 N]과 zip_entry 꺼내기(2026-12-13) — 워드·파워포인트·엑셀·HWPX·HWP 5
const assert = require("assert");
const JSZip = require("jszip");
const docs = require("../lib/docs");
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
(async () => {
  // 워드: 본문 그림 2개(같은 그림 두 번), 호환용 대체 내용은 세지 않음
  const z = new JSZip();
  z.file("[Content_Types].xml", "<Types/>");
  z.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>앞</w:t></w:r></w:p><w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><a:blip r:embed="rId5"/></w:drawing></mc:Choice><mc:Fallback><v:imagedata r:id="rId5"/></mc:Fallback></mc:AlternateContent></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="rId6"/></w:drawing></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r></w:p><w:p><w:r><w:drawing><c:chart r:id="rId9"/></w:drawing></w:r></w:p></w:body></w:document>`);
  z.file("word/_rels/document.xml.rels", `<Relationships><Relationship Id="rId5" Target="media/image1.png"/><Relationship Id="rId6" Target="/word/media/image2.png"/><Relationship Id="rId7" Target="http://x" TargetMode="External"/></Relationships>`);
  z.file("word/media/image1.png", PNG); z.file("word/media/image2.png", PNG);
  const buf = await z.generateAsync({ type: "nodebuffer" });
  const r = await docs.fileToText(buf);
  assert.deepStrictEqual(r.docImages, ["word/media/image1.png", "word/media/image2.png"]);
  assert.strictEqual((r.text.match(/\[이미지 1\]/g) || []).length, 2, r.text);
  assert.ok(/\[차트 1\]/.test(r.text));
  assert.ok(r.notes.some(n => /문서 안 그림 2개/.test(n)) && r.notes.some(n => /차트 1개/.test(n)));
  const e = await docs.zipEntry(buf, "2");
  assert.strictEqual(e.name, "word/media/image2.png"); assert.ok(e.buf.equals(PNG));
  await assert.rejects(docs.zipEntry(buf, "3"), /1~2/);
  // 그림 없는 문서는 안내·번호 없음
  const z2 = new JSZip(); z2.file("[Content_Types].xml", "<Types/>"); z2.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>글</w:t></w:r></w:p></w:body></w:document>");
  const r2 = await docs.fileToText(await z2.generateAsync({ type: "nodebuffer" }));
  assert.strictEqual(r2.docImages, undefined); assert.deepStrictEqual(r2.notes, []);
  // HWPX: hc:img → content.hpf 경로
  const h = new JSZip();
  h.file("mimetype", "application/hwp+zip");
  h.file("Contents/content.hpf", `<opf:package><opf:manifest><opf:item id="BIN0001" href="BinData/BIN0001.png" media-type="image/png"/></opf:manifest></opf:package>`);
  h.file("Contents/section0.xml", `<hs:sec><hp:p><hp:run><hp:t>본문</hp:t></hp:run></hp:p><hp:p><hp:run><hp:pic><hc:img binaryItemIDRef="BIN0001"/></hp:pic></hp:run></hp:p></hs:sec>`);
  h.file("BinData/BIN0001.png", PNG);
  const hb = await h.generateAsync({ type: "nodebuffer" });
  const hr = await docs.fileToText(hb);
  assert.strictEqual(hr.kind, "hwpx"); assert.deepStrictEqual(hr.docImages, ["BinData/BIN0001.png"]); assert.ok(/\[이미지 1\]/.test(hr.text));
  assert.ok((await docs.zipEntry(hb, "1")).buf.equals(PNG));
  // 일반 압축 묶음은 전과 같이 이름순 그림 번호
  const a = new JSZip(); a.file("b.png", PNG); a.file("a.jpg", PNG);
  assert.strictEqual((await docs.zipEntry(await a.generateAsync({ type: "nodebuffer" }), "1")).name, "a.jpg");
  console.log("doc-images ok");
})().catch(e => { console.error(e); process.exit(1); });
// 묶음 안 워드의 그림: 안내와 '파일 이름#번호' 꺼내기
(async () => {
  const z = new JSZip();
  z.file("[Content_Types].xml", "<Types/>");
  z.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>본문</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r></w:p></w:body></w:document>`);
  z.file("word/_rels/document.xml.rels", `<Relationships><Relationship Id="rId5" Target="media/image1.png"/></Relationships>`);
  z.file("word/media/image1.png", PNG);
  const d = await z.generateAsync({ type: "nodebuffer" });
  const outer = new JSZip(); outer.file("공고/안내.docx", d); outer.file("사진.png", PNG);
  const ob = await outer.generateAsync({ type: "nodebuffer" });
  const r = await docs.fileToText(ob);
  assert.ok(r.notes.some(n => /zip_entry='공고\/안내\.docx#N'/.test(n)), r.notes.join("\n"));
  assert.ok(!r.notes.some(n => /zip_entry=N\)/.test(n)));
  const e = await docs.zipEntry(ob, "공고/안내.docx#1"); assert.ok(e.buf.equals(PNG)); assert.ok(/안내\.docx › word\/media\/image1\.png/.test(e.name));
  assert.strictEqual((await docs.zipEntry(ob, "1")).name, "사진.png");
  console.log("doc-images (archive) ok");
})().catch(e => { console.error(e); process.exit(1); });
// 차트 값: 워드 본문 차트(값 저장), 여러 단계 항목, 분산형, 값 없는 차트
(async () => {
  const fs = require("fs"), path = require("path");
  const col = fs.readFileSync(path.join(__dirname, "fixtures", "chart-col.xml"), "utf8");
  const ml = `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea><c:lineChart><c:ser><c:tx><c:v>점유율</c:v></c:tx><c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="3"/><c:lvl><c:pt idx="0"><c:v>상</c:v></c:pt><c:pt idx="1"><c:v>하</c:v></c:pt><c:pt idx="2"><c:v>상</c:v></c:pt></c:lvl><c:lvl><c:pt idx="0"><c:v>2024</c:v></c:pt><c:pt idx="2"><c:v>2025</c:v></c:pt></c:lvl></c:multiLvlStrCache></c:multiLvlStrRef></c:cat><c:val><c:numRef><c:numCache><c:formatCode>0.0%</c:formatCode><c:pt idx="0"><c:v>0.123</c:v></c:pt><c:pt idx="1"><c:v>0.2</c:v></c:pt><c:pt idx="2"><c:v>0.25</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:lineChart><c:valAx><c:title><c:tx><c:rich><a:p><a:r><a:t>점유율(%)</a:t></a:r></a:p></c:rich></c:tx></c:title></c:valAx></c:plotArea></c:chart></c:chartSpace>`;
  const sc = `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:scatterChart><c:ser><c:tx><c:v>점</c:v></c:tx><c:xVal><c:numLit><c:pt idx="0"><c:v>1.5</c:v></c:pt><c:pt idx="1"><c:v>2</c:v></c:pt></c:numLit></c:xVal><c:yVal><c:numLit><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt></c:numLit></c:yVal></c:ser></c:scatterChart></c:plotArea></c:chart></c:chartSpace>`;
  const nov = `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:barDir val="bar"/><c:ser><c:val><c:numRef><c:f>Sheet1!$B$2:$B$3</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`;
  const z = new JSZip();
  z.file("[Content_Types].xml", "<Types/>");
  z.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>실적</w:t></w:r></w:p>` + [1, 2, 3, 4].map(i => `<w:p><w:r><w:drawing><c:chart r:id="rId${i}"/></w:drawing></w:r></w:p>`).join("") + `</w:body></w:document>`);
  z.file("word/_rels/document.xml.rels", `<Relationships>${[1, 2, 3, 4].map(i => `<Relationship Id="rId${i}" Target="charts/chart${i}.xml"/>`).join("")}</Relationships>`);
  z.file("word/charts/chart1.xml", col); z.file("word/charts/chart2.xml", ml); z.file("word/charts/chart3.xml", sc); z.file("word/charts/chart4.xml", nov);
  const r = await docs.fileToText(await z.generateAsync({ type: "nodebuffer" }));
  assert.ok(/\[차트 1 — 세로 막대: 연도별 실적\]/.test(r.text), r.text);
  assert.ok(/\| 2025 \| 150\.5 \| -3 \|/.test(r.text), r.text);
  assert.ok(/\[차트 2 — 꺾은선 \(축 제목: 점유율\(%\)\)\]/.test(r.text), r.text);
  assert.ok(/\| 2024 · 하 \| 20\.0% \|/.test(r.text) && /\| 2024 · 상 \| 12\.3% \|/.test(r.text), r.text);
  assert.ok(/\| X \| 점 \|/.test(r.text) && /\| 1\.5 \| 10 \|/.test(r.text), r.text);
  assert.ok(/\[차트 4 — 가로 막대\] \(파일에 저장된 값 없음\)/.test(r.text), r.text);
  assert.ok(r.notes.some(n => /차트 4개 — 3개는 파일에 저장된/.test(n) && /1개는 파일에 저장된 값이 없어/.test(n)), r.notes.join("\n"));
  console.log("doc-images (charts) ok");
})().catch(e => { console.error(e); process.exit(1); });
// HWPX 차트(hp:chart chartIDRef → 꾸러미 안 chartSpace) — 구조 가정 시험(실물 HWPX 차트로는 아직 확인 못 함)
(async () => {
  const fs = require("fs"), path = require("path");
  const h = new JSZip();
  h.file("mimetype", "application/hwp+zip");
  h.file("Contents/content.hpf", `<opf:package/>`);
  h.file("Contents/section0.xml", `<hs:sec><hp:p><hp:run><hp:t>차트</hp:t></hp:run></hp:p><hp:p><hp:run><hp:chart chartIDRef="Chart/chart1.xml"/></hp:run></hp:p></hs:sec>`);
  h.file("Chart/chart1.xml", fs.readFileSync(path.join(__dirname, "fixtures", "chart-col.xml"), "utf8"));
  const r = await docs.fileToText(await h.generateAsync({ type: "nodebuffer" }));
  assert.ok(/\[차트 1 — 세로 막대: 연도별 실적\]/.test(r.text) && /\| 2024 \| 120 \| 15 \|/.test(r.text), r.text);
  console.log("doc-images (hwpx chart) ok");
})().catch(e => { console.error(e); process.exit(1); });
// SmartArt 글(계층)·엑셀 도형 글·연결선
(async () => {
  const data = `<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst>
    <dgm:pt modelId="0" type="doc"><dgm:t><a:p><a:r><a:t></a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="1"><dgm:t><a:p><a:r><a:t>대표이사</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="2"><dgm:t><a:p><a:r><a:t>경영지원</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="3"><dgm:t><a:p><a:r><a:t>기술사업</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="9" type="pres"/><dgm:pt modelId="8" type="parTrans"/></dgm:ptLst><dgm:cxnLst>
    <dgm:cxn modelId="20" srcId="0" destId="1" srcOrd="0"/><dgm:cxn modelId="21" srcId="1" destId="3" srcOrd="1"/><dgm:cxn modelId="22" srcId="1" destId="2" srcOrd="0"/><dgm:cxn modelId="23" type="presOf" srcId="2" destId="9"/></dgm:cxnLst></dgm:dataModel>`;
  const z = new JSZip();
  z.file("[Content_Types].xml", "<Types/>");
  z.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>조직</w:t></w:r></w:p><w:p><w:r><w:drawing><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds r:dm="rId3" r:lo="rId4" r:qs="rId5" r:cs="rId6"/></a:graphicData></a:graphic></w:drawing></w:r></w:p></w:body></w:document>`);
  z.file("word/_rels/document.xml.rels", `<Relationships><Relationship Id="rId3" Target="diagrams/data1.xml"/></Relationships>`);
  z.file("word/diagrams/data1.xml", data);
  const r = await docs.fileToText(await z.generateAsync({ type: "nodebuffer" }));
  assert.ok(/\[도식 1 — SmartArt 글/.test(r.text) && /- 대표이사\n  - 경영지원\n  - 기술사업/.test(r.text), r.text);
  assert.ok(r.notes.some(n => /SmartArt\(도식\) 1개/.test(n)));
  // 엑셀: 시트 위 도형 글과 연결선
  const x = new JSZip();
  x.file("[Content_Types].xml", "<Types/>");
  x.file("xl/workbook.xml", `<workbook><sheets><sheet name="흐름" r:id="rId1"/></sheets></workbook>`);
  x.file("xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`);
  x.file("xl/worksheets/sheet1.xml", `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>절차</t></is></c></row></sheetData><drawing r:id="rId1"/></worksheet>`);
  x.file("xl/worksheets/_rels/sheet1.xml.rels", `<Relationships><Relationship Id="rId1" Target="../drawings/drawing1.xml"/></Relationships>`);
  x.file("xl/drawings/drawing1.xml", `<xdr:wsDr><xdr:twoCellAnchor><xdr:sp><xdr:nvSpPr><xdr:cNvPr id="2" name="a"/></xdr:nvSpPr><xdr:txBody><a:p><a:r><a:t>신청</a:t></a:r></a:p></xdr:txBody></xdr:sp></xdr:twoCellAnchor><xdr:twoCellAnchor><xdr:sp><xdr:nvSpPr><xdr:cNvPr id="3" name="b"/></xdr:nvSpPr><xdr:txBody><a:p><a:r><a:t>심사</a:t></a:r></a:p></xdr:txBody></xdr:sp></xdr:twoCellAnchor><xdr:twoCellAnchor><xdr:cxnSp><xdr:nvCxnSpPr><xdr:cNvPr id="4" name="c"/><xdr:cNvCxnSpPr><a:stCxn id="2" idx="3"/><a:endCxn id="3" idx="1"/></xdr:cNvCxnSpPr></xdr:nvCxnSpPr><xdr:spPr><a:ln><a:tailEnd type="arrow"/></a:ln></xdr:spPr></xdr:cxnSp></xdr:twoCellAnchor></xdr:wsDr>`);
  const xr = await docs.fileToText(await x.generateAsync({ type: "nodebuffer" }));
  assert.ok(/\[시트 위 도형·글상자 글\]\n- 신청\n- 심사/.test(xr.text) && /- 신청 → 심사/.test(xr.text), xr.text);
  console.log("doc-images (smartart·shapes) ok");
})().catch(e => { console.error(e); process.exit(1); });
// HWPX 수식·연결선(구조는 python-hwpx 시료로 확인)
(async () => {
  const h = new JSZip();
  h.file("mimetype", "application/hwp+zip");
  h.file("Contents/content.hpf", `<opf:package/>`);
  h.file("Contents/section0.xml", `<hs:sec><hp:p><hp:run><hp:t>식</hp:t><hp:equation><hp:script>{n+1} choose {k-1}</hp:script></hp:equation><hp:t>끝</hp:t></hp:run></hp:p>
    <hp:p><hp:run><hp:rect id="1" instid="11"><hp:drawText><hp:subList><hp:p><hp:run><hp:t>신청</hp:t></hp:run></hp:p></hp:subList></hp:drawText></hp:rect><hp:ellipse id="2" instid="12"></hp:ellipse>
    <hp:connectLine id="3"><hp:lineShape headStyle="NORMAL" tailStyle="ARROW"/><hp:startPt subjectIDRef="11"/><hp:endPt subjectIDRef="12"/></hp:connectLine></hp:run></hp:p></hs:sec>`);
  const r = await docs.fileToText(await h.generateAsync({ type: "nodebuffer" }));
  assert.ok(/식 \[수식: \{n\+1\} choose \{k-1\}\] 끝/.test(r.text), r.text);
  assert.ok(/- 신청 → 타원 1\(글 없음\)/.test(r.text), r.text);
  console.log("doc-images (hwpx equation·links) ok");
})().catch(e => { console.error(e); process.exit(1); });
