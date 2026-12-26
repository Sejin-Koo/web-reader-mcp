// 한글이 아닌 프로그램에서 만든 PDF의 수식 (2026-12-26)
// ① 워드가 PDF에 함께 넣은 수식 원본(구조 정보의 Formula → MathML)이 있으면 그것을 본문 제자리에 [수식: …]로 넣는다.
// ② 없으면 글자마다의 위치·크기와 가로줄로 분수·근호·첨자·∑∏ 범위를 되살린다(LaTeX의 Computer Modern·Latin Modern, Cambria Math 등 유니코드 수식 글꼴).
//    글자가 하나라도 남거나(빠짐·겹침), 수식 안에 모르는 글자가 끼었거나, 행렬·여러 줄처럼 다루지 않는 모양이면 바꾸지 않고 그 쪽에 안내를 붙인다.
const { tree, unesc } = require("./docxplus");
const { pretty, tidyScripts, wrap } = require("./pdfeq");

// ---------------- MathML → 한 줄 글 ----------------
const plain = s => s.normalize("NFC").replace(/[\u{1D400}-\u{1D7FF}\u210E]/gu, c => c.normalize("NFKC"));
const sc = s => { s = s.trim(); return [...s].length <= 1 ? s : `{${s}}`; };
const HIDDEN = /[\u2061-\u2064\u200b]/g;
function mml(n) {
  if (!n) return "";
  if (n.name === "#text") return n.text;
  const K = (n.kids || []).filter(k => k.name !== "#text"), c = i => mml(K[i]), all = () => K.map(mml).join("");
  switch (n.name.replace(/^\w+:/, "")) {
    case "mi": case "mn": case "mo": case "mtext": case "ms": return plain((n.kids || []).map(k => k.text || "").join("")).replace(HIDDEN, "").replace(/[\u2000-\u200a]/g, " ");
    case "mspace": return " ";
    case "mfrac": return `${wrap(c(0).trim())}/${wrap(c(1).trim())}`;
    case "msqrt": return `√(${all().trim()})`;
    case "mroot": return `√[${c(1).trim()}](${c(0).trim()})`;
    case "msub": case "munder": return `${c(0)}_${sc(c(1))}`;
    case "msup": return `${c(0)}^${sc(c(1))}`;
    case "mover": { const o = c(1).trim(), a = ACC[o]; return a && [...c(0).trim()].length === 1 ? c(0).trim() + a : /^[¯‾_―]$/.test(o) ? `bar(${c(0)})` : `${c(0)}^${sc(o)}`; }
    case "msubsup": case "munderover": return `${c(0)}_${sc(c(1))}^${sc(c(2))}` + (/^[∑∏∫∬∭∮⋃⋂]$/.test(c(0).trim()) ? " " : "");
    case "mmultiscripts": return all();
    case "mfenced": return `(${K.map(mml).join(", ")})`;
    case "mtable": return "[" + K.map(r => (r.kids || []).filter(k => k.name !== "#text").map(mml).map(s => s.trim()).join(", ")).join("; ") + "]";
    case "annotation": case "annotation-xml": return "";
    default: return all();
  }
}
const mathmlText = xml => tidyScripts(pretty(mml(tree(xml)).replace(/\s+/g, " "))).trim();

