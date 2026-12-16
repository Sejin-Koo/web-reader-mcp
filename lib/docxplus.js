// 워드(.docx) 읽기 보강 (2026-12-14): 번호 목록, 수식(OMML), 각주·미주·메모, 머리글·바닥글·워터마크,
// 구역(가로 쪽·단), 도형 연결선과 그 옆 이름표(예/아니오). docs.js의 docxBody가 쓴다.
"use strict";
const { posix } = require("path");

function unesc(s) { return String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (a, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (a, d) => String.fromCodePoint(+d)).replace(/&amp;/g, "&"); }
function attr(tag, name) { const m = String(tag).match(new RegExp(`(?:^|\\s)${name.replace(/:/g, "\\:")}="([^"]*)"`)); return m ? unesc(m[1]) : null; }

// 관계 파일 — 바깥 주소(TargetMode=External)까지 rId → 주소
async function readAllRels(zip, partPath) {
  const dir = posix.dirname(partPath);
  const f = zip.file(`${dir}/_rels/${posix.basename(partPath)}.rels`);
  if (!f) return { inner: {}, ext: {} };
  const xml = await f.async("string"), inner = {}, ext = {};
  for (const m of xml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = attr(m[1], "Id"), t = attr(m[1], "Target"), type = attr(m[1], "Type") || "";
    if (!id || !t) continue;
    if (/TargetMode="External"/i.test(m[1])) ext[id] = t;
    else inner[id] = { path: t.startsWith("/") ? t.slice(1) : posix.normalize(posix.join(dir, t)), type };
  }
  return { inner, ext };
}

// ---------------- 번호 목록(numbering.xml) ----------------
const CIRC = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
const GANADA = "가나다라마바사아자차카타파하";
const CHOSUNG = "ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ";
function roman(n) { const v = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]; let s = ""; for (const [k, r] of v) while (n >= k) { s += r; n -= k; } return s; }
function fmtNum(n, f) {
  switch (f) {
    case "decimalEnclosedCircle": case "decimalEnclosedCircleChinese": return CIRC[n - 1] || `(${n})`;
    case "upperLetter": return String.fromCharCode(64 + ((n - 1) % 26) + 1);
    case "lowerLetter": return String.fromCharCode(96 + ((n - 1) % 26) + 1);
    case "upperRoman": return roman(n);
    case "lowerRoman": return roman(n).toLowerCase();
    case "ganada": return GANADA[(n - 1) % GANADA.length];
    case "chosung": return CHOSUNG[(n - 1) % CHOSUNG.length];
    case "decimalZero": return String(n).padStart(2, "0");
    case "koreanCounting": case "koreanDigital": case "koreanLegal": case "koreanDigital2": return String(n);
    default: return String(n);
  }
}
// 기호 글꼴(Wingdings·Symbol)의 사용자 영역 글자 → 보이는 글자
const SYMMAP = { F0A7: "▪", F0A8: "☐", F06F: "☐", F0FE: "☑", F0FD: "☒", F078: "☒", F0FC: "✓", F0FB: "✗", F0D8: "➢", F0E0: "→", F0B7: "•", F076: "❖", F06C: "●", F06E: "■", F0A1: "○" };
function symChar(hex) {
  const h = String(hex || "").toUpperCase().padStart(4, "0");
  if (SYMMAP[h]) return SYMMAP[h];
  const c = parseInt(h, 16); if (!c) return "";
  return c >= 0xF000 && c <= 0xF0FF ? (SYMMAP["F0" + h.slice(2)] || "•") : String.fromCodePoint(c);
}
function parseNumbering(xml) {
  const abs = {}, nums = {};
  if (!xml) return null;
  for (const m of xml.matchAll(/<w:abstractNum\b([^>]*)>([\s\S]*?)<\/w:abstractNum>/g)) {
    const id = attr(m[1], "w:abstractNumId"), lv = {};
    for (const l of m[2].matchAll(/<w:lvl\b([^>]*)>([\s\S]*?)<\/w:lvl>/g)) {
      const il = attr(l[1], "w:ilvl"), b = l[2];
      const g = (t) => { const x = b.match(new RegExp(`<w:${t}\\b([^>]*)/?>`)); return x ? attr(x[1], "w:val") : null; };
      lv[il] = { fmt: g("numFmt") || "decimal", text: g("lvlText") ?? `%${+il + 1}.`, start: +(g("start") || 1), style: g("pStyle") };
    }
    abs[id] = lv;
  }
  for (const m of xml.matchAll(/<w:num\b([^>]*)>([\s\S]*?)<\/w:num>/g)) {
    const a = m[2].match(/<w:abstractNumId\b([^>]*)\/?>/); if (!a) continue;
    nums[attr(m[1], "w:numId")] = abs[attr(a[1], "w:val")];
  }
  const count = {};
  return {
    // 스타일에 걸린 번호: 그 번호 목록에서 이 스타일이 붙은 수준(w:lvl/w:pStyle)
    levelForStyle(numId, styleId) { const lv = nums[numId]; if (!lv || !styleId) return null; for (const [k, L] of Object.entries(lv)) if (L.style === styleId) return k; return null; },
    next(numId, ilvl) {
      const lv = nums[numId]; if (!lv) return "";
      const il = String(ilvl || 0), L = lv[il]; if (!L) return "";
      const c = count[numId] || (count[numId] = {});
      c[il] = (c[il] ?? (L.start - 1)) + 1;
      for (const k of Object.keys(c)) if (+k > +il) delete c[k];
      if (L.fmt === "bullet") { const t = (L.text || "•").trim(); return (/[-]/.test(t) ? symChar(t.codePointAt(0).toString(16)) : (t || "•")) + " "; }
      if (L.fmt === "none") return "";
      const s = String(L.text || "").replace(/%(\d)/g, (a, d) => { const k = String(+d - 1); const LL = lv[k] || L; return fmtNum(c[k] ?? LL.start, LL.fmt); });
      return s ? s + " " : "";
    },
  };
}

