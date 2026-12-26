// 한컴 PDF 수식 되살리기(lib/pdfeq.js) — 시험 자료는 거래소 개정안 PDF 9·10·20쪽의 수식 글자 번호와 좌표만 담은 것. 정답은 쪽 그림과 대조한 값
const assert = require("assert"), E = require("../lib/pdfeq"), F = require("./fixtures/pdf-eq.json");
let ok = 0; const t = (n, f) => { f(); ok++; };
const items = p => F[p].map(([s, x, y, w, fs]) => ({ s: s.split(" ").map(c => c === "_" ? " " : /^[ef][0-9a-f]{3}$/.test(c) ? String.fromCharCode(parseInt(c, 16)) : c).join(""), x, y, w, fs, font: "eq" }));
const run = p => { const r = E.restore(items(p)); return { ...r, list: r.items.map(i => i.s).filter(s => s.startsWith("[수식")) }; };
t("9쪽 이론가격 식", () => { const r = run(9); assert.deepStrictEqual([r.count, r.unknown], [1, 0]);
  assert.strictEqual(r.list[0], "[수식: F_{A,C} = [{∏_{i=1}^{N_{A,B}+1}(1 + KOFR_{t_i}/100 × D(t_i,t_{i+1})/365)} × {∏_{j=1}^{N_{B,C}−1}(1 + (F_{t_j,t_{j+1}} × D(t_j,t_{j+1}))/365)} − 1] × 365/D(A,C)]"); });
t("10쪽 식 3개", () => { const r = run(10); assert.strictEqual(r.unknown, 0);
  assert.ok(r.list.includes("[수식: F_{A,C} = [∏_{j=1}^{N_{A,C}}(1 + (F_{t_j,t_{j+1}} × D(t_j,t_{j+1}))/365) − 1] × 365/D(A,C)]"));
  assert.ok(r.list.includes("[수식: DF_H = exp[ln DF_P + (ln DF_Q − ln DF_P) × D(P,H)/D(P,Q)]]")); assert.strictEqual(r.list.length, 3); });
t("20쪽 대비표 — 나란한 두 단의 식이 섞이지 않음", () => { const r = run(20);
  assert.ok(r.list.includes("[수식: [(365/N){∏_{i=1}^{x}(1 + R_i/100 × d_i/365) − 1}] × 100]")); assert.ok(r.list.includes("[수식: ∑_{i=1}^{x}d_i = N]")); });
t("수식 글꼴이 아니면 손대지 않음", () => { const a = items(9), r = E.restore(a, () => false); assert.strictEqual(r.count, 0); assert.strictEqual(r.items, a); });
t("모르는 번호는 짐작하지 않고 표시", () => { const r = E.restore([{ s: "\ue000\ue0ff", x: 0, y: 0, w: 20, fs: 10, font: "eq" }]); assert.strictEqual(r.unknown, 1); assert.ok(r.items[0].s.includes("□(E0FF)")); });
t("글꼴 확인 — 테두리 값이 겹치면 풀지 않음", () => {
  const f = (n, b) => `<< /FontName /ABCDEF+${n} /FontBBox [${b}] >>`;
  assert.deepStrictEqual(E.hasEqFont(Buffer.from(f("HyhwpEQ", "0 -199 1000 800") + f("Batang", "1 2 3 4"))), [[0, -199, 1000, 800]]);
  assert.strictEqual(E.hasEqFont(Buffer.from(f("HyhwpEQ", "0 -199 1000 800") + f("Batang", "0 -199 1000 800"))), null);
  assert.strictEqual(E.hasEqFont(Buffer.from(f("Batang", "0 -199 1000 800"))), null);
});
console.log(`pdf-eq 통과 ${ok}`);