// ---------------- LaTeX 수식 글꼴 ----------------
// PDF 엔진이 글꼴 이름을 주지 않아 테두리 값(FontBBox)으로 알아본다. 값은 TeX Live 글꼴 파일에서 읽었고, 같은 배포본의 글꼴 1,461개에서 다른 글꼴과 겹치지 않는다(2026-12-26).
const TEX = new Map(Object.entries({
  mi: "-32,-250,1048,750 -31,-250,1026,750 37,-250,1349,750 11,-250,1241,750 -1,-250,1171,750 -24,-250,1110,750 -29,-250,1075,750 -15,-250,1216,750 14,-250,1537,751 2,-250,1423,750 -7,-250,1341,750 -15,-250,1281,750 -14,-250,1241,750 0,-250,1349,750 0,-250,1241,750 0,-250,1537,751",
  sy: "-29,-960,1116,775 21,-944,1448,791 -4,-948,1329,786 -15,-951,1251,782 -30,-955,1185,779 -29,-958,1146,777 -26,-940,1332,825 -13,-914,1699,854 -14,-922,1577,841 -21,-927,1489,837 -29,-933,1422,834 -27,-937,1377,833 -27,-940,1332,825 -22,-927,1489,837 0,-944,1448,791 -15,-951,1252,782 -30,-958,1146,777",
  ex: "-24,-2960,1454,772 -12,-2951,1627,770 -27,-2955,1546,771 -25,-2958,1495,772",
  am: "8,-463,1331,1003 17,-612,1722,1168 37,-585,1582,1137 29,-552,1490,1102 13,-524,1416,1070 7,-495,1369,1039 -55,-420,2343,920 -13,-574,2990,1074 -37,-536,2765,1036 -45,-504,2613,1004 -59,-474,2492,974 -57,-446,2410,946 -28,-257,1055,741 63,-257,1363,741 -1,-257,1158,741 -8,-192,963,738 87,-192,1253,738 22,-192,1119,738 -2,-300,1240,728 58,-306,1512,731 16,-302,1349,728",
}).flatMap(([k, v]) => v.split(" ").map(b => [b, k])));
const texKind = b => (b ? TEX.get(b.map(v => Math.round(v)).join()) : null) || null;
// CMEX(큰 기호) 번호 → [글자, 기준점에서 아래로 내려간 길이(글자 크기 배수), 조각인가]. 이 글꼴은 기준점이 글자의 위 끝이다.
const EX = {};
{
  const pair = (from, d) => [..."()[]⌊⌋⌈⌉{}⟨⟩"].forEach((ch, i) => { EX[from + i] = [ch, d]; });
  pair(0x00, 1.2); pair(0x12, 2.4); pair(0x20, 3.0);
  EX[0x0c] = ["|", 0.6, 1]; EX[0x0d] = ["‖", 0.6, 1]; EX[0x0e] = ["/", 1.2]; EX[0x10] = ["(", 1.8]; EX[0x11] = [")", 1.8]; EX[0x1e] = ["/", 2.4]; EX[0x2c] = ["/", 3.0]; EX[0x2e] = ["/", 1.8];
  EX[0x44] = ["⟨", 1.8]; EX[0x45] = ["⟩", 1.8]; [..."[]⌊⌋⌈⌉{}"].forEach((ch, i) => { EX[0x68 + i] = [ch, 1.8]; });
  [[0x30, "(", 1.8], [0x31, ")", 1.8], [0x40, "(", 1.8], [0x41, ")", 1.8], [0x42, "(", 0.6], [0x43, ")", 0.6], [0x32, "[", 1.8], [0x33, "]", 1.8], [0x34, "[", 1.8], [0x35, "]", 1.8], [0x36, "[", 0.6], [0x37, "]", 0.6],
    [0x38, "{", 0.9], [0x39, "}", 0.9], [0x3a, "{", 0.9], [0x3b, "}", 0.9], [0x3c, "{", 1.8], [0x3d, "}", 1.8]].forEach(([c, ch, d]) => { EX[c] = [ch, d, 1]; });
  [[0x46, "⊔"], [0x4a, "⨀"], [0x4c, "⨁"], [0x4e, "⨂"], [0x50, "∑"], [0x51, "∏"], [0x53, "⋃"], [0x54, "⋂"], [0x55, "⨄"], [0x56, "⋀"], [0x57, "⋁"], [0x60, "∐"]].forEach(([c, ch]) => { EX[c] = [ch, 1.0]; EX[c < 0x50 || c === 0x60 ? c + 1 : c + 8] = [ch, 1.4]; });
  EX[0x48] = ["∮", 1.11]; EX[0x49] = ["∮", 2.22]; EX[0x52] = ["∫", 1.11]; EX[0x5a] = ["∫", 2.22];
  [[0x70, 1.2], [0x71, 1.8], [0x72, 2.4], [0x73, 3.0]].forEach(([c, d]) => { EX[c] = ["√", d]; });
}
for (const [a, ch] of [[0x62, "ˆ"], [0x65, "˜"]]) for (let i = 0; i < 3; i++) EX[a + i] = [ch, 0]; // 넓은 덧표시
// 엔진이 글자를 풀지 못한 번호(ϵ → 제어 문자, ≃ → ', ≜ → ,)를 글꼴 번호표로 바로잡는다
const CODE = { mi: [..."ΓΔΘΛΞΠΣΥΦΨΩαβγδϵζηθικλμνξπρστυφχψωεϑϖϱςϕ"], sy: [..."−·×∗÷⋄±∓⊕⊖⊗⊘⊙◯∘•≍≡⊆⊇≤≥⪯⪰∼≈⊂⊃≪≫≺≻←→↑↓↔↗↘≃⇐⇒⇑⇓⇔↖↙∝′∞∈∋△▽"], am: [] };
CODE.mi[63] = "⋆"; CODE.mi[64] = "∂"; CODE.mi[96] = "ℓ";
[[56, "∀∃¬∅ℜℑ⊤⊥ℵ"], [91, "∪∩⊎∧∨⊢⊣⌊⌋⌈⌉{}⟨⟩|‖↕⇕\\≀√⨿∇∫⊔⊓⊑⊒§†‡¶"]].forEach(([n, q]) => [...q].forEach((ch, i) => { CODE.sy[n + i] = ch; }));
[[3, "□"], [4, "■"], [0x26, "≳"], [0x27, "⪆"], [0x29, "∴"], [0x2a, "∵"], [0x2c, "≜"], [0x2e, "≲"], [0x2f, "⪅"], [0x36, "⩽"], [0x3e, "⩾"]].forEach(([c, ch]) => { CODE.am[c] = ch; });
// 테두리 값이 바뀐 글꼴(다른 프로그램으로 다시 만든 PDF는 쓰인 글자만 남기며 값을 새로 적는다): 번호와 글자의 짝이 TeX 번호표와 모두 맞는지로 알아본다.
// 문자 번호 그대로인 짝(A=65)은 어느 글꼴에나 있으므로 근거로 세지 않는다
const same = (a, b) => { const n = v => plain(v || "").normalize("NFKC").replace("ǫ", "ϵ").replace("ε", "ϵ").replace(/^[ˆ^\u0302]$/, "^").replace(/^[˜~\u0303]$/, "~").replace("∣", "|").replace("∥", "‖").replace("∆", "Δ"); return n(a) === n(b); };
function kindByCodes(pairs) { // pairs: Map(번호 → 글자)
  const ascii = c => (c > 32 && c < 127 ? String.fromCharCode(c) : "");
  for (const [k, at, free] of [["mi", c => CODE.mi[c] ?? { 58: ".", 59: ",", 60: "<", 61: "/", 62: ">" }[c], c => (c > 64 && c < 91) || (c > 96 && c < 123)], ["sy", c => CODE.sy[c], c => (c > 64 && c < 91) || c === 54], ["ex", c => EX[c] && EX[c][0], () => false]]) {
    let ev = 0, bad = 0;
    for (const [c, u] of pairs) { const w = at(c); if (w !== undefined && same(w, u)) { if (!same(u, ascii(c)) && !(k === "mi" && c < 11)) ev++; } else if (!(free(c) && u === ascii(c))) bad++; }
    if (ev && !bad) return k;
  }
  return null;
}
const fixChar = (k, code, u) => { // 엔진이 준 글자가 번호를 그대로 옮긴 값일 때만 고친다
  const c = u.codePointAt(0), t = CODE[k] && CODE[k][code]; if (!t || t === u) return u;
  return c < 32 || c === 0xfffd || (c >= 0xe000 && c < 0xf900) || u === "ǫ" || (c === code && !(k === "am" && /[A-Za-z]/.test(u))) ? t : u;
};
const BIG = "∑∏∐⋃⋂⨀⨁⨂⨄⋀⋁⊔", INT = "∫∬∭∮", DELIM = "()[]{}⌊⌋⌈⌉⟨⟩|‖";
const ACC = { "ˆ": "\u0302", "^": "\u0302", "˜": "\u0303", "~": "\u0303", "¯": "\u0304", "ˉ": "\u0304", "‾": "\u0304", "˙": "\u0307", "¨": "\u0308", "⃗": "\u20d7", "→": "\u20d7", "ˇ": "\u030c" };
const FUNC = /^(?:exp|ln|log|max|min|lim|sup|inf|sin|cos|tan|cot|sec|sinh|cosh|tanh|arg|argmax|argmin|det|gcd|Pr|Var|Cov|Corr|mod|dim|ker|sgn|tr|diag|rank)$/;
const UNDER = /^(?:max|min|lim|sup|inf|arg|argmax|argmin|det|gcd|Pr)$/;
const NEUTRAL = /^[\d()[\]{}|+\-=.,;:!/<>%*′'·…]$/;
const SYM = /^[\u0370-\u03ff∞∂∆∇∈∉⊂⊆⊃⊇∪∩≤≥≠≈≡∼∝±∓×÷→←↔⇒⇔∀∃−⋅∘⊕⊗∥‖∣ℓℏ]$/;
const UMATH = /[\u{1D400}-\u{1D7FF}]/u;

// ---------------- 그리기 명령 → 글자마다의 자리 ----------------
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
function glyphs(ol, OPS) {
  const out = []; let ctm = [1, 0, 0, 1, 0, 0]; const st = [];
  let g = { font: "", size: 1, cs: 0, ws: 0, hs: 1, rise: 0, lead: 0 }, tm = [1, 0, 0, 1, 0, 0], lm = tm;
  const move = (x, y) => { lm = mul([1, 0, 0, 1, x, y], lm); tm = lm; };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    switch (fn) {
      case OPS.save: st.push([ctm, { ...g }]); break;
      case OPS.restore: { const s = st.pop(); if (s) [ctm, g] = s; break; }
      case OPS.transform: ctm = mul(a, ctm); break;
      case OPS.paintFormXObjectBegin: st.push([ctm, { ...g }]); if (a && a[0]) ctm = mul(a[0], ctm); break;
      case OPS.paintFormXObjectEnd: { const s = st.pop(); if (s) [ctm, g] = s; break; }
      case OPS.beginText: tm = lm = [1, 0, 0, 1, 0, 0]; break;
      case OPS.setTextMatrix: { const m = a.length === 1 ? a[0] : a; tm = lm = Array.from(m); break; }
      case OPS.moveText: move(a[0], a[1]); break;
      case OPS.setLeadingMoveText: g.lead = -a[1]; move(a[0], a[1]); break;
      case OPS.setLeading: g.lead = -a[0]; break;
      case OPS.nextLine: move(0, g.lead); break;
      case OPS.setCharSpacing: g.cs = a[0]; break;
      case OPS.setWordSpacing: g.ws = a[0]; break;
      case OPS.setHScale: g.hs = a[0] > 5 ? a[0] / 100 : a[0]; break;
      case OPS.setTextRise: g.rise = a[0]; break;
      case OPS.setFont: g.font = a[0]; g.size = a[1]; break;
      case OPS.showText:
        for (const c of a[0]) {
          if (typeof c === "number") { tm = mul([1, 0, 0, 1, -c * g.size / 1000 * g.hs, 0], tm); continue; }
          if (!c) continue;
          const m = mul([g.size * g.hs, 0, 0, g.size, 0, g.rise], mul(tm, ctm)), w = c.width * g.size / 1000;
          const adv = (w + g.cs + (c.isSpace ? g.ws : 0)) * g.hs;
          const u = c.unicode || "";
          if (u.trim() || /^[\u0000-\u001f]$/.test(u)) out.push({ u, code: c.originalCharCode, x: m[4], y: m[5], w: w * g.hs * Math.hypot(mul(tm, ctm)[0], mul(tm, ctm)[1]), fs: Math.hypot(m[2], m[3]) || 10, font: g.font, rot: Math.abs(m[1]) > 0.01 * Math.abs(m[0]) });
          tm = mul([1, 0, 0, 1, adv, 0], tm);
        }
        break;
      default:
    }
  }
  return out;
}

// 오래된 PDF(포스트스크립트에서 바꾼 것)는 분수줄·근호줄을 선이 아니라 늘인 점 그림으로 그린다 → 가로·세로선
function maskRules(ol, OPS) {
  const H = [], V = [], st = []; let m = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const f = ol.fnArray[i], a = ol.argsArray[i];
    if (f === OPS.save) st.push(m); else if (f === OPS.restore) m = st.pop() || m; else if (f === OPS.transform) m = mul(a, m);
    else if (f === OPS.paintFormXObjectBegin) { st.push(m); if (a && a[0]) m = mul(a[0], m); } else if (f === OPS.paintFormXObjectEnd) m = st.pop() || m;
    else if (f === OPS.paintSolidColorImageMask && Math.abs(m[1]) < 0.01 && Math.abs(m[2]) < 0.01) {
      const x1 = Math.min(m[4], m[4] + m[0]), x2 = Math.max(m[4], m[4] + m[0]), y1 = Math.min(m[5], m[5] + m[3]), y2 = Math.max(m[5], m[5] + m[3]);
      if (y2 - y1 <= 2.5 && x2 - x1 > 2) H.push({ x1, x2, y: (y1 + y2) / 2 }); else if (x2 - x1 <= 2.5 && y2 - y1 > 2) V.push({ x: (x1 + x2) / 2, y1, y2 });
    }
  }
  return { H, V };
}

