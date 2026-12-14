// 문서에 삽입한 개체(OLE·내장 파일) 읽기 (2026-12-14)
// 워드·파워포인트·엑셀 안 embeddings/ 의 파일을 꺼내 같은 읽기 기능(reader = docs.fileToText)으로 읽는다.
// - 그대로 든 파일: .docx·.xlsx·.pptx(매크로 포함 형식)·.pdf·.hwpx 등
// - oleObject*.bin(복합 문서): 'Ole10Native'(패키지로 넣은 첨부 파일), 'Package'·'CONTENTS'(파일 통째), 'Workbook'(구형 엑셀)
// - 'Equation Native'(옛 수식 편집기 3.0·MathType) → mtef.js가 있으면 수식 글로
"use strict";
const CFB = require("cfb");

const MAX_TEXT = 8000;
const LABEL = [[/\.(docx|docm|dotx)$/i, "Word 문서"], [/\.(xlsx|xlsm|xlsb|xls)$/i, "엑셀 통합문서"], [/\.(pptx|pptm|ppsx)$/i, "PowerPoint 프레젠테이션"], [/\.pdf$/i, "PDF"], [/\.(hwp|hwpx)$/i, "한글 문서"], [/\.zip$/i, "압축 묶음"]];
const labelOf = (name) => { for (const [re, l] of LABEL) if (re.test(name)) return l; return null; };

// 패키지 이름은 만든 PC의 ANSI 코드(한국어 Windows는 CP949)로 적힌다 — ASCII가 아니면 EUC-KR로 풀어 본다
function ansi(b) {
  if (b.every(x => x < 0x80)) return b.toString("latin1");
  try { return new TextDecoder("euc-kr", { fatal: true }).decode(b); } catch (e) { return b.toString("latin1"); }
}
function cstr(b, off) { let e = off; while (e < b.length && b[e] !== 0) e++; return [ansi(b.slice(off, e)), e + 1]; }
// 패키지 개체(Ole10Native): 총 길이(4) · 0x0002(2) · 이름\0 · 원래 경로\0 · (4) · 임시 경로 길이(4) · 임시 경로 · 자료 길이(4) · 자료
function ole10Native(b) {
  try {
    let off = 4 + 2, label, path, tmp;
    [label, off] = cstr(b, off); [path, off] = cstr(b, off);
    off += 4; const tl = b.readUInt32LE(off); off += 4; tmp = ansi(b.slice(off, off + tl)).replace(/\0+$/, ""); off += tl;
    const dl = b.readUInt32LE(off); off += 4;
    if (dl <= 0 || off + dl > b.length) return null;
    const name = (label || path || tmp || "첨부").split(/[\\/]/).pop();
    return { name, data: b.slice(off, off + dl) };
  } catch (e) { return null; }
}

let mtef = null; try { mtef = require("./mtef"); } catch (e) { mtef = null; }

// 반환: { label, name, text, equation? } 또는 null
async function readEmbedded(buf, name, reader, depth) {
  depth = depth || 0;
  if (depth > 2 || !buf || !buf.length) return null;
  const tryRead = async (b, nm) => {
    try { const r = await reader(b, depth + 1); if (r && r.text && r.text.trim()) return r.text.trim(); } catch (e) { /* 읽지 못함 */ }
    return null;
  };
  const cut = (t) => t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) + "\n…(삽입 개체 내용이 길어 앞부분만)" : t;
  if (!/\.(bin|ole)$/i.test(name)) {
    const t = await tryRead(buf, name);
    return { label: labelOf(name) || "삽입 파일", name, text: t ? cut(t) : null };
  }
  let cfb;
  try { cfb = CFB.read(buf, { type: "buffer" }); } catch (e) { return null; }
  const ent = (n) => { try { const e = CFB.find(cfb, n); return e && e.content && e.content.length ? Buffer.from(e.content) : null; } catch (e) { return null; } };
  const eq = ent("Equation Native");
  if (eq) {
    const f = mtef ? mtef.mtefText(eq) : null;
    return { label: "수식(옛 수식 편집기)", name, equation: true, text: f };
  }
  const nat = ent("\u0001Ole10Native");
  if (nat) {
    const p = ole10Native(nat);
    if (p) { const t = await tryRead(p.data, p.name); return { label: `첨부 파일 '${p.name}'`, name: p.name, text: t ? cut(t) : null }; }
  }
  for (const s of ["Package", "CONTENTS", "Contents"]) {
    const c = ent(s);
    if (c) { const t = await tryRead(c, name); if (t) return { label: "삽입 파일", name, text: cut(t) }; }
  }
  if (ent("Workbook") || ent("Book")) { const t = await tryRead(buf, "x.xls"); return { label: "엑셀 통합문서(구형)", name, text: t ? cut(t) : null }; }
  if (ent("WordDocument")) return { label: "구형 Word 문서", name, text: null, why: ".doc 형식은 읽지 못함" };
  if (ent("PowerPoint Document")) return { label: "구형 PowerPoint", name, text: null, why: ".ppt 형식은 읽지 못함" };
  return null;
}

// 한 부분(문서·슬라이드·시트)이 가리키는 embeddings 파일을 모두 읽어 rId → 결과
async function embeddedMap(zip, rels, reader, depth) {
  const out = {};
  for (const [rid, path] of Object.entries(rels || {})) {
    const p = typeof path === "string" ? path : path && path.path;
    if (!p || !/\/embeddings\//.test(p)) continue;
    const f = zip.file(p); if (!f) continue;
    out[rid] = await readEmbedded(await f.async("nodebuffer"), p.split("/").pop(), reader, depth);
  }
  return out;
}
function block(n, e, prog) {
  if (!e) return ` [삽입 개체 ${n} — 읽지 못하는 개체${prog ? `(${prog})` : ""} — 문서에 보이는 미리보기 그림으로 확인] `;
  if (e.equation) return e.text ? ` [수식: ${e.text}] ` : ` [삽입 개체 ${n} — 옛 수식 편집기 수식(해독 못 함 — 미리보기 그림으로 확인)] `;
  const head = `${e.label}${prog ? `(${prog})` : ""}`;
  if (!e.text) return ` [삽입 개체 ${n} — ${head} — ${e.why || "내용을 읽지 못함(글자 없는 스캔·암호 등)"}] `;
  return `\n[삽입 개체 ${n} — ${head}의 내용(문서에 보이는 그림은 이 개체의 미리보기)]\n${e.text}\n[삽입 개체 끝]\n`;
}

module.exports = { readEmbedded, embeddedMap, block, ole10Native };
