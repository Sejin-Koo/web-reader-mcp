// 더 읽는 형식 점검(2026-12-18): 암호 PDF·워드, 7z, 메일(첨부 메일 속 엑셀), DXF, 글자 코드가 깨진 PDF, 엑셀 find, 음성·TIFF 판별
const assert = require("assert");
const JSZip = require("jszip");
const docs = require("../lib/docs"), fm = require("../lib/formats");
let ok = 0; const t = async (name, fn) => { await fn(); ok++; console.log("ok -", name); };
(async () => {
  // 메일: 전달된 메일 안 첨부 글
  const inner = ["From: a@x.test", "To: b@x.test", "Subject: inner", "Date: Mon, 11 Jan 2027 00:12:00 +0000", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "secret 32,000"].join("\r\n");
  const outer = ["From: c@x.test", "To: d@x.test", "Subject: FW", "Date: Mon, 11 Jan 2027 01:30:00 +0000", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="B"', "", "--B", "Content-Type: text/plain", "", "see below", "--B", "Content-Type: message/rfc822", "", inner, "--B--", ""].join("\r\n");
  await t("eml 전달 메일", async () => { const r = await docs.fileToText(Buffer.from(outer)); assert.strictEqual(r.kind, "eml"); assert(r.text.includes("secret 32,000")); assert(r.text.includes("한국 시각")); });
  // DXF
  const dxf = ["0", "SECTION", "2", "ENTITIES", "0", "TEXT", "8", "ROOM", "10", "5", "20", "10", "1", "\\U+D68C\\U+C758\\U+C2E4 B", "0", "MTEXT", "8", "AREA", "10", "5", "20", "8", "1", "56.0\\P㎡", "0", "ENDSEC", "0", "EOF"].join("\n");
  await t("dxf 글자 개체", async () => { const r = await docs.fileToText(Buffer.from(dxf)); assert.strictEqual(r.kind, "dxf"); assert(r.text.includes("회의실 B")); assert(r.text.includes("56.0 / ㎡")); });
  // 엑셀 find — 2,000행 밖
  const z = new JSZip();
  z.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  z.file("xl/workbook.xml", '<workbook xmlns:r="r"><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>');
  z.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  let rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>번호</t></is></c><c r="B1" t="inlineStr"><is><t>금액</t></is></c></row>';
  for (let i = 2; i <= 3000; i++) rows += `<row r="${i}"><c r="A${i}" t="inlineStr"><is><t>K-${i}</t></is></c><c r="B${i}"><v>${i * 10}</v></c></row>`;
  z.file("xl/worksheets/sheet1.xml", `<worksheet><sheetData>${rows}</sheetData></worksheet>`);
  const xb = await z.generateAsync({ type: "nodebuffer" });
  await t("엑셀 find", async () => { const r = await fm.runWith({ find: "K-2999" }, () => docs.fileToText(xb)); assert(/2999행: A2999=K-2999 \| B2999=29990/.test(r.text)); assert(r.text.includes("머리 행(1행): A1=번호")); });
  await t("엑셀 find 없으면 안내", async () => { const r = await docs.fileToText(xb); assert(r.notes.some(n => n.includes("find 인자"))); });
  // 판별
  await t("음성·TIFF·7z 판별", async () => {
    assert.strictEqual(fm.isAudio(Buffer.from("ID3\x04\0\0\0\0\0\0\0\0", "latin1")), "mp3");
    assert(fm.isTiff(Buffer.from("II*\0", "latin1")));
    assert(fm.is7z(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4])));
    assert(!fm.isEml(Buffer.from("just text\n\nbody")));
  });
  // set8 샘플이 있으면 실제 파일로(작업 공간 전용)
  const fs = require("fs"), D = "/home/claude/set8w/out/";
  if (fs.existsSync(D)) {
    await t("암호 PDF", async () => { await assert.rejects(() => docs.fileToText(fs.readFileSync(D + "F03_암호PDF.pdf")), /password 인자/); const r = await fm.runWith({ password: "7429" }, () => docs.fileToText(fs.readFileSync(D + "F03_암호PDF.pdf"))); assert(r.text.includes("48,700")); });
    await t("암호 워드", async () => { await assert.rejects(() => docs.fileToText(fs.readFileSync(D + "F04_암호워드.docx")), /암호가 걸린 오피스/); await assert.rejects(() => fm.runWith({ password: "x" }, () => docs.fileToText(fs.readFileSync(D + "F04_암호워드.docx"))), /맞지 않음/); const r = await fm.runWith({ password: "ponytest04" }, () => docs.fileToText(fs.readFileSync(D + "F04_암호워드.docx"))); assert(r.text.includes("한결이사")); });
    await t("7z", async () => { const r = await docs.fileToText(fs.readFileSync(D + "F06_7z묶음.7z")); assert(r.text.includes("TC-12")); });
    await t("깨진 PDF → 글자 인식으로", async () => { await assert.rejects(() => docs.fileToText(fs.readFileSync(D + "F10_계약요약.pdf")), /스캔 이미지로 보임, 전체 1쪽/); });
    await t("TIFF 3쪽", async () => { const p = fm.tiffPages(fs.readFileSync(D + "F20_팩스3쪽.tif"), 10); assert.strictEqual(p.pages.length, 3); });
  }
  console.log(`${ok} passed`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
