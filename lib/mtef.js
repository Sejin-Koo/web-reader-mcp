// 옛 수식 편집기(Equation 3.0)·MathType 수식 — 'Equation Native' 스트림의 MTEF(버전 3·5)를 한 줄 글로 (2026-12-14)
// 기록 형식은 공개 MTEF 사양과 MIT 라이선스 루비 해독기(jure/mathtype)의 정의를 따랐다. 시험: test/mtef.smoke.js(그 저장소의 시험 개체).
"use strict";

const SEL5 = ["ANGLE", "PAREN", "BRACE", "BRACK", "BAR", "DBAR", "FLOOR", "CEILING", "OBRACK", "INTERVAL", "ROOT", "FRACT", "UBAR", "OBAR", "ARROW", "INTEG", "SUM", "PROD", "COPROD", "UNION", "INTER", "INTOP", "SUMOP", "LIM", "HBRACE", "HBRACK", "LDIV", "SUB", "SUP", "SUBSUP", "DIRAC", "VEC", "TILDE", "HAT", "ARC", "JSTATUS", "STRIKE", "BOX"];
const SEL3 = ["ANGLE", "PAREN", "BRACE", "BRACK", "BAR", "DBAR", "FLOOR", "CEILING", "INTERVAL", "INTERVAL", "INTERVAL", "INTERVAL", "INTERVAL", "ROOT", "FRACT", "SCRIPT", "UBAR", "OBAR", "ARROW", "ARROW", "ARROW", "INTEG", "INTEG", "INTEG", "INTEG", "INTEG", "INTEG", "HBRACE", "HBRACE", "SUM", "SUM", "PROD", "PROD", "COPROD", "COPROD", "UNION", "UNION", "INTER", "INTER", "LIM", "LDIV", "FRACT", "INTOP", "SUMOP", "SCRIPT", "DIRAC", "VEC", "VEC", "BOX"];
const FENCE = { ANGLE: ["⟨", "⟩"], PAREN: ["(", ")"], BRACE: ["{", "}"], BRACK: ["[", "]"], BAR: ["|", "|"], DBAR: ["‖", "‖"], FLOOR: ["⌊", "⌋"], CEILING: ["⌈", "⌉"], OBRACK: ["⟦", "⟧"], INTERVAL: ["(", ")"] };
const BIGOP = { INTEG: "∫", SUM: "∑", PROD: "∏", COPROD: "∐", UNION: "⋃", INTER: "⋂", INTOP: "∫", SUMOP: "∑" };
// 꾸밈(EMBELL) → 결합 문자·뒤에 붙는 기호
const EMB = { 2: "̇", 3: "̈", 4: "⃛", 5: "′", 6: "″", 7: "‵", 8: "̃", 9: "̂", 10: "̸", 11: "⃗", 12: "⃖", 13: "⃡", 14: "⃑", 15: "⃐", 16: "̵", 17: "̅", 18: "‴", 19: "̑", 20: "̆", 24: "⃜", 25: "̣", 26: "̤", 29: "̲", 30: "̰" };

function reader(buf) {
  let p = 0;
  const need = (n) => { if (p + n > buf.length) throw new Error("MTEF 끝을 넘음"); };
  return {
    get pos() { return p; }, set pos(v) { p = v; },
    u8() { need(1); return buf[p++]; },
    i8() { need(1); const v = buf[p++]; return v > 127 ? v - 256 : v; },
    u16() { need(2); const v = buf[p] | (buf[p + 1] << 8); p += 2; return v; },
    sz() { let s = ""; while (p < buf.length && buf[p] !== 0) s += String.fromCharCode(buf[p++]); p++; return s; },
    mtuint() { const a = this.u8(); if (a < 0xFF) return a; const lo = this.u8(), hi = this.u8(); return (hi << 8) | lo; },
    skip(n) { need(n); p += n; },
    left() { return buf.length - p; },
  };
}