// 문단 스타일(styles.xml): styleId → { basedOn, numId, ilvl } — 제목 스타일에 걸린 자동 번호용(2026-12-14)
function parseStyles(xml) {
  const out = {};
  if (!xml) return out;
  for (const m of xml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    if (attr(m[1], "w:type") !== "paragraph") continue;
    const id = attr(m[1], "w:styleId"), b = m[2];
    const v = (t) => { const x = b.match(new RegExp(`<w:${t}\\b([^>]*)/?>`)); return x ? attr(x[1], "w:val") : null; };
    const pp = (b.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/) || [])[1] || "";
    const np = (pp.match(/<w:numPr>([\s\S]*?)<\/w:numPr>/) || [])[1];
    const nv = (t) => { const x = np && np.match(new RegExp(`<w:${t}\\b([^>]*)/?>`)); return x ? attr(x[1], "w:val") : null; };
    out[id] = { basedOn: v("basedOn"), numId: nv("numId"), ilvl: nv("ilvl") };
  }
  const def = xml.match(/<w:style\b[^>]*w:type="paragraph"[^>]*w:default="1"[^>]*w:styleId="([^"]+)"|<w:style\b[^>]*w:default="1"[^>]*w:type="paragraph"[^>]*w:styleId="([^"]+)"/);
  out["#default"] = def ? (def[1] || def[2]) : "Normal";
  return out;
}
// 스타일 줄기(basedOn)를 따라 올라가며 처음 만나는 번호 설정
function styleNum(styles, id) {
  const seen = new Set(); let numId = null, ilvl = null;
  for (let s = id; s && styles[s] && !seen.has(s); s = styles[s].basedOn) {
    seen.add(s);
    if (ilvl === null && styles[s].ilvl !== null) ilvl = styles[s].ilvl;
    if (styles[s].numId !== null) { numId = styles[s].numId; break; }
  }
  return { numId, ilvl };
}

