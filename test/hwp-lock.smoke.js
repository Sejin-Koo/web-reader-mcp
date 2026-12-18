// 잠긴 한글 문서 알아보기(2026-12-18) — 배포용·암호 HWPX를 깨진 글 대신 사유로 돌려주는지
const assert = require("assert");
const JSZip = require("jszip");
const hwp = require("../lib/hwp");
const crypto = require("crypto"), zlib = require("zlib");
// 한컴 배포용과 같은 방식으로 파트를 잠근다(고정 비밀번호 → SHA-256 → PBKDF2-HMAC-SHA1 → AES-256-CBC, 0 채움)
function lockPart(plain, salt) {
  const key = crypto.pbkdf2Sync(crypto.createHash("sha256").update(Buffer.from('"Yang WangSunv!!"', "latin1")).digest(), salt, 1024, 32, "sha1");
  let z = zlib.deflateRawSync(plain); if (z.length % 16) z = Buffer.concat([z, Buffer.alloc(16 - (z.length % 16))]);
  const c = crypto.createCipheriv("aes-256-cbc", key, salt); c.setAutoPadding(false);
  return { data: Buffer.concat([c.update(z), c.final()]), sum: crypto.createHash("sha256").update(plain.subarray(0, 1024)).digest("base64") };
}
async function makeReal() {
  const z = new JSZip(), salt = crypto.randomBytes(16);
  const sec = Buffer.from(`<?xml version="1.0"?><hs:sec xmlns:hs="s" xmlns:hp="p"><hp:p><hp:run><hp:t>배포용 본문 글</hp:t></hp:run></hp:p></hs:sec>`);
  const L = lockPart(sec, salt);
  z.file("mimetype", "application/hwp+zip", { compression: "STORE" });
  z.file("Contents/content.hpf", `<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" hpf:distribution="1"><opf:metadata><opf:title>t</opf:title></opf:metadata></opf:package>`);
  z.file("META-INF/manifest.xml", `<?xml version="1.0"?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><odf:file-entry full-path="Contents/section0.xml" media-type="text/xml" size="${sec.length}"><odf:encryption-data checksum-type="sha256-1k" checksum="${L.sum}"><odf:algorithm algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" initialisation-vector="${salt.toString("base64")}"/><odf:key-derivation key-derivation-name="pbkdf2" key-size="32" iteration-count="1024" salt="${salt.toString("base64")}"/></odf:encryption-data></odf:file-entry></odf:manifest>`);
  z.file("Contents/section0.xml", L.data);
  return z.generateAsync({ type: "nodebuffer" });
}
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
  const dist = await make(true, true); // 체크섬이 맞지 않는 가짜 배포용 → 풀지 못하고 사유
  await assert.rejects(hwp.hwpToText(dist), /배포용 한글 문서\(\.hwpx/); n++;
  assert.match(await hwp.hwpLockReason(dist), /배포용.*PDF 첨부/); n++;
  assert.strictEqual(await hwp.hwpxUnlockBuffer(dist), null); n++;
  const real = await makeReal(); // 한컴 방식으로 잠근 배포용 → 풀어 읽음
  const rr = await hwp.hwpToText(real);
  assert.match(rr.text, /배포용 본문 글/); n++;
  assert.ok((rr.notes || []).some(x => /배포용\(읽기 전용\)/.test(x))); n++;
  const pb = await hwp.hwpxUnlockBuffer(real);
  assert.ok(pb && (await JSZip.loadAsync(pb)).file("Contents/section0.xml")); n++;
  const pw = await make(false, true);
  await assert.rejects(hwp.hwpToText(pw), /암호가 걸린 한글 문서\(\.hwpx/); n++;
  const plain = await make(false, false);
  const r = await hwp.hwpToText(plain);
  assert.match(r.text, /본문 글/); n++;
  assert.strictEqual(await hwp.hwpLockReason(plain), null); n++;
  console.log(`hwp-lock smoke ok ${n}/9`);
})().catch(e => { console.error(e); process.exit(1); });