function parse(eq) {
  const r = reader(eq);
  const ver = r.u8(); r.skip(4); // platform, product, product_version, product_subversion
  if (ver !== 3 && ver !== 5) throw new Error(`MTEF 버전 ${ver}는 지원하지 않음`);
  if (ver === 5) { r.sz(); r.u8(); } // application key, equation options
  const nudge = (has) => { if (!has) return; const dx = r.i8(), dy = r.i8(); if (dx === -128 && dy === -128) r.skip(4); };
  const ruler = () => { const n = r.u8(); r.skip(3 * n); };
  // 기록 하나 읽기 → { t, ... } 또는 null(END)
  function rec() {
    let t, o;
    if (ver === 3) { const tag = r.u8(); t = tag & 0x0F; o = tag >> 4; }
    else { t = r.u8(); o = 0; }
    switch (t) {
      case 0: return null;
      case 1: { // LINE(slot)
        if (ver === 5) o = r.u8();
        nudge(o & 0x08);
        if (o & 0x04) r.u16();
        if (o & 0x02) { if (ver === 3) r.u8(); ruler(); }
        if (o & 0x01) return { t: "line", items: [] };
        return { t: "line", items: list() };
      }
      case 2: { // CHAR
        if (ver === 5) o = r.u8();
        nudge(o & 0x08);
        const tf = r.i8() + 128;
        let code = null;
        if (ver === 3 || !(o & 0x20)) code = r.u16();
        if (ver === 5 && (o & 0x04)) r.u8();
        if (ver === 5 && (o & 0x10)) r.u16();
        const embHas = ver === 3 ? (o & 0x02) : (o & 0x01);
        const emb = embHas ? list().filter(x => x && x.t === "emb").map(x => x.e) : [];
        return { t: "char", code, tf, emb };
      }
      case 3: { // TMPL
        if (ver === 5) o = r.u8();
        nudge(o & 0x08);
        const sel = r.u8(); let v = r.u8();
        if (ver === 5 && (v & 0x80)) v = (v & 0x7F) | (r.u8() << 8);
        r.u8(); // template-specific options
        return { t: "tmpl", sel: ver === 3 ? (SEL3[sel] || "?") : (SEL5[sel] || "?"), v, ver, kids: list() };
      }
      case 4: { // PILE
        if (ver === 5) o = r.u8();
        nudge(o & 0x08); r.u8(); r.u8();
        if (o & 0x02) { if (ver === 3) r.u8(); ruler(); }
        return { t: "pile", kids: list() };
      }
      case 5: { // MATRIX
        if (ver === 5) o = r.u8();
        nudge(o & 0x08); r.u8(); r.u8(); r.u8();
        const rows = r.u8(), cols = r.u8();
        if (ver === 3) { r.skip(Math.ceil((rows + 1) * 2 / 8)); r.skip(Math.ceil((cols + 1) * 2 / 8)); }
        else { r.skip(Math.floor((rows + 4) / 4)); r.skip(Math.floor((cols + 4) / 4)); }
        return { t: "matrix", rows, cols, kids: list() };
      }
      case 6: { // EMBELL
        if (ver === 5) o = r.u8();
        nudge(o & 0x08);
        const e = r.u8();
        if (ver === 3) r.u8();
        return { t: "emb", e };
      }
      case 7: ruler(); return { t: "skip" };
      case 8: if (ver === 3) { r.u8(); r.u8(); r.sz(); } else { r.mtuint(); r.u8(); } return { t: "skip" }; // FONT / FONT_STYLE_DEF
      case 9: { const s = r.i8(); if (s === 101) r.u16(); else if (s === 100) { r.u8(); r.u16(); } else r.u8(); return { t: "skip" }; } // SIZE
      case 10: case 11: case 12: case 13: case 14: return { t: "skip" }; // FULL·SUB·SUB2·SYM·SUBSYM
      case 15: if (ver === 5) { r.mtuint(); return { t: "skip" }; } break; // COLOR
      case 16: if (ver === 5) { const op = r.u8(); r.skip(op & 0x01 ? 8 : 6); if (op & 0x04) r.sz(); return { t: "skip" }; } break; // COLOR_DEF
      case 17: if (ver === 5) { r.mtuint(); r.sz(); return { t: "skip" }; } break; // FONT_DEF
      case 18: if (ver === 5) { eqnPrefs(r); return { t: "skip" }; } break; // EQN_PREFS
      case 19: if (ver === 5) { r.sz(); return { t: "skip" }; } break; // ENCODING_DEF
      case 100: if (ver === 5) { const n = r.u8(); r.skip(n); return { t: "skip" }; } break; // FUTURE
      case 102: if (ver === 5) { r.mtuint(); r.sz(); r.sz(); return { t: "skip" }; } break; // MT_COMMENT
    }
    throw new Error(`알 수 없는 MTEF 기록 ${t}`);
  }
  function list() { const out = []; for (;;) { if (!r.left()) return out; const x = rec(); if (x === null) return out; if (x.t !== "skip") out.push(x); } }
  function eqnPrefs(rr) {
    rr.u8(); // options
    // 크기·간격 목록: 4비트 단위(단위 1 + 숫자 니블 … 0xF로 끝)
    let nib = []; const nibble = () => { if (!nib.length) { const b = rr.u8(); nib = [b >> 4, b & 0x0F]; } return nib.shift(); };
    for (const _ of [0, 1]) { const n = rr.u8(); nib = []; for (let i = 0; i < n; i++) { nibble(); while (nibble() !== 0xF); } }
    nib = [];
    const s = rr.u8(); for (let i = 0; i < s; i++) { const f = rr.u8(); if (f) rr.u8(); }
  }
  const out = list();
  return out;
}