// ---------------- 수식(OMML) → 한 줄 글 ----------------
function tree(xml) {
  const root = { name: "#root", kids: [] }, st = [root];
  const tok = /<(\/?)([\w]+:[\w]+|[\w]+)((?:\s[^>]*?)?)(\/?)>|([^<]+)/g; let m;
  while ((m = tok.exec(xml))) {
    if (m[5] !== undefined) { st[st.length - 1].kids.push({ name: "#text", text: unesc(m[5]) }); continue; }
    if (m[1] === "/") { if (st.length > 1) st.pop(); continue; }
    const n = { name: m[2], attrs: m[3] || "", kids: [] };
    st[st.length - 1].kids.push(n);
    if (m[4] !== "/") st.push(n);
  }
  return root;
}
const kid = (n, name) => (n.kids || []).find(k => k.name === name);
const PR = /Pr$/;
function grp(s) { s = s.trim(); return s.length <= 1 || /^[\p{L}\p{N}]+$/u.test(s) || /^\(.*\)$/.test(s) ? s : `(${s})`; }
function sub(s) { s = s.trim(); return s.length <= 1 ? s : `{${s}}`; }
function mconv(n) {
  if (!n) return "";
  if (n.name === "#text") return n.text;
  const all = () => (n.kids || []).filter(k => k.name === "#text" ? false : !PR.test(k.name)).map(mconv).join("");
  const e = (name) => mconv(kid(n, name));
  switch (n.name) {
    case "m:t": case "w:t": return (n.kids || []).map(k => k.text || "").join("");
    case "m:r": return (n.kids || []).filter(k => k.name === "m:t" || k.name === "w:t").map(mconv).join("");
    case "m:f": { const a = e("m:num"), b = e("m:den"); return `${grp(a)}/${grp(b)}`; }
    case "m:sSub": return `${e("m:e")}_${sub(e("m:sub"))}`;
    case "m:sSup": return `${e("m:e")}^${sub(e("m:sup"))}`;
    case "m:sSubSup": return `${e("m:e")}_${sub(e("m:sub"))}^${sub(e("m:sup"))}`;
    case "m:sPre": return `_${sub(e("m:sub"))}^${sub(e("m:sup"))}${e("m:e")}`;
    case "m:nary": {
      const pr = kid(n, "m:naryPr"), ch = pr && kid(pr, "m:chr"); const c = ch ? attr(ch.attrs, "m:val") : "∫";
      const s = e("m:sub"), p = e("m:sup");
      return `${c}${s ? "_" + sub(s) : ""}${p ? "^" + sub(p) : ""} ${e("m:e")}`;
    }
    case "m:rad": { const d = e("m:deg"); return `${d ? d : ""}√${grp(e("m:e"))}`; }
    case "m:d": {
      const pr = kid(n, "m:dPr"); const g = (t, dv) => { const x = pr && kid(pr, t); const v = x ? attr(x.attrs, "m:val") : null; return v === null ? dv : v; };
      const es = (n.kids || []).filter(k => k.name === "m:e").map(mconv);
      return `${g("m:begChr", "(")}${es.join(g("m:sepChr", ", "))}${g("m:endChr", ")")}`;
    }
    case "m:func": return `${e("m:fName")}(${e("m:e")})`;
    case "m:limLow": return `${e("m:e")}_${sub(e("m:lim"))}`;
    case "m:limUpp": return `${e("m:e")}^${sub(e("m:lim"))}`;
    case "m:m": return "[" + (n.kids || []).filter(k => k.name === "m:mr").map(r => (r.kids || []).filter(k => k.name === "m:e").map(mconv).join(", ")).join("; ") + "]";
    case "m:eqArr": return (n.kids || []).filter(k => k.name === "m:e").map(mconv).join("; ");
    default: return all();
  }
}
function ommlText(xml) { return mconv(tree(xml)).replace(/\s+/g, " ").trim(); }

