// CAD 원본 도면(DWG)·이진 DXF 읽기(2026-12-19) — LibreDWG 시험 도면(example_2000·2018)과 ezdxf로 만든 한글 이진 DXF
const assert = require("assert");
const fs = require("fs"), path = require("path");
const docs = require("../lib/docs.js");
const dwg = require("../lib/dwg.js");
(async () => {
  let ok = 0;
  for (const f of ["cad-r2018.dwg", "cad-r2000.dwg"]) {
    const r = await docs.fileToText(fs.readFileSync(path.join(__dirname, "fixtures", f)));
    assert.strictEqual(r.kind, "dwg");
    assert.ok(/CAD 원본 도면 DWG\(AutoCAD (2018|2000)\)/.test(r.text), `${f} 버전`); ok++;
    assert.ok(r.text.includes("teksto simpla"), `${f} TEXT`); ok++;
    assert.ok(r.text.includes("Teksto granda nur por testi. / Alia linio."), `${f} MTEXT 줄바꿈`); ok++;
    assert.ok(/ETIKEDO=valoro de la teksto en bloko/.test(r.text), `${f} 블록 속성`); ok++;
    assert.ok(/레이어 \d+개: 0, /.test(r.text) && /삽입된 블록: .*bloko/.test(r.text), `${f} 레이어·블록`); ok++;
  }
  const b = await docs.fileToText(fs.readFileSync(path.join(__dirname, "fixtures/cad-ko-bin.dxf")));
  assert.ok(b.text.includes("이진 DXF") && b.text.includes("레이어 평면도") && b.text.includes("회의실 A") && b.text.includes("포니링크 / 2층 사무실"), "한글 이진 DXF"); ok++;
  assert.strictEqual(dwg.mtextPlain("{\\fArial|b1;굵게}\\P\\H2.5;다음 줄 %%c50"), "굵게\n다음 줄 Ø50"); ok++;
  assert.strictEqual(dwg.mtextPlain("%%UFRONT VIEW"), "FRONT VIEW"); ok++;
  assert.strictEqual(dwg.mtextPlain("450 Ω ±15 %%%"), "450 Ω ±15 %"); ok++;
  console.log(`cad 통과 ${ok}`);
})().catch(e => { console.error(e); process.exit(1); });
