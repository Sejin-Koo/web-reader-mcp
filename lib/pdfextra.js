// PDF 읽기 보강 (2026-12-15, 문서 읽기 시험 v2): 주석(스티키 메모·형광펜·취소선·덧쓴 글상자 등)·링크 주소·양식 칸 값·
// 숨김 레이어(기본 꺼짐)·첨부 파일·문서 정보. 전에는 본문 글만 꺼내 이것들이 글 결과에 없었고(작성자·의견·링크 주소·
// 첨부 CSV 합계를 '확인 불가'로 답함), 꺼진 레이어의 글은 보이는 본문처럼 섞여 나왔다. docs.js의 pdfToText가 쓴다.
"use strict";

const fmtDate0 = (d) => { const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(String(d || "")); if (!m) return ""; return `${m[1]}${m[2] ? `-${m[2]}` : ""}${m[3] ? `-${m[3]}` : ""}${m[4] ? ` ${m[4]}:${m[5] || "00"}` : ""}`; };
// 2026-12-19: 시간대가 적힌 PDF 날짜(Z·+09'00')는 한국시간으로(lib/when.js) — 시간대 없는 값과 짧은 값은 전처럼
const fmtDate = (d) => { const s = String(d || ""); return /^D?:?\d{8}/.test(s) ? require("./when").when(s) : fmtDate0(s); };
const str = (o) => (o && typeof o === "object" ? o.str : o) || "";
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

// 글자 너비 추정 — 한글·한자·전각은 1, 나머지 0.55 (조각 안에서 글자 자리를 나눌 때만 쓴다)
const cw = (ch) => (/[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯]/.test(ch) ? 1 : 0.55);
// 사각형(들)이 덮은 글자 — items: [{s,x,y,w,fs}], boxes: [{x1,y1,x2,y2}]
function coveredText(items, boxes) {
  const hits = [];
  for (const it of items) {
    const chars = [...it.s]; if (!chars.length) continue;
    const ws = chars.map(cw), tot = ws.reduce((a, b) => a + b, 0) || 1, k = (it.w || it.fs * tot * 0.9) / tot;
    for (const b of boxes) {
      const midY = it.y + it.fs * 0.35;
      if (midY < b.y1 - 1 || midY > b.y2 + 1) continue;
      let x = it.x, picked = "";
      chars.forEach((ch, i) => { const w = ws[i] * k, c = x + w / 2; if (c >= b.x1 - w * 0.25 && c <= b.x2 + w * 0.25) picked += ch; x += w; });
      if (picked.trim()) hits.push({ y: it.y, x: it.x, t: picked });
    }
  }
  hits.sort((a, b) => b.y - a.y || a.x - b.x);
  return clean(hits.map(h => h.t).join(" "));
}
function quadBoxes(a) {
  const q = a.quadPoints, out = [];
  if (q && q.length >= 8) for (let i = 0; i + 7 < q.length; i += 8) { const xs = [q[i], q[i + 2], q[i + 4], q[i + 6]], ys = [q[i + 1], q[i + 3], q[i + 5], q[i + 7]]; out.push({ x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) }); }
  if (!out.length && a.rect) out.push({ x1: a.rect[0], y1: a.rect[1], x2: a.rect[2], y2: a.rect[3] });
  return out;
}
const rectBox = (r) => ({ x1: Math.min(r[0], r[2]), y1: Math.min(r[1], r[3]), x2: Math.max(r[0], r[2]), y2: Math.max(r[1], r[3]) });
// 사각형 안 글(링크의 보이는 글)
function textIn(items, r) { const b = rectBox(r); return clean(items.filter(it => { const cx = it.x + (it.w || 0) / 2, cy = it.y + it.fs * 0.35; return cx >= b.x1 - 2 && cx <= b.x2 + 2 && cy >= b.y1 - 2 && cy <= b.y2 + 2; }).sort((p, q) => q.y - p.y || p.x - q.x).map(it => it.s).join(" ")); }
// 같은 줄 왼쪽·오른쪽의 가장 가까운 글(양식 칸 이름표)
function nearText(items, r, side) {
  const b = rectBox(r), cy = (b.y1 + b.y2) / 2;
  const same = items.filter(it => it.s.trim() && Math.abs(it.y + it.fs * 0.35 - cy) <= Math.max(6, it.fs * 0.8));
  if (side === "left") { const c = same.filter(it => it.x + (it.w || 0) <= b.x1 + 3).sort((p, q) => (q.x + q.w) - (p.x + p.w))[0]; return c ? clean(c.s) : ""; }
  const c = same.filter(it => it.x >= b.x2 - 3).sort((p, q) => p.x - q.x)[0]; return c ? clean(c.s) : "";
}
// 여러 줄 덧쓴 글상자의 옆 줄(무엇을 고친 것인지)
function sideLine(items, r) { const b = rectBox(r), cy = (b.y1 + b.y2) / 2; const same = items.filter(it => it.s.trim() && Math.abs(it.y + it.fs * 0.35 - cy) <= Math.max(8, it.fs)).sort((p, q) => p.x - q.x); return clean(same.filter(it => it.x + (it.w || 0) <= b.x1 + 3).map(it => it.s).join(" ")); }