// ---------------- 각주·미주·메모 ----------------
// (body는 docs.js의 docxBody — 문단·표·서식 처리를 그대로 쓴다)
async function noteMap(zip, part, tag, body) {
  const f = zip.file(part); if (!f) return {};
  const xml = await f.async("string"), out = {};
  for (const m of xml.matchAll(new RegExp(`<w:${tag}\\b([^>]*)>([\\s\\S]*?)<\\/w:${tag}>`, "g"))) {
    const type = attr(m[1], "w:type"); if (type && type !== "normal") continue;
    out[attr(m[1], "w:id")] = { attrs: m[1], text: body(m[2]).replace(/\s*\n\s*/g, " ").trim() };
  }
  return out;
}

// ---------------- 구역 ----------------
function sections(xml) {
  const out = [];
  for (const m of xml.matchAll(/<w:sectPr\b[^>]*>([\s\S]*?)<\/w:sectPr>/g)) {
    const b = m[1];
    const pg = b.match(/<w:pgSz\b([^>]*)\/?>/), cols = b.match(/<w:cols\b([^>]*)\/?>/);
    const w = pg ? +attr(pg[1], "w:w") : 0, h = pg ? +attr(pg[1], "w:h") : 0, orient = pg ? attr(pg[1], "w:orient") : null;
    const refs = (kind) => { const o = {}; for (const r of b.matchAll(new RegExp(`<w:${kind}Reference\\b([^>]*)\\/?>`, "g"))) o[attr(r[1], "w:type") || "default"] = attr(r[1], "r:id"); return o; };
    const tp = b.match(/<w:titlePg\b([^>]*)\/?>/), titlePg = !!tp && !/w:val="(0|false|off)"/i.test(tp[1]);
    out.push({ land: orient === "landscape" || (w && h && w > h), cols: cols ? +(attr(cols[1], "w:num") || 1) : 1, head: refs("header"), foot: refs("footer"), titlePg });
  }
  if (!out.length) out.push({ land: false, cols: 1, head: {}, foot: {}, titlePg: false });
  return out;
}
// ---------------- 문서 속성·편집 제한·메모 해결 상태 (2026-12-15, 문서 읽기 시험 v2) ----------------
// 파일 정보(작성자·사용자 지정 속성)와 편집 제한은 본문이 아니라 docProps·settings에만 있어 글 결과에 빠졌다.
const CORE = [["dc:title", "제목"], ["dc:subject", "주제"], ["dc:creator", "작성자"], ["cp:lastModifiedBy", "마지막 수정자"], ["dcterms:created", "만든 날짜"],
  ["dcterms:modified", "수정한 날짜"], ["cp:keywords", "키워드"], ["dc:description", "설명"], ["cp:category", "범주"], ["cp:contentStatus", "상태"]];