// ---------------- 되살리기 ----------------
const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
const cx = t => t.x + t.w / 2;
// 글자의 위아래 끝
function setBox(t) {
  if (t.d) { t.top = t.oy + 0.05 * t.fs; t.bot = t.oy - t.d * t.fs; } else if (BIG.includes(t.t) || INT.includes(t.t)) { t.top = t.y + 1.05 * t.fs; t.bot = t.y - 0.45 * t.fs; } else { t.top = t.y + 0.72 * t.fs; t.bot = t.y - 0.22 * t.fs; }
  return t;
}
const fixedTok = t => (BIG.includes(t.t) && !t.comp) || INT.includes(t.t) || (DELIM.includes(t.t) && !t.comp) || t.acc;
function build(list, ctx) {
  let its = list.slice();
  // ① 가로줄: 넓은 것부터 근호 또는 분수. 안쪽 것은 되부름으로
  for (;;) {
    const r = its.filter(t => t.rule).sort((a, b) => b.w - a.w)[0]; if (!r) break;
    its = its.filter(t => t !== r);
    const inX = t => cx(t) > r.x - 1 && cx(t) < r.x + r.w + 1;
    if (r.rad) {
      const rad = its.find(t => t.id === r.rad); if (!rad) { ctx.bad = "근호"; break; }
      const inn = its.filter(t => t !== rad && inX(t) && (t.top + t.bot) / 2 < r.y + 0.5);
      const idx = its.filter(t => t !== rad && !inn.includes(t) && !t.rule && t.fs < rad.fs * 0.85 && cx(t) > rad.x - 0.3 * rad.fs && cx(t) < rad.x + rad.w * 0.7 && t.y > (inn.length ? med(inn.map(k => k.y)) : rad.y) + 0.2 * rad.fs);
      if (idx.length && !idx.some(t => t.x + t.w > rad.x + 0.12 * rad.fs)) idx.length = 0; // 근호 위에 걸치지 않으면 앞 글자의 지수다
      if (!inn.length) { ctx.bad = "근호"; break; }
      const big = Math.max(...inn.filter(t => !t.rule).map(t => t.fs)), fr = inn.filter(t => t.rule && !t.rad).sort((a, b) => b.w - a.w), big1 = inn.filter(t => !t.rule && t.fs > big * 0.9), outs = big1.filter(t => !fr.some(k => cx(t) > k.x - 1 && cx(t) < k.x + k.w + 1));
      const base = outs.length ? med(outs.map(t => t.y)) : fr.length ? fr[0].y - 0.25 * big : med(big1.map(t => t.y)); // 근호 안이 분수뿐이면 분수줄 높이에 맞춘다
      const o = { t: `√${idx.length ? `[${build(idx, ctx)}]` : ""}(${build(inn, ctx)})`, x: rad.x, w: r.x + r.w - rad.x, y: base, fs: big, top: r.y, bot: Math.min(...inn.map(t => t.bot)), comp: true };
      its = its.filter(t => t !== rad && !inn.includes(t) && !idx.includes(t)).concat(o); ctx.used.add(rad.id);
      continue;
    }
    // 줄에서 가까운 것부터 이어 가며 분자·분모를 모은다(지수 속 분수가 아래의 ∑까지 물지 않게)
    const side = up => {
      const c = its.filter(t => inX(t) && (up ? (t.top + t.bot) / 2 > r.y : (t.top + t.bot) / 2 < r.y)).sort((a, b) => (up ? a.bot - b.bot : b.top - a.top));
      if (!c.length) return [];
      // 줄에 바짝 놓인 글자의 크기를 분자·분모의 크기로 본다(v^{1/4}_{t−1}의 t처럼 아래에 따로 놓인 큰 글자를 물지 않게)
      const gapOf = t => (up ? t.bot - r.y : r.y - t.top), f0 = Math.max(...c.filter(t => !t.rule && gapOf(t) < 0.55 * (t.fs || 10)).map(t => t.fs), 0) || Math.max(...c.filter(t => !t.rule && gapOf(t) < 6).map(t => t.fs), 0), got = []; let edge = r.y;
      for (const t of c) {
        if (!t.rule && t.fs > f0 * 1.2) continue;
        if ((up ? t.bot - edge : edge - t.top) > 0.75 * (f0 || 10)) break;
        got.push(t); edge = up ? Math.max(edge, t.top) : Math.min(edge, t.bot);
      }
      return got.some(t => !t.rule) ? got : [];
    };
    const num = side(true), den = side(false);
    if (den.length && !num.length) { // 윗줄(평균 표시 등)
      const o = { t: `bar(${build(den, ctx)})`, x: r.x, w: r.w, y: med(den.map(t => t.y)), fs: Math.max(...den.map(t => t.fs)), top: r.y, bot: Math.min(...den.map(t => t.bot)), comp: true };
      its = its.filter(t => !den.includes(t)).concat(o); continue;
    }
    if (!num.length) { ctx.bad = "가로줄"; break; }
    if (!den.length) continue; // 밑줄
    const fs = Math.max(...num.concat(den).map(t => t.fs || 0));
    its = its.filter(t => !num.includes(t) && !den.includes(t)).concat({ t: `${wrap(build(num, ctx))}/${wrap(build(den, ctx))}`, x: r.x, w: r.w, y: r.y - 0.25 * fs, axis: r.y, fs, top: Math.max(...num.map(t => t.top)), bot: Math.min(...den.map(t => t.bot)), frac: true, comp: true });
  }
  if (ctx.bad || !its.length) return "";
  // ② 함수 이름(exp·max…)은 한 낱말로
  // (max 아래의 θ∈Θ처럼 작은 글자가 사이에 끼므로 바로 선 글자끼리만 놓고 본다)
  its.sort((a, b) => a.x - b.x);
  {
    const U = its.filter(t => t.up), glued = (p, q) => q.font === p.font && Math.abs(q.y - p.y) < 0.5 && q.x - (p.x + p.w) < 0.12 * p.fs;
    for (let i = 0; i < U.length;) {
      let j = i + 1; while (j < U.length && glued(U[j - 1], U[j])) j++;
      const w = U.slice(i, j), s = w.map(t => t.t).join("");
      if (w.length > 1) {
        w.forEach(t => ctx.used.add(t.id));
        its = its.filter(t => !w.includes(t)).concat({ ...w[0], id: undefined, t: s, up: false, word: FUNC.test(s), text: !FUNC.test(s), w: w[w.length - 1].x + w[w.length - 1].w - w[0].x, comp: true });
      }
      i = j;
    }
    its.sort((a, b) => a.x - b.x);
  }
  // 큰 괄호 안의 여러 줄: 행렬·경우 나눔 → [a, b; c, d]
  for (const L of its.filter(t => !t.comp && "([{|‖⌊⌈".includes(t.t))) {
    if (!its.includes(L) || L.gone) continue;
    if (L.top - L.bot < 1.6 * L.fs) continue;
    const want = { "(": ")", "[": "]", "{": "}", "|": "|", "‖": "‖", "⌊": "⌋", "⌈": "⌉" }[L.t], cb = (L.top + L.bot) / 2 - 0.25 * L.fs;
    const R = its.filter(t => t !== L && !t.comp && t.t === want && t.x > L.x && t.top - t.bot > 1.6 * t.fs).sort((a, b) => a.x - b.x)[0];
    if (!R && L.t !== "{") continue;
    // 닫는 괄호가 없는 '{'(경우 나눔)는 가운데 줄에 다시 글자가 나오는 곳까지
    const stop = R ? R.x + 1 : Math.min(1e9, ...its.filter(t => t.x > L.x + L.w && !t.comp && (Math.abs(t.y - cb) < 0.2 * L.fs && t.fs > 0.86 * L.fs)).map(t => t.x));
    const inn = its.filter(t => t !== L && t !== R && t.x >= L.x + L.w - 1 && t.x + t.w <= stop + 1); if (inn.length < 2) continue;
    const f = Math.max(...inn.filter(t => !fixedTok(t)).map(t => t.fs), 0), m = inn.filter(t => !fixedTok(t) && t.fs > 0.86 * f), ys = [];
    for (const t of m.slice().sort((a, b) => b.y - a.y)) if (!ys.length || ys[ys.length - 1] - t.y > 0.8 * f) ys.push(t.y);
    if (ys.length < 2 || m.some(t => Math.min(...ys.map(y => Math.abs(y - t.y))) > 0.2 * f)) continue;
    const mid = t => (t.frac ? t.axis - 0.25 * t.fs : t.y), rowOf = t => { let b = 0; ys.forEach((y, k) => { if (Math.abs(mid(t) - y) < Math.abs(mid(t) - ys[b])) b = k; }); return b; };
    const rows = ys.map((_, k) => { const q = inn.filter(t => rowOf(t) === k).sort((a, b) => a.x - b.x), cells = []; let e = null; for (const t of q) { if (e === null || t.x - e > 0.85 * f) cells.push([t]); else cells[cells.length - 1].push(t); e = Math.max(e ?? t.x, t.x + t.w); } return cells.map(c => build(c, ctx)); });
    if (ctx.bad) return "";
    const x = Math.min(...inn.map(t => t.x)), c = (L.top + L.bot) / 2;
    its = its.filter(t => !inn.includes(t)).concat({ t: `[${rows.map(q => q.join(", ")).join("; ")}]`, x, w: Math.max(...inn.map(t => t.x + t.w)) - x, y: c - 0.25 * f, fs: f, top: L.top, bot: L.bot, comp: true, grid: true });
    its.sort((a, b) => a.x - b.x);
  }
  // ③ 본줄의 크기와 기준선
  const isOp = t => BIG.includes(t.t) && !t.comp, fixed = t => isOp(t) || INT.includes(t.t) || (DELIM.includes(t.t) && !t.comp) || t.acc;
  const pool = its.filter(t => !fixed(t) && !t.frac && !t.grid), ref = pool.length ? pool : its;
  let fs = Math.max(...ref.map(t => t.fs)); const opFs = its.filter(t => isOp(t) || INT.includes(t.t)).map(t => t.fs); if (opFs.length && Math.max(...opFs) > fs * 1.2) fs = Math.max(...opFs); // 작은 범위 글자만 딸린 ∑
  const mains = pool.filter(t => t.fs > fs * 0.86), base = mains.length ? med(mains.map(t => t.y)) : its.some(t => fixed(t) && !t.acc && t.fs > fs * 0.86) && !its.some(t => t.frac) ? its.find(t => fixed(t) && !t.acc && t.fs > fs * 0.86).y : its.some(t => t.frac) && !pool.length ? med(its.filter(t => t.frac).map(t => t.axis)) - 0.25 * fs : med(ref.map(t => t.y));
  const main = t => t.lim || t.grid || (t.frac ? Math.abs(t.axis - (base + 0.25 * fs)) < 0.16 * fs || its.length === 1 : fixed(t) ? t.fs > fs * 0.86 || (!!t.d && Math.abs((t.top + t.bot) / 2 - base - 0.25 * fs) < 0.3 * fs) : t.fs > fs * 0.86);
  if (mains.some(t => Math.abs(t.y - base) > 0.2 * fs)) { ctx.bad = "여러 줄 " + mains.map(t => t.t + "@" + (t.y - base).toFixed(1)).join(" "); return ""; }
  // ④ 덧붙은 표시(x̂)는 아래 글자에
  for (const a of its.filter(t => t.acc)) {
    const h = its.filter(t => t !== a && !t.acc && !t.comp && /[\p{L}\p{N}]/u.test(t.t) && a.x + a.w > t.x - 0.3 * t.fs && a.x < t.x + t.w + 0.3 * t.fs && Math.abs(t.y - a.y) < 0.6 * fs).map(t => [t, Math.abs(cx(t) - cx(a)) + (Math.abs(t.fs - a.fs) > 0.14 * a.fs ? fs : 0)]).sort((p, q) => p[1] - q[1])[0]?.[0]; // 크기가 같은 글자가 먼저(ŝ_{i,j}의 표시가 첨자 i로 가지 않게)
    if (!h) { ctx.bad = "덧표시"; return ""; }
    h.t += ACC[a.t] || a.t; its = its.filter(t => t !== a); ctx.used.add(a.id);
  }
  // ⑤ ∑·∏·max의 위아래 범위
  const ops = its.filter(t => isOp(t) || (t.word && UNDER.test(t.t)));
  if (ops.length) {
    const mid2 = t => (t.top + t.bot) / 2, far = its.filter(t => !ops.includes(t) && !main(t) && (mid2(t) > base + 1.05 * fs || mid2(t) < base - 0.4 * fs));
    for (const up of [true, false]) {
      // 이어진 글자끼리 한 덩어리로 묶어 가장 가까운 기호에 준다(max 아래의 θ∈Θ와 ∏ 아래의 i=1이 섞이지 않게)
      const chunks = []; for (const t of far.filter(t => (mid2(t) > base) === up).sort((a, b) => a.x - b.x)) { const c = chunks[chunks.length - 1]; if (c && t.x - c.x2 < 0.45 * fs && Math.abs(t.y - c.t[0].y) < 0.42 * Math.max(t.fs, c.t[0].fs)) { c.t.push(t); c.x2 = Math.max(c.x2, t.x + t.w); } else chunks.push({ t: [t], x1: t.x, x2: t.x + t.w }); }
      // ∑_{i=1}∑_{t=1}처럼 나란한 기호의 범위가 붙어 있으면 기호 가운데에 맞춰 나눈다
      for (let k = 0; k < chunks.length; k++) {
        const c = chunks[k], over = ops.filter(o => cx(o) > c.x1 && cx(o) < c.x2).sort((a, b) => a.x - b.x); if (over.length < 2) continue;
        const span = q => ({ t: q, x1: q[0].x, x2: Math.max(...q.map(t => t.x + t.w)) }), off = (q, o) => Math.abs((q.x1 + q.x2) / 2 - cx(o));
        let best = null; for (let i = 1; i < c.t.length; i++) { const a = span(c.t.slice(0, i)), b = span(c.t.slice(i)), e = off(a, over[0]) + (over.length === 2 ? off(b, over[1]) : 0); if (!best || e < best.e) best = { e, a, b }; }
        if (!best || off(best.a, over[0]) > 0.3 * fs) { if (off(c, over.slice().sort((a, b) => off(c, a) - off(c, b))[0]) < 0.15 * fs) continue; ctx.bad = "범위 나눔"; return ""; }
        chunks.splice(k, 1, best.a, best.b);
      }
      for (const c of chunks) {
        const m = (c.x1 + c.x2) / 2, op = ops.slice().sort((a, b) => Math.abs(cx(a) - m) - Math.abs(cx(b) - m))[0];
        if (Math.abs(cx(op) - m) > 0.5 * op.w + 0.4 * fs) { if (process.env.DBG_MATH) console.error("  범위 배정 못 함", c.t.map(t => t.t).join(""), m, op.t, cx(op), op.w, fs); continue; } // 가운데에 있지 않으면 범위가 아니다(첨자로 본다)
        if (op[up ? "hi" : "lo"]) { ctx.bad = "범위 겹침"; return ""; }
        op[up ? "hi" : "lo"] = c.t;
      }
    }
    for (const op of ops) {
      const dn = op.lo || [], up = op.hi || []; its = its.filter(t => !up.includes(t) && !dn.includes(t));
      op.t += (dn.length ? `_{${build(dn, ctx)}}` : "") + (up.length ? `^{${build(up, ctx)}}` : ""); if (dn.length || up.length) op.t += " "; op.lim = true;
    }
  }
  // ⑥ 왼쪽부터 이어 쓰고, 작은 글자는 기준선보다 낮으면 _ 높으면 ^
  let out = "", prev = null;
  for (let i = 0; i < its.length && !ctx.bad;) {
    const t = its[i];
    if (t.t === "√" && !t.comp) { ctx.bad = "근호 혼자"; return ""; }
    if (main(t)) {
      const gap = prev ? t.x - prev : 0, nx = its[i + 1];
      if (out && gap > 0.2 * fs && !/[\s([{]$/.test(out)) out += " ";
      const glue = t.frac && ((nx && main(nx) && nx.x - (t.x + t.w) < 0.35 * fs && /^[\w([{√∑∏∫∇∂‖\p{L}]/u.test(nx.t)) || /[\w)\]}\p{L}]$/u.test(out));
      out += glue ? `(${t.t})` : t.t; prev = t.x + t.w; if (t.id !== undefined) ctx.used.add(t.id); i++; continue;
    }
    const run = []; while (i < its.length && !main(its[i])) run.push(its[i++]);
    const mid = t2 => t2.frac ? t2.axis - 0.15 * t2.fs : t2.y;
    const lo = run.filter(u => mid(u) < base + 0.12 * fs), hi = run.filter(u => !lo.includes(u));
    const pv = out.slice(-1); if (!INT.includes(pv) && run.some(u => mid(u) > base + (/[)\]}|‖]/.test(pv) ? 2.8 : 1.6) * fs || mid(u) < base - 1.3 * fs)) { ctx.bad = "떨어진 글자"; return ""; }
    if (!out && run.some(u => mid(u) < base - 0.05 * fs)) { ctx.bad = "앞에 놓인 첨자"; return ""; }
    if (!out && !its.some(main)) { ctx.bad = "본줄 없음"; return ""; }
    if (lo.length) out += `_${sc(build(lo, ctx))}`;
    if (hi.length) { const h = build(hi, ctx); out += /^′+$/.test(h) ? h : `^${sc(h)}`; }
    if (t && !INT.includes(pv) && i - run.length > 0 && its[i - run.length - 1].lim && run.some(u => mid(u) < base - 0.45 * fs || mid(u) > base + fs)) { ctx.bad = "범위"; return ""; }
    if (INT.includes(pv)) out += " ";
    prev = Math.max(prev ?? 0, ...run.map(u => u.x + u.w));
  }
  return out.replace(/\s+/g, " ").trim();
}

