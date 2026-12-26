// PDF 수식 되살리기(lib/pdfmath.js)·쪽 번호 규칙·PPT/엑셀 도형 수식 시험 — 네트워크 없이 돈다
const fs = require("fs"), path = require("path"), assert = require("assert");
const docs = require("../lib/docs"), web = require("../lib/web"), JSZip = require("jszip"), { texKind, kindByCodes, maskRules } = require("../lib/pdfmath");
const read = async (f, name) => { const r = await web.convertBuffer(Buffer.isBuffer(f) ? f : fs.readFileSync(path.join(__dirname, "fixtures", f)), { filename: name || f }); assert(r.ok, `${name || f}: ${r.error}`); return { text: r.text, notes: (r.notes || []).join("\n") }; };
const has = (r, s) => assert(r.text.includes(s), `없음: ${s}\n---\n${r.text.slice(0, 3000)}`), not = (r, s) => assert(!r.text.includes(s), `있으면 안 됨: ${s}`);
let n = 0; const t = async (name, f) => { await f(); n++; console.log("ok", name); };
(async () => {
  await t("LaTeX PDF: 분수·근호·∑ 범위·행렬·경우 나눔", async () => {
    const r = await read("math-latex.pdf");
    ["L(θ) = −(1/N) ∑_{i=1}^{N} log p_θ(y_i | x_i) + λ∥θ∥^2]", "d_1 = (ln(S_0/K) + (r + (σ^2)/2)T)/(σ√(T))]", "((QK^T)/(√(d_k)))V]", "s^2 = (1/(n − 1)) ∑_{i=1}^n(x_i − x̄)^2]", "θ̂ = argmax_{θ∈Θ} ∏_{i=1}^{n} f(x_i;θ), lim_{n→∞} (1 + 1/n)^n = e]", "{[x^2, x ≥ 0; 0, x < 0]", "([a, b; c, d])", "∫_{−∞}^∞ e^{−x^2/2} dx = √(2π)]", "y_{it} = α + β_1x_{it} + β_2x_{it}^2 + γ_t + ϵ_{it} (1)", "x_1 1.25 120"].forEach(s => has(r, s));
    not(r, "모양을 되살리지 못해"); assert(/글자 위치와 크기로/.test(r.notes));
  });
  await t("유니코드 수식 글꼴 PDF(원본 없음)", async () => { const r = await read("math-unicode.pdf"); has(r, "L(θ) = −(1/N) ∑_{i=1}^{N} log p_θ(y_i ∣ x_i) + λ‖θ‖^2]"); has(r, "([a, b; c, d])"); });
  await t("워드 PDF: 들어 있는 수식 원본을 본문 제자리에", async () => {
    const r = await read("math-word.pdf");
    ["F_{A,C} = [∏_{j=1}^{N_{A,C}}", "x = (−b±√(b^2 − 4ac))/2a]", "∫_0^1 x^2 dx = 1/3]", "본문 속 수식 [수식: R_i]와 [수식: σ^2]도 있다."].forEach(s => has(r, s));
    not(r, "equation-1.xml"); not(r, "<math"); assert(/수식 원본으로/.test(r.notes));
    assert(r.text.indexOf("이차방정식의 근") < r.text.indexOf("x = (−b±") && r.text.indexOf("x = (−b±") < r.text.indexOf("합과 적분"));
  });
  await t("되살리지 못한 식은 바꾸지 않고 쪽 머리에 알린다", async () => { const r = await read("math-partial.pdf"); has(r, "[이 쪽의 수식 일부는 모양을 되살리지 못해"); assert(/★ 수식 모양을 되살리지 못한 식이 있는 쪽 — 1쪽/.test(r.notes)); not(r, "[수식: e^{−x^2/2} dx"); });
  await t("쪽 번호·머리말만 빼고 본문 숫자·되풀이 항목은 남긴다", async () => {
    const r = await read("page-numbers.pdf");
    ["120", "\n7\n", "\n45\n", "Total count\n4\nCommon note"].forEach(s => has(r, s)); not(r, "Quarterly Report");
    assert.strictEqual(r.text.split("Total count").length - 1, 4); assert(!/Closing words of part A\.\n1\n/.test(r.text));
  });
  await t("PPT 글상자의 수식", async () => { const r = await read("math-pptx.pptx"); has(r, "앞글  [수식: x=(−b±√(b^2−4ac))/2a]  뒷글"); assert.strictEqual(r.text.split("[수식:").length - 1, 10); });
  await t("엑셀 시트 위 도형의 수식", async () => {
    const z = await JSZip.loadAsync(fs.readFileSync(path.join(__dirname, "fixtures", "xlsx-extra.xlsx"))), sh = Object.keys(z.files).find(f => /worksheets\/sheet1\.xml$/.test(f)), rp = "xl/worksheets/_rels/sheet1.xml.rels";
    const m = '<a14:m xmlns:a14="u"><m:oMath xmlns:m="v"><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></a14:m>';
    const sp = `<xdr:wsDr xmlns:xdr="x" xmlns:a="a" xmlns:mc="mc"><xdr:twoCellAnchor><mc:AlternateContent><mc:Choice Requires="a14"><xdr:sp><xdr:txBody><a:p><a:r><a:t>비율 </a:t></a:r>${m}</a:p></xdr:txBody></xdr:sp></mc:Choice><mc:Fallback><xdr:sp><xdr:txBody><a:p><a:r><a:t>대체</a:t></a:r></a:p></xdr:txBody></xdr:sp></mc:Fallback></mc:AlternateContent></xdr:twoCellAnchor></xdr:wsDr>`;
    z.file("xl/drawings/drawing99.xml", sp); const rel = '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing99.xml"/>';
    const old = z.file(rp) ? await z.file(rp).async("string") : '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    z.file(rp, old.replace("</Relationships>", rel + "</Relationships>")); let x = await z.file(sh).async("string"); x = x.replace(/<drawing\b[^>]*\/>/g, "").replace("</worksheet>", '<drawing r:id="rId99" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></worksheet>'); z.file(sh, x);
    const r = await read(await z.generateAsync({ type: "nodebuffer" }), "a.xlsx"); has(r, "비율 [수식: a/b]"); not(r, "대체");
  });
  await t("글꼴 판별은 값이 정확히 같을 때만", async () => { assert.strictEqual(texKind([-32, -250, 1048, 750]), "mi"); assert.strictEqual(texKind([0, 0, 1000, 1000]), null); assert.strictEqual(texKind(null), null); });
  await t("테두리 값이 바뀐 TeX 글꼴은 번호와 글자의 짝으로 알아본다", async () => {
    const k = o => kindByCodes(new Map(Object.entries(o).map(([c, u]) => [+c, u])));
    assert.strictEqual(k({ 11: "α", 59: ",", 120: "x", 15: "ǫ" }), "mi"); assert.strictEqual(k({ 0: "−", 50: "∈", 54: "6" }), "sy"); assert.strictEqual(k({ 80: "∑", 98: "\u0302", 112: "√" }), "ex");
    assert.strictEqual(k({ 2: "Θ", 61: "=", 97: "a" }), null); assert.strictEqual(k({ 97: "a", 98: "b" }), null); assert.strictEqual(k({ 1: "가", 2: "나" }), null);
  });
  await t("점 그림으로 그린 분수줄도 선으로 본다", async () => {
    const O = { save: 1, restore: 2, transform: 3, paintSolidColorImageMask: 4, paintFormXObjectBegin: 5, paintFormXObjectEnd: 6 };
    const r = maskRules({ fnArray: [1, 3, 4, 2, 1, 3, 4, 2], argsArray: [null, [20, 0, 0, 0.4, 100, 50], [], null, null, [30, 0, 0, 30, 0, 0], [], null] }, O);
    assert.strictEqual(r.H.length, 1); assert.strictEqual(r.V.length, 0); assert(Math.abs(r.H[0].x2 - 120) < 1e-6);
  });
  console.log(`통과 ${n}개`);
})().catch(e => { console.error(e.message); process.exit(1); });
