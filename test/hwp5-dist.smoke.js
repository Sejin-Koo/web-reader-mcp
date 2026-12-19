// 배포용 HWP 5.x → 일반 HWP(쪽 그림 변환용, 2026-12-19) — pyhwp 시료 viewtext.hwp(배포 문서 예제)
const assert = require("assert");
const fs = require("fs"), path = require("path");
const CFB = require("cfb");
const hwp = require("../lib/hwp.js");
(async () => {
  let n = 0;
  const b = fs.readFileSync(path.join(__dirname, "fixtures/hwp5-dist.hwp"));
  assert.match(await hwp.hwpLockReason(b), /배포용/); n++;
  const u = hwp.hwp5DistUnlockBuffer(b);
  assert.ok(u && u.length > 0); n++;
  assert.strictEqual(await hwp.hwpLockReason(u), null, "배포용 표시 꺼짐"); n++;
  const c = CFB.read(u, { type: "buffer" });
  assert.ok(c.FullPaths.includes("Root Entry/FileHeader") && c.FullPaths.includes("Root Entry/BodyText/Section0"), "디렉터리 구조 유지"); n++;
  const a = await hwp.hwpToText(b), z = await hwp.hwpToText(u);
  assert.strictEqual(z.text, a.text); n++;
  assert.ok(z.text.includes("pyhwp 테스트를 위한 배포 문서 예제입니다")); n++;
  assert.strictEqual(hwp.hwp5DistUnlockBuffer(Buffer.from("not ole")).toString(), "not ole", "OLE 아니면 그대로"); n++;
  console.log(`hwp5-dist 통과 ${n}`);
})().catch(e => { console.error(e); process.exit(1); });
