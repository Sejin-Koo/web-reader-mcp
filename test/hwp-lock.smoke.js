// 잠긴 한글 문서 알아보기(2026-12-18) — 배포용·암호 HWPX를 깨진 글 대신 사유로 돌려주는지
const assert = require("assert");
const JSZip = require("jszip");
const hwp = require("../lib/hwp");
async function make(dist, encrypted) {
  const z = new JSZip();
  z.file("mimetype", "application/hwp+zip", { compression: "STORE" });
  z.file("Contents/content.hpf", `<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"${dist ? ' hpf:distribution="1"' : ""}><opf:metadata><opf:title>t</opf:title></opf:metadata></opf:package>`);
  const enc = encrypted ? `<odf:encryption-data checksum="x"><odf:algorithm algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" initialisation-vector="AA=="/></odf:encryption-data>` : "";
  z.file("META-INF/manifest.xml", `<?xml version="1.0"?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><odf:file-entry full-path="Contents/section0.xml" media-type="text/xml" size="10">${enc}</odf:file-entry></odf:manifest>`);
  z.file("Contents/section0.xml", encrypted ? Buffer.from([0x8f, 0x12, 0xa0, 0xff, 0x3c, 0x00, 0x91]) : `<?xml version="1.0"?><hs:sec xmlns:hs="s" xmlns:hp="p"><hp:p><hp:run><hp:t>본문 글</hp:t></hp:run></hp:p></hs:sec>`);
  return z.generateAsync({ type: "nodebuffer" });
}
(async () => {
  let n = 0;
  const dist = await make(true, true);
  await assert.rejects(hwp.hwpToText(dist), /배포용 한글 문서\(\.hwpx/); n++;
  assert.match(await hwp.hwpLockReason(dist), /배포용.*PDF 첨부/); n++;
  const pw = await make(false, true);
  await assert.rejects(hwp.hwpToText(pw), /암호가 걸린 한글 문서\(\.hwpx/); n++;
  const plain = await make(false, false);
  const r = await hwp.hwpToText(plain);
  assert.match(r.text, /본문 글/); n++;
  assert.strictEqual(await hwp.hwpLockReason(plain), null); n++;
  console.log(`hwp-lock smoke ok ${n}/5`);
})().catch(e => { console.error(e); process.exit(1); });
