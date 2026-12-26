// 한글(HWP)에서 만든 PDF의 수식 되살리기 (2026-12-26)
// 한컴 수식 글꼴 HyhwpEQ는 글자를 자체 번호(U+E000~)로 적는다. 글로 꺼내면 깨진 글자처럼 보여 쪽 전체를 '글자 코드가 깨진 쪽'으로
// 넘기거나(글자 인식 → 수식 모양이 무너짐) 수식만 빠졌다. 번호는 고정이라 표로 풀고, 위치·크기로 분수·첨자·∏·∑ 범위를 되살린다.
// 번호 확인: 거래소 파생상품시장 업무규정 시행세칙 개정안 PDF의 글자 모양 49개(대문자 11·소문자 8·숫자 5·기호)를 그림과 대조.
// 모르는 번호는 짐작하지 않고 '□(E0XX)'로 남긴다.
const MAP = new Map();
for (let i = 0; i < 26; i++) { MAP.set(0xe000 + i, String.fromCharCode(65 + i)); MAP.set(0xe0e5 + i, String.fromCharCode(97 + i)); }
[..."1234567890"].forEach((c, i) => MAP.set(0xe034 + i, c));
Object.entries({ e044: "(", e045: ")", e046: "−", e047: "=", e048: "+", e04b: "{", e04c: "}", e052: ",", e067: "∑", e068: "∏", e06d: "BAR",
  e100: "[", e102: "]", e101: "", e103: "", e104: "", e105: "" }).forEach(([k, v]) => MAP.set(parseInt(k, 16), v));
const PUA = /[\ue000-\uf8ff]/;
const OPEN = "([{", CLOSE = ")]}", BIG = "∏∑";

// 이 PDF의 한컴 수식 글꼴 테두리 값(FontBBox) 목록 — 없으면 null.
// PDF 엔진(unpdf)이 글꼴 이름을 주지 않아, 글꼴 사전에서 HyhwpEQ의 테두리 값을 읽어 그 값과 같은 글꼴만 수식으로 푼다
// (같은 번호대를 쓰는 다른 글꼴의 기호를 영문자로 잘못 바꾸지 않게). 사전이 압축돼 안 보이거나 다른 글꼴과 값이 겹치면 풀지 않는다(종전대로 글자 인식).
function hasEqFont(buf) {
  const s = Buffer.from(buf).toString("latin1"); if (!s.includes("HyhwpEQ")) return null;
  const eq = [], other = new Set();
  for (const m of s.matchAll(/\/FontName\s*\/([^\s\/<>]*)/g)) {
    const a = s.lastIndexOf("<<", m.index), b = s.indexOf(">>", m.index), d = s.slice(Math.max(a, m.index - 2000), b < 0 ? m.index + 2000 : b);
    const x = /\/FontBBox\s*\[([^\]]+)\]/.exec(d); if (!x) continue;
    const v = x[1].trim().split(/\s+/).map(Number);
    if (/HyhwpEQ/.test(m[1])) eq.push(v); else other.add(v.join());
  }
  const only = eq.filter(v => !other.has(v.join()));
  return only.length ? only : null;
}
const isEqBox = (boxes, b) => !!b && boxes.some(k => k.length === 4 && k.every((v, i) => Math.abs(v - b[i]) <= 1));

function toks(it) {
  const s = [...it.s].map(ch => { const c = ch.codePointAt(0); return c >= 0xe000 && c <= 0xf8ff ? (MAP.has(c) ? MAP.get(c) : `□(${c.toString(16).toUpperCase()})`) : ch; });
  return s.join("").replace(/\s+/g, "");
}
const wrap = t => (/^(?:[\w.]+|[A-Za-z]+(?:_\w|_\{[^{}]*\})?(?:\([^()]*\))?)$/.test(t) ? t : `(${t})`);
const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];