const KIND = { Text: "메모(스티키 노트)", FreeText: "덧쓴 글상자", Highlight: "형광펜", Underline: "밑줄", Squiggly: "물결 밑줄", StrikeOut: "취소선", Square: "사각형 표시", Circle: "원 표시", Ink: "손글씨(펜) 표시", Stamp: "도장", Caret: "삽입 표시", Line: "선", Polygon: "다각형", PolyLine: "꺾은선", FileAttachment: "첨부 파일 주석", Sound: "소리" };

// 쪽 하나의 주석 → { notes: [줄], links: [줄], forms: [줄], files: [{filename, content}] }
function pageAnnots(anns, items) {
  const notes = [], links = [], forms = [], files = [];
  const idx = new Map(); let k = 0;
  const radios = new Map();
  for (const a of anns || []) {
    if (!a || a.subtype === "Popup") continue;
    if (a.subtype === "Link") {
      if (!a.url && !a.unsafeUrl) continue;
      const vis = a.rect ? textIn(items, a.rect) : "";
      links.push(`- ${vis ? `'${vis}' → ` : ""}${a.url || a.unsafeUrl}`);
      continue;
    }
    if (a.subtype === "Widget") {
      if (a.hidden) continue;
      const name = clean(a.alternativeText) || clean(a.fieldName) || "(이름 없는 칸)";
      if (a.fieldType === "Btn" && a.radioButton) {
        const g = radios.get(a.fieldName) || { name, value: a.fieldValue, opts: [] }; radios.set(a.fieldName, g);
        const near = a.rect ? nearText(items, a.rect, "right") : "";
        const bv = a.buttonValue == null ? "" : String(a.buttonValue);
        g.opts.push({ bv, label: near && near !== bv && !near.includes(bv) ? (/^[\w.\-/]{1,12}$/.test(bv) ? near : `${bv}(옆 글 '${near}')`) : bv });
        continue;
      }
      if (a.fieldType === "Btn" && a.checkBox) {
        const on = a.fieldValue != null && a.fieldValue !== "Off" && (a.exportValue == null || a.fieldValue === a.exportValue);
        const near = a.rect ? nearText(items, a.rect, "right") : "";
        forms.push(`- ${name}(체크박스): ${on ? "[x] 체크됨" : "[ ] 체크 안 됨"}${near ? ` — 옆 글 '${near}'` : ""}`);
        continue;
      }
      if (a.fieldType === "Btn") continue; // 누름 단추
      const lab = a.rect ? nearText(items, a.rect, "left") : "";
      const v = Array.isArray(a.fieldValue) ? a.fieldValue.filter(x => x !== "").join(", ") : clean(a.fieldValue);
      const kind = a.fieldType === "Ch" ? (a.combo ? "목록 상자(펼침)" : "목록 상자") : a.fieldType === "Sig" ? "서명 칸" : "글 칸";
      const opts = a.fieldType === "Ch" && Array.isArray(a.options) && a.options.length ? ` (보기: ${a.options.map(o => o.displayValue || o.exportValue).join(" / ")})` : "";
      forms.push(`- ${name}${lab && lab !== name ? `[옆 글 '${lab}']` : ""}(${kind}): ${v ? `'${v}'` : "(빈칸 — 입력된 값 없음)"}${opts}`);
      continue;
    }
    if (a.subtype === "FileAttachment" && a.file) { files.push({ filename: a.file.filename || "첨부", content: a.file.content, description: str(a.contentsObj) }); }
    const kind = KIND[a.subtype] || `${a.subtype} 주석`;
    const who = [clean(str(a.titleObj)), fmtDate(a.modificationDate)].filter(Boolean).join(", ");
    const body = clean(str(a.contentsObj) || (a.richText && a.richText.str));
    let what = "";
    if (/^(Highlight|Underline|Squiggly|StrikeOut)$/.test(a.subtype)) { const t = coveredText(items, quadBoxes(a)); if (t) what = `${a.subtype === "StrikeOut" ? "지운 글" : "표시된 글"} '${t}'`; }
    else if (a.subtype === "FreeText" && a.rect) { const s = sideLine(items, a.rect); if (s) what = `옆 글 '${s}'`; }
    else if (a.subtype === "Caret" && a.rect) { const s = sideLine(items, a.rect); if (s) what = `옆 글 '${s}'`; }
    if (!body && !what && !who) continue;
    k++; if (a.id) idx.set(a.id, k);
    const reply = a.inReplyTo && idx.has(a.inReplyTo) ? `↳ 주석 ${idx.get(a.inReplyTo)}에 단 답글 — ` : "";
    const say = a.subtype === "FreeText" ? (body ? `덧쓴 글 '${body}'` : "") : body ? `의견 '${body}'` : "";
    notes.push(`${k}. ${reply}${kind}${who ? `(${who})` : ""}${what ? ` — ${what}` : ""}${say ? ` — ${say}` : ""}`);
  }
  for (const g of radios.values()) {
    const sel = g.opts.find(o => o.bv === String(g.value));
    const val = g.value == null || g.value === "Off" || g.value === "" ? "(선택 없음)" : `'${sel ? sel.label : g.value}' 선택`;
    forms.unshift(`- ${g.name}(단일 선택): ${val} (보기: ${g.opts.map(o => o.label).join(" / ")})`);
  }
  return { notes, links, forms, files };
}