// items: 쪽의 글자 조각, gl: glyphs() 결과, H: 가로선, boxOf(글꼴): 테두리 값
// done: 수식 원본으로 이미 바꾼 자리(그 글자는 다시 다루지 않는다)
function restore(items, gl0, H, V, boxOf, done = []) {
  const res = { items, count: 0, simple: 0, failed: 0 };
  let gl = done.length ? gl0.filter(g => !done.some(b => g.x > b.x - 1 && g.x < b.x2 + 1 && g.y > b.bot - 1 && g.y < b.top + 1)) : gl0;
  const kind = new Map(); for (const g of gl) if (!kind.has(g.font)) kind.set(g.font, texKind(boxOf(g.font)));
  { const pr = new Map(); for (const g of gl) if (!kind.get(g.font)) { if (!pr.has(g.font)) pr.set(g.font, new Map()); pr.get(g.font).set(g.code, g.u); } pr.forEach((m, f) => { const k = kindByCodes(m); if (k) kind.set(f, k); }); }
  // 풀리지 않은 글자 바로잡기 — 식으로 되살리지 못하는 자리의 글에도 넣는다(전에는 ϵ이 말없이 사라졌다)
  const wrong = new Map(); gl = gl.map(g => { const k = kind.get(g.font); if (!CODE[k]) return g; const u = fixChar(k, g.code, g.u); if (u === g.u) return g; if (!wrong.has(g.font)) wrong.set(g.font, new Map()); wrong.get(g.font).set(g.u, u); return { ...g, u }; });
  if (wrong.size) res.items = items = items.map(o => { const w = wrong.get(o.font); if (!w || o.eq) return o; const v = [...o.s].map(ch => w.get(ch) ?? ch).join(""); return v === o.s ? o : { ...o, s: v }; });
  // ≠은 빗금(54번)과 =를 겹쳐 그린다 → 한 글자로(전에는 'j6=0'으로 나왔다)
  {
    const NOT = { "=": "≠", "∈": "∉", "≡": "≢", "⊂": "⊄", "∼": "≁", "≤": "≰", "≥": "≱" }, cut = new Set();
    gl.forEach((g, i) => { const n = gl[i + 1]; if (kind.get(g.font) !== "sy" || g.code !== 54 || !n || !NOT[n.u] || Math.abs(n.x - g.x) > 0.25 * g.fs || Math.abs(n.y - g.y) > 0.5) return;
      const at = (q, h) => items.find(o => o.font === q.font && Math.abs(o.y - q.y) < 0.6 && q.x > o.x - 0.8 && q.x < o.x + Math.max(o.w, 1) + 0.3 && h(o)), a = at(g, o => o.s.includes(g.u)), b = at(n, o => o.s.trimStart().startsWith(n.u) && Math.abs(o.x - n.x) < 0.3 * n.fs);
      if (!a || !b || a === b || a.s.trim() !== g.u) return;
      const rest = b.s.trimStart().slice(1), na = { ...a, s: NOT[n.u], x: g.x, w: n.w }, nb = { ...b, s: rest, x: b.x + n.w, w: Math.max(0, b.w - n.w) };
      res.items = items = items.flatMap(o => (o === a ? [na] : o === b ? (rest.trim() ? [nb] : []) : [o])); gl[i] = { ...g, u: NOT[n.u], w: n.w }; cut.add(n);
    });
    if (cut.size) gl = gl.filter(g => !cut.has(g));
  }
  // 유니코드 수식 글꼴(Cambria Math 등): 수식용 글자(𝐹)가 들어 있는 글꼴
  for (const g of gl) if (!kind.get(g.font) && UMATH.test(g.u)) kind.set(g.font, "u");
  if (![...kind.values()].some(Boolean) && !gl.some(g => /[∑∏∫√]/.test(g.u))) return res;
  // 한두 글자씩만 떨어져 나오는 기울임 글꼴(Times Italic을 수식 글자로 쓰는 경우)
  {
    const runs = new Map(); let p = null;
    for (const g of gl) {
      const same = p && p.font === g.font && Math.abs(p.y - g.y) < 0.3 && g.x - (p.x + p.w) < 0.12 * g.fs && /\p{L}/u.test(g.u);
      if (/\p{L}/u.test(g.u)) { const r = runs.get(g.font) || { n: 0, c: 0, max: 0, cur: 0 }; if (same) { r.cur++; } else { r.n++; r.cur = 1; } r.c++; r.max = Math.max(r.max, r.cur); runs.set(g.font, r); }
      p = g;
    }
    if ([...kind.values()].some(k => k === "ex" || k === "sy")) runs.forEach((r, f) => { if (!kind.get(f) && r.n >= 3 && r.max <= 2 && r.c / r.n <= 1.4) kind.set(f, "it"); });
  }
  // 글자 → 조각. 큰 기호는 기준점이 위 끝이라 가운데로 옮긴다
  const T = []; let id = 0;
  for (const g of gl) {
    if (g.rot) continue;
    const k = kind.get(g.font), t = { id: id++, g, t: plain(g.u), x: g.x, y: g.y, oy: g.y, w: g.w, fs: g.fs, font: g.font, math: !!k || BIG.includes(g.u) || INT.includes(g.u) || g.u === "√", up: !k && /^[A-Za-z]$/.test(g.u) || (k === "u" && /^[A-Za-z]$/.test(g.u)) };
    if (k === "ex") { const e = EX[g.code]; if (!e) { t.odd = true; } else if (e[1] === 0) { t.t = e[0]; } else { t.t = e[0]; t.d = e[1]; t.part = !!e[2]; t.y = t.oy - e[1] / 2 * t.fs - 0.25 * t.fs; } }
    else if (k === "sy" && t.t === "√") { t.d = 1; }
    else if (/^[\u0000-\u001f\ue000-\uf8ff\ufffd]/.test(t.t)) t.odd = true;
    if (/^[\u0300-\u036f\u20d0-\u20dc]$/.test(t.t)) t.acc = true;
    if (ACC[t.t] && t.t !== "→" && t.t !== "^" && t.t !== "~") t.acc = true;
    T.push(setBox(t));
  }
  for (const t of T) if (!t.math && (t.t === "^" || t.t === "~") && T.some(o => o.math && /\p{L}/u.test(o.t) && Math.abs(cx(o) - cx(t)) < 0.35 * o.fs && Math.abs(o.y - t.y) < 0.6 * o.fs)) t.acc = true;
  // 본문보다 크게 그린 ∑·∫(Symbol 글꼴 등)은 자리만 그대로 두고 크기는 본문으로 본다(옆 글자가 첨자로 보이지 않게)
  { const n = new Map(); T.forEach(t => { const k = t.fs.toFixed(1); n.set(k, (n.get(k) || 0) + 1); }); const body = +[...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 10; T.forEach(t => { if (!t.d && (BIG.includes(t.t) || INT.includes(t.t)) && t.fs > body * 1.2) t.fs = body; }); }
  // 이어 그린 큰 괄호는 하나로
  const parts = T.filter(t => t.part), drop = new Set();
  for (const p of parts) {
    if (drop.has(p)) continue;
    const m = parts.filter(q => !drop.has(q) && q.t === p.t && Math.abs(q.x - p.x) < 1.2 && q.font === p.font); let grew = true; const grp = [p];
    while (grew) { grew = false; for (const q of m) if (!grp.includes(q) && grp.some(r => q.bot < r.top + 1.5 && q.top > r.bot - 1.5)) { grp.push(q); grew = true; } }
    p.top = Math.max(...grp.map(q => q.top)); p.bot = Math.min(...grp.map(q => q.bot)); p.y = (p.top + p.bot) / 2 - 0.25 * p.fs; p.oy = p.top; p.d = p.d || 1;
    p.more = grp.slice(1); p.more.forEach(q => drop.add(q));
  }
  const G = T.filter(t => !drop.has(t)), all = G;
  // 가까운 것만 찾기 위한 칸
  const CELL = 24, grid = new Map(), put = t => { for (let a = Math.floor((t.x - 1) / CELL); a <= Math.floor((t.x + t.w + 1) / CELL); a++) for (let b = Math.floor(t.bot / CELL); b <= Math.floor(t.top / CELL); b++) { const k = a + ":" + b; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(t); } };
  G.forEach(put);
  const near = (x1, x2, y1, y2) => { const s = new Set(); for (let a = Math.floor(x1 / CELL); a <= Math.floor(x2 / CELL); a++) for (let b = Math.floor(y1 / CELL); b <= Math.floor(y2 / CELL); b++) (grid.get(a + ":" + b) || []).forEach(t => { if (t.x < x2 && t.x + t.w > x1 && t.bot < y2 && t.top > y1) s.add(t); }); return [...s]; };
  // 함수 이름·숫자·괄호는 어느 글꼴이든 수식에 붙을 수 있다
  const isFunc = new Set();
  G.forEach((t, i) => { if (!t.up || isFunc.has(t)) return; const p = G[i - 1]; if (p && p.up && p.font === t.font && Math.abs(p.y - t.y) < 0.3 && t.x - (p.x + p.w) < 0.12 * t.fs) return; let s = "", j = i; while (G[j] && G[j].up && G[j].font === t.font && Math.abs(G[j].y - t.y) < 0.3 && (j === i || G[j].x - (G[j - 1].x + G[j - 1].w) < 0.12 * t.fs)) s += G[j++].t; if (FUNC.test(s)) for (let k = i; k < j; k++) isFunc.add(G[k]); });
  const runOf = i => { let j = i + 1; while (G[j] && G[j].up && G[j].font === G[i].font && Math.abs(G[j].y - G[i].y) < 0.3 && G[j].x - (G[j - 1].x + G[j - 1].w) < 0.12 * G[i].fs && G[j].x > G[j - 1].x) j++; return G.slice(i, j); };
  const braces = G.filter(t => t.t === "{" && t.top - t.bot > 1.6 * t.fs);
  G.forEach((t, i) => {
    if (!t.up || isFunc.has(t) || t.math) return; const p = G[i - 1]; if (p && p.up && p.font === t.font && Math.abs(p.y - t.y) < 0.3 && Math.abs(t.x - p.x - p.w) < 0.12 * t.fs) return;
    const w = runOf(i), host = near(t.x - 0.2 * t.fs, t.x + 0.1, t.y, t.y + 0.6 * t.fs).find(o => o !== t && o.math && /\p{L}/u.test(o.t) && t.fs < 0.86 * o.fs && o.y - t.y > 0.08 * o.fs && o.y - t.y < 0.4 * o.fs && t.x - (o.x + o.w) > -0.1 * o.fs);
    if (host && w.length <= 9) { w.forEach(k => isFunc.add(k)); return; }
    if (braces.length && /^(?:if|otherwise|for|when|else|and|or|all|is|odd|even)$/i.test(w.map(k => k.t).join("")) && braces.some(b => t.x > b.x && t.x < b.x + 30 * b.fs && t.y > b.bot && t.y < b.top)) w.forEach(k => isFunc.add(k));
  });
  const cand = t => t.math || t.acc || isFunc.has(t) || NEUTRAL.test(t.t) || SYM.test(t.t);
  // 가로줄 가운데 분수줄·근호줄·윗줄
  const rules = [];
  const Hs = []; for (const h of H) if (!Hs.some(k => Math.abs(k.y - h.y) < 0.6 && Math.abs(k.x1 - h.x1) < 0.6 && Math.abs(k.x2 - h.x2) < 0.6)) Hs.push(h);
  const radOf = new Set();
  for (const pass of [0, 1]) for (const h of Hs) {
    if (radOf.has(h)) continue;
    const w = h.x2 - h.x1; if (w < 2 || h.dash || V.some(v => (Math.abs(v.x - h.x1) < 1.5 || Math.abs(v.x - h.x2) < 1.5) && v.y1 < h.y + 1 && v.y2 > h.y - 1)) continue;
    const r = { rule: true, id: id++, x: h.x1, w, y: h.y, top: h.y + 0.5, bot: h.y - 0.5, fs: 0, mem: [] };
    const rad = near(h.x1 - 14, h.x1 + 4, h.y - 40, h.y + 4).filter(t => t.t === "√" && Math.abs(t.x + t.w - h.x1) < Math.max(2, 0.22 * t.fs) && h.y - t.oy > -0.35 * t.fs && h.y - t.oy < (t.d ? 0.35 : 3.6) * t.fs).sort((a, b) => Math.abs(a.x + a.w - h.x1) + Math.abs(h.y - a.oy) - Math.abs(b.x + b.w - h.x1) - Math.abs(h.y - b.oy))[0]; // 윗줄·아랫줄 식의 근호와 바뀌지 않게 높이도 본다
    if (rad) { r.rad = rad.id; const inn = near(h.x1 + 0.5, h.x2 - 0.5, h.y - 0.9 * rad.fs, h.y - 0.1).filter(t => cx(t) > h.x1 && cx(t) < h.x2 && (t.top + t.bot) / 2 < h.y); r.mem.push(rad, ...inn); rad.top = h.y + 0.2; if (inn.length) rad.bot = Math.min(rad.bot < h.y - 3.5 * rad.fs ? h.y : rad.bot, ...inn.map(t => t.bot)); if (rad.bot > h.y - 0.5 * rad.fs) rad.bot = h.y - rad.fs; rules.push(r); radOf.add(h); continue; }
    if (pass === 0) continue;
    const side = (a, b) => near(h.x1 - 1, h.x2 + 1, a, b).filter(t => cx(t) > h.x1 - 1 && cx(t) < h.x2 + 1);
    const f = Math.max(...near(h.x1, h.x2, h.y - 8, h.y + 8).map(t => t.fs), 0); if (!f) continue;
    const up = side(h.y + 0.1, h.y + 0.55 * f).filter(t => (t.top + t.bot) / 2 > h.y), dn = side(h.y - 0.55 * f, h.y - 0.1).filter(t => (t.top + t.bot) / 2 < h.y);
    if (!dn.length || !dn.concat(up).some(t => t.math) && !(up.length && w < 6 * f && dn.concat(up).every(cand))) continue; // 숫자끼리의 분수(1/3)도
    if (!dn.concat(up).some(t => t.math) && Hs.some(k => k !== h && Math.abs(k.x1 - h.x1) < 1.5 && Math.abs(k.x2 - h.x2) < 1.5 && Math.abs(k.y - h.y) < 60)) continue; // 칸마다 끊어 그린 표의 가로선(숫자 위아래)
    // 줄 밖으로 이어지는 글(밑줄 그은 문장·표의 선)이면 분수가 아니다
    const spill = s => s.length && (Math.min(...s.map(t => t.x)) < h.x1 - 2.5 || Math.max(...s.map(t => t.x + t.w)) > h.x2 + 2.5 || near(h.x1 - 0.25 * f, h.x2 + 0.25 * f, Math.min(...s.map(t => t.y)), Math.max(...s.map(t => t.y)) + 0.3 * f).some(t => s.every(q => q !== t) && !(t.d) && Math.abs(t.y - med(s.map(q => q.y))) < 0.1 * f && (t.x + t.w > h.x2 + 2.5 || t.x < h.x1 - 2.5) && !(t.x > h.x2 || t.x + t.w < h.x1)));
    const no = why => { if (process.env.DBG_MATH) console.error("  줄 제외", why, h.x1.toFixed(0), h.y.toFixed(0), "위", up.map(t => t.t).join(""), "아래", dn.map(t => t.t).join("")); };
    if (spill(up) || spill(dn)) { no("넘침"); continue; }
    const words = s => { let n = 0, len = 0, p = null; for (const t of s.slice().sort((a, b) => a.y - b.y || a.x - b.x)) { const l = !t.math && /[\p{L}]/u.test(t.t); if (l && p && Math.abs(p.y - t.y) < 0.5 && t.x - p.x - p.w < 0.15 * t.fs) len++; else { if (len >= 3) n++; len = l ? 1 : 0; } p = t; } return n + (len >= 3 ? 1 : 0); };
    if (words(up) + words(dn) >= 5 && (w > 25 * f || Hs.some(k => k !== h && Math.abs(k.x1 - h.x1) < 1.5 && Math.abs(k.x2 - h.x2) < 1.5))) { no("글"); continue; } // 같은 너비의 줄이 또 있으면 표
    if (up.length) {
      const wide = s => Math.max(...s.map(t => t.x + t.w)) - Math.min(...s.map(t => t.x)), widest = Math.max(wide(up), wide(dn));
      const holes = s => { const q = s.slice().sort((a, b) => a.x - b.x); let e = q[0].x + q[0].w, m = 0; for (const t of q) { m = Math.max(m, t.x - e); e = Math.max(e, t.x + t.w); } return m; };
      const U2 = side(h.y + 0.1, Math.max(...up.map(t => t.top))).filter(t => (t.top + t.bot) / 2 > h.y), D2 = side(Math.min(...dn.map(t => t.bot)), h.y - 0.1).filter(t => (t.top + t.bot) / 2 < h.y);
      if (widest < w - Math.max(6, 0.9 * f) || holes(U2) > 2 * f || holes(D2) > 2 * f) { no("표"); continue; }
      const mid = s => (Math.max(...s.map(t => t.x + t.w)) + Math.min(...s.map(t => t.x))) / 2; if (Math.abs(mid(up) - (h.x1 + w / 2)) > 0.12 * w + 3 || Math.abs(mid(dn) - (h.x1 + w / 2)) > 0.12 * w + 3) { no("가운데"); continue; }
    } else if (w > 3 * f) continue; // 짧은 윗줄만
    r.mem.push(...up, ...dn); r.fr = !!up.length; rules.push(r);
  }
  // 유니코드 수식 글꼴은 큰 괄호의 키를 알 수 없다 — 바로 옆 글자가 가운데 줄 없이 위아래로만 놓였으면 여러 줄을 감싼 괄호로 본다
  for (const t of G) {
    if (!t.math || t.d || !DELIM.includes(t.t) || t.acc) continue;
    const L = ")]}⌋⌉⟩".includes(t.t), q = near(L ? t.x - 1.3 * t.fs : t.x + t.w, L ? t.x : t.x + t.w + 1.3 * t.fs, t.y - 4 * t.fs, t.y + 4.2 * t.fs).filter(o => o !== t && o.fs > 0.86 * t.fs && cand(o));
    const up = q.filter(o => o.y > t.y + 0.35 * t.fs && o.y < t.y + 1.3 * t.fs), dn = q.filter(o => o.y < t.y - 0.35 * t.fs && o.y > t.y - 1.3 * t.fs);
    if (!up.length || !dn.length || q.some(o => Math.abs(o.y - t.y) < 0.2 * t.fs) || rules.some(r => Math.abs(r.y - t.y - 0.25 * t.fs) < 0.2 * t.fs && r.x < t.x + t.w + 1.3 * t.fs && r.x + r.w > t.x - 1.3 * t.fs)) continue;
    t.big = true; t.top = Math.max(...up.map(o => o.top)) + 0.1 * t.fs; t.bot = Math.min(...dn.map(o => o.bot)) - 0.1 * t.fs;
  }
  // 이어진 것끼리 묶기
  const node = new Map(), par = [], add = t => { if (!node.has(t)) { node.set(t, par.length); par.push(par.length); } return node.get(t); };
  const find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; }, join = (a, b) => { par[find(add(a))] = find(add(b)); };
  for (const r of rules) { add(r); r.mem.forEach(t => join(r, t)); }
  const member = t => cand(t) || node.has(t);
  for (const t of G) {
    if (!member(t)) continue; add(t);
    const g = 0.42 * t.fs;
    for (const o of near(t.x + t.w * 0.5, t.x + t.w + g, t.bot, t.top)) if (o !== t && member(o) && o.x > t.x - 0.1 && Math.max(t.bot, o.bot) < Math.min(t.top, o.top) - 0.12 * Math.min(t.fs, o.fs)) join(t, o);
    // 큰 괄호 뒤의 지수·첨자는 괄호 높이만큼 멀리 있다
    if (/^[)\]}|‖⌋⌉⟩]$/.test(t.t)) for (const o of near(t.x + 0.5 * t.w, t.x + t.w + 0.3 * t.fs, t.bot - 1.6 * t.fs, t.top + 2 * t.fs)) if (o !== t && member(o) && o.fs < t.fs * 0.86 && o.x > t.x + 0.3 * t.w && !near(t.x + t.w - 0.1, o.x + o.w, Math.min(t.y, o.y) + 0.3 * t.fs, Math.max(t.y, o.y)).some(k => k !== t && k !== o && k.fs > t.fs * 0.86)) join(t, o);
    if (INT.includes(t.t)) for (const o of near(t.x, t.x + t.w + 0.9 * t.fs, t.bot - 0.4 * t.fs, t.top + 0.6 * t.fs)) if (o !== t && member(o) && o.fs < t.fs * 0.86) join(t, o);
    if (BIG.includes(t.t)) for (const up of [true, false]) {
      // 범위 글자: 가까이(0.35)에서 먼저 찾고, 없으면 조금 멀리(0.85)까지 — 큰 기호의 실제 크기를 모르는 글꼴(Cambria Math 등)
      const find2 = k => near(cx(t) - 1.6 * t.fs, cx(t) + 1.6 * t.fs, up ? t.top - 0.1 * t.fs : t.bot - k * t.fs, up ? t.top + k * t.fs : t.bot + 0.1 * t.fs).filter(o => o !== t && member(o) && o.fs < t.fs * 0.86 && ((o.top + o.bot) / 2 > (t.top + t.bot) / 2) === up);
      let l = find2(0.35); if (!l.length) l = find2(0.85); l.forEach(o => join(t, o));
    }
  }
  for (const w of isFunc) if (/[xnpfgt]/.test(w.t)) for (const o of near(w.x - 1.2 * w.fs, w.x + w.w + 0.6 * w.fs, w.y - 1.0 * w.fs, w.y - 0.3 * w.fs)) if (o.fs < w.fs * 0.86 && member(o)) join(w, o);
  // 분수줄 옆 글자
  for (const r of rules) for (const o of near(r.x - 0.6 * 10, r.x + r.w + 0.6 * 10, r.y - 1, r.y + 1)) if (member(o) && (cx(o) < r.x || cx(o) > r.x + r.w)) join(r, o);
  let groups = new Map(); node.forEach((i, t) => { const k = find(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
  let C = [...groups.values()].map(m => { const q = m.filter(t => !t.rule); if (!q.length) return null; const fs = Math.max(...q.map(t => t.fs)); return { m, q, fs, x1: Math.min(...m.map(t => t.x)), x2: Math.max(...m.map(t => t.x + t.w)), top: Math.max(...m.map(t => t.top)), bot: Math.min(...m.map(t => t.bot)), st: m.some(t => t.rule || (!t.rule && ((BIG.includes(t.t) && t.math) || INT.includes(t.t) || t.big || (t.d && !(t.t === "√"))))) }; }).filter(Boolean);
  const inGrid = (c, t) => c.q.some(k => k !== t && DELIM.includes(k.t) && k.top - k.bot > 1.6 * k.fs && Math.abs(t.y - ((k.top + k.bot) / 2 - 0.25 * k.fs)) > 0.35 * k.fs && t.y > k.bot - 1 && t.y < k.top);
  const yMain = c => { const p = c.q.filter(t => t.fs > c.fs * 0.86 && !t.acc && !t.d && !t.big && !BIG.includes(t.t) && !inGrid(c, t) && !c.m.some(r => r.rule && !r.rad && cx(t) > r.x - 1 && cx(t) < r.x + r.w + 1)); return p.length ? med(p.map(t => t.y)) : (() => { const r = c.m.filter(t => t.rule && !t.rad).sort((a, b) => b.w - a.w)[0]; const o = c.q.find(t => (BIG.includes(t.t) || INT.includes(t.t)) && t.fs > c.fs * 0.86); return r ? r.y - 0.25 * c.fs : o ? o.y : med(c.q.map(t => t.y)); })(); };
  const merge = (a, b) => { const m = a.m.concat(b.m); C = C.filter(c => c !== a && c !== b); C.push({ m, q: m.filter(t => !t.rule), fs: Math.max(a.fs, b.fs), x1: Math.min(a.x1, b.x1), x2: Math.max(a.x2, b.x2), top: Math.max(a.top, b.top), bot: Math.min(a.bot, b.bot), st: true }); };
  const barred = (x1, x2, y) => V.some(v => v.x > x1 - 0.5 && v.x < x2 + 0.5 && v.y1 < y + 1 && v.y2 > y + 1); // 표의 세로선
  const eqNo = c => /^\(?[\d.]+\)$/.test(c.q.slice().sort((p, q) => p.x - q.x).map(t => t.t).join("")); // 식 번호
  // 행렬·경우 나눔: 큰 괄호 높이 안에 놓인 칸을 같은 줄의 이웃에 잇는다
  const tall = t => t.top - t.bot > 1.6 * t.fs && DELIM.includes(t.t), OPENB = "([{⌊⌈⟨|‖", CLOSEB = ")]}⌋⌉⟩|‖";
  const cellGap = (host, c) => {
    for (const T of host.q.filter(tall)) for (const right of [true, false]) {
      if (!(right ? OPENB : CLOSEB).includes(T.t)) continue;
      const e = c.q.filter(t => !tall(t)).sort((p, q) => (right ? p.x - q.x : q.x + q.w - p.x - p.w))[0];
      if (!e || e.y < T.bot - 0.1 * T.fs || e.y > T.top - 0.3 * T.fs || (right ? e.x < T.x + T.w - 1 : e.x + e.w > T.x + 1)) continue;
      const row = host.q.filter(t => t !== T && Math.abs(t.y - e.y) < 0.45 * T.fs && (right ? t.x + t.w <= e.x + 1 && t.x >= T.x : t.x >= e.x + e.w - 1 && t.x <= T.x)), k = right ? Math.max(T.x + T.w, ...row.map(t => t.x + t.w)) : Math.min(T.x, ...row.map(t => t.x));
      const x1 = right ? k : e.x + e.w, x2 = right ? e.x : k; if (x2 - x1 > 5 * T.fs || barred(x1, x2, e.y)) continue;
      if (x2 - x1 > 0.5 && near(x1 + 0.2, x2 - 0.2, e.y, e.y + 0.4 * T.fs).some(t => !host.q.includes(t) && !c.q.includes(t))) continue;
      return true;
    }
    return false;
  };
  for (let ch = true; ch;) { ch = false; outer2: for (const a of C) { if (!a.q.some(tall)) continue; for (const b of C) if (a !== b && b.q.length < 60 && b.top < a.top + 0.6 * a.fs && b.bot > a.bot - 0.6 * a.fs && !eqNo(b) && cellGap(a, b)) { merge(a, b); ch = true; break outer2; } } }
  // 넓게 벌어진 이웃(쉼표 뒤 빈칸 등)을 잇는다 — 사이에 다른 글이 없을 때만
  for (let ch = true; ch;) {
    ch = false;
    outer: for (const a of C) for (const b of C) {
      if (a === b || !(a.st || b.st) || b.x1 < a.x1 + 0.5 || b.x1 < a.x2 - 1.2 * a.fs || b.x1 - a.x2 > 2.4 * Math.max(a.fs, b.fs) || Math.abs(yMain(a) - yMain(b)) > 0.1 * Math.max(a.fs, b.fs)) continue;
      if (b.x1 - a.x2 > 0.5 && near(a.x2 + 0.2, b.x1 - 0.2, Math.min(a.bot, b.bot), Math.max(a.top, b.top)).some(t => !a.q.includes(t) && !b.q.includes(t))) continue;
      if (![a, b].some(c => c.q.some(t => t.math)) || eqNo(b) || barred(a.x2, b.x1, yMain(b))) continue;
      merge(a, b); ch = true; break outer;
    }
  }
  // 글자 조각과 맞대기
  const own = new Map(items.map(o => [o, []])), byFont = new Map();
  items.forEach(o => { if (!byFont.has(o.font)) byFont.set(o.font, []); byFont.get(o.font).push(o); });
  const home = new Map();
  for (const t of T) {
    const cs = (byFont.get(t.font) || []).filter(k => Math.abs(k.y - t.g.y) < 0.6 && t.g.x > k.x - 0.8 && t.g.x < k.x + k.w + 0.8 && k.s.trim() && own.get(k).length < [...k.s.replace(/\s/g, "")].length + 2);
    // 경계에 걸친 글자는 그 글자가 들어 있고 자리가 더 안쪽인 조각으로
    const pen = k => (k.s.includes(t.g.u) ? 0 : 10) + Math.max(0, k.x - t.g.x - 0.05, t.g.x - (k.x + k.w) + 0.3);
    const o = cs.length > 1 ? cs.reduce((a, b) => (pen(b) < pen(a) ? b : a)) : cs[0];
    if (o) { own.get(o).push(t); home.set(t, o); }
  }
  const taken = new Set(), made = [], broken = [];
  for (const c of C) {
    if (!c.q.some(t => t.math)) continue;
    // 앞뒤에 붙은 문장 부호(쉼표·마침표·쌍점)는 식 밖에 둔다
    for (;;) { const o = c.q.slice().sort((a, b) => a.x - b.x), e = [o[0], o[o.length - 1]].find(t => o.length > 1 && (/^[,.;:]$/.test(t.t) || (t === o[o.length - 1] && t.t === "(")) && t.fs > 0.86 * c.fs && !(t === o[0] && t.t === ":" && o[1].t === "=")); if (!e) break; c.q = c.q.filter(t => t !== e); c.m = c.m.filter(t => t !== e); c.x1 = Math.min(...c.m.map(t => t.x)); c.x2 = Math.max(...c.m.map(t => t.x + t.w)); }
    const small = c.q.some(t => t.fs < c.fs * 0.86); if (!c.st && !small) continue;
    const fail = why => { broken.push(c); if (c.st) { res.failed++; if (process.env.DBG_MATH) console.error("실패", why, c.q.slice().sort((a, b) => a.x - b.x).map(t => t.t).join("").slice(0, 120)); } };
    if (c.q.some(t => t.odd) || c.q.concat(c.q.flatMap(t => t.more || [])).some(t => !home.has(t) && !t.acc)) { fail(c.q.some(t => t.odd) ? "모르는 번호" : "조각 못 찾음 " + c.q.concat(c.q.flatMap(t => t.more || [])).filter(t => !home.has(t)).map(t => t.t + "@" + t.x.toFixed(1) + "," + t.g.y.toFixed(1)).join(" ")); continue; }
    const set = new Set(c.q);
    if (near(c.x1 + 0.3, c.x2 - 0.3, c.bot + 0.25 * c.fs, c.top - 0.2 * c.fs).some(t => !set.has(t) && !t.rot && (process.env.DBG_MATH && console.error("  끼어든 글자", t.t, t.x, t.y), true))) { fail("끼어듦"); continue; } // 모르는 글자가 끼어 있음
    // ∑·∏ 위아래에 이 식에 들지 않은 작은 글자가 있으면 범위를 놓친 것이다
    const zone = (t, up) => near(cx(t) - 0.8 * t.fs, cx(t) + 0.8 * t.fs, up ? t.top - 0.1 : t.bot - 0.7 * t.fs, up ? t.top + 0.7 * t.fs : t.bot + 0.1).filter(o => o !== t && o.fs < t.fs * 0.86 && ((o.top + o.bot) / 2 > (t.top + t.bot) / 2) === up);
    if (c.q.some(t => BIG.includes(t.t) && [true, false].some(up => { const z = zone(t, up); return z.some(o => !set.has(o) && o.math) && !z.some(o => set.has(o)); }))) { fail("범위 놓침"); continue; }
    // 오른쪽에 바로 이어지는 수식 글자가 남아 있으면 식이 잘린 것이다
    if (c.st && near(c.x2 - 0.5, c.x2 + 0.28 * c.fs, c.bot, c.top).some(o => !set.has(o) && o.math && cx(o) > c.x2 && !/^[,.;:]$/.test(o.t))) { fail("이어지는 글자"); continue; }
    // 이 식의 근호가 다른 데 묶였거나(근호 하나가 남음), 경우 나눔의 조건 글이 남아 있으면 되살리지 않는다
    if (near(c.x1 - 0.6 * c.fs, c.x2, c.bot, c.top).some(t => t.t === "√" && !set.has(t))) { fail("남은 근호"); continue; }
    if (c.q.some(t => braces.includes(t)) && !c.q.some(t => t.t === "}" && t.top - t.bot > 1.6 * t.fs) && near(c.x2, c.x2 + 3.5 * c.fs, c.bot + 0.2 * c.fs, c.top - 0.2 * c.fs).some(t => !set.has(t) && /\p{L}/u.test(t.t))) { fail("경우 나눔"); continue; }
    const y = yMain(c);
    // 바로 옆에 위아래로 어긋난 수식 글자가 남아 있으면 분수줄을 찾지 못한 식이다
    if (c.st) {
      const q = near(c.x1 - 1.0 * c.fs, c.x2 + 1.0 * c.fs, y - 1.0 * c.fs, y + 1.6 * c.fs).filter(t => !set.has(t) && t.math && !t.acc && /[\p{L}\p{N}∂]/u.test(t.t) && (cx(t) < c.x1 || cx(t) > c.x2) && Math.abs(t.y - y) > 0.25 * c.fs && Math.abs(t.y - y) < 0.9 * c.fs);
      if (q.some(a => a.y > y && q.some(b => b.y < y && Math.abs(cx(a) - cx(b)) < 0.8 * c.fs))) { fail("층진 글자"); continue; }
    }
    const lead = c.q.slice().sort((a, b) => a.x - b.x)[0];
    if (c.st && all.some(t => !set.has(t) && !(DELIM.includes(lead.t) && t.x < lead.x) && Math.abs(t.y - y) < 0.1 * c.fs && ((t.x + t.w <= c.x1 + 0.3 && c.x1 - t.x - t.w < 0.12 * c.fs) || (t.x >= c.x2 - 0.3 && t.x - c.x2 < 0.12 * c.fs)) && /[\p{L}]/u.test(t.t) && !/[\uac00-\ud7a3]/.test(t.t))) { fail("붙은 글자"); continue; }
    const ctx = { bad: null, used: new Set() }; let s = "";
    try { s = build(c.m.map(t => ({ ...t })), ctx); } catch (e) { ctx.bad = "오류"; }
    if (ctx.bad || !s || c.q.some(t => !ctx.used.has(t.id))) { fail(ctx.bad || "남은 글자"); continue; }
    s = tidyScripts(pretty(s));
    if (/^[∑∏∫√\s]+$/.test(s)) continue;
    if (!c.st && /[.,;:)]\^\d{1,3}$/.test(s) && !/[_=]/.test(s)) continue; // 문장 끝 각주 번호
    made.push({ c, o: { s: c.st ? `[수식: ${s}]` : s, x: c.x1, y, w: c.x2 - c.x1, fs: c.fs, font: c.q[0].font, eq: true } });
  }
  // 바로 옆 조각을 되살리지 못했으면 한 식이 반만 바뀐 것이다 — 함께 그대로 둔다
  for (let again = true; again;) {
    again = false;
    for (const m of made) {
      if (!m.c.st) continue; const c = m.c, y = m.o.y;
      if (!broken.some(b => b !== c && b.q.some(t => t.math) && b.bot < y + 0.3 * c.fs && b.top > y && (b.x1 >= c.x2 - 1 ? b.x1 - c.x2 : b.x2 <= c.x1 + 1 ? c.x1 - b.x2 : 0) < 1.1 * c.fs)) continue;
      made.splice(made.indexOf(m), 1); broken.push(c); res.failed++; if (process.env.DBG_MATH) console.error("실패 옆 조각", m.o.s); again = true; break;
    }
  }
  made.forEach(m => { if (m.c.st) res.count++; else res.simple++; m.c.q.forEach(t => { taken.add(t); (t.more || []).forEach(k => taken.add(k)); }); });
  if (!made.length) return res;
  // 조각에서 옮겨 간 글자를 빼고, 남은 글자가 있으면 그 자리만 다시 만든다
  const out = [];
  for (const o of items) {
    const g = own.get(o) || []; if (!g.some(t => taken.has(t))) { out.push(o); continue; }
    let cur = null;
    for (const t of g.slice().sort((a, b) => a.g.x - b.g.x)) {
      if (taken.has(t)) { cur = null; continue; }
      const gap = cur ? t.g.x - (cur.x + cur.w) : 0;
      if (cur) { cur.s += (gap > 0.18 * t.fs ? " " : "") + t.g.u; cur.w = t.g.x + t.g.w - cur.x; } else { cur = { ...o, s: t.g.u, x: t.g.x, w: t.g.w }; out.push(cur); }
    }
  }
  res.items = out.concat(made.map(m => m.o));
  return res;
}

// 구조 정보(Formula)의 수식 원본을 제자리에 넣는다. marked(): 구조 번호(mc)가 달린 글자 조각 목록
async function fromMathML(page, marked) {
  let root = null; try { root = await page.getStructTree(); } catch (e) { return null; }
  const list = []; const walk = n => { if (!n) return; if (n.role === "Formula" && n.mathML) { const ids = []; const w = k => (k.children || []).forEach(c => (c.type === "content" ? ids.push(c.id) : w(c))); w(n); list.push({ xml: n.mathML, ids }); return; } (n.children || []).forEach(walk); };
  walk(root); if (!list.length) return null;
  let out = await marked(), count = 0; const done = [];
  const bag = v => [...plain(v).normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "")].sort().join("");
  for (const f of list) {
    const mine = out.filter(o => f.ids.includes(o.mc)), ink = mine.filter(o => o.s.trim()); if (!ink.length) continue;
    const s = mathmlText(f.xml); if (!s) continue;
    // 원본과 화면의 글자가 같은지 확인하고 넣는다(다른 식이 들어가지 않게)
    if (bag(rawText(tree(f.xml))) !== bag(ink.map(o => o.s).join(""))) continue;
    const big = Math.max(...ink.map(o => o.fs)), x = Math.min(...ink.map(o => o.x)), x2 = Math.max(...ink.map(o => o.x + o.w));
    const main = ink.filter(o => o.fs > big * 0.86), y = (main.find(o => /=/.test(o.s)) || {}).y ?? med(main.map(o => o.y));
    out = out.filter(o => !mine.includes(o)).concat({ s: `[수식: ${s}]`, x, y, w: x2 - x, fs: big, font: ink[0].font, eq: true });
    done.push({ x, x2, top: Math.max(...ink.map(o => o.y)), bot: Math.min(...ink.map(o => o.y)) }); count++;
  }
  return { items: out, count, total: list.length, done };
}
const rawText = n => (n.name === "#text" ? n.text : /annotation/.test(n.name) ? "" : (n.kids || []).map(rawText).join(""));

// 수식이 있을 만한 쪽인가(글자만 보고 빠르게) — 글꼴 확인은 restore에서
const HINT = /[\u{1D400}-\u{1D7FF}∑∏∫√∂∇∞≤≥≈∈×±α-ωϵ\u0001-\u0008\u000e-\u001f]/u;
module.exports = { HINT, maskRules, kindByCodes, restore, fromMathML, mathmlText, glyphs, texKind, UMATH, _test: { build, EX } };
