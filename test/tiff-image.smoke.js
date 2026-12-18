// TIFF·JPEG 2000 그림 열기 스모크테스트(2026-12-18) — @napi-rs/canvas loadImage에 TIFF·JPEG 2000을 그대로 넘기면 프로세스가 SIGSEGV로 죽어
// 팩스 TIFF에 pdf_pages를 준 호출이 함수째 끊겼다(같은 함수에서 돌던 다른 호출도 함께). 실행: node test/tiff-image.smoke.js
const fs = require("fs"), path = require("path");
const usage = require("../lib/usage");
usage.configured = () => false;
const TIF = fs.readFileSync(path.join(__dirname, "fixtures", "fax3-g4.tif")); // 3쪽 팩스(CCITT G4, 1728×2200)
const JP2 = fs.readFileSync(path.join(__dirname, "fixtures", "tiny.jp2"));
global.fetch = async (u) => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (u.includes("fax.tif")) return new Response(TIF, { status: 200, headers: { "content-type": "image/tiff", "content-disposition": 'attachment; filename="fax.tif"' } });
  return new Response("not found", { status: 404 });
};
const fm = require("../lib/formats"), docs = require("../lib/docs"), web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
(async () => {
  const im = await fm.loadImageSafe(TIF);
  ok(im.width === 1728 && im.height === 2200, `TIFF는 첫 쪽 PNG로 바꿔 연다(${im.width}×${im.height})`);
  let msg = ""; try { await fm.loadImageSafe(JP2); } catch (e) { msg = e.message; }
  ok(/열 수 없는 그림 형식/.test(msg), "JPEG 2000은 프로세스를 죽이지 않고 오류로 돌려준다");
  const v = await docs.imageForView(TIF);
  ok(v.mime === "image/jpeg" && v.h <= 2000, `imageForView도 TIFF를 연다(${v.w}×${v.h})`);
  const r = await web.call("fetch_page", { url: "https://www.fsc.go.kr/fax.tif", pdf_pages: [3] }, "koo");
  const imgs = (r.content || []).filter(c => c.type === "image");
  ok(!r.isError && imgs.length === 1 && (r.structuredContent || {}).total_pages === 3 && /3쪽 그림/.test(r.content[0].text), "fetch_page pdf_pages=[3] — TIFF 3쪽 그림을 붙인다");
  const r2 = await web.call("fetch_page", { url: "https://www.fsc.go.kr/fax.tif", pdf_pages: [1, 4, 5] }, "koo");
  const i2 = (r2.content || []).filter(c => c.type === "image");
  ok(!r2.isError && i2.length === 1 && /4쪽: 쪽 번호가 범위 밖\(전체 3쪽\)/.test(r2.content[0].text), "범위 밖 쪽은 알리고 있는 쪽만 붙인다");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
