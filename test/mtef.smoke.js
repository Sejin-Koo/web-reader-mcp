// 옛 수식 편집기(Equation 3.0)·MathType 수식 해독(2026-12-14) — 시험 개체: github.com/jure/mathtype(MIT, test/fixtures/mtef/LICENSE-jure-mathtype.txt)
const fs = require("fs"), path = require("path"), JSZip = require("jszip"), CFB = require("cfb");
const { mtefText } = require("../lib/mtef");
const { fileToText } = require("../lib/docs");
const fx = (n) => fs.readFileSync(path.join(__dirname, "fixtures", "mtef", n));
const eqOf = (n) => Buffer.from(CFB.find(CFB.read(fx(n), { type: "buffer" }), "Equation Native").content);
(async () => {
  let ok = 0, bad = 0; const chk = (c, m, got) => { if (c) ok++; else { bad++; console.log("  실패", m, "→", got); } };
  const want = {
    "mathtype3_sqrt.bin": "σ_t=√(σ_R^2+σ_P^2)",
    "mathtype3_frac.bin": "(2 d)/(204 d)⋅100 %=0,98 %",
    "mathtype3_lim_embell.bin": "A=lim ∑_{k=1}^n f(x̃_k)Δx_k",
    "mathtype5_equation2.bin": "(−b±√(b^2−4ac))/2a",
    "mathtype5_matrix.bin": "[1, −7; 2, 5]",
  };
  for (const [f, w] of Object.entries(want)) { const t = mtefText(eqOf(f)); chk(t === w, f, t); }
  const t299 = mtefText(eqOf("mathtype5_299.bin"));
  chk(/subject to/.test(t299) && /∑_\{i=1\}\^l/.test(t299), "MathType 간격 문자·여러 줄", t299);
  const tf = mtefText(eqOf("mathtype5_fences.bin"));
  chk(/\(a\)\+\[b\]\+\{c\}/.test(tf) && /⌊g⌋/.test(tf), "괄호 종류", tf);
  chk(mtefText(Buffer.from([1, 2, 3])) === null, "깨진 자료는 null");
  // Word 안의 옛 수식 개체 → [수식: …]
  const z = await JSZip.loadAsync(fs.readFileSync(path.join(__dirname, "fixtures", "docx-stylenum.docx")));
  z.file("word/embeddings/oleObject9.bin", fx("mathtype5_equation2.bin"));
  let rels = await z.file("word/_rels/document.xml.rels").async("string");
  rels = rels.replace("</Relationships>", '<Relationship Id="rIdQ1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject9.bin"/></Relationships>');
  z.file("word/_rels/document.xml.rels", rels);
  let doc = await z.file("word/document.xml").async("string");
  doc = doc.replace("<w:body>", '<w:body><w:p><w:r><w:t xml:space="preserve">근의 공식 x = </w:t></w:r><w:r><w:object><v:shape id="_xq" type="#_x0000_t75" style="width:72pt;height:30pt" o:ole=""><v:imagedata o:title=""/></v:shape><o:OLEObject Type="Embed" ProgID="Equation.3" ShapeID="_xq" DrawAspect="Content" ObjectID="_1999" r:id="rIdQ1"/></w:object></w:r></w:p>');
  if (!/xmlns:o=/.test(doc)) doc = doc.replace("<w:document ", '<w:document xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:v="urn:schemas-microsoft-com:vml" ');
  z.file("word/document.xml", doc);
  const r = await fileToText(await z.generateAsync({ type: "nodebuffer" }), "eq.docx");
  chk(/근의 공식 x = \s*\[수식: \(−b±√\(b\^2−4ac\)\)\/2a\]/.test(r.text), "Word 안 옛 수식", r.text.slice(0, 200));
  console.log(`mtef: ${ok} 통과, ${bad} 실패`); process.exit(bad ? 1 : 0);
})();