// 숨김 레이어: 연산 목록의 'OC' 표시(순서대로)와 글 조각의 표시 구간을 맞춘다 — 글 조각 쪽에는 어느 레이어인지가 없다
function ocSequence(opl, OPS, cfg) {
  const seq = [];
  if (!opl || !OPS || !cfg) return seq;
  const nameOf = (o) => { try { if (!o) return "?"; if (o.type === "OCG") { const g = cfg.getGroup(o.id); return g ? g.name : o.id; } if (o.ids) return o.ids.map(id => { const g = cfg.getGroup(id); return g ? g.name : id; }).join("·"); } catch (e) { /* 이름 모름 */ } return "?"; };
  opl.fnArray.forEach((fn, i) => {
    if (fn !== OPS.beginMarkedContentProps) return;
    const a = opl.argsArray[i]; if (!a || a[0] !== "OC") return;
    let vis = true; try { vis = cfg.isVisible(a[1]); } catch (e) { vis = true; }
    seq.push({ vis, name: nameOf(a[1]) });
  });
  return seq;
}

// 첨부 파일 내용 → 글(문서면 fileToText, 글 파일이면 글자 코드 판별)
async function attachmentText(content, fileToText) {
  const buf = Buffer.from(content);
  try { const r = await fileToText(buf, 1); if (r && r.text) return { text: r.text, kind: r.kind }; } catch (e) { /* 아래 글 판별로 */ }
  const head = buf.subarray(0, 4000); let bin = 0; for (const b of head) if (b === 0 || (b < 9)) bin++;
  if (bin > 2) return null;
  let t = new TextDecoder("utf-8").decode(buf).replace(/^﻿/, "");
  if ((t.match(/�/g) || []).length > 2) { try { t = new TextDecoder("euc-kr").decode(buf); } catch (e) { /* 그대로 */ } }
  return { text: t, kind: "text" };
}

module.exports = { pageAnnots, ocSequence, attachmentText, coveredText, fmtDate };
