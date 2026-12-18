// 엑셀 바이너리(XLSB)·구형 엑셀(XLS) 읽기, CP949 파일 이름 스모크테스트. 실행: node test/xlsb.smoke.js
const X = require("xlsx");
const docs = require("../lib/docs");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
(async () => {
  const ws = X.utils.aoa_to_sheet([["에너지통계", "", ""], ["구분", "2025", "증감률"], ["산업용", 12345.6, 0.0154597], ["가정용", 500, -0.04]]);
  ws["C3"].z = "0.0%"; ws["C4"].z = "0.0%"; ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "표1");
  for (const [t, kind] of [["xlsb", "xlsb"], ["biff8", "xls"]]) {
    const r = await docs.fileToText(X.write(wb, { type: "buffer", bookType: t }));
    ok(r.kind === kind && /## 시트: 표1/.test(r.text) && /\| 산업용 \| 12345\.6 \| 1\.5% \|/.test(r.text) && /-4\.0%/.test(r.text), `${kind}: 시트·백분율 서식`);
  }
  { const wb2 = X.utils.book_new(); for (let i = 1; i <= 5; i++) X.utils.book_append_sheet(wb2, X.utils.aoa_to_sheet([["표" + i], ["값", i]]), "시트" + i);
    const r = await docs.fileToText(X.write(wb2, { type: "buffer", bookType: "xlsb" }));
    const m = [...r.text.matchAll(/- (시트: 시트\d) — start=(\d+)/g)];
    ok(m.length === 5 && m.every(x => r.text.slice(Number(x[2])).startsWith("## " + x[1])), "시트 4개 이상이면 시트별 start 목차가 각 시트 제목을 가리킴"); }
  const cfb = X.CFB.utils.cfb_new(); X.CFB.utils.cfb_add(cfb, "/WordDocument", Buffer.from("x"));
  const e = await docs.fileToText(Buffer.from(X.CFB.write(cfb, { type: "buffer" }))).catch(err => err.message);
  // 2026-12-16 #103부터 구형 워드·파워포인트는 변환 서버로 새 형식으로 바꿔 읽는다 — 엑셀로 읽지 않고 그 경로로 가는지만 본다(변환 열쇠가 없는 곳에서는 열쇠 안내)
  ok(/구형 워드\(\.doc\)/.test(e) && !/시트/.test(e), `엑셀이 아닌 구형 OLE는 구형 워드 변환 경로로 (${String(e).slice(0, 60)})`);
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
