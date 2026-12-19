// RTF 읽기(2026-12-19) — LibreOffice가 워드에서 바꾼 RTF(유니코드 \u·\upr 문서 정보·표)와 CP949 \'hh 손작성 RTF
const assert = require("assert");
const fs = require("fs"), path = require("path");
const docs = require("../lib/docs.js");
(async () => {
  let ok = 0;
  const a = await docs.fileToText(fs.readFileSync(path.join(__dirname, "fixtures/rtf-sample.rtf")));
  assert.strictEqual(a.kind, "rtf");
  assert.ok(a.text.includes("- 제목: 시험 문서 RTF"), "유니코드판 문서 정보(\\upr/\\ud)"); ok++;
  assert.ok(a.text.includes("1,234억 원"), "본문"); ok++;
  assert.ok(a.text.includes("| 영업이익 | 80 | 95.5 |"), "표 행"); ok++;
  assert.ok(/\| 구분 \| 2025년 \| 2026년 \|\n\| --- \| --- \| --- \|/.test(a.text), "표 머리"); ok++;
  assert.ok(a.text.includes("표 다음 문단: 끝."), "표 뒤 문단"); ok++;
  const b = await docs.fileToText(fs.readFileSync(path.join(__dirname, "fixtures/rtf-cp949.rtf")));
  assert.ok(b.text.includes("포니링크 매출 1,234"), "CP949 \\'hh"); ok++;
  assert.ok(b.text.includes("- 제목: 시험 문서"), "CP949 문서 정보"); ok++;
  assert.ok(b.text.includes("| A | 1 |"), "CP949 표"); ok++;
  // 그림만 있는 RTF는 '글 없음' 오류
  await assert.rejects(() => docs.fileToText(Buffer.from("{\\rtf1\\ansi{\\pict\\pngblip 89504e47}}")), /글이 없음/); ok++;
  const src = fs.readFileSync(path.join(__dirname, "../lib/web.js"), "utf8");
  assert.ok(/mediaLike = \/\^\(video\|audio\)/.test(src) && /media_transcribe\(source_url=이 주소\)/.test(src), "음성·동영상 안내"); ok++;
  console.log(`rtf 통과 ${ok}`);
})().catch(e => { console.error(e); process.exit(1); });
