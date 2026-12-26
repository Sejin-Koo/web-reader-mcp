// 한글 수식 스크립트({a} over {b}, prod _{i=1} ^{x}, LEFT ( … RIGHT )) → 한 줄 글(a/b, ∏_{i=1}^{x}, ( … )).
// PDF·워드 수식과 같은 표기로 맞춘다(2026-12-26 거래소 별표 답변 시험 — 현행 별표만 스크립트로 나와 개정안 식과 견주기 어려웠다).
// 모르는 구조(행렬·칸 맞춤 등)나 괄호가 맞지 않는 식은 고치지 않고 원래 스크립트를 돌려준다.
const SYM = { times: "×", div: "÷", cdot: "·", prod: "∏", sum: "∑", int: "∫", oint: "∮", inf: "∞", infinity: "∞", partial: "∂", geq: "≥", ge: "≥", leq: "≤", le: "≤", neq: "≠", ne: "≠", "!=": "≠", ">=": "≥", "<=": "≤", "+-": "±", "-+": "∓", approx: "≈", sim: "∼", equiv: "≡", therefore: "∴", because: "∵", in: "∈", cdots: "⋯", ldots: "…", dotsm: "⋯", "->": "→", "<-": "←", rarrow: "→", larrow: "←", bullet: "∙", deg: "°", union: "∪", inter: "∩", forall: "∀", exist: "∃", prime: "′" };
const GREEK = "alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω".split(" ");
for (let i = 0; i < GREEK.length; i += 2) { SYM[GREEK[i]] = GREEK[i + 1]; SYM[GREEK[i].toUpperCase()] = GREEK[i + 1].toUpperCase(); }
const BIG = new Set(["∏", "∑", "∫", "∮"]);
const DROP = new Set(["rm", "it", "bold", "rmbold", "size", "displaystyle", "&"]);
const ACCENT = { hat: "\u0302", bar: "\u0304", vec: "\u20D7", tilde: "\u0303", dot: "\u0307" };
const HARD = new Set(["matrix", "pmatrix", "bmatrix", "cases", "pile", "lpile", "rpile", "eqalign", "color", "underover", "rel", "buildrel", "ladder", "sladder", "longdiv", "atop", "choose", "binom"]);
const WORDS = Object.keys(SYM).filter((k) => /^[a-z]/i.test(k)).concat(["over", "sqrt", "root", "left", "right", "of", ...DROP, ...Object.keys(ACCENT), ...HARD, "dmatrix"]);
const OP = new Set(["=", "+", "-", "×", "÷", "≥", "≤", "≠", "±", "∓", "≈", "≡", "→", "←", "<", ">", "∈", "∴"]);

function lex(s) {
  const out = [], re = /"([^"]*)"|(\\[{}|])|(->|<-|<=|>=|!=|\+-|-\+)|([A-Za-z]+)|(\d[\d,]*(?:\.\d+)?)|([가-힣][가-힣A-Za-z0-9]*)|(\s+|[`~]+)|([\s\S])/g;
  for (let m; (m = re.exec(s)); ) {
    if (m[1] !== undefined) out.push({ t: "text", v: m[1].trim(), sp: !m[1].trim() });
    else if (m[2]) out.push({ t: "atom", v: m[2][1] });
    else if (m[3]) out.push({ t: "atom", v: SYM[m[3]] });
    else if (m[4]) {
      let w = m[4];
      // "timesN(d_1)"처럼 붙여 쓴 연산자
      const glued = w.match(/^(times|TIMES)([A-Z]\w*)$/);
      if (glued) { out.push({ t: "word", v: "times" }); w = glued[2]; }
      out.push({ t: "word", v: w });
    } else if (m[5]) out.push({ t: "atom", v: m[5] });
    else if (m[6]) out.push({ t: "text", v: m[6] });
    else if (m[7]) out.push({ t: "sp" });
    else out.push({ t: "atom", v: m[8] });
  }
  return out;
}

const known = (v) => SYM[v] !== undefined || WORDS.includes(v.toLowerCase());