function build(list) {
  let its = list.slice();
  // ① 분수: 넓은 줄부터 위·아래를 묶는다(안쪽 분수는 되부름으로)
  for (;;) {
    const bar = its.filter(t => t.t === "BAR").sort((a, b) => b.w - a.w)[0];
    if (!bar) break;
    const mid = bar.y + bar.fs * 0.35, inX = t => t !== bar && t.x + t.w / 2 > bar.x - 1 && t.x + t.w / 2 < bar.x + bar.w + 1 && t.fs < bar.fs * 2 && !(t.tall && (t.x < bar.x - 0.5 || t.x + t.w > bar.x + bar.w + 0.5));
    const near = t => Math.abs(t.y - mid) < bar.fs * 4;
    const num = its.filter(t => inX(t) && near(t) && t.y > mid), den = its.filter(t => inX(t) && near(t) && t.y <= mid);
    const rest = its.filter(t => t !== bar && !num.includes(t) && !den.includes(t));
    if (!num.length || !den.length) { its = rest.concat(num, den); continue; } // 분수가 아닌 줄(윗줄 등)
    rest.push({ t: `${wrap(build(num))}/${wrap(build(den))}`, x: bar.x, w: bar.w, y: mid - bar.fs * 0.07, fs: bar.fs, frac: true });
    its = rest;
  }
  // ② 본줄의 글자 크기·기준선
  const plain = its.filter(t => !t.frac && !BIG.includes(t.t[0]) && !(t.t.length === 1 && (OPEN + CLOSE).includes(t.t)));
  const pool = plain.length ? plain : its;
  const ops = its.filter(t => BIG.includes(t.t[0]));
  const fs = Math.max(...pool.map(t => t.fs), ...ops.map(t => t.fs * 0.5)), base = med((pool.some(t => t.fs > fs * 0.9) ? pool.filter(t => t.fs > fs * 0.9) : pool).map(t => t.y));
  const main = t => t.frac ? t.fs > fs * 0.8 : t.fs > fs * 0.8;
  // ③ ∏·∑의 위아래 범위
  for (const op of its.filter(t => BIG.includes(t.t) && t.t.length === 1).sort((a, b) => a.x - b.x)) {
    const others = its.filter(t => t !== op && main(t) && !t.lim);
    const L = Math.max(-1e9, ...others.filter(t => t.x + t.w <= op.x + 2).map(t => t.x + t.w)), R = Math.min(1e9, ...others.filter(t => t.x >= op.x + op.w - 2).map(t => t.x));
    const small = its.filter(t => t !== op && !main(t) && t.x >= L - 2 && t.x + t.w * 0.5 < R);
    const up = small.filter(t => t.y > op.y + op.fs * 0.6), dn = small.filter(t => t.y < op.y - op.fs * 0.1);
    its = its.filter(t => !up.includes(t) && !dn.includes(t));
    op.t += (dn.length ? `_{${build(dn)}}` : "") + (up.length ? `^{${build(up)}}` : ""); op.lim = true;
  }
  // ④ 왼쪽부터 이어 쓰며 작은 글자는 기준선보다 낮으면 아래 첨자, 높으면 위 첨자
  its.sort((a, b) => a.x - b.x || b.fs - a.fs);
  let out = "";
  for (let i = 0; i < its.length;) {
    const t = its[i];
    if (main(t)) {
      // 분수 옆에 글자·괄호가 바로 붙으면 분수를 괄호로 묶는다(365/N{…} → (365/N){…})
      const nx = its[i + 1], glue = t.frac && ((nx && main(nx) && /^[\w([{∏∑]/.test(nx.t)) || /[\w)\]}]$/.test(out));
      out += glue ? `(${t.t})` : t.t; i++; continue;
    }
    const low = u => u.y < base + fs * 0.15, k = low(t), run = [];
    while (i < its.length && !main(its[i]) && low(its[i]) === k) run.push(its[i++]);
    const s = build(run); out += `${k ? "_" : "^"}${s.length === 1 ? s : `{${s}}`}`;
  }
  return out;
}
const pretty = s => s.replace(/([^\s({[_^])([=+−×])(?=[^}\s])/g, "$1 $2 ").replace(/,(?=\S)/g, ",").replace(/\b(ln|exp|log|max|min)(?=[A-Za-z])/g, "$1 ").replace(/\s{2,}/g, " ").trim();
// 첨자 안은 붙여 쓴다: N_{A,B} + 1 → N_{A,B}+1
function tidyScripts(s) {
  let out = "", d = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{" && (s[i - 1] === "_" || s[i - 1] === "^")) { d++; out += "{"; continue; }
    if (d && s[i] === "{") { d++; } else if (d && s[i] === "}") { d--; }
    if (d && s[i] === " ") continue;
    out += s[i];
  }
  return out.replace(/_\{(\w),\}/g, "_$1,");
}

// items: [{s,x,y,w,fs,font}] → 수식 글자를 되살려 수식마다 한 조각으로 바꾼 새 목록과 개수
// isEq(글꼴 번호): 그 글꼴이 한컴 수식 글꼴인가
function restore(items, isEq = () => true) {
  const fonts = new Set(items.filter(it => isEq(it.font) && PUA.test(it.s) && [...it.s].some(ch => MAP.has(ch.codePointAt(0)))).map(it => it.font));
  if (!fonts.size) return { items, count: 0, unknown: 0 };
  const eq = [], rest = [];
  // 대괄호 조각이 다른 글자와 한 조각에 묶여 오면('H)  ]') 떼어 낸다 — 분수 밖의 괄호가 분자로 들어가지 않게
  const split = it => {
    const m = /^([\s\S]*\S)(\s*)([\ue100-\ue105])\s*$/.exec(it.s);
    if (!m) return [it];
    const bw = it.fs * 0.49, x2 = it.x + it.w;
    return [{ ...it, s: m[1], w: Math.max(1, it.w - bw - m[2].length * it.fs * 0.35) }, { ...it, s: m[3], x: x2 - bw, w: bw }];
  };
  for (const it of items.flatMap(o => (fonts.has(o.font) ? split(o) : [o]))) {
    if (!fonts.has(it.font)) { rest.push(it); continue; }
    const t = toks(it); if (!t) continue; // 빈칸·대괄호 이음 조각
    // 끝에 붙은 빈칸의 너비는 뺀다
    const n = [...it.s].length, tail = (it.s.match(/\s+$/) || [""])[0].length;
    eq.push({ t, tall: /[\ue100-\ue105]/.test(it.s), x: it.x, y: it.y, w: tail ? it.w * (n - tail) / n : it.w, fs: it.fs });
  }
  // 가까이 붙은 조각끼리 한 수식으로 — 큰 괄호·∏·분수 줄이 이어 준다
  const box = t => t.t === "BAR" ? [t.x, t.x + t.w, t.y - 3, t.y + t.fs * 0.7 + 3] : t.tall ? [t.x, t.x + t.w, t.y - t.fs * 2, t.y + t.fs * 0.9] : /* 큰 대괄호는 위 조각만 남으므로 아래까지 늘려 본다 */ [t.x, t.x + t.w, t.y - t.fs * (BIG.includes(t.t) ? 0.4 : 0.2), t.y + t.fs * (BIG.includes(t.t) ? 0.85 : 0.7)];
  const par = eq.map((_, i) => i), find = i => (par[i] === i ? i : (par[i] = find(par[i])));
  const B = eq.map(box);
  for (let i = 0; i < eq.length; i++) for (let j = i + 1; j < eq.length; j++) {
    const g = Math.min(8, Math.max(eq[i].fs, eq[j].fs) * 0.8);
    if (B[i][0] - g < B[j][1] && B[j][0] - g < B[i][1] && B[i][2] < B[j][3] && B[j][2] < B[i][3]) par[find(i)] = find(j);
  }
  const groups = new Map(); eq.forEach((t, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); });
  let count = 0, unknown = 0;
  for (const g of groups.values()) {
    const x = Math.min(...g.map(t => t.x)), x2 = Math.max(...g.map(t => t.x + t.w));
    const rich = g.some(t => t.t === "BAR" || BIG.includes(t.t));
    const letters = g.filter(t => /[\w=+−]/.test(t.t) && t.t !== "BAR"), src = letters.length ? letters : g;
    const fs = Math.max(...src.map(t => t.fs));
    // 분수가 있으면 본줄은 '='이나 분수 밖 글자의 기준선, 없으면 가장 큰 글자의 기준선
    const bars = g.filter(t => t.t === "BAR"), out = src.filter(t => t.fs > fs * 0.8 && !bars.some(b => t.x + t.w / 2 > b.x - 1 && t.x + t.w / 2 < b.x + b.w + 1));
    const y = med((out.length ? out : src.filter(t => t.fs > fs * 0.8)).map(t => t.y));
    const s = tidyScripts(pretty(build(g.map(t => ({ ...t })))));
    unknown += (s.match(/□\(/g) || []).length;
    if (rich) count++;
    rest.push({ s: rich ? `[수식: ${s}]` : s, x, y, w: x2 - x, fs, eq: true });
  }
  return { items: rest, count, unknown };
}
module.exports = { restore, hasEqFont, isEqBox, pretty, tidyScripts, wrap, PUA, MAP };