async function docProps(zip) {
  const lines = [], rd = async (p) => { const f = zip.file(p); return f ? f.async("string") : ""; };
  const core = await rd("docProps/core.xml");
  for (const [tag, lab] of CORE) {
    const m = core.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`)); const v = m && unesc(m[1]).trim();
    if (v) lines.push(`- ${lab}: ${/date|created|modified/i.test(tag) ? v.replace(/T(\d\d:\d\d).*$/, " $1") : v}`);
  }
  const app = await rd("docProps/app.xml");
  for (const [tag, lab] of [["Company", "회사"], ["Manager", "관리자"]]) { const m = app.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`)); if (m && unesc(m[1]).trim()) lines.push(`- ${lab}: ${unesc(m[1]).trim()}`); }
  const cust = await rd("docProps/custom.xml"), cl = [];
  for (const m of cust.matchAll(/<property\b([^>]*)>([\s\S]*?)<\/property>/g)) {
    const name = attr(m[1], "name"), v = (m[2].match(/<vt:\w+\b[^>]*>([\s\S]*?)<\/vt:\w+>/) || [])[1]; // 이름공간 선언이 붙은 꼴(<vt:lpwstr xmlns:vt=…>)도 읽음
    if (name) cl.push(`- ${name}: ${v != null ? unesc(v).trim() : "(값 없음)"}`);
  }
  if (cl.length) lines.push("사용자 지정 속성", ...cl);
  return lines;
}
const EDIT = { readOnly: "읽기 전용(고칠 수 없음)", comments: "메모 달기만 허용", trackedChanges: "변경 추적으로만 고칠 수 있음", forms: "양식 칸 입력(양식 채우기)만 허용", none: "서식 제한만(내용 편집은 허용)" };
async function docSettings(zip) {
  const f = zip.file("word/settings.xml"); const xml = f ? await f.async("string") : "";
  const on = (tag) => { const m = xml.match(new RegExp(`<w:${tag}\\b([^>]*)\\/?>`)); return !!m && !/w:val="(0|false|off)"/i.test(m[1]); };
  const out = { evenOdd: on("evenAndOddHeaders"), track: on("trackRevisions"), protect: null, writeProtect: null };
  const dp = xml.match(/<w:documentProtection\b([^>]*)\/?>/);
  if (dp) {
    const ed = attr(dp[1], "w:edit"), en = attr(dp[1], "w:enforcement");
    const enforced = en != null && /^(1|true|on)$/i.test(en);
    out.protect = { edit: ed, enforced, label: `${EDIT[ed] || ed || "종류 미지정"}${enforced ? "" : " — 설정만 있고 적용(enforcement)은 꺼져 있음"}`, password: /w:(hash|cryptAlgorithmSid|hashValue)/.test(dp[1]) };
  }
  const wp = xml.match(/<w:writeProtection\b([^>]*)\/?>/);
  if (wp) out.writeProtect = /w:recommended="(1|true)"/i.test(wp[1]) ? "읽기 전용 권장" : "수정하려면 암호 필요";
  return out;
}
// 메모 해결 상태·답글: commentsExtended.xml(w15:done, w15:paraIdParent)은 메모의 마지막 문단 paraId로 이어진다
async function commentMeta(zip) {
  const cf = zip.file("word/comments.xml"), xf = zip.file("word/commentsExtended.xml");
  if (!cf || !xf) return {};
  const cxml = await cf.async("string"), xxml = await xf.async("string");
  const byPara = {}, out = {};
  for (const m of cxml.matchAll(/<w:comment\b([^>]*)>([\s\S]*?)<\/w:comment>/g)) {
    const ids = [...m[2].matchAll(/<w:p\b[^>]*\bw14:paraId="([^"]+)"/g)].map(x => x[1].toUpperCase());
    if (ids.length) byPara[ids[ids.length - 1]] = attr(m[1], "w:id");
  }
  for (const m of xxml.matchAll(/<w15:commentEx\b([^>]*)\/?>/g)) {
    const pid = (attr(m[1], "w15:paraId") || "").toUpperCase(), id = byPara[pid]; if (id == null) continue;
    const par = (attr(m[1], "w15:paraIdParent") || "").toUpperCase();
    out[id] = { done: /^(1|true)$/i.test(attr(m[1], "w15:done") || ""), parent: par ? byPara[par] : null };
  }
  return out;
}
const secLabel = (s) => `${s.land ? "가로" : "세로"} 쪽, ${s.cols}단`;