function parse(toks) {
  let i = 0;
  const skip = () => { while (i < toks.length && toks[i].t === "sp") i++; };
  const isWord = (x, w) => x && x.t === "word" && x.v.toLowerCase() === w;
  // 하나짜리 덩어리: {s 글, one 괄호 없이 분수에 넣어도 되는가}
  function unit(end, bare) {
    skip();
    const x = toks[i++];
    if (!x) throw new Error("끝");
    let u;
    if (x.t === "text") u = { s: x.v, one: true, word: true };
    else if (x.t === "atom") {
      if (x.v === "{") { const g = seq("}"); u = { s: g.s, one: g.one, group: true }; }
      else if (x.v === "}" || x.v === "#") throw new Error("뜻밖의 " + x.v);
      else if ("([".includes(x.v)) { const c = x.v === "(" ? ")" : "]"; const g = seq(c); u = { s: x.v + g.s + c, one: true }; }
      else u = { s: x.v, one: true, op: OP.has(x.v) };
    } else {
      const l = x.v.toLowerCase();
      if (l === "left") {
        skip(); const o = toks[i++]; const g = seq("right"); skip(); const c = toks[i++];
        if (!o || !c) throw new Error("LEFT/RIGHT 짝");
        const ch = (y) => (y.v === "." ? "" : y.v);
        u = { s: ch(o) + g.s + ch(c), one: true };
      } else if (l === "sqrt" || l === "root") {
        const a = unit(end); skip();
        if (isWord(toks[i], "of")) { i++; const b = unit(end); u = { s: `${a.s}√(${b.s})`, one: true }; } else u = { s: `√(${a.s})`, one: true };
      } else if (ACCENT[l]) { const a = unit(end); u = { s: a.s.length === 1 ? a.s + ACCENT[l] : a.s.replace(/^(.)/, `$1${ACCENT[l]}`), one: true }; }
      else if (l === "dmatrix") { const a = unit(end); u = { s: a.s, one: a.one, group: true }; }
      else if (HARD.has(l)) throw new Error("모르는 구조 " + l);
      else if (DROP.has(l)) return unit(end);
      else if (SYM[x.v] !== undefined || SYM[l] !== undefined && !/^[A-Z][a-z]/.test(x.v)) { const v = SYM[x.v] !== undefined ? SYM[x.v] : SYM[l]; u = { s: v, one: true, op: OP.has(v), big: BIG.has(v) }; }
      else if (["over", "right", "of"].includes(l)) throw new Error("뜻밖의 " + l);
      else u = { s: x.v, one: true, word: true };
    }
    // 첨자
    while (!bare) {
      const k = i; skip();
      const y = toks[i];
      if (y && y.t === "atom" && (y.v === "_" || y.v === "^")) {
        i++; const a = unit(end, true); const v = a.s.replace(/^\((.*)\)$/s, (m, q) => (balanced(q) ? q : m)).replace(/ ([=≤≥]) /g, "$1").replace(/^([\w]+) ([+-]) ([\w]+)$/, "$1$2$3");
        if (v) u = { ...u, s: (u.group && !u.one ? `(${u.s})` : u.s) + (y.v + (/^[^\s{}_^]$/.test(v) ? v : `{${v}}`)), one: true, group: false };
        continue;
      }
      i = k; break;
    }
    return u;
  }
  function seq(end) {
    const parts = [];
    for (;;) {
      skip();
      const x = toks[i];
      if (!x) { if (end) throw new Error("닫히지 않음 " + end); break; }
      if (end && ((x.t === "atom" && x.v === end) || (end === "right" && isWord(x, "right")))) { i++; break; }
      if (isWord(x, "over")) {
        i++; const a = parts.pop(); let b = unit(end);
        // "49! over(49-k)!k!" — 띄어 쓰지 않고 이어진 것까지가 분모
        for (let y; (y = toks[i]) && y.t !== "sp" && !(y.t === "atom" && (y.v === end || "}])#,+-=".includes(y.v) || OP.has(y.v))) && !(y.t === "word" && known(y.v)); ) { const c = unit(end); b = { s: b.s + c.s, one: false, group: true }; }
        if (!a) throw new Error("분자 없음");
        const w = (u) => (u.group && !u.one && !/^[\w가-힣]+\([^()]*\)$/.test(u.s) ? `(${u.s})` : u.s);
        parts.push({ s: `${w(a)}/${w(b)}`, one: true, frac: true });
        continue;
      }
      parts.push(unit(end));
    }
    let s = "";
    parts.forEach((p, k) => {
      const q = parts[k - 1];
      const unary = p.s === "-" && (!q || q.op || q.s === "/");
      const afterUnary = q && q.s === "-" && (k === 1 || parts[k - 2].op);
      if (p.op && !unary) s += ` ${p.s} `;
      else if (q && !q.op && !afterUnary && !/^[),\]!/|]/.test(p.s) && !/[(\[|/]$/.test(q.s) && (q.word || q.big || q.frac || p.frac || p.big) && !/^[(\[]/.test(p.s)) s += ` ${p.s}`;
      else s += p.s;
    });
    s = s.replace(/ {2,}/g, " ").replace(/ ,/g, ",").replace(/,(?=\S)(?!\d{3}\b)/g, ",").trim();
    return { s, one: parts.length <= 1 && !(parts[0] && parts[0].frac) };
  }
  const r = seq("");
  return r.s;
}
const balanced = (q) => { let d = 0; for (const c of q) { if (c === "(") d++; else if (c === ")" && --d < 0) return false; } return d === 0; };

function eqLine(script) {
  const src = String(script).replace(/\s+/g, " ").trim();
  try {
    // 여러 줄 식(& … # # …)은 줄마다
    const rows = /(^|\s)#/.test(src) && !/eqalign|matrix|cases|pile/i.test(src) ? src.split("#").map((x) => x.replace(/&/g, " ").trim()).filter(Boolean) : [src];
    const out = rows.map((r) => parse(lex(r))).filter(Boolean).join(" ; ");
    // 숫자·한글이 하나라도 빠지거나 순서가 바뀌면 쓰지 않는다
    const same = (src.match(/[\d가-힣]/g) || []).join("") === (out.match(/[\d가-힣]/g) || []).join("");
    return out && same && !/\b(over|LEFT|RIGHT|eqalign)\b/.test(out) ? out : src;
  } catch (e) { return src; }
}

module.exports = { eqLine };