function chr(c) {
  if (!c) return "";
  const s = c.code;
  if (s == null) return "";
  if ((s & 0xFF00) === 0xEB00 || (s & 0xFF00) === 0xEF00) return (s & 0xFF) >= 1 && (s & 0xFF) <= 8 ? " " : ""; // MT 간격 문자(3.0은 EB, 5 이상은 EF)
  if (s >= 0xE000 && s <= 0xF8FF) return ""; // 그 밖의 MT 사용자 영역
  let t = String.fromCodePoint(s);
  for (const e of c.emb || []) t += EMB[e] || "";
  return t;
}
const grp = (s) => { s = s.trim(); return s.length <= 1 || /^[\p{L}\p{N}]+$/u.test(s) || /^\(.*\)$/.test(s) ? s : `(${s})`; };
const sub = (s) => { s = s.trim(); return s.length <= 1 ? s : `{${s}}`; };

function text(items) {
  let out = "";
  for (const x of items || []) {
    if (x.t === "char") out += chr(x);
    else if (x.t === "line") out += text(x.items);
    else if (x.t === "pile") out += x.kids.filter(k => k.t === "line").map(k => text(k.items)).filter(Boolean).join("; ");
    else if (x.t === "matrix") { const cells = x.kids.filter(k => k.t === "line").map(k => text(k.items)); const rows = []; for (let i = 0; i < x.rows; i++) rows.push(cells.slice(i * x.cols, (i + 1) * x.cols).join(", ")); out += `[${rows.join("; ")}]`; }
    else if (x.t === "tmpl") out += tmpl(x);
  }
  return out;
}
function tmpl(x) {
  const slots = x.kids.filter(k => k.t === "line").map(k => text(k.items));
  const chars = x.kids.filter(k => k.t === "char").map(chr).filter(Boolean);
  const s = (i) => slots[i] || "";
  let sel = x.sel;
  if (sel === "SCRIPT") sel = ["SUP", "SUB", "SUBSUP"][x.v] || "SUBSUP";
  if (FENCE[sel]) { const [l, rr] = chars.length >= 2 ? chars : chars.length === 1 ? [chars[0], ""] : FENCE[sel]; return `${l}${s(0)}${rr}`; }
  switch (sel) {
    case "ROOT": return s(1) ? `${grp(s(1))}√${grp(s(0))}` : `√${grp(s(0))}`;
    case "FRACT": return `${grp(s(0))}/${grp(s(1))}`;
    case "SUB": return `_${sub(s(0))}`;
    case "SUP": return `^${sub(s(1) || s(0))}`;
    case "SUBSUP": return `${s(0) ? "_" + sub(s(0)) : ""}${s(1) ? "^" + sub(s(1)) : ""}`;
    case "LIM": return `${s(0)}${s(1) ? "_" + sub(s(1)) : ""}${s(2) ? "^" + sub(s(2)) : ""} `;
    case "ARROW": { const op = chars[0] || "→"; return `${op}${s(0) ? "^" + sub(s(0)) : ""}${s(1) ? "_" + sub(s(1)) : ""} `; }
    case "HBRACE": case "HBRACK": return `${s(0)}${s(1) ? "(" + s(1) + ")" : ""}`;
    case "LDIV": return `${s(0)} ÷ ${s(1)}`;
    case "DIRAC": return `⟨${s(0)}|${s(1)}⟩`;
    case "VEC": return `${s(0)}⃗`;
    case "TILDE": return `${s(0)}̃`;
    case "HAT": return `${s(0)}̂`;
    case "OBAR": return `${s(0)}̅`;
    case "UBAR": return `${s(0)}̲`;
    default:
      if (BIGOP[sel]) { const op = chars[0] || BIGOP[sel]; return `${op}${s(1) ? "_" + sub(s(1)) : ""}${s(2) ? "^" + sub(s(2)) : ""} ${s(0)}`; }
      return slots.filter(Boolean).join(" ");
  }
}

// Equation Native 스트림(앞 28바이트 OLE 머리 포함) → 한 줄 글
function mtefText(stream) {
  try {
    const hdr = stream.length > 28 ? stream.readUInt16LE(0) : 0;
    const eq = stream.slice(hdr === 28 ? 28 : 0);
    const t = text(parse(eq)).replace(/\s+/g, " ").trim();
    return t || null;
  } catch (e) { return null; }
}

module.exports = { mtefText, parse };