// ---------------- 도형 연결선 + 이름표 ----------------
// shapes: [{id, text, box:{x,y,w,h}, conn:{st,en,sym}|null, plainLabel}] → ["A → B (예)", ...]
function linkLines(shapes) {
  const name = new Map(shapes.filter(s => !s.conn).map(s => [s.id, s.text || `도형 ${s.id}`]));
  const conns = shapes.filter(s => s.conn && s.conn.st && s.conn.en);
  if (!conns.length) return [];
  const used = new Set(conns.flatMap(c => [c.conn.st, c.conn.en]));
  const labels = new Map();
  const ctr = b => b ? [b.x + b.w / 2, b.y + b.h / 2] : null;
  for (const s of shapes) {
    if (s.conn || used.has(s.id) || !s.text || !s.box || !s.plainLabel || s.text.length > 12) continue;
    const c = ctr(s.box); let best = null, bd = Infinity;
    for (const k of conns) { const q = ctr(k.box); if (!q) continue; const d = Math.hypot(c[0] - q[0], c[1] - q[1]); if (d < bd) { bd = d; best = k; } }
    if (!best) continue;
    const lim = Math.max(Math.hypot(best.box.w, best.box.h), Math.hypot(s.box.w, s.box.h)) * 1.6 + 1;
    if (bd <= lim) { const a = labels.get(best) || []; a.push(s.text); labels.set(best, a); }
  }
  return conns.map(k => `${name.get(k.conn.st) || `도형 ${k.conn.st}`} ${k.conn.sym} ${name.get(k.conn.en) || `도형 ${k.conn.en}`}${labels.has(k) ? ` (${labels.get(k).join("·")})` : ""}`);
}
function boxOf(x) {
  const o = x.match(/<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/), e = x.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  return o && e ? { x: +o[1], y: +o[2], w: +e[1], h: +e[2] } : null;
}
function arrowSym(x) {
  const a = t => { const m = x.match(new RegExp(`<a:${t}\\b[^>]*\\btype="([^"]*)"`)); return !!(m && m[1] !== "none"); };
  const h = a("headEnd"), tl = a("tailEnd");
  return h && tl ? "↔" : tl ? "→" : h ? "←" : "—";
}
// 워드 도형 묶음(wpg:wgp)·그리기 캔버스(wpc:wpc) 안의 wps:wsp
function wordShapeLinks(groupXml) {
  const shapes = [];
  for (const m of groupXml.matchAll(/<wps:wsp\b[\s\S]*?<\/wps:wsp>/g)) {
    const x = m[0];
    const id = (x.match(/<wps:cNvPr\b[^>]*\bid="(\d+)"/) || x.match(/<(?:\w+:)?cNvPr\b[^>]*\bid="(\d+)"/) || [])[1];
    const text = [...x.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(t => unesc(t[1])).join("").replace(/\s+/g, " ").trim();
    const isConn = /<wps:cNvCnPr\b/.test(x);
    const conn = isConn ? { st: (x.match(/<a:stCxn\b[^>]*\bid="(\d+)"/) || [])[1], en: (x.match(/<a:endCxn\b[^>]*\bid="(\d+)"/) || [])[1], sym: arrowSym(x) } : null;
    const sp = (x.match(/<wps:spPr\b[\s\S]*?<\/wps:spPr>/) || [""])[0];
    const plainLabel = !isConn && !/<a:solidFill>/.test(sp.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, "")) && !/<a:ln\b[^>]*>\s*<a:solidFill>/.test(sp);
    if (id) shapes.push({ id, text, box: boxOf(x), conn, plainLabel });
  }
  return linkLines(shapes);
}
// 파워포인트(p)·엑셀(xdr) 도형 — docimg.shapeLinks와 같은 결과에 이름표를 더함
function drawShapeLinks(xml, pre) {
  const shapes = [];
  for (const m of xml.matchAll(new RegExp(`<${pre}:(sp|cxnSp)\\b[\\s\\S]*?<\\/${pre}:\\1>`, "g"))) {
    const x = m[0], isConn = m[1] === "cxnSp";
    const id = (x.match(/<(?:\w+:)?cNvPr\b[^>]*\bid="(\d+)"/) || [])[1];
    const text = [...x.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(t => unesc(t[1])).join("").replace(/\s+/g, " ").trim();
    const conn = isConn ? { st: (x.match(/<a:stCxn\b[^>]*\bid="(\d+)"/) || [])[1], en: (x.match(/<a:endCxn\b[^>]*\bid="(\d+)"/) || [])[1], sym: arrowSym(x) } : null;
    const sp = (x.match(new RegExp(`<${pre}:spPr\\b[\\s\\S]*?<\\/${pre}:spPr>`)) || [""])[0];
    const plainLabel = !isConn && !/<a:solidFill>/.test(sp.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, "")) && !/<a:ln\b[^>]*>\s*<a:solidFill>/.test(sp);
    if (id) shapes.push({ id, text, box: boxOf(sp || x), conn, plainLabel });
  }
  return linkLines(shapes);
}

module.exports = { docProps, docSettings, commentMeta, readAllRels, parseNumbering, parseStyles, styleNum, symChar, ommlText, noteMap, sections, secLabel, wordShapeLinks, drawShapeLinks, attr, unesc };
