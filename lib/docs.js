// 첨부 파일(PDF·워드·엑셀·파워포인트·한글)을 글로 바꾼다 — 서버에서 직접(무료), 대체 경로(유료) 없이.
//
// 왜(2026-11-07): 공공기관 첨부는 PDF·HWP·XLSX·DOCX가 대부분인데, 종전에는 HWP·HWPX만 서버가 읽고
//   PDF는 유료 경로(Tavily)로만 읽었으며 DOCX·XLSX·PPTX는 "글로 읽을 수 없는 파일"로 끝났다.
//   그래서 direct_only(무료 직접 접속만)로 공식 원문 PDF를 읽으면 늘 실패했다.
//
// PDF  : unpdf(pdf.js 서버용 빌드)로 글자 조각과 좌표를 받아 줄을 다시 세운다. 같은 높이의 조각은 한 줄로,
//        넓은 간격은 ' | '로 표시한다(PDF에는 표 구조가 없어 칸은 간격으로 추정). 여러 쪽에 되풀이되는
//        머리말·꼬리말(쪽 번호·보안 문구)은 뺀다. 글자가 없으면(스캔 이미지) 사유를 돌려준다.
// DOCX : word/document.xml의 문단·표(w:gridSpan·w:vMerge 병합)를 순서대로.
// XLSX : 시트마다 마크다운 표(공유 문자열·병합 칸·날짜 서식). 빈 행은 XML에 없으므로 행 번호(r)를 지킨다.
//        자기닫힘 셀(<c r="C3" s="16"/>)을 먼저 처리한다 — 한 정규식으로 처리하면 빈 셀이 다음 셀 값을 삼킨다.
// PPTX : 슬라이드 순서대로 글상자 문단과 표.
// HWP·HWPX : lib/hwp.js.

const JSZip = require("jszip");
const docimg = require("./docimg");
const vectortext = require("./vectortext");
const dxp = require("./docxplus");
const embedded = require("./embedded");
const hwp = require("./hwp");
const pdftable = require("./pdftable");
const pdfextra = require("./pdfextra");
const pdfeq = require("./pdfeq"), pdfmath = require("./pdfmath");
const xlp = require("./xlsxplus");
const ppx = require("./pptxplus");
const gridToMarkdown = hwp._test.gridToMarkdown;

const MAX_PDF_PAGES = 300;
// 일본어·중국어 등 CID 글꼴의 글자 대응표(CMap). 없으면 일부 글자가 빠진다(2026-11-07 실측: 도요타 결산단신 일본어판 약 2.5% 누락).
// pdfjs-dist 5.7.284의 cmaps 폴더를 그대로 복사해 두었다(assets/cmaps, vercel.json includeFiles로 함수에 포함).
const fmts = require("./formats");
const rtf = require("./rtf");
const dwg = require("./dwg");
const PDF_OPTS = { cMapUrl: require("path").join(__dirname, "..", "assets", "cmaps") + "/", cMapPacked: true };
const MAX_SHEET_ROWS = 2000, MAX_SHEET_COLS = 60; // gridToMarkdown은 2,000행을 넘으면 표를 풀어 버린다

// 표 하나를 글로. 칸이 사실상 1열이거나, 안에 표가 또 있거나, 칸 하나가 아주 길면 배치용 표(양식 틀)로 보고
// 칸 글을 순서대로 문단으로 낸다(안쪽 표는 이미 마크다운 표로 들어 있음). 그 밖에는 마크다운 표.
function renderTable(cells, nRows, nCols, nested) {
  cells = cells.filter(c => String(c.text || "").trim());
  if (!cells.length) return "";
  const cols = new Set(cells.map(c => c.col));
  const longest = Math.max(...cells.map(c => String(c.text).length));
  if (cols.size <= 1 || nested || longest > 600) {
    return cells.slice().sort((a, b) => a.row - b.row || a.col - b.col).map(c => String(c.text).trim()).join("\n");
  }
  return gridToMarkdown(cells, nRows, nCols);
}

function isPdf(buf) { return buf.length > 5 && buf.subarray(0, 1024).toString("latin1").includes("%PDF-"); }
function isZip(buf) { return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; }
function isOle(buf) { return buf.length > 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0; }
// 구형 오피스 이진 형식(OLE) 종류 — 저장 단위(스트림) 이름으로 가른다. 한글 5.0도 같은 틀이라 먼저 거른다.
function oleKind(buf) {
  if (!isOle(buf)) return null;
  if (buf.indexOf("HWP Document File", 0, "latin1") >= 0) return "hwp";
  const has = n => buf.indexOf(Buffer.from(n, "utf16le")) >= 0;
  if (has("PowerPoint Document")) return "ppt";
  if (has("WordDocument")) return "doc";
  if (has("Workbook") || has("Book")) return "xls";
  return null;
}
// 구형 .ppt·.doc → 새 형식(.pptx·.docx): LibreOffice 변환 서버(cloudrun-hwp 1.4.0 to=)로 바꿔 기존 읽기로 처리한다(2026-12-16).
// 같은 파일을 글 읽기·zip_entry로 거듭 부르면 다시 바꾸지 않게 함수 인스턴스 안에서 4개까지 기억한다.
const OLD_TO = { ppt: "pptx", doc: "docx" };
const oldCache = new Map();
async function convertOld(buf, kind) {
  const to = OLD_TO[kind]; if (!to) return null;
  const h = require("crypto").createHash("sha1").update(buf).digest("hex");
  if (oldCache.has(h)) return oldCache.get(h);
  const key = process.env.HWP_RENDER_KEY || process.env.OFFICE_RENDER_KEY;
  if (!key) throw new Error(`구형 ${kind === "ppt" ? "파워포인트(.ppt)" : "워드(.doc)"}를 바꿀 변환 서버 열쇠(HWP_RENDER_KEY)가 서버에 없음`);
  const base = process.env.HWP_RENDER_URL || "https://hwp-render-776898336612.us-central1.run.app";
  const r = await fetch(`${base}/convert?k=${encodeURIComponent(key)}&name=in.${kind}&to=${to}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: buf, signal: AbortSignal.timeout(90000) });
  const b = Buffer.from(await r.arrayBuffer());
  if (!r.ok) { let why = `HTTP ${r.status}`; try { why = JSON.parse(b.toString("utf8")).error || why; } catch (e) { /* 무시 */ } throw new Error(`구형 ${kind === "ppt" ? "파워포인트(.ppt)" : "워드(.doc)"}를 새 형식으로 바꾸지 못함(${String(why).slice(0, 120)}) — 같은 내용의 PDF·새 형식 첨부가 있으면 그쪽을 읽으세요`); }
  if (!isZip(b)) throw new Error("구형 오피스 변환 결과가 새 형식 문서가 아님");
  oldCache.set(h, b); if (oldCache.size > 4) oldCache.delete(oldCache.keys().next().value);
  return b;
}
const OLD_NOTE = { ppt: "★ 구형 파워포인트(.ppt, 97-2003 형식) 파일이라 서버에서 LibreOffice로 새 형식(.pptx)으로 바꿔 읽었습니다 — 슬라이드 글·표·차트 값·그림 번호는 바꾼 파일 기준입니다. 도형 배치·글꼴 모양은 쪽 그림(pdf_pages)으로 확인하세요.",
  doc: "★ 구형 워드(.doc, 97-2003 형식) 파일이라 서버에서 LibreOffice로 새 형식(.docx)으로 바꿔 읽었습니다 — 본문·표·그림 번호는 바꾼 파일 기준입니다. 쪽 나눔·배치는 쪽 그림(pdf_pages)으로 확인하세요." };

function xmlUnescape(s) {
  return String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
function attr(tag, name) { const m = String(tag).match(new RegExp(`(?:^|\\s)${name.replace(/:/g, "\\:")}="([^"]*)"`)); return m ? m[1] : null; }
const tidy = s => s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

// ---------------- PDF ----------------
// 같은 높이(글자 크기의 절반 이내)의 글자 조각을 한 줄로. 넓은 간격은 ' | '
function pdfLines(items) {
  items = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    const L = lines.length ? lines[lines.length - 1] : null;
    if (L && Math.abs(L.y - it.y) <= Math.max(2, Math.min(L.fs, it.fs) * 0.5)) L.items.push(it);
    else lines.push({ y: it.y, fs: it.fs, items: [it] });
  }
  const out = [];
  for (const L of lines) {
    L.items.sort((a, b) => a.x - b.x);
    let s = "", end = null, gaps = 0;
    for (const it of L.items) {
      const blank = !it.s.trim();
      if (end !== null) {
        const gap = it.x - end;
        if (gap > it.fs * 2.2 && !blank) { s = s.replace(/\s+$/, "") + " | "; gaps++; }
        else if (gap > it.fs * 0.15 && !/\s$/.test(s) && !blank) s += " ";
      }
      s += blank ? (/\s$/.test(s) ? "" : " ") : it.s;
      end = Math.max(end === null ? -Infinity : end, it.x + it.w);
    }
    s = s.replace(/[ \t\u00a0]+/g, " ").trim();
    if (s) out.push({ y: L.y, text: s, gaps });
  }
  return out;
}

// PDF 표 → 글. 한 행 전체를 차지하는 칸 하나만 있는 행(테두리 상자 안의 본문 글)은 표 밖 문단으로 내고,
// 나머지 행만 표로 만든다(2026-11-07 실측: 현대차 인도 보도자료 — 쪽 전체 테두리 안에 본문과 실적표가 함께 있음).
function renderPdfTable(cells, R, C) {
  const byRow = new Map(); cells.forEach(c => { if (!byRow.has(c.row)) byRow.set(c.row, []); byRow.get(c.row).push(c); });
  const full = r => { const cs = (byRow.get(r) || []).filter(c => String(c.text || "").trim()); return cs.length === 1 && cs[0].colSpan >= C && cs[0].rowSpan === 1; };
  const out = []; let seg = null;
  const flush = () => {
    if (!seg) return;
    const a = seg.a, b = seg.b;
    const part = cells.filter(c => c.row >= a && c.row <= b).map(c => Object.assign({}, c, { row: c.row - a, rowSpan: Math.min(c.rowSpan, b - c.row + 1) }));
    const t = renderTable(part, b - a + 1, C, false); if (t) out.push(t); seg = null;
  };
  for (let r = 0; r < R; r++) {
    if (full(r)) { flush(); out.push(byRow.get(r).find(c => String(c.text || "").trim()).text); }
    else if (byRow.has(r) || seg) { if (!seg) seg = { a: r, b: r }; else seg.b = r; }
  }
  flush();
  return out.join("\n");
}

// 두 단 조판 감지(2026-11-16). 쪽 가운데 부근에 글자가 거의 지나가지 않는 세로 띠(단 사이 여백)가 있고,
// 그 양쪽에 폭이 넓은 글 줄이 각각 여러 줄 있으면 두 단으로 본다. 두 단을 같은 높이끼리 한 줄로 이으면
// 왼쪽 단과 오른쪽 단 문장이 섞인다(실측: ETRI 전자통신동향분석 PDF). 숫자 칸이 오른쪽에 늘어선 테두리 없는 표는
// 오른쪽 줄이 좁아 두 단으로 보지 않는다. 두 단이면 { gx }(단 사이 x), 아니면 null.
function detectColumns(items, pageW) {
  const solid = items.filter(it => it.s.trim() && it.w > 0);
  if (solid.length < 20 || !(pageW > 0)) return null;
  const fsMed = solid.map(it => it.fs).sort((a, b) => a - b)[Math.floor(solid.length / 2)] || 10;
  // 가운데 30~70% 구간에서 지나가는 글자 수가 가장 적은 x
  let best = null;
  for (let x = pageW * 0.3; x <= pageW * 0.7; x += 1) {
    let n = 0;
    for (const it of solid) if (it.x < x - 0.5 && it.x + it.w > x + 0.5) n += it.s.length;
    if (!best || n < best.n || (n === best.n && Math.abs(x - pageW / 2) < Math.abs(best.x - pageW / 2))) best = { x, n };
  }
  if (!best) return null;
  // 같은 바닥 높이 묶음(줄)별로 왼쪽·오른쪽·가로지름을 센다
  const rows = [];
  solid.slice().sort((a, b) => b.y - a.y).forEach(it => {
    const R = rows.length ? rows[rows.length - 1] : null;
    if (R && Math.abs(R.y - it.y) <= Math.max(2, fsMed * 0.5)) R.items.push(it); else rows.push({ y: it.y, items: [it] });
  });
  const gx = best.x;
  const left = [], right = [], gaps = []; let cross = 0;
  for (const R of rows) {
    if (R.items.some(it => it.x < gx - 0.5 && it.x + it.w > gx + 0.5)) { cross++; continue; }
    const L = R.items.filter(it => it.x + it.w <= gx), Rt = R.items.filter(it => it.x >= gx);
    if (L.length) left.push({ x0: Math.min(...L.map(i => i.x)), x1: Math.max(...L.map(i => i.x + i.w)) });
    if (Rt.length) right.push({ x0: Math.min(...Rt.map(i => i.x)), x1: Math.max(...Rt.map(i => i.x + i.w)) });
    if (L.length && Rt.length) gaps.push(Math.min(...Rt.map(i => i.x)) - Math.max(...L.map(i => i.x + i.w)));
  }
  if (left.length < 6 || right.length < 6 || left.length + right.length < cross || cross > rows.length * 0.5) return null;
  const med = a => { const s = a.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  // 단 사이 여백은 낱말 사이 빈칸보다 넓다. 낱말마다 조각이 따로 있는 한 단 문서에서 낱말 사이 빈칸이 세로로 겹친 자리를
  // 단 사이로 잘못 본 사례(2026-11-16 실측: 국토부 고시 PDF — 문장이 가운데에서 잘려 순서가 섞임)를 막는다.
  if (gaps.length < 6 || med(gaps) < Math.max(8, fsMed * 1.2)) return null;
  // 글 단이면 줄 폭이 넓고(쪽 폭의 25% 이상), 오른쪽 단 줄의 시작 x가 한곳(단 왼쪽 여백)에 모인다
  const rw = med(right.map(r => r.x1 - r.x0)), lw = med(left.map(r => r.x1 - r.x0));
  if (rw < pageW * 0.25 || lw < pageW * 0.25) return null;
  const r0 = med(right.map(r => r.x0));
  const aligned = right.filter(r => Math.abs(r.x0 - r0) <= fsMed * 1.5).length / right.length;
  if (aligned < 0.5) return null;
  return { gx };
}

// 쪽의 그리기 명령에서 큰 그림(표시 크기)과 벡터 그래픽 양을 잰다 — 변환 행렬(save·restore·transform)을 따라가 그림의 표시 크기를 구한다
function pageFigures(opl, OPS, IMG, W, H, tables) {
  const big = []; let vec = 0;
  let m = [1, 0, 0, 1, 0, 0]; const st = [];
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  // 그린 도형 수: 이 pdf.js는 경로와 칠·선 그리기를 constructPath 하나로 합쳐 낸다(옛 판은 fill·stroke 따로) — 둘 다 센다
  const FILLS = [OPS.constructPath, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke, OPS.stroke, OPS.closeStroke].filter(v => v != null);
  for (let i = 0; i < opl.fnArray.length; i++) {
    const fn = opl.fnArray[i], a = opl.argsArray[i];
    if (fn === OPS.save) st.push(m);
    else if (fn === OPS.restore) m = st.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform && a && a.length >= 6) m = mul(m, a);
    else if (fn === OPS.paintFormXObjectBegin && a && Array.isArray(a[0]) && a[0].length >= 6) { st.push(m); m = mul(m, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) m = st.pop() || [1, 0, 0, 1, 0, 0];
    else if (IMG.includes(fn)) {
      const w = Math.hypot(m[0], m[1]), h = Math.hypot(m[2], m[3]);
      if (w * h >= 0.03 * W * H) big.push({ w, h, x: m[4], y: m[5] });
    } else if (FILLS.includes(fn)) vec++;
  }
  return { big, vec, tables };
}
async function pdfToText(buf) {
  const { getDocumentProxy } = await import("unpdf");
  let OPS = null;
  try { OPS = (await import("unpdf/pdfjs")).OPS; } catch (e) { OPS = null; }
  let doc;
  const pdfPw = fmts.opts().password;
  try { doc = await getDocumentProxy(new Uint8Array(buf), pdfPw ? { ...PDF_OPTS, password: String(pdfPw) } : PDF_OPTS); }
  catch (e) {
    const msg = e.message || "", nm = (e && e.name) || "";
    if (/password/i.test(msg) || /Password/.test(nm)) throw new Error(pdfPw ? "PDF 열기 암호가 맞지 않음 — password 인자를 확인하세요" : `암호가 걸린 PDF라 읽을 수 없음 — ${fmts.PW_HINT}`);
    throw new Error(`PDF를 열지 못함(${msg.slice(0, 80)})`);
  }
  const nPages = Math.min(doc.numPages, MAX_PDF_PAGES);
  const pages = [];
  // 레이어(선택 내용) — 기본 꺼진 레이어의 글은 본문에서 빼서 따로 보인다(2026-12-15)
  let ocCfg = null, ocGroups = [];
  try { ocCfg = await doc.getOptionalContentConfig(); ocGroups = ocCfg ? [...ocCfg].map(([id, g]) => ({ id, name: g.name, visible: g.visible })) : []; } catch (e) { ocCfg = null; ocGroups = []; }
  const eqFont = pdfeq.hasEqFont(buf), eqStat = { rich: 0, unknown: 0, mml: 0, mmlTotal: 0, pos: 0 }, mathFail = [];
  const extras = [], ann = { notes: 0, links: 0, forms: 0, hidden: 0, ocMismatch: 0 }, annFiles = [];
  const check = { ok: 0, failed: [], borderless: [] };
  const imgPages = new Set();
  // 그림·차트가 있어 보이는 쪽(2026-12-13): 큰 그림(쪽 면적 3% 이상, 여러 쪽에 같은 자리로 되풀이되는 로고 제외)·벡터 그래픽이 많은 쪽(표 없는 쪽)·그림 캡션
  const figInfo = []; // 쪽마다 { big: [{w,h,x,y}], vec, tables }
  for (let p = 1; p <= nPages; p++) {
    const page = await doc.getPage(p);
    const hasOc = ocGroups.some(g => !g.visible);
    const tc = await page.getTextContent(hasOc ? { includeMarkedContent: true } : undefined);
    let oplPre = null;
    if (hasOc && OPS) { try { oplPre = await page.getOperatorList(); } catch (e) { oplPre = null; } }
    const ocSeq = hasOc ? pdfextra.ocSequence(oplPre, OPS, ocCfg) : [];
    const ocBegins = hasOc ? tc.items.filter(it => it && it.type === "beginMarkedContentProps" && it.tag === "OC").length : 0;
    const ocOk = hasOc && ocSeq.length === ocBegins;
    if (hasOc && !ocOk && ocBegins) ann.ocMismatch++;
    let items = []; const hiddenItems = [], mstack = []; let ock = 0;
    for (const it of tc.items) {
      if (it && it.type) {
        if (it.type === "beginMarkedContent" || it.type === "beginMarkedContentProps") {
          let h = mstack.length ? mstack[mstack.length - 1] : null;
          if (it.tag === "OC") { const o = ocOk ? ocSeq[ock] : null; ock++; if (o && !o.vis && !h) h = o.name; }
          mstack.push(h);
        } else if (it.type === "endMarkedContent") mstack.pop();
        continue;
      }
      if (!it || typeof it.str !== "string" || !it.str.length) continue;
      const fs = Math.abs(it.transform[3]) || Math.abs(it.transform[0]) || 10;
      const o = { s: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, fs, font: it.fontName };
      const hid = mstack.length ? mstack[mstack.length - 1] : null;
      if (hid) { o.layer = hid; hiddenItems.push(o); continue; }
      items.push(o);
    }
    // PDF의 수식 → [수식: …] (2026-12-26). 글꼴 정보와 가로줄은 그리기 명령을 읽어야 채워진다(아래 표 복원에서도 다시 쓴다)
    if (OPS && !oplPre) { try { oplPre = await page.getOperatorList(); } catch (e) { oplPre = null; } }
    const box = f => { try { return page.commonObjs.get(f)?.bbox; } catch (e) { return null; } };
    let hwpEq = false;
    // ① 한글에서 만든 PDF: 한컴 수식 글꼴의 자체 번호를 풀어 되살린다(lib/pdfeq.js)
    if (eqFont && items.some(it => pdfeq.PUA.test(it.s))) { try {
      const q = pdfeq.restore(items, f => pdfeq.isEqBox(eqFont, box(f))); items = q.items; eqStat.rich += q.count; eqStat.unknown += q.unknown; hwpEq = q.count > 0; } catch (e) { /* 수식 복원 실패 — 종전 방식으로 */ } }
    // ② 그 밖의 PDF: 워드가 넣은 수식 원본(MathML)을 제자리에, 없으면 글자 위치로 되살린다(lib/pdfmath.js)
    if (!hwpEq && oplPre) { try {
      const fonts = new Set(items.map(it => it.font)), tex = [...fonts].some(f => pdfmath.texKind(box(f)));
      if (tex || items.some(it => pdfmath.HINT.test(it.s))) {
        let done = [];
        if (!hasOc) {
          const q = await pdfmath.fromMathML(page, async () => {
            const t2 = await page.getTextContent({ includeMarkedContent: true }), st = [], out = [];
            for (const it of t2.items) {
              if (it.type) { if (it.type === "endMarkedContent") st.pop(); else st.push(it.id || (st.length ? st[st.length - 1] : null)); continue; }
              if (typeof it.str !== "string" || !it.str.length) continue;
              out.push({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, fs: Math.abs(it.transform[3]) || Math.abs(it.transform[0]) || 10, font: it.fontName, mc: st.length ? st[st.length - 1] : null });
            }
            return out;
          });
          if (q) { eqStat.mmlTotal += q.total; if (q.count) { items = q.items; done = q.done; eqStat.mml += q.count; } }
        }
        const vp = page.getViewport({ scale: 1 }), seg = pdftable._test.collectSegments(oplPre, OPS, vp.width, vp.height), mk = pdfmath.maskRules(oplPre, OPS);
        const q = pdfmath.restore(items, pdfmath.glyphs(oplPre, OPS), seg.H.concat(mk.H), seg.V.concat(mk.V), box, done);
        items = q.items; eqStat.pos += q.count; if (q.failed) mathFail.push(p);
      }
    } catch (e) { mathFail.push(p); } }
    // 주석·링크·양식 칸·숨김 레이어 글 — 쪽 끝에 따로 붙인다(본문 아님)
    {
      const ex = [];
      let anns = []; try { anns = await page.getAnnotations(); } catch (e) { anns = []; }
      const pa = pdfextra.pageAnnots(anns, items);
      if (pa.notes.length) { ann.notes += pa.notes.length; ex.push(`[주석 — 쪽 ${p}에 달린 메모·표시(본문 아님, 괄호 안은 작성자·날짜)]\n${pa.notes.join("\n")}`); }
      if (pa.forms.length) { ann.forms += pa.forms.length; ex.push(`[양식 칸 — 쪽 ${p}에 입력·선택된 값]\n${pa.forms.join("\n")}`); }
      if (pa.links.length) { ann.links += pa.links.length; ex.push(`[링크 — 쪽 ${p}의 연결 주소]\n${pa.links.join("\n")}`); }
      pa.files.forEach(f => annFiles.push({ ...f, page: p }));
      if (hiddenItems.length) {
        ann.hidden += hiddenItems.length;
        const byLayer = new Map(); hiddenItems.forEach(o => { if (!byLayer.has(o.layer)) byLayer.set(o.layer, []); byLayer.get(o.layer).push(o); });
        byLayer.forEach((its, name) => ex.push(`[숨김 레이어 '${name}'의 글 — 기본 꺼짐이라 화면·인쇄에 보이지 않음(본문 아님)]\n${pdfLines(its).map(l => l.text).join("\n")}`));
      }
      extras[p] = ex.join("\n\n");
    }
    // 각주 위첨자: 숫자 바로 뒤에 작고 위로 올라간 숫자 조각("– 2,480" + "1")은 이어 붙으면 "2,4801"로 읽힌다(BMW 손익계산서 실측).
    // 앞 글자보다 글자 크기가 0.75배 이하이고 기준선이 위로 올라갔으며 바로 붙어 있으면 위첨자 문자로 바꾼다.
    const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", ",": "˒", "*": "*" };
    for (const it of items) {
      const t = it.s.trim();
      if (!/^[\d,*]{1,5}$/.test(t)) continue;
      const host = items.find(o => o !== it && o.s.trim() && o.fs >= it.fs * 1.33 && it.y > o.y + o.fs * 0.15 && it.y < o.y + o.fs * 0.9 && Math.abs(it.x - (o.x + o.w)) <= Math.max(1.5, o.fs * 0.25));
      if (host) it.s = [...t].map(ch => SUP[ch] || ch).join("");
    }
    // 표 칸 복원(테두리선) — 실패해도 글 읽기는 계속한다
    const blocks = [];
    let flow = items;
    if (OPS) {
      try {
        const vp = page.getViewport({ scale: 1 });
        const solid = items.map((it, i) => ({ it, i })).filter(o => o.it.s.trim());
        const opl = oplPre || await page.getOperatorList();
        // 그림이 있는 쪽인가 — 글자 없는 쪽이 스캔 그림인지(빈 쪽이 아닌지) 가리는 데 쓴다
        const IMG = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObjectGroup].filter(v => v != null);
        if (opl.fnArray.some(fn => IMG.includes(fn))) imgPages.add(p);
        const r = pdftable.pageTables(opl, OPS, solid.map(o => o.it), vp.width, vp.height);
        try { figInfo[p] = pageFigures(opl, OPS, IMG, vp.width, vp.height, r.tables.filter(t => !t.box).length); } catch (e) { /* 그림 판정 실패 — 알림 없이 */ }
        const taken = new Set();
        let tno = 0;
        for (const t of r.tables) {
          if (t.box) continue; // 1행·1열짜리 글상자는 표로 보지 않는다
          tno++;
          const mine = solid.filter(o => { const it = o.it; const cx = it.x + it.w / 2, cy = it.y + it.fs * 0.3; return cx >= t.bbox.x1 - 1 && cx <= t.bbox.x2 + 1 && cy >= t.bbox.y1 - 1 && cy <= t.bbox.y2 + 1; });
          mine.forEach(o => taken.add(o.i));
          // 표 안의 공백 조각도 흐름에서 뺀다
          items.forEach((it, i) => { if (!it.s.trim()) { const cx = it.x + it.w / 2, cy = it.y + it.fs * 0.3; if (cx >= t.bbox.x1 && cx <= t.bbox.x2 && cy >= t.bbox.y1 && cy <= t.bbox.y2) taken.add(i); } });
          if (t.ok) { check.ok++; blocks.push({ y: t.bbox.y2 + 0.01, x1: t.bbox.x1, x2: t.bbox.x2, kind: "table", text: renderPdfTable(t.cells, t.R, t.C) }); }
          else if (valueCount(pdfLines(mine.map(o => o.it)).map(l => l.text)) < 4) {
            // 값이 거의 없는 구역(글상자·안내 박스) — 칸이 섞여도 수치가 틀어질 일이 없어 일반 글로 낸다
            check.plain = (check.plain || 0) + 1;
            blocks.push({ y: t.bbox.y2 + 0.01, x1: t.bbox.x1, x2: t.bbox.x2, kind: "table", text: pdfLines(mine.map(o => o.it)).map(l => l.text).join("\n") });
          } else {
            check.failed.push({ page: p, why: t.why });
            blocks.push({ y: t.bbox.y2 + 0.01, x1: t.bbox.x1, x2: t.bbox.x2, kind: "table", text: `[표 확인 필요 — 쪽 ${p}의 이 표는 칸을 복원하지 못했다(${t.why}). 아래 글은 칸이 섞였을 수 있으니 이 표의 수치·항목은 이 결과로 답하지 말 것]\n` + pdfLines(mine.map(o => o.it)).map(l => l.text).join("\n") + "\n[표 끝]" });
          }
        }
        flow = items.filter((_, i) => !taken.has(i));
      } catch (e) { /* 표 복원 실패 — 종전 방식으로 */ }
    }
    // 테두리 없는 표 — 칸 사이가 넓게 벌어졌거나 숫자가 여럿 늘어선 짧은 줄(표 줄)이 3줄 이상 모인 구역.
    // 표 줄 사이에 제목·단위 같은 일반 줄이 2줄까지 끼어도 한 구역으로 본다. 칸을 글자 간격으로 추정한 것이라 표시한다.
    const flowEntries = (flowItems) => {
    const lines = pdfLines(flowItems);
    const numTok = t => (t.match(/[-–(]?\d[\d,.]*%?\)?/g) || []).filter(x => /\d{2,}|\d[,.]\d/.test(x)).length;
    // 날짜("2026. 11. 7.(토)", "’26. 11. 20.")는 값이 아니라 표 판정에서 뺀다 — 보도자료 본문 글머리가 표로 오인됐다(2026-11-07 실측)
    const undate = t => t.replace(/\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?(\([^)]*\))?/g, " ").replace(/[’'‘]?\d{2}\.\s*\d{1,2}\.\s*\d{1,2}\.?(\([^)]*\))?/g, " ");
    const isTab = l => {
      const t = undate(l.text);
      const n = numTok(t); const digits = (t.match(/\d/g) || []).length;
      const words = t.split(/\s+/).filter(Boolean);
      const numericWords = words.filter(w => /^[-–(＋+−△▲▽]?[\d,.]+%?\)?$|^[－—–\-]$/.test(w) && /\d|^[－—–\-]$/.test(w)).length; // 홀로 선 숫자·빈 값 표시(－)
      return (l.gaps >= 1 && numericWords >= 1 && n >= 1) || (numericWords >= 2 && t.length <= 70 && digits / Math.max(1, t.length) >= 0.2) || l.gaps >= 2 || (n >= 3 && words.length && numericWords / words.length >= 0.4);
    };
    const tab = lines.map(isTab);
    const entries = [];
    for (let i = 0; i < lines.length;) {
      if (!tab[i]) { entries.push({ y: lines[i].y, kind: "line", text: lines[i].text }); i++; continue; }
      // 표 줄 사이에 낀 일반 줄은 3줄까지 허용(각주 번호처럼 4자 이하 짧은 줄은 세지 않음)
      let j = i, last = i, count = 0, gapLines = 0;
      while (j < lines.length) {
        if (tab[j]) { last = j; count++; gapLines = 0; }
        else if (lines[j].text.length > 4 && ++gapLines > 3) break;
        j++;
      }
      const end = last + 1;
      if (count >= 3 && valueCount(lines.slice(i, end).map(l => l.text)) >= 4) {
        check.borderless.push({ page: p });
        entries.push({ y: lines[i].y, kind: "table", text: `[표 확인 필요 — 쪽 ${p}: 테두리 없는 표로 보여 칸을 글자 간격으로 추정했다(' | '). 여러 줄 칸·빈 칸이 있으면 값이 옆 칸으로 밀릴 수 있으니 이 표의 수치는 원본 표로 확인한 뒤 쓸 것]\n` + lines.slice(i, end).map(l => l.text).join("\n") + "\n[표 끝]" });
        i = end;
      } else { entries.push({ y: lines[i].y, kind: "line", text: lines[i].text }); i++; }
    }
    return entries;
    };
    let cols = null;
    try { cols = detectColumns(flow, page.getViewport({ scale: 1 }).width); } catch (e) { cols = null; }
    if (!cols) { pages.push(flowEntries(flow).concat(blocks).sort((a, b) => b.y - a.y)); continue; }
    // 두 단: 단을 가로지르는 줄(제목·초록·넓은 표)을 경계로 구간을 나누고, 구간마다 왼쪽 단 → 오른쪽 단 순서로 낸다
    check.columns = (check.columns || 0) + 1;
    const gx = cols.gx, crosses = it => it.x < gx - 0.5 && it.x + it.w > gx + 0.5;
    const fullLines = pdfLines(flow.filter(it => it.s.trim() && crosses(it))).map(l => l.y);
    blocks.forEach(bk => { if (bk.x1 != null && bk.x1 < gx - 0.5 && bk.x2 > gx + 0.5) fullLines.push(bk.y); });
    const breaks = Array.from(new Set(fullLines)).sort((p, q) => q - p);
    const tol = 2;
    const segOf = y => { let k = 0; for (const yb of breaks) if (yb > y + tol) k++; return k; };
    const isBreak = y => breaks.some(yb => Math.abs(yb - y) <= tol);
    const groups = new Map(); // key "seg:col" → items
    const full = [];
    for (const it of flow) {
      if (crosses(it) || (isBreak(it.y) && !it.s.trim())) { full.push(it); continue; }
      if (isBreak(it.y)) { full.push(it); continue; }
      const col = it.x + it.w / 2 < gx ? 0 : 1, key = segOf(it.y) * 2 + ":" + col;
      if (!groups.has(key)) groups.set(key, []); groups.get(key).push(it);
    }
    const keyed = [];
    flowEntries(full).forEach(e => keyed.push({ e, k1: segOf(e.y) * 2 + 1, k2: 0 }));
    groups.forEach((its, key) => { const [s, c] = key.split(":").map(Number); flowEntries(its).forEach(e => keyed.push({ e, k1: s, k2: c })); });
    blocks.forEach(bk => {
      const spans = bk.x1 != null && bk.x1 < gx - 0.5 && bk.x2 > gx + 0.5;
      const col = bk.x1 == null ? 0 : ((bk.x1 + bk.x2) / 2 < gx ? 0 : 1);
      keyed.push({ e: bk, k1: spans ? segOf(bk.y) * 2 + 1 : segOf(bk.y) * 2, k2: spans ? 0 : col });
    });
    keyed.sort((p, q) => p.k1 - q.k1 || p.k2 - q.k2 || q.e.y - p.e.y);
    pages.push(keyed.map(o => o.e));
  }
  // 여러 쪽에 되풀이되는 줄(머리말·꼬리말·쪽 번호)은 뺀다 — 숫자를 지운 모양이 쪽의 절반 이상에 나오면
  // (2026-12-26: 쪽의 위아래 끝에 있는 줄만 뺀다 — 전에는 숫자만 있는 줄을 어디에 있든 쪽 번호로 보고 말없이 버려, 본문의 숫자·수식의 분자가 사라졌다)
  const norm = s => s.replace(/\d+/g, "#").replace(/\s+/g, "");
  const EDGE = 4, edgeRows = pages.map(es => { // 쪽마다 줄(같은 높이의 글)을 위에서 아래로
    const L = es.filter(e => e.kind === "line").sort((a, b) => b.y - a.y), rows = []; for (const e of L) { const r = rows[rows.length - 1]; if (r && r.y - e.y <= 3) r.e.push(e); else rows.push({ y: e.y, e: [e] }); } return rows;
  });
  const drop = new Set();
  if (pages.length >= 3) {
    const cnt = new Map();
    edgeRows.forEach(rows => new Set(rows.filter((r, k) => Math.min(k, rows.length - 1 - k) < EDGE).flatMap(r => r.e.map(e => norm(e.text)))).forEach(k => cnt.set(k, (cnt.get(k) || 0) + 1)));
    cnt.forEach((n, k) => { if (n >= Math.max(3, Math.ceil(pages.length / 2)) && k.length <= 120 && k !== "#") drop.add(k); });
  }
  // 쪽 번호: '- 3 -'·'3 / 10' 꼴이거나 이웃 쪽의 끝에 있는 숫자와 차례가 맞는 것만
  const bare = /^\d{1,4}$/, dashed = /^[-–—]\s*\d{1,4}\s*[-–—]$|^\d{1,4}\s*\/\s*\d{1,4}$/;
  const edgeNums = edgeRows.map(rows => rows.filter((r, k) => Math.min(k, rows.length - 1 - k) < 2).flatMap(r => r.e.map(e => e.text.trim()).filter(t => bare.test(t)).map(Number)));
  const isPageNo = (e, i, k) => {
    const t = e.text.trim(); if (dashed.test(t)) return true; if (!bare.test(t)) return false;
    const n = +t; if (pages.length === 1) return n === 1 && k === 0;
    return [1, 2].some(d => (edgeNums[i - d] || []).includes(n - d) || (edgeNums[i + d] || []).includes(n + d));
  };
  // 끝에서부터 벗겨 간다 — 본문 줄을 만나면 멈춘다(쪽마다 똑같이 적힌 본문의 소제목·항목 이름을 머리말로 보지 않게)
  const gone = new Set(), dropped = new Set();
  edgeRows.forEach((rows, i) => { for (const seq of [rows, rows.slice().reverse()]) for (let k = 0; k < Math.min(EDGE, rows.length); k++) { const es = seq[k].e, hit = es.map(e => drop.has(norm(e.text)) || isPageNo(e, i, k)); if (!hit.every(Boolean)) break; es.forEach(e => { gone.add(e); if (drop.has(norm(e.text))) dropped.add(norm(e.text)); }); } });
  const parts = pages.map((es, i) => {
    const kept = es.filter(e => !gone.has(e)).map(e => e.text);
    return kept.length ? `[쪽 ${i + 1}]\n` + kept.join("\n") : "";
  });
  // 글자 코드가 깨진 쪽(2026-12-18): 글꼴에 글자 대응표(ToUnicode)가 없으면 한글이 제어 문자·사용자 영역 글자로 나온다 — 그대로 내면 숫자만 읽히고 낱말은 깨진 채 답이 된다.
  // 쪽 글자 중 깨진 글자가 25% 이상이면 그 쪽은 글자 없는 쪽처럼 다루고(쪽 그림·글자 인식으로), 모든 쪽이 그러면 글자 인식으로 넘긴다.
  const garbled = [];
  parts.forEach((t, i) => {
    const body = t.replace(/^\[쪽 \d+\]\n?/, "").replace(/[\s|]/g, "");
    if (body.length < 8) return;
    const bad = (body.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/g) || []).length;
    if (bad / body.length >= 0.25) { garbled.push(i + 1); parts[i] = `[쪽 ${i + 1}]\n[글자 코드가 깨진 쪽 — 글꼴에 글자 대응표가 없어 글자를 바르게 꺼내지 못함(숫자만 맞을 수 있음). 이 쪽의 내용은 쪽 그림(pdf_pages=[${i + 1}])으로 읽을 것]`; }
  });
  if (garbled.length && garbled.length >= parts.filter(t => t.replace(/^\[쪽 \d+\]\n?/, "").trim()).length) throw new Error(`글자 코드가 깨진 PDF(글꼴에 글자 대응표가 없음 — 글자 인식으로 읽음; 스캔 이미지로 보임, 전체 ${doc.numPages}쪽)`);
  const text0 = tidy(parts.filter(Boolean).join("\n\n"));
  const letters = text0.replace(/\[쪽 \d+\]/g, "").replace(/[\s|]/g, "").length;
  if (letters < 20 * Math.max(1, Math.min(nPages, 5)) && letters < 200) throw new Error(`글자가 없는 PDF(스캔 이미지로 보임, 전체 ${doc.numPages}쪽)`);
  // 글이 있는 PDF에 섞인 글자 없는 쪽(스캔한 별지·서명 쪽·그림만 있는 쪽): 예전에는 그 쪽을 말없이 빼서 읽는 쪽이 빠진 줄 몰랐다
  // (2026-12-12 실측: 5쪽 계약서의 4·5쪽 별지가 스캔 그림 — 글 결과에는 1~3쪽만 나오고 안내가 없었음). 쪽 자리에 표시를 남기고 쪽 번호를 돌려준다.
  const noText = [];
  parts.forEach((t, i) => {
    const n = t.replace(/^\[쪽 \d+\]/, "").replace(/[\s|]/g, "").length;
    if (n < 12 && imgPages.has(i + 1)) { noText.push(i + 1); parts[i] = `[쪽 ${i + 1}]\n[글자 없는 쪽 — 스캔 그림으로 보인다. 이 쪽의 내용은 이 글에 없으니 쪽 그림(pdf_pages=[${i + 1}])으로 읽을 것]` + (n ? "\n" + t.replace(/^\[쪽 \d+\]\n?/, "") : ""); }
  });
  // 그림·차트가 있어 보이는 쪽 — 여러 쪽에 같은 크기·자리로 나오는 그림(로고·배경)은 뺀다
  const sig = b => `${Math.round(b.w)}x${Math.round(b.h)}@${Math.round(b.x)},${Math.round(b.y)}`;
  const sigCount = new Map();
  figInfo.forEach(f => { if (f) new Set(f.big.map(sig)).forEach(k => sigCount.set(k, (sigCount.get(k) || 0) + 1)); });
  const repeatMin = Math.max(3, Math.ceil(nPages / 2));
  const figPages = [];
  parts.forEach((t, i) => {
    const p = i + 1, f = figInfo[p];
    if (!f || noText.includes(p) || !t) return;
    const big = f.big.filter(b => (sigCount.get(sig(b)) || 0) < repeatMin);
    const caption = /(^|\n)\s*(?:[<〈［\[]?\s*(?:그림|도표|차트|그래프|사진)\s*[\d\-.]+|(?:Figure|Fig\.|Chart|Exhibit)\s*\d+)/i.test(t);
    const vec = f.vec >= 25 && !f.tables; // 표 없는 쪽에 도형 25개 이상(차트·도식) — 실측: 꺾은선 차트 쪽 57, 글만 있는 쪽 3
    if (big.length || vec || (caption && (f.big.length || f.vec >= 20))) figPages.push(p);
  });
  if (figPages.length) figPages.forEach(p => { parts[p - 1] = parts[p - 1].replace(/^\[쪽 (\d+)\]/, `[쪽 $1]\n[이 쪽에 그림·차트가 있어 보인다 — 그림 속 내용은 이 글에 없으니 답의 근거면 쪽 그림(pdf_pages=[$1])으로 볼 것]`); });
  const mathPages = [...new Set(mathFail)].filter(p => parts[p - 1] && !garbled.includes(p) && !noText.includes(p));
  mathPages.forEach(p => { parts[p - 1] = parts[p - 1].replace(/^\[쪽 (\d+)\]/, `[쪽 $1]\n[이 쪽의 수식 일부는 모양을 되살리지 못해 분수·첨자가 여러 줄로 흩어져 있다 — 그 수식은 이 글로 옮기지 말고 쪽 그림(pdf_pages=[$1])으로 볼 것]`); });
  let extraOn = false;
  extras.forEach((ex, p) => { if (ex && p >= 1 && p <= parts.length) { parts[p - 1] = (parts[p - 1] || `[쪽 ${p}]`) + "\n" + ex; extraOn = true; } });
  let text = noText.length || figPages.length || mathPages.length || extraOn ? tidy(parts.filter(Boolean).join("\n\n")) : text0;
  // 문서 정보·레이어 목록·첨부 파일(2026-12-15)
  const head = [];
  try {
    const md = await doc.getMetadata(); const inf = (md && md.info) || {};
    const pl = [["Title", "제목"], ["Author", "작성자"], ["Subject", "주제"], ["Keywords", "키워드"], ["CreationDate", "만든 날짜"], ["ModDate", "수정한 날짜"]]
      .map(([k, lab]) => { let v = inf[k]; if (!v || typeof v !== "string" || /^(unspecified|untitled|anonymous)$/i.test(v.trim())) return null; if (/Date$/.test(k)) v = pdfextra.fmtDate(v); return v.trim() ? `- ${lab}: ${v.trim()}` : null; }).filter(Boolean);
    if (pl.length) head.push(`[문서 정보 — 파일 정보(본문 아님)]\n${pl.join("\n")}`);
  } catch (e) { /* 문서 정보 없음 */ }
  if (ocGroups.length) head.push(`[레이어 — ${ocGroups.length}개]\n${ocGroups.map(g => `- '${g.name}': ${g.visible ? "켜짐(보임)" : "기본 꺼짐(화면·인쇄에 안 보임)"}`).join("\n")}`);
  const att = [];
  try {
    const map = await doc.getAttachments();
    const list = map ? (map instanceof Map ? [...map.entries()] : Object.entries(map)) : [];
    for (const [key, a] of list) {
      let content = a && a.content; if (!content) { try { content = await doc.getAttachmentContent(key); } catch (e) { content = null; } }
      att.push({ filename: (a && a.filename) || key, description: a && a.description, content });
    }
  } catch (e) { /* 첨부 없음 */ }
  annFiles.forEach(f => att.push(f));
  if (eqStat.mml && eqStat.mml === eqStat.mmlTotal && doc.numPages <= nPages) for (let i = att.length - 1; i >= 0; i--) if (/^equation-?\d+\.(xml|mml)$/i.test(att[i].filename || "") && att[i].content && /<(?:\w+:)?math\b/.test(Buffer.from(att[i].content).toString("utf8", 0, 400))) att.splice(i, 1);
  if (att.length) {
    const blocks = [];
    for (let i = 0; i < att.length; i++) {
      const a = att[i], size = a.content ? a.content.length : 0;
      let body = null; if (a.content && size <= 20 * 1024 * 1024) { try { body = await pdfextra.attachmentText(a.content, fileToText); } catch (e) { body = null; } }
      const t = body && body.text ? (body.text.length > 8000 ? body.text.slice(0, 8000) + `\n…(앞 8,000자만 — 전체 ${body.text.length.toLocaleString()}자)` : body.text) : null;
      blocks.push(`[첨부 파일 ${i + 1} — ${a.filename}${a.description ? ` (설명: ${a.description})` : ""}${a.page ? `, 쪽 ${a.page}의 첨부 주석` : ""}, ${size.toLocaleString()}바이트${t ? "의 내용" : " — 내용을 글로 읽지 못함"}]${t ? `\n${t.trim()}\n[첨부 파일 ${i + 1} 끝]` : ""}`);
    }
    text += `\n\n[PDF에 첨부된 파일 — ${att.length}개(본문 아님)]\n` + blocks.join("\n\n");
  }
  if (head.length) text = head.join("\n\n") + "\n\n" + text;
  const notes = [];
  if (ann.notes) notes.push(`★ 주석 ${ann.notes}개(메모·형광펜·취소선·덧쓴 글 등)는 쪽 끝 [주석]에 작성자·날짜와 함께 있습니다 — 본문이 아니라 검토 의견·표시입니다. 취소선의 '지운 글'은 지운 값, 덧쓴 글상자는 고친 값으로 보는 것이 보통입니다. '표시된 글'·'지운 글'은 표시 영역의 글자 자리로 추정한 것이라 앞뒤 한 글자가 다를 수 있습니다.`);
  if (ann.forms) notes.push(`양식 칸 ${ann.forms}개의 입력·선택 값은 쪽 끝 [양식 칸]에 있습니다('(빈칸 — 입력된 값 없음)'은 비어 있는 칸).`);
  if (ann.links) notes.push(`링크 ${ann.links}개의 연결 주소는 쪽 끝 [링크]에 있습니다.`);
  if (ann.hidden) notes.push(`★ 기본 꺼진 레이어의 글은 본문에서 빼서 쪽 끝 [숨김 레이어 …]에 따로 두었습니다 — 화면·인쇄에 보이지 않는 글이라 본문 값으로 쓰지 마세요.`);
  if (ann.ocMismatch) notes.push(`${ann.ocMismatch}쪽은 레이어 표시를 글과 맞추지 못해, 꺼진 레이어의 글이 본문에 섞였을 수 있습니다(맨 앞 [레이어] 목록 참고 — 쪽 그림으로 보이는지 확인).`);
  if (att.length) notes.push(`★ PDF에 첨부된 파일 ${att.length}개는 글 끝 [PDF에 첨부된 파일]에 이름과 내용이 있습니다.`);
  if (figPages.length) notes.push(`★ 그림·차트가 있어 보이는 쪽 — ${figPages.slice(0, 30).join("·")}쪽${figPages.length > 30 ? ` 외 ${figPages.length - 30}쪽` : ""}(본문 쪽 머리에 표시). 그림·차트·도식 속 내용(수치·연결 관계)은 이 글에 없거나 흩어져 있으니, 답의 근거가 되면 fetch_page(url, pdf_pages=[쪽])로 쪽 그림을 받아 눈으로 읽으세요(한 번에 3쪽, 인자가 보이지 않으면 주소 끝에 #page=쪽번호).`);
  if (noText.length) notes.push(`${noText.join("·")}쪽은 글자가 없는 쪽(스캔 그림으로 보임)이라 내용이 이 글에 없음 — 쪽 그림(pdf_pages)으로 읽을 것`);
  if (doc.numPages > nPages) notes.push(`전체 ${doc.numPages}쪽 중 앞 ${nPages}쪽만 읽음`);
  if (dropped.size) notes.push(`여러 쪽에 되풀이되는 머리말·꼬리말 ${dropped.size}줄은 뺌`);
  if (eqStat.rich) notes.push(`수식 ${eqStat.rich}개는 한컴 수식 글꼴의 번호를 풀어 [수식: …] 한 줄 글로 바꿨습니다(글자 인식이 아님 — a/b는 분수, _는 아래 첨자, ^는 위 첨자, ∏_{아래}^{위})${eqStat.unknown ? `. ★ 모르는 기호 ${eqStat.unknown}개는 □(번호)로 남겼으니 쪽 그림(pdf_pages)으로 확인` : ""}`);
  if (eqStat.mml) notes.push(`수식 ${eqStat.mml}개는 PDF에 들어 있는 수식 원본으로 본문 제자리에 [수식: …]로 넣었습니다(a/b는 분수, _는 아래 첨자, ^는 위 첨자, √()는 근호).`);
  if (eqStat.pos) notes.push(`수식 ${eqStat.pos}개는 글자 위치와 크기로 분수·첨자·근호·∑ 범위를 되살려 [수식: …]로 넣었습니다(원본 수식이 없는 PDF). 결론의 근거가 되는 식은 쪽 그림(pdf_pages)과 한 번 대조하세요.`);
  if (mathPages.length) notes.push(`★ 수식 모양을 되살리지 못한 식이 있는 쪽 — ${mathPages.slice(0, 30).join("·")}쪽${mathPages.length > 30 ? ` 외 ${mathPages.length - 30}쪽` : ""}. 분수·첨자가 여러 줄로 흩어져 있으니 그 식은 쪽 그림(pdf_pages)으로 읽으세요.`);
  if (check.ok) notes.push(`표 ${check.ok}개는 테두리선으로 칸을 복원해 마크다운 표로 냄`);
  if (check.columns) notes.push(`두 단으로 조판된 ${check.columns}쪽은 왼쪽 단 → 오른쪽 단 순서로 읽음`);
  if (garbled.length) notes.push(`★ ${garbled.join("·")}쪽은 글자 코드가 깨진 쪽(글꼴에 글자 대응표가 없음)이라 글로 꺼내지 않음 — 쪽 그림(pdf_pages)으로 읽을 것. 깨진 쪽의 숫자만 맞춰 답하지 말 것`);
  return { kind: "pdf", text, notes, tableCheck: check, noTextPages: noText.concat(garbled.filter(n => !noText.includes(n))), figurePages: figPages.length ? figPages : undefined };
}

// ---------------- XML 공통(오피스) ----------------
// 열 문자 → 번호(A=0)
function colIndex(ref) { const m = String(ref || "").match(/^([A-Z]+)/i); if (!m) return -1; let n = 0; for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }
function cellRef(ref) { const m = String(ref || "").match(/^([A-Z]+)(\d+)$/i); return m ? { c: colIndex(m[1]), r: Number(m[2]) - 1 } : null; }

// ---------------- 문서 안 차트(워드·파워포인트·엑셀 차트 파일 c:chartSpace) ----------------
// 차트를 만들 때 파일에 저장된 값(c:numCache·c:strCache)을 읽어 '항목 | 계열…' 표로 만든다(2026-12-13).
// 값 저장이 없는 차트(일부 생성 도구)는 엑셀이면 c:f가 가리키는 칸에서 값을 읽는다(resolve).
const CHART_KIND = { barChart: "막대", bar3DChart: "막대", lineChart: "꺾은선", line3DChart: "꺾은선", pieChart: "원", pie3DChart: "원", ofPieChart: "원", doughnutChart: "도넛", areaChart: "영역", area3DChart: "영역", scatterChart: "분산형", bubbleChart: "거품형", radarChart: "방사형", stockChart: "주식형", surfaceChart: "표면형", surface3DChart: "표면형" };
const CHART_MAX_ROWS = 300, CHART_MAX_SERIES = 30;
function chartRunText(x) { return [...String(x || "").matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(m => xmlUnescape(m[1])).join("").replace(/\s+/g, " ").trim(); }
function chartFmt(v, fmt) {
  const n = Number(v);
  if (v === "" || v == null || !Number.isFinite(n)) return String(v ?? "");
  const dec = pctDecimals(0, fmt || "");
  if (dec != null) return formatPct(n, dec);
  const bare = String(fmt || "").replace(/"[^"]*"|\[[^\]]*\]/g, "");
  if (/[yd]/i.test(bare) || /^m+$/i.test(bare.trim())) return serialToDate(n, /[hs]/i.test(bare));
  return plainNumber(n);
}
// 계열의 한 부분(c:tx·c:cat·c:val …) → { pts: Map(idx → 글), fmt }
function chartPts(block, resolve) {
  const out = { pts: new Map(), fmt: "" };
  if (!block) return out;
  const ml = block.match(/<c:multiLvlStr(?:Cache|Lit)\b[^>]*>([\s\S]*?)<\/c:multiLvlStr(?:Cache|Lit)>/);
  if (ml) {
    // 여러 단계 항목: 첫 lvl이 가장 안쪽. 바깥 단계는 묶음 첫 칸에만 있으므로 앞 값을 이어 쓴다
    const lvls = [...ml[1].matchAll(/<c:lvl>([\s\S]*?)<\/c:lvl>/g)].map(l => { const mp = new Map(); for (const m of l[1].matchAll(/<c:pt\b[^>]*\bidx="(\d+)"[^>]*>\s*<c:v>([\s\S]*?)<\/c:v>/g)) mp.set(Number(m[1]), xmlUnescape(m[2])); return mp; });
    const n = Number((ml[1].match(/<c:ptCount\b[^>]*\bval="(\d+)"/) || [])[1]) || Math.max(0, ...lvls.map(mp => Math.max(-1, ...mp.keys()) + 1));
    const carry = lvls.map(() => "");
    for (let i = 0; i < n; i++) {
      const parts = [];
      for (let L = lvls.length - 1; L >= 0; L--) { if (lvls[L].has(i)) carry[L] = lvls[L].get(i); if (carry[L]) parts.push(carry[L]); }
      out.pts.set(i, parts.join(" · "));
    }
    return out;
  }
  const cache = block.match(/<c:(?:num|str)(?:Cache|Lit)\b[^>]*>([\s\S]*?)<\/c:(?:num|str)(?:Cache|Lit)>/);
  if (cache) {
    out.fmt = xmlUnescape((cache[1].match(/<c:formatCode>([\s\S]*?)<\/c:formatCode>/) || [])[1] || "");
    for (const m of cache[1].matchAll(/<c:pt\b([^>]*)>\s*<c:v>([\s\S]*?)<\/c:v>/g)) {
      const idx = Number(attr(m[1], "idx")); if (!Number.isFinite(idx)) continue;
      out.pts.set(idx, chartFmt(xmlUnescape(m[2]), attr(m[1], "formatCode") || out.fmt));
    }
  }
  if (!out.pts.size) {
    const v = block.match(/^\s*<c:v>([\s\S]*?)<\/c:v>/); if (v) out.pts.set(0, xmlUnescape(v[1]));
  }
  if (!out.pts.size && resolve) {
    const f = (block.match(/<c:f>([\s\S]*?)<\/c:f>/) || [])[1];
    const vals = f ? resolve(xmlUnescape(f)) : null;
    if (vals) vals.forEach((v, i) => { if (v !== "" && v != null) out.pts.set(i, String(v)); });
  }
  return out;
}
function chartPart(ser, name) { const m = ser.match(new RegExp(`<c:${name}>([\\s\\S]*?)<\\/c:${name}>`)); return m ? m[1] : null; }
// 차트 이름공간 접두어를 c:로 맞춘다 — 기본 이름공간(접두어 없음, openpyxl 등)이나 다른 접두어로 쓴 파일도 같은 규칙으로 읽는다
function normChartNs(xml) {
  const NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
  const pre = (xml.match(new RegExp(`xmlns:(\\w+)="${NS.replace(/[./]/g, "\\$&")}"`)) || [])[1];
  if (pre && pre !== "c") return xml.replace(new RegExp(`<(/?)${pre}:`, "g"), "<$1c:");
  if (!pre && xml.includes(`xmlns="${NS}"`)) return xml.replace(/<(\/?)([A-Za-z][\w.-]*)(?=[\s>\/])/g, (all, sl, nm) => nm.includes(":") ? all : `<${sl}c:${nm}`);
  return xml;
}
function parseChart(xml, resolve) {
  if (!xml) return null;
  xml = normChartNs(xml);
  const chart = (xml.match(/<c:chart>([\s\S]*)<\/c:chart>/) || [])[1] || xml;
  const plot = (chart.match(/<c:plotArea>([\s\S]*?)<\/c:plotArea>/) || [])[1] || "";
  const before = chart.split("<c:plotArea>")[0];
  const title = chartRunText((before.match(/<c:title>([\s\S]*?)<\/c:title>/) || [])[1]);
  const kinds = [], series = [];
  for (const g of plot.matchAll(/<c:(\w+Chart)>([\s\S]*?)<\/c:\1>/g)) {
    let kind = CHART_KIND[g[1]] || g[1];
    if (kind === "막대") kind = /<c:barDir val="bar"\/>/.test(g[2]) ? "가로 막대" : "세로 막대";
    if (/<c:grouping val="(?:stacked|percentStacked)"\/>/.test(g[2])) kind = (/percentStacked/.test(g[2]) ? "100% 누적 " : "누적 ") + kind;
    kinds.push(kind);
    for (const sm of g[2].matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)) {
      const ser = sm[1];
      const nm = chartPts(chartPart(ser, "tx"), resolve).pts.get(0) || `계열 ${series.length + 1}`;
      const cat = chartPts(chartPart(ser, "cat") || chartPart(ser, "xVal"), resolve);
      const val = chartPts(chartPart(ser, "val") || chartPart(ser, "yVal"), resolve);
      const size = chartPart(ser, "bubbleSize") ? chartPts(chartPart(ser, "bubbleSize"), resolve) : null;
      series.push({ name: nm, kind, cat: cat.pts, val: val.pts, size: size && size.pts, xy: !!chartPart(ser, "xVal") });
    }
  }
  const uniq = [...new Set(kinds)];
  const axisTitles = [...plot.matchAll(/<c:(valAx|catAx|dateAx|serAx)>([\s\S]*?)<\/c:\1>/g)].map(a => ({ ax: a[1], t: chartRunText((a[2].match(/<c:title>([\s\S]*?)<\/c:title>/) || [])[1]) })).filter(a => a.t);
  let head = `${uniq.join("+") || "차트"}${title ? `: ${title}` : ""}`;
  if (axisTitles.length) head += ` (축 제목: ${axisTitles.map(a => a.t).join(" / ")})`;
  const withVals = series.filter(x => x.val.size);
  if (!withVals.length) return { head, table: null };
  const shown = withVals.slice(0, CHART_MAX_SERIES);
  const n = Math.max(...shown.map(x => Math.max(...x.val.keys(), ...(x.cat.size ? x.cat.keys() : [-1])) + 1));
  const rows = Math.min(n, CHART_MAX_ROWS);
  const xy = shown.every(x => x.xy);
  const cells = [];
  const headCells = [xy ? "X" : "항목"].concat(shown.map(x => uniq.length > 1 ? `${x.name}(${x.kind})` : x.name));
  if (shown.some(x => x.size)) shown.forEach(x => { if (x.size) headCells.push(`${x.name} 크기`); });
  headCells.forEach((t, c) => cells.push({ row: 0, col: c, rowSpan: 1, colSpan: 1, text: t }));
  const catSrc = shown.find(x => x.cat.size);
  for (let i = 0; i < rows; i++) {
    const r = i + 1;
    cells.push({ row: r, col: 0, rowSpan: 1, colSpan: 1, text: catSrc ? (catSrc.cat.get(i) ?? "") : String(i + 1) });
    shown.forEach((x, k) => cells.push({ row: r, col: k + 1, rowSpan: 1, colSpan: 1, text: x.val.get(i) ?? "" }));
    let c = shown.length + 1; shown.forEach(x => { if (x.size) cells.push({ row: r, col: c++, rowSpan: 1, colSpan: 1, text: x.size.get(i) ?? "" }); });
  }
  let table = renderTable(cells, rows + 1, headCells.length, false);
  const cut = [];
  if (n > rows) cut.push(`항목 앞 ${rows}개만(전체 ${n}개)`);
  if (withVals.length > shown.length) cut.push(`계열 앞 ${shown.length}개만(전체 ${withVals.length}개)`);
  if (series.length > withVals.length) cut.push(`값이 저장되지 않은 계열 ${series.length - withVals.length}개 제외`);
  if (cut.length) table += `\n(${cut.join(", ")})`;
  return { head, table };
}
// 관계(rels) 중 차트 파일을 읽어 rId → parseChart 결과
async function chartMap(zip, rels, resolve) {
  const out = {};
  for (const [rid, target] of Object.entries(rels || {})) {
    if (!/\/charts\/chart[^/]*\.xml$/i.test(target)) continue;
    const f = zip.file(target); if (!f) continue;
    try { out[rid] = parseChart(await f.async("string"), resolve); } catch (e) { out[rid] = null; }
  }
  return out;
}

// 관계(rels) 중 SmartArt 자료 파일을 읽어 rId → 계층 목록 글
async function smartMap(zip, rels) {
  const out = {};
  for (const [rid, target] of Object.entries(rels || {})) {
    if (!/\/diagrams\/data[^/]*\.xml$/i.test(target)) continue;
    const f = zip.file(target); if (!f) continue;
    try { out[rid] = docimg.smartArtText(await f.async("string")); } catch (e) { out[rid] = ""; }
  }
  return out;
}

// ---------------- DOCX ----------------
// 문단·표(병합)에 더해 2026-12-14부터: 자동 번호, 변경 추적([삭제됨]/[추가됨]), 메모·각주·미주 표시, 하이퍼링크 주소,
// 취소선(~~ ~~)·위/아래 첨자·숨김 글자, 체크박스([x]/[ ]), 기호 글꼴, 수식([수식: …]), 단 나눔, 구역 바뀜, 도형 연결선.
// ctx(선택): { ext: 바깥 링크 rId→주소, num: 번호 목록, sections, header: true(머리글·바닥글 파싱), stats }
const SUPS = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ" };
const SUBS = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎" };
function scriptText(t, map, mark) { return [...t].every(c => map[c]) ? [...t].map(c => map[c]).join("") : `${mark}(${t})`; }
function docxBody(xml, pic, ctx) {
  ctx = ctx || {};
  const st0 = ctx.stats || {};
  const stats = Object.assign(st0, { track: st0.track || 0, hidden: st0.hidden || 0, strike: st0.strike || 0, check: st0.check || 0, math: st0.math || 0, links: st0.links || 0, comments: st0.comments || [], fn: st0.fn || [], en: st0.en || [], wm: st0.wm || [] });
  const tok = /<(\/?)([\w]+:[\w]+|[\w]+)((?:\s[^>]*?)?)(\/?)>|([^<]+)/g;
  const stack = [{ kind: "root", text: "" }];
  const buf = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "cell" || stack[i].kind === "root") return stack[i]; return stack[0]; };
  const tblTop = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "tbl") return stack[i]; return null; };
  const runs = [], sinks = [], flds = [], sdts = [], groups = [], active = new Map();
  const sink = () => sinks.length ? sinks[sinks.length - 1] : buf();
  const out = () => runs.length ? runs[runs.length - 1] : sink();
  const emit = (s) => { out().text += s; };
  let inT = 0, inInstr = 0, fb = 0, pPr = 0, rPr = 0, numPr = null, pStyle = null, secIdx = 0, pendSec = false, m;
  let alt = null; // 그림 대체 텍스트(wp:docPr descr·title, v:shape alt) — 바로 뒤 그림 표시에 붙인다
  const altMark = () => { const a = alt; alt = null; if (!a) return ""; stats.alt = (stats.alt || 0) + 1; return ` [대체 텍스트: ${a}] `; };
  const secs = ctx.sections || null;
  if (secs && secs.some(x => x.land !== secs[0].land || x.cols !== secs[0].cols) && !ctx.header) stack[0].text += `[구역 1 — ${dxp.secLabel(secs[0])}]\n`;
  const suppress = () => flds.some(f => f.phase === "result" && f.hide);
  while ((m = tok.exec(xml))) {
    if (m[5] !== undefined) {
      if (inInstr && flds.length) { flds[flds.length - 1].instr += xmlUnescape(m[5]); continue; }
      if (inT && !fb && !suppress()) { const t = xmlUnescape(m[5]); emit(t); for (const k of active.keys()) active.set(k, active.get(k) + t); }
      continue;
    }
    const close = m[1] === "/", name = m[2], attrs = m[3] || "", self = m[4] === "/";
    // 호환용 대체 내용(mc:Fallback)은 같은 그림·글을 한 번 더 담고 있어 건너뛴다
    if (name === "mc:Fallback") { if (!self) fb += close ? -1 : 1; continue; }
    if (fb) continue;
    // 수식(OMML) — 통째로 한 줄 글로 바꾸고 건너뛴다
    if (name === "m:oMath" && !close && !self) {
      const end = xml.indexOf("</m:oMath>", tok.lastIndex);
      if (end > 0) { const f = dxp.ommlText(xml.slice(tok.lastIndex, end)); stats.math++; emit(` [수식: ${f}] `); tok.lastIndex = end + 10; continue; }
    }
    // 그림 자리: a:blip(r:embed)·v:imagedata(r:id) → [이미지 N], 차트 → [차트 N] (2026-12-13)
    if (!close && (name === "wp:docPr" || name === "pic:cNvPr")) { const d = (attr(attrs, "descr") || attr(attrs, "title") || "").trim(); if (d) alt = xmlUnescape(d); continue; }
    if (!close && name === "v:shape") { const d = (attr(attrs, "alt") || "").trim(); if (d) alt = xmlUnescape(d); }
    if ((name === "wp:inline" || name === "wp:anchor") && close) { alt = null; continue; }
    if (pic && !close && name === "a:blip") {
      const rid = attr(attrs, "r:embed"), lk = attr(attrs, "r:link");
      if (rid) emit(pic.img(rid) + altMark());
      else if (lk) { stats.linkedPic = (stats.linkedPic || 0) + 1; const u = ctx.ext && ctx.ext[lk]; emit(` [연결된 그림 — 문서 밖 파일에 연결만 되어 있고 문서 안에 저장되지 않음${u ? `(연결 주소: ${xmlUnescape(u)})` : ""} — 그림 내용은 이 문서로 확인할 수 없음]${altMark()}`); }
      continue;
    }
    if (pic && !close && name === "v:imagedata") { const rid = attr(attrs, "r:id"); if (rid) emit(pic.img(rid) + altMark()); continue; }
    if (pic && !close && name === "c:chart") { emit(pic.chart(attr(attrs, "r:id")) + altMark()); continue; }
    if (pic && pic.smart && !close && name === "dgm:relIds") { emit(pic.smart(attr(attrs, "r:dm"))); continue; }
    // 삽입한 개체(OLE) — 내장 통합문서는 그 값을 표로
    if (pic && pic.ole && !close && name === "o:OLEObject") { emit(pic.ole(attr(attrs, "r:id"), attr(attrs, "ProgID"), attr(attrs, "Type"))); continue; }
    // 글맵시(워터마크 포함)
    if (!close && name === "v:textpath") { const s = attr(attrs, "string"); if (s) { if (ctx.header) { stats.wm.push(s); emit(` [워터마크: ${s}] `); } else emit(` [글맵시 글: ${s}] `); } continue; }
    // 도형 묶음 — 연결선(시작·끝 도형)과 그 옆 이름표
    if ((name === "wpg:wgp" || name === "wpc:wpc") && !self) {
      if (!close) { const end = xml.indexOf(`</${name}>`, tok.lastIndex); groups.push(end > 0 ? dxp.wordShapeLinks(xml.slice(tok.lastIndex, end)) : []); }
      else { const g = groups.pop() || []; if (g.length) { const b = buf(); b.text += `\n[도형 연결 — 연결선으로 이어진 도형(→는 화살표 방향, 괄호는 선 옆 이름표)]\n${g.map(l => `- ${l}`).join("\n")}\n`; } }
      continue;
    }
    if (name === "w:t" || name === "w:delText") { if (!self) inT += close ? -1 : 1; continue; }
    if (name === "w:instrText") { if (!self) inInstr += close ? -1 : 1; continue; }
    if (name === "w:tab" && !close && !pPr) { emit(" "); continue; }
    if ((name === "w:br" || name === "w:cr") && !close) { const ty = attr(attrs, "w:type"); emit(ty === "column" ? "\n[단 나눔]\n" : "\n"); continue; }
    if (name === "w:sym" && !close) { emit(dxp.symChar(attr(attrs, "w:char"))); continue; }
    // 문단 속성: 번호 목록, 구역 끝
    if (name === "w:pPr" && !self) {
      if (!close) { pPr++; numPr = null; pStyle = null; }
      else {
        pPr--;
        if (ctx.num) {
          // 직접 붙인 번호가 먼저, 없으면 문단 스타일(제목 1 등)에 걸린 번호 — numId 0은 번호 끔
          let id = numPr && numPr.id, lvl = numPr && numPr.lvl;
          const sn = ctx.styles ? dxp.styleNum(ctx.styles, pStyle || ctx.styles["#default"]) : { numId: null, ilvl: null };
          if (!id) id = sn.numId;
          if (id && id !== "0") {
            if (lvl == null) lvl = ctx.num.levelForStyle(id, pStyle) ?? sn.ilvl ?? 0;
            const pre = ctx.num.next(id, lvl); if (pre) buf().text += pre;
          }
        }
        numPr = null; pStyle = null;
      }
      continue;
    }
    if (pPr && name === "w:pStyle" && !close) { pStyle = attr(attrs, "w:val"); continue; }
    if (pPr && name === "w:numPr" && !close) { numPr = numPr || {}; continue; }
    if (pPr && numPr && name === "w:ilvl") { numPr.lvl = attr(attrs, "w:val"); continue; }
    if (pPr && numPr && name === "w:numId") { numPr.id = attr(attrs, "w:val"); continue; }
    if (pPr && name === "w:sectPr" && close) { pendSec = true; continue; }
    // 글자 단위(run)와 서식
    if (name === "w:r" && !self) {
      if (!close) runs.push({ text: "", strike: false, sup: false, sub: false, vanish: false });
      else {
        const r = runs.pop(); if (!r) continue;
        let t = r.text;
        if (t.trim() && !/[\[\]]/.test(t)) {
          if (r.sup) t = scriptText(t, SUPS, "^"); else if (r.sub) t = scriptText(t, SUBS, "_");
          if (r.strike) { t = `~~${t}~~`; stats.strike++; }
          if (r.vanish) { t = `[숨김 글: ${t}]`; stats.hidden++; }
        }
        sink().text += t;
      }
      continue;
    }
    if (name === "w:rPr" && !self) { rPr += close ? -1 : 1; continue; }
    if (rPr && !pPr && runs.length && !close) {
      const r = runs[runs.length - 1], v = attr(attrs, "w:val"), on = v === null || !/^(0|false|none)$/i.test(v);
      if (name === "w:strike" || name === "w:dstrike") { r.strike = r.strike || on; continue; }
      if (name === "w:vanish" || name === "w:specVanish") { r.vanish = on; continue; }
      if (name === "w:vertAlign") { r.sup = v === "superscript"; r.sub = v === "subscript"; continue; }
    }
    // 변경 추적(삽입·삭제·이동) — 문단 표시(rPr 안)는 건너뜀
    if (/^w:(ins|del|moveFrom|moveTo)$/.test(name) && !self && !rPr && !pPr) {
      if (!close) sinks.push({ kind: name, text: "", who: attr(attrs, "w:author"), when: require("./when").whenDay(attr(attrs, "w:date") || "") });
      else {
        const s = sinks.pop(); if (!s || s.kind !== name) continue;
        if (s.text.trim()) {
          stats.track++;
          const lab = { "w:ins": "추가됨", "w:del": "삭제됨", "w:moveFrom": "옮겨 감(원래 자리)", "w:moveTo": "옮겨 옴" }[name];
          const who = [s.who, s.when].filter(Boolean).join(", ");
          sink().text += `[${lab}${who ? `(${who})` : ""}: ${s.text}]`;
        }
      }
      continue;
    }
    // 하이퍼링크
    if (name === "w:hyperlink" && !self) {
      if (!close) { const rid = attr(attrs, "r:id"); sinks.push({ kind: "link", text: "", url: rid && ctx.ext ? ctx.ext[rid] : null }); }
      else {
        const s = sinks.pop(); if (!s || s.kind !== "link") continue;
        if (s.url && !/^#/.test(s.url)) { stats.links++; sink().text += s.text.trim() && s.text.trim() !== s.url.replace(/^mailto:/, "") ? `[${s.text}](${s.url})` : s.url; }
        else sink().text += s.text;
      }
      continue;
    }
    // 필드: HYPERLINK 주소, 쪽 번호, 양식 체크박스
    if (name === "w:fldChar" && !close) {
      const ty = attr(attrs, "w:fldCharType");
      if (ty === "begin") flds.push({ instr: "", phase: "instr", ff: null });
      else if (ty === "separate" && flds.length) { const f = flds[flds.length - 1]; f.phase = "result"; f.hide = /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(f.instr) || /^\s*(FORMCHECKBOX|FORMDROPDOWN)\b/i.test(f.instr); }
      else if (ty === "end" && flds.length) fieldEnd(flds.pop());
      continue;
    }
    if (name === "w:fldSimple") {
      if (!close) { const f = { instr: attr(attrs, "w:instr") || "", phase: "result", ff: null }; f.hide = /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(f.instr); if (self) fieldEnd(f); else flds.push(f); }
      else if (flds.length) fieldEnd(flds.pop());
      continue;
    }
    if (name === "w:ddList" && flds.length && !close) { const f = flds[flds.length - 1]; f.ff = f.ff || {}; f.ff.dd = { list: [], result: null, def: null }; continue; }
    if (flds.length && flds[flds.length - 1].ff && flds[flds.length - 1].ff.dd && !close && /^w:(result|listEntry|default)$/.test(name)) {
      const dd = flds[flds.length - 1].ff.dd, v = attr(attrs, "w:val");
      if (name === "w:listEntry") dd.list.push(xmlUnescape(v || "")); else if (name === "w:result") dd.result = Number(v); else dd.def = Number(v);
      continue;
    }
    if (name === "w:checkBox" && flds.length) { flds[flds.length - 1].ff = flds[flds.length - 1].ff || {}; continue; }
    if ((name === "w:checked" || name === "w:default") && flds.length && flds[flds.length - 1].ff) { const v = attr(attrs, "w:val"); const on = v === null || /^(1|true|on)$/i.test(v); const ff = flds[flds.length - 1].ff; if (name === "w:checked" || ff.on === undefined) ff.on = on; if (name === "w:checked") ff.set = true; continue; }
    // 내용 컨트롤 체크박스
    if (name === "w:sdt" && !self) { if (!close) sdts.push({ cb: null }); else sdts.pop(); continue; }
    if (name === "w14:checkbox" && sdts.length && !close) { sdts[sdts.length - 1].cb = sdts[sdts.length - 1].cb || { on: false }; continue; }
    if (name === "w14:checked" && sdts.length && sdts[sdts.length - 1].cb) { sdts[sdts.length - 1].cb.on = /^(1|true)$/i.test(attr(attrs, "w14:val") || ""); continue; }
    if (name === "w:sdtContent" && sdts.length && sdts[sdts.length - 1].cb && !self) {
      if (!close) sinks.push({ kind: "cb", text: "" });
      else { const s = sinks.pop(); stats.check++; sink().text += sdts[sdts.length - 1].cb.on ? "[x] " : "[ ] "; void s; }
      continue;
    }
    // 메모·각주·미주
    if (name === "w:commentRangeStart" && !close) { active.set(attr(attrs, "w:id"), ""); continue; }
    if (name === "w:commentRangeEnd" && !close) { const id = attr(attrs, "w:id"); stats.anchor = stats.anchor || {}; stats.anchor[id] = (active.get(id) || "").trim(); active.delete(id); continue; }
    if (name === "w:commentReference" && !close) { const id = attr(attrs, "w:id"); stats.comments.push(id); emit(` [메모 ${stats.comments.length}] `); continue; }
    if (name === "w:footnoteReference" && !close) { stats.fn.push(attr(attrs, "w:id")); emit(`[각주 ${stats.fn.length}]`); continue; }
    if (name === "w:endnoteReference" && !close) { stats.en.push(attr(attrs, "w:id")); emit(`[미주 ${stats.en.length}]`); continue; }
    if (name === "w:p" && close) {
      const b = buf(); if (!b.text.endsWith("\n")) b.text += "\n";
      if (pendSec && secs && !ctx.header) { pendSec = false; secIdx++; const a = secs[secIdx - 1], c = secs[secIdx]; if (c && (a.land !== c.land || a.cols !== c.cols)) b.text += `[구역 ${secIdx + 1} — ${dxp.secLabel(c)}]\n`; }
      continue;
    }
    if (name === "w:tbl") {
      if (!close) { const outer = tblTop(); if (outer) outer.nested = true; stack.push({ kind: "tbl", rows: [], row: null, nested: false }); }
      else {
        const t = stack.pop();
        if (t && t.kind === "tbl") {
          const cells = []; const vm = {};
          t.rows.forEach((cs, r) => {
            let col = 0;
            cs.forEach(c => {
              if (c.vmerge === "continue" && vm[col]) { vm[col].rowSpan = r - vm[col].row + 1; col += c.span; return; }
              const cell = { row: r, col, rowSpan: 1, colSpan: c.span, text: c.text.trim() };
              cells.push(cell);
              if (c.vmerge === "restart") vm[col] = cell; else delete vm[col];
              col += c.span;
            });
          });
          const md = renderTable(cells, t.rows.length, 0, t.nested);
          const b = buf(); b.text += (b.text && !b.text.endsWith("\n") ? "\n" : "") + md + "\n";
        }
      }
      continue;
    }
    if (name === "w:tr") { const t = tblTop(); if (t && !close) t.rows.push([]); continue; }
    if (name === "w:tc") {
      if (!close) stack.push({ kind: "cell", text: "", span: 1, vmerge: null });
      else { const c = stack.pop(); const t = tblTop(); if (c && c.kind === "cell" && t && t.rows.length) t.rows[t.rows.length - 1].push(c); }
      continue;
    }
    if (name === "w:gridSpan" && stack[stack.length - 1].kind === "cell") { stack[stack.length - 1].span = Math.max(1, Number(attr(attrs, "w:val")) || 1); continue; }
    if (name === "w:vMerge" && stack[stack.length - 1].kind === "cell") { stack[stack.length - 1].vmerge = attr(attrs, "w:val") === "restart" ? "restart" : "continue"; continue; }
  }
  function fieldEnd(f) {
    const ins = f.instr || "";
    const h = ins.match(/^\s*HYPERLINK\s+(?:\\[a-z]\s+)*"([^"]+)"/i);
    if (h) { stats.links++; emit(` (링크: ${h[1]})`); return; }
    if (/^\s*PAGE\b/i.test(ins)) { emit("{쪽 번호}"); return; }
    if (/^\s*(NUMPAGES|SECTIONPAGES)\b/i.test(ins)) { emit("{전체 쪽 수}"); return; }
    if (/^\s*FORMCHECKBOX\b/i.test(ins) && f.ff) { stats.check++; emit(f.ff.on ? "[x] " : "[ ] "); }
    if (/^\s*FORMDROPDOWN\b/i.test(ins) && f.ff && f.ff.dd) {
      const dd = f.ff.dd, i = Number.isFinite(dd.result) ? dd.result : Number.isFinite(dd.def) ? dd.def : 0;
      stats.dropdown = (stats.dropdown || 0) + 1;
      emit(` [드롭다운 선택: ${dd.list[i] != null ? dd.list[i] : "(선택 없음)"}${dd.list.length ? ` (보기: ${dd.list.join(" / ")})` : ""}] `);
    }
  }
  return tidy(stack[0].text);
}
async function docxToText(zip) {
  const f = zip.file("word/document.xml");
  if (!f) throw new Error("워드 문서 본문을 찾지 못함");
  const xml = await f.async("string");
  const rels = await docimg.readRels(zip, "word/document.xml"), all = await dxp.readAllRels(zip, "word/document.xml");
  const ctr = docimg.counter(), charts = await chartMap(zip, rels), smarts = await smartMap(zip, rels);
  const numF = zip.file("word/numbering.xml"), num = dxp.parseNumbering(numF ? await numF.async("string") : "");
  const stF = zip.file("word/styles.xml"), styles = dxp.parseStyles(stF ? await stF.async("string") : "");
  const secs = dxp.sections(xml), stats = {};
  // 삽입한 개체(OLE·내장 파일): 엑셀·워드·PPT·PDF·패키지 첨부·옛 수식 — 미리 읽어 둔다(미리보기 그림은 [이미지 N]으로 따로 나옴)
  const innerRels = Object.fromEntries(Object.entries(all.inner).map(([k, v]) => [k, v.path]));
  const oles = await embedded.embeddedMap(zip, innerRels, (b, d) => fileToText(b, d), 0); let oleN = 0;
  const pic = { img: rid => ctr.mark(rels[rid]), chart: rid => ctr.chart(charts[rid]), smart: rid => ctr.smart(smarts[rid]),
    ole: (rid, prog) => { const e = oles[rid]; if (!(e && e.equation)) oleN++; return embedded.block(oleN, e, prog); } };
  let text = docxBody(xml, pic, { ext: all.ext, num, styles, sections: secs, stats });
  const notes = docimg.imageNotes(ctr.order, ctr.charts, ctr.noValue, ctr.smarts);
  const plain = (x) => docxBody(x, null, { ext: all.ext });
  const set = await dxp.docSettings(zip);
  // 머리글·바닥글 + 워터마크 — 종류(기본·짝수·첫 쪽)마다 없으면 앞 구역 것을 이어 쓴다(Word 규칙).
  // 첫 쪽은 '첫 쪽 다르게'(titlePg)가 켜진 구역에서만, 짝수 쪽은 '홀짝 다르게'(settings evenAndOddHeaders)일 때만 쓰인다.
  // 첫 쪽이 다르게인데 첫 쪽 머리글이 없으면 그 쪽은 머리글이 비어 있다(2026-12-15 — 표지 머리글 없음을 글로 알리지 못했음).
  const hf = async (kind) => {
    const seen = new Map(); const last = {};
    const label = { default: set.evenOdd ? "홀수 쪽: " : "", even: "짝수 쪽: ", first: "첫 쪽: " };
    for (let i = 0; i < secs.length; i++) {
      const own = secs[i][kind];
      for (const ty of ["default", "even", "first"]) if (own[ty]) last[ty] = own[ty];
      const types = ["default"].concat(set.evenOdd ? ["even"] : [], secs[i].titlePg ? ["first"] : []);
      for (const type of types) {
        const rid = last[type]; let t = "";
        const r = rid && all.inner[rid]; const hfFile = r && zip.file(r.path);
        if (hfFile) {
          const hfRels = (await dxp.readAllRels(zip, r.path)).ext;
          const hst = {}; t = docxBody(await hfFile.async("string"), null, { ext: hfRels, header: true, stats: hst }).replace(/\s*\n\s*/g, " | ").replace(/^\s*\|\s*|\s*\|\s*$/g, "").trim();
          (hst.wm || []).forEach(w => stats.wm.push(w));
        }
        if (!t && type === "default" && !set.evenOdd && !secs[i].titlePg) continue;
        const key = `${label[type]}${t || `(${kind === "head" ? "머리글" : "바닥글"} 없음)`}`;
        if (!t && !types.some(x => x !== type)) continue;
        if (!seen.has(key)) seen.set(key, []); if (!seen.get(key).includes(i + 1)) seen.get(key).push(i + 1);
      }
    }
    const real = [...seen.keys()].some(k => !/없음\)$/.test(k));
    return real ? [...seen].map(([t, ss]) => `- ${secs.length > 1 ? `구역 ${ss.join("·")}: ` : ""}${t}`) : [];
  };
  const heads = await hf("head"), foots = await hf("foot");
  if (heads.length || foots.length) text = `[머리글·바닥글 — 쪽마다 되풀이되는 글]\n${heads.length ? `머리글\n${heads.join("\n")}\n` : ""}${foots.length ? `바닥글\n${foots.join("\n")}\n` : ""}\n` + text;
  // 문서 속성(파일 정보)·편집 제한 — 본문이 아니라 docProps·settings에만 있다(2026-12-15 — 작성자·사용자 지정 속성·편집 제한이 글 결과에 없었음)
  const props = await dxp.docProps(zip).catch(() => []);
  const prot = [];
  if (set.protect) prot.push(`- 편집 제한: ${set.protect.label}${set.protect.password ? " (암호 걸림)" : ""}`);
  if (set.writeProtect) prot.push(`- 쓰기 보호: ${set.writeProtect}`);
  if (set.track) prot.push("- 변경 내용 추적: 켜짐(고치면 변경 추적으로 남음)");
  const headBlock = (props.length ? `[문서 속성 — 파일 정보(본문 아님)]\n${props.join("\n")}\n\n` : "") + (prot.length ? `[문서 보호·설정]\n${prot.join("\n")}\n\n` : "");
  if (headBlock) text = headBlock + text;
  // 각주·미주·메모 본문
  const tail = [];
  if (stats.fn.length) { const fm = await dxp.noteMap(zip, "word/footnotes.xml", "footnote", plain); tail.push("[각주]\n" + stats.fn.map((id, i) => `${i + 1}. ${(fm[id] || {}).text || "(내용 없음)"}`).join("\n")); }
  if (stats.en.length) { const em = await dxp.noteMap(zip, "word/endnotes.xml", "endnote", plain); tail.push("[미주]\n" + stats.en.map((id, i) => `${i + 1}. ${(em[id] || {}).text || "(내용 없음)"}`).join("\n")); }
  let cmeta = {};
  if (stats.comments.length) {
    const cm = await dxp.noteMap(zip, "word/comments.xml", "comment", plain);
    cmeta = await dxp.commentMeta(zip).catch(() => ({}));
    const numOf = id => stats.comments.indexOf(id) + 1;
    tail.push("[메모 — 문서에 달린 의견(본문 아님)]\n" + stats.comments.map((id, i) => {
      const c = cm[id] || {}; const who = [dxp.attr(c.attrs || "", "w:author"), require("./when").whenDay(dxp.attr(c.attrs || "", "w:date") || "")].filter(Boolean).join(", ");
      const anc = stats.anchor && stats.anchor[id], mt = cmeta[id] || {};
      const par = mt.parent != null && numOf(mt.parent) ? `↳ 메모 ${numOf(mt.parent)}에 단 답글 — ` : "";
      const st = mt.done ? " (해결됨)" : "";
      return `${i + 1}.${st} ${par}${who ? `${who} — ` : ""}${anc && !par ? `대상 글 '${anc}': ` : ""}${c.text || "(내용 없음)"}`;
    }).join("\n"));
  }
  if (tail.length) text += "\n\n" + tail.join("\n\n");
  // 안내
  const n = [];
  if (stats.track) n.push(`★ 변경 추적 ${stats.track}건이 남아 있습니다 — [추가됨: …]은 넣은 글, [삭제됨: …]은 지운 글(괄호 안은 고친 사람·날짜). 최종본 기준 값은 [추가됨]을 넣고 [삭제됨]을 뺀 글입니다.`);
  if (stats.strike) n.push(`취소선 글 ${stats.strike}곳은 ~~ ~~로 표시했습니다(지운 값으로 보고, 옆의 새 값을 쓰는 것이 보통입니다).`);
  if (stats.hidden) n.push(`★ 숨김 글자 ${stats.hidden}곳은 [숨김 글: …]로 표시했습니다 — 화면·인쇄에는 보이지 않는 글입니다.`);
  if (stats.check) n.push(`체크박스 ${stats.check}개는 [x](체크됨)·[ ](체크 안 됨)으로 표시했습니다.`);
  if (stats.math) n.push(`수식 ${stats.math}개는 [수식: …] 한 줄 글로 바꿨습니다(a/b는 분수, _는 아래 첨자, ^는 위 첨자, ∑_{아래}^{위}).`);
  if (stats.comments.length) { const nd = Object.values(cmeta).filter(x => x.done).length, nr = Object.values(cmeta).filter(x => x.parent != null).length; n.push(`메모 ${stats.comments.length}개 — 본문에 [메모 N], 내용은 글 끝 [메모]에 있습니다.${nd || nr ? ` '(해결됨)'은 해결 표시된 메모, '↳ 메모 N에 단 답글'은 그 메모의 답글입니다(해결됨 ${nd}개·답글 ${nr}개).` : ""}`); }
  if (headBlock) n.push("문서 속성(작성자·사용자 지정 속성 등)과 편집 제한·보호 설정은 글 맨 앞 [문서 속성]·[문서 보호·설정]에 있습니다 — 본문 글이 아니라 파일 정보입니다.");
  if (stats.alt) n.push(`그림 대체 텍스트 ${stats.alt}개는 그림 표시 뒤 [대체 텍스트: …]로 붙였습니다(그림에 붙은 설명 글 — 화면에는 보이지 않음).`);
  if (stats.linkedPic) n.push(`★ 문서 밖 파일에 연결만 된 그림 ${stats.linkedPic}개는 문서에 그림이 없어 내용을 확인할 수 없습니다([연결된 그림 …]).`);
  if (stats.dropdown) n.push(`옛 양식 드롭다운 ${stats.dropdown}개의 선택 값은 [드롭다운 선택: …]으로 표시했습니다.`);
  if (stats.wm.length) n.push(`머리글에 워터마크(${[...new Set(stats.wm)].join("·")})가 있습니다.`);
  if (secs.length > 1 && secs.some(s => s.land || s.cols > 1)) n.push(`구역이 ${secs.length}개이며 가로 쪽·여러 단 구역은 본문에 [구역 N — …]으로 표시했습니다.`);
  return { kind: "docx", text, notes: n.concat(notes), docImages: ctr.order.length ? ctr.order : undefined };
}

// ---------------- XLSX ----------------
const DATE_FMT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
function serialToDate(v, withTime) {
  const n = Number(v); if (!Number.isFinite(n)) return String(v);
  const ms = Math.round((n - 25569) * 86400000); const d = new Date(ms);
  if (isNaN(d)) return String(v);
  const iso = d.toISOString();
  return withTime && (n % 1) ? iso.slice(0, 16).replace("T", " ") : iso.slice(0, 10);
}
// 백분율 서식(기본 9 = 0%, 10 = 0.00%, 사용자 서식에 따옴표·대괄호 밖 '%')이면 소수 자리 수, 아니면 null.
// 엑셀은 15.5%를 0.155로 저장한다 — 서식을 무시하면 '1.5459723352318959E-2'처럼 나와 비율을 잘못 읽는다(2026-12-01 실측: 골프장 이용객 증감율).
function pctDecimals(id, code) {
  if (id === 9) return 0;
  if (id === 10) return 2;
  const bare = String(code || "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  if (!bare.includes("%")) return null;
  const sec = bare.split(";")[0];
  const m = sec.match(/\.(0+)/);
  return m ? m[1].length : 0;
}
function formatPct(n, dec) { return (n * 100).toFixed(Math.min(dec, 6)).replace(/^-(0(\.0+)?)$/, "$1") + "%"; }
// 지수 표기·긴 소수를 사람이 읽는 수로(소수 6자리까지)
function plainNumber(n) {
  if (!Number.isFinite(n)) return String(n);
  const r = Math.round(n * 1e6) / 1e6;
  if (r === 0 && n !== 0) return n.toPrecision(6).replace(/\.?0+e/, "e");
  return r.toFixed(6).replace(/\.?0+$/, "");
}
async function xlsxToText(zip) {
  const wb = await zip.file("xl/workbook.xml").async("string");
  const relsF = zip.file("xl/_rels/workbook.xml.rels");
  const rels = relsF ? await relsF.async("string") : "";
  const relMap = {};
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) { const id = attr(m[1], "Id"), t = attr(m[1], "Target"); if (id && t) relMap[id] = t.replace(/^\/?xl\//, "").replace(/^\//, ""); }
  const sheets = [], allSheets = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = xmlUnescape(attr(m[1], "name") || ""), rid = attr(m[1], "r:id"), state = attr(m[1], "state");
    // 숨긴·아주 숨긴 시트도 읽는다 — 시트 제목에 상태를 적는다(2026-12-16, 전에는 통째로 건너뜀)
    if (rid && relMap[rid]) { allSheets.push({ name, path: "xl/" + relMap[rid], state: state || "visible" }); sheets.push(allSheets[allSheets.length - 1]); }
  }
  // 공유 문자열
  const ss = [];
  const ssF = zip.file("xl/sharedStrings.xml");
  if (ssF) {
    const x = await ssF.async("string");
    for (const m of x.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const body = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, ""); // 후리가나 제외
      ss.push([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => xmlUnescape(t[1])).join(""));
    }
  }
  // 날짜 서식
  const dateXf = [], pctXf = [], codeXf = [], whiteXf = [], dxfs = [];
  const stF = zip.file("xl/styles.xml");
  if (stF) {
    const st = await stF.async("string");
    const custom = {};
    // 글자색이 흰색인 글꼴(흰 글씨 칸 표시용)·조건부 서식이 쓰는 서식(dxf)
    const fontsX = (st.match(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/) || [])[1] || "";
    const fillsX = (st.match(/<fills\b[^>]*>([\s\S]*?)<\/fills>/) || [])[1] || "";
    const coloredFill = [...fillsX.matchAll(/<fill\b[^>]*?(?:\/>|>([\s\S]*?)<\/fill>)/g)].map(f => /patternType="solid"/.test(f[1] || "") && !/<fgColor\b[^>]*rgb="(?:FF)?FFFFFF"/i.test(f[1] || "") && !/<fgColor\b[^>]*theme="0"/.test(f[1] || ""));
    const whiteFont = [...fontsX.matchAll(/<font\b[^>]*?(?:\/>|>([\s\S]*?)<\/font>)/g)].map(f => { const c = ((f[1] || "").match(/<color\b[^>]*\/?>/) || [""])[0]; return /rgb="(?:FF)?FFFFFF"/i.test(c) || (/theme="0"/.test(c) && !/tint=/.test(c)); });
    for (const d of (((st.match(/<dxfs\b[^>]*>([\s\S]*?)<\/dxfs>/) || [])[1]) || "").matchAll(/<dxf>([\s\S]*?)<\/dxf>/g)) dxfs.push(d[1]);
    for (const m of st.matchAll(/<numFmt\b([^>]*)\/?>/g)) custom[Number(attr(m[1], "numFmtId"))] = xmlUnescape(attr(m[1], "formatCode") || "");
    const xfs = (st.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "";
    for (const m of xfs.matchAll(/<xf\b([^>]*?)(?:\/>|>)/g)) {
      const id = Number(attr(m[1], "numFmtId")) || 0;
      const code = custom[id] || "";
      const isDate = DATE_FMT_IDS.has(id) || (!!code && /[yd]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, "")) && !/^[#0,.%\s]+$/.test(code));
      dateXf.push(isDate ? (/[hs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, "")) || [22, 45, 46, 47].includes(id) ? "datetime" : "date") : "");
      pctXf.push(isDate ? null : pctDecimals(id, code));
      codeXf.push(code); whiteXf.push(!!whiteFont[Number(attr(m[1], "fontId")) || 0] && !coloredFill[Number(attr(m[1], "fillId")) || 0]);
    }
  }
  // 칸 하나의 표시 글(공유 문자열·날짜·백분율 서식 반영)
  function cellText(a, inner) {
    const t = attr(a, "t"), s = Number(attr(a, "s")) || 0;
    let v = (inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/) || [])[1];
    let text = "";
    if (t === "s") text = ss[Number(v)] ?? "";
    else if (t === "inlineStr") text = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(q => xmlUnescape(q[1])).join("");
    else if (t === "b") text = v === "1" ? "TRUE" : v === "0" ? "FALSE" : "";
    else if (v !== undefined) {
      v = xmlUnescape(v);
      if ((t === "n" || !t) && dateXf[s]) text = serialToDate(v, dateXf[s] === "datetime");
      else if ((t === "n" || !t) && pctXf[s] != null && Number.isFinite(Number(v))) text = formatPct(Number(v), pctXf[s]);
      else if ((t === "n" || !t) && (/^-?\d+\.\d{6,}$/.test(v) || /^-?\d+(\.\d+)?[eE][-+]?\d+$/.test(v))) text = plainNumber(Number(v));
      else text = v;
    }
    return text;
  }
  const parts = [], notes = [], ctr = docimg.counter(); let xlOle = 0;
  const findBlocks = [];
  // 차트에 값 저장이 없을 때 c:f(예: 'Sheet1'!$B$2:$B$5)가 가리키는 칸 값을 읽는다
  const sheetXml = {};
  for (const sh of allSheets) { const f = zip.file(sh.path); if (f) sheetXml[sh.name] = await f.async("string"); }
  const resolveRef = f => {
    const m = /^(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(String(f).trim());
    if (!m) return null;
    const x = sheetXml[(m[1] || m[2] || "").replace(/''/g, "'")]; if (!x) return null;
    const c1 = colIndex(m[3]), r1 = Number(m[4]) - 1, c2 = m[5] ? colIndex(m[5]) : c1, r2 = m[6] ? Number(m[6]) - 1 : r1;
    if ((c2 - c1 + 1) * (r2 - r1 + 1) > 5000) return null;
    const got = new Map();
    for (const cm of x.matchAll(/<c\b([^>]*?)>([\s\S]*?)<\/c>/g)) {
      const ref = cellRef(attr(cm[1], "r")); if (!ref || ref.r < r1 || ref.r > r2 || ref.c < c1 || ref.c > c2) continue;
      got.set(`${ref.r},${ref.c}`, cellText(cm[1], cm[2]));
    }
    const out = [];
    if (c1 === c2) for (let r = r1; r <= r2; r++) out.push(got.get(`${r},${c1}`) ?? "");
    else if (r1 === r2) for (let c = c1; c <= c2; c++) out.push(got.get(`${r1},${c}`) ?? "");
    else for (let r = r1; r <= r2; r++) out.push([...Array(c2 - c1 + 1).keys()].map(k => got.get(`${r},${c1 + k}`) ?? "").filter(Boolean).join(" · "));
    return out;
  };
  // 스레드 메모 작성자 이름
  const personNames = {};
  { const pf = Object.keys(zip.files).find(n => /^xl\/persons\/person\d*\.xml$/.test(n)); if (pf) { const px = await zip.file(pf).async("string"); for (const m of px.matchAll(/<person\b([^>]*)\/?>/g)) personNames[attr(m[1], "id")] = xmlUnescape(attr(m[1], "displayName") || ""); } }
  const tables = [];
  const valueOf = (ref, list) => { const r = resolveRef(String(ref).replace(/^=/, "")); if (!r) return null; return list ? r : r.length === 1 ? r[0] : r.join(" · "); };
  const STATE_HEAD = { hidden: " (숨긴 시트 — 화면 탭에 안 보임)", veryHidden: " (아주 숨긴 시트 veryHidden — 숨기기 취소 목록에도 안 나옴)" };
  for (const sh of sheets) {
    const x = sheetXml[sh.name]; if (x == null) continue;
    const head = `## 시트: ${sh.name}${STATE_HEAD[sh.state] || ""}`;
    // 시트에 넣은 그림·차트(그리기 개체) — 시트 끝에 [이미지 N]과 [차트 N](저장된 값 표)으로 적는다(2026-12-13)
    let picLine = "", chartText = "";
    const sheetRels = await docimg.readRels(zip, sh.path);
    for (const dm of x.matchAll(/<drawing\b[^>]*\br:id="([^"]*)"/g)) {
      const dp = sheetRels[dm[1]]; const df = dp && zip.file(dp); if (!df) continue;
      const dx = drawMath(await df.async("string")), drels = await docimg.readRels(zip, dp), charts = await chartMap(zip, drels, resolveRef), smarts = await smartMap(zip, drels);
      for (const t of dx.matchAll(/<a:blip\b[^>]*\br:embed="([^"]*)"|<c:chart\b([^>]*)\/>|<dgm:relIds\b([^>]*)\/>/g)) {
        if (t[1]) picLine += ctr.mark(drels[t[1]]);
        else if (t[2] !== undefined) chartText += ctr.chart(charts[attr(t[2], "r:id")]);
        else chartText += ctr.smart(smarts[attr(t[3], "r:dm")]);
      }
      // 시트 위 도형·글상자의 글과 연결선(2026-12-13 — 전에는 읽지 않았음)
      const shapeTexts = [...dx.matchAll(/<xdr:sp\b[\s\S]*?<\/xdr:sp>/g)].map(m => docimg.runText(m[0])).filter(Boolean);
      if (shapeTexts.length) chartText += `\n[시트 위 도형·글상자 글]\n${shapeTexts.map(x => `- ${x}`).join("\n")}\n`;
      const lk = dxp.drawShapeLinks(dx, "xdr");
      if (lk.length) chartText += `\n[도형 연결 — 연결선으로 이어진 도형(→는 화살표 방향, 괄호는 선 옆 이름표)]\n${lk.map(l => `- ${l}`).join("\n")}\n`;
    }
    // 시트에 삽입한 개체(2026-12-14)
    { const emb = await embedded.embeddedMap(zip, sheetRels, (b, d) => fileToText(b, d), 0); for (const e of Object.values(emb)) chartText += embedded.block(++xlOle, e); }
    picLine = picLine.replace(/\s+/g, " ").trim();
    chartText = chartText.trim();
    const cells = [], info = new Map(), shared = {}; let maxR = -1, maxC = -1, cut = false;
    // find 인자(2026-12-18): 앞 MAX_SHEET_ROWS행 밖까지 시트 전체에서 찾는 글이 든 행을 모은다(머리 행과 함께)
    const findQ = String(fmts.opts().find || "").trim().toLowerCase();
    let fRow = -1, fBuf = [], fHead = null; const fHits = []; let fCount = 0;
    const flushFind = () => {
      if (fRow < 0 || !fBuf.length) { fBuf = []; return; }
      if (!fHead) fHead = { r: fRow, cells: fBuf.slice() };
      if (fBuf.some(x => x.t.toLowerCase().includes(findQ))) { fCount++; if (fHits.length < 200) fHits.push({ r: fRow, cells: fBuf.slice() }); }
      fBuf = [];
    };
    const data = (x.match(/<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/) || [])[1] || "";
    // 자기닫힘 셀을 먼저(값 없음) — 그다음 열고 닫는 셀
    const cellRe = /<c\b([^>]*?)\/>|<c\b([^>]*?)>([\s\S]*?)<\/c>/g;
    for (const m of data.matchAll(cellRe)) {
      if (m[1] !== undefined) continue;
      const a = m[2], inner = m[3];
      const ref = cellRef(attr(a, "r")); if (!ref) continue;
      if (findQ && ref.r !== fRow) { flushFind(); fRow = ref.r; }
      if (findQ) { const ft = cellText(a, inner); if (ft !== "" && ft != null) fBuf.push({ c: ref.c, t: String(ft) }); }
      if (ref.r >= MAX_SHEET_ROWS || ref.c >= MAX_SHEET_COLS) { cut = true; continue; }
      let text = cellText(a, inner);
      // 화면 밖 정보용 — 수식, 표시 형식(단위 줄임·따옴표 글), ;;; 형식, 흰 글씨(2026-12-16)
      const sIx = Number(attr(a, "s")) || 0, t = attr(a, "t"), code = codeXf[sIx] || "";
      // 공유 수식(아래·옆으로 복사한 수식): 첫 칸에만 글이 있고 나머지는 <f t="shared" si="N"/> — 첫 칸 수식을 칸 차이만큼 옮겨 적는다(2026-12-16)
      let fm = inner.match(/<f\b([^>]*)>([\s\S]*?)<\/f>/);
      if (fm && attr(fm[1], "t") === "shared" && attr(fm[1], "si") != null) shared[attr(fm[1], "si")] = { f: xmlUnescape(fm[2]), r: ref.r, c: ref.c };
      else if (!fm) { const sf = inner.match(/<f\b([^>]*?)\/>/); const base = sf && attr(sf[1], "t") === "shared" && shared[attr(sf[1], "si")]; if (base) fm = [null, "", xlp.shiftFormula(base.f, ref.r - base.r, ref.c - base.c)]; }
      const vRaw = (inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/) || [])[1];
      const numV = (t === "n" || !t) && vRaw != null && vRaw !== "" && Number.isFinite(Number(vRaw)) ? Number(vRaw) : null, raw = numV != null ? String(numV) : String(text ?? "");
      let shown = null;
      if (numV != null && !dateXf[sIx] && pctXf[sIx] == null && code && !xlp.isBlankFmt(code)) { shown = xlp.scaledDisplay(numV, code); if (shown != null && shown !== text) text = shown; else shown = null; }
      if (text === "" || text == null) { if (fm) info.set(attr(a, "r"), { text: "", f: xmlUnescape(fm[2]), raw: "" }); continue; }
      info.set(attr(a, "r"), { text: String(text), num: numV, fmt: code, white: !!whiteXf[sIx], f: fm ? xmlUnescape(fm[2]) : null, shown, raw });
      cells.push({ row: ref.r, col: ref.c, rowSpan: 1, colSpan: 1, text: String(text) });
      maxR = Math.max(maxR, ref.r); maxC = Math.max(maxC, ref.c);
    }
    if (findQ) {
      flushFind();
      const colN = c => { let s2 = "", n = c + 1; while (n) { const m2 = (n - 1) % 26; s2 = String.fromCharCode(65 + m2) + s2; n = Math.floor((n - 1) / 26); } return s2; };
      const line = row => row.cells.map(x => `${colN(x.c)}${row.r + 1}=${x.t}`).join(" | ");
      findBlocks.push(`[시트 '${sh.name}' — '${fmts.opts().find}'이(가) 든 행 ${fCount}개${fCount > fHits.length ? `(앞 ${fHits.length}개만)` : ""}, 시트 전체(${MAX_SHEET_ROWS}행 밖 포함)에서 찾음]` +
        (fHead ? `\n머리 행(${fHead.r + 1}행): ${line(fHead)}` : "") + (fHits.length ? "\n" + fHits.map(h => `- ${h.r + 1}행: ${line(h)}`).join("\n") : "\n(찾은 행 없음)"));
    }
    // 병합 칸
    for (const m of x.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/gi)) {
      const a = cellRef(m[1]), b = cellRef(m[2]); if (!a || !b) continue;
      const c = cells.find(q => q.row === a.r && q.col === a.c);
      if (c) { c.rowSpan = b.r - a.r + 1; c.colSpan = b.c - a.c + 1; }
    }
    // 숨긴 행·열, 필터 조건, 머리글·바닥글, 데이터 유효성, 조건부 서식, 링크, 메모, 수식 — 셀 값 밖에 있는 정보(2026-12-16)
    let infoText = "";
    try {
      const rowFirst = new Map(), colFirst = new Map();
      for (const c of cells.slice().sort((p, q) => p.row - q.row || p.col - q.col)) {
        const isTxt = !/^[-+\d.,%\s]+$/.test(c.text);
        if (isTxt && !rowFirst.has(c.row)) rowFirst.set(c.row, c.text);
        if (isTxt && !colFirst.has(c.col)) colFirst.set(c.col, c.text);
      }
      const lines = await xlp.sheetExtras({ zip, x, path: sh.path, name: sh.name, cells: info, rowLabel: r => rowFirst.get(r) || "", colHead: c => colFirst.get(c) || "", valueOf, dxfs, personNames, readAllRels: dxp.readAllRels });
      for (const l of lines) { const m = l.match(/^- 엑셀 표\(표 개체\): 이름 '([^']*)', 범위 (\S+)/); if (m) tables.push({ name: m[1], sheet: sh.name, ref: m[2] }); }
      if (lines.length) infoText = `\n\n[시트 '${sh.name}' 화면 밖 정보 — 셀 값 밖의 설정·표시]\n${lines.join("\n")}`;
    } catch (e) { notes.push(`시트 '${sh.name}'의 화면 밖 정보(메모·링크·필터 등)를 읽다 멈춤: ${String(e.message || e).slice(0, 80)}`); }
    const extra = `${picLine ? `\n\n시트 안 그림: ${picLine}` : ""}${chartText ? `\n\n시트 안 차트·도형:\n${chartText}` : ""}${infoText}`;
    if (!cells.length) { if (extra) parts.push(`${head}${extra}`); continue; }
    // 위쪽·왼쪽의 빈 행·열은 잘라 낸다
    const r0 = Math.min(...cells.map(c => c.row)), c0 = Math.min(...cells.map(c => c.col));
    cells.forEach(c => { c.row -= r0; c.col -= c0; });
    const md = renderTable(cells, maxR - r0 + 1, maxC - c0 + 1, false);
    parts.push(`${head}\n\n${md}${extra}`);
    if (cut) notes.push(`시트 '${sh.name}'는 앞 ${MAX_SHEET_ROWS}행·${MAX_SHEET_COLS}열까지만 읽음${findQ ? "" : ` — 그 밖의 행은 fetch_page의 find 인자(찾을 글: 주문번호·이름 등)로 시트 전체에서 찾을 것`}`);
  }
  if (!parts.length) throw new Error("엑셀 문서에 값이 있는 시트가 없음");
  // 맨 앞: 문서 속성·시트 탭 순서와 숨김 상태·이름 정의·표 개체(2026-12-16)
  let headBlock = "";
  try {
    const props = await dxp.docProps(zip).catch(() => []);
    headBlock = (props.length ? `[문서 속성 — 파일 정보(본문 아님)]\n${props.join("\n")}\n\n` : "") + xlp.workbookHead({ wbXml: wb, sheets: allSheets, valueOf, tables });
  } catch (e) { /* 머리 정보가 없어도 본문은 낸다 */ }
  if (headBlock) parts.unshift(headBlock);
  if (findBlocks.length) parts.unshift(findBlocks.join("\n\n") + "\n");
  const nHid = allSheets.filter(s => s.state === "hidden" || s.state === "veryHidden").length;
  notes.push(`글 맨 앞에 문서 속성·시트 탭 순서(숨김 상태)·이름 정의·엑셀 표 이름이 있고, 시트마다 표 아래 [시트 … 화면 밖 정보]에 숨긴 행·열, 필터 조건, 인쇄 머리글·바닥글, 데이터 유효성 목록, 조건부 서식(걸린 칸), 하이퍼링크 주소, 메모, 수식, 화면에 안 보이는 칸(;;; 형식·흰 글씨)이 있습니다 — 이런 표시로 온 값은 '확인 불가'가 아니라 문서에 있는 값입니다.${nHid ? ` 숨긴 시트 ${nHid}개도 '(숨긴 시트 …)' 제목으로 읽었습니다.` : ""}`);
  return { kind: "xlsx", text: joinSheets(parts), notes: notes.concat(docimg.imageNotes(ctr.order, ctr.charts, ctr.noValue, ctr.smarts)), docImages: ctr.order.length ? ctr.order : undefined };
}

// 도형 글 속 수식(a14:m, 2026-12-26) → [수식: …] 글 조각. 전에는 파워포인트·엑셀 도형의 수식이 아무 표시 없이 빠졌다.
// 수식이 든 도형은 호환용 대체 내용(그림으로 그린 같은 도형)을 함께 담고 있어 그것은 뺀다
function drawMath(xml, seen) {
  if (!/<(?:a14:m|m:oMath)\b/.test(xml)) return xml;
  return xml.replace(/<mc:AlternateContent\b(?:(?!<\/mc:AlternateContent>)[\s\S])*?<\/mc:AlternateContent>/g, all => (/<(?:a14:m|m:oMath)\b/.test(all) ? all.replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/g, "") : all))
    .replace(/<a14:m\b[^>]*>([\s\S]*?)<\/a14:m>/g, (all, m) => { let f = ""; try { f = dxp.ommlText(m); } catch (e) { f = ""; } if (seen) seen(); return `<a:r><a:t> [수식: ${(f || "읽지 못함 — 쪽 그림으로 확인").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}] </a:t></a:r>`; });
}

// ---------------- PPTX ----------------
function pptxSlide(xml, pic) {
  const out = [];
  const tbls = [], charts = [];
  const links = pic ? dxp.drawShapeLinks(xml, "p") : []; // 도형 연결선(시작·끝 도형이 정해진 선)
  // 그림·차트 자리를 글 문단으로 바꿔 둔다(2026-12-13) — 호환용 대체 내용은 같은 것을 한 번 더 담고 있어 뺀다
  if (pic) {
    xml = xml.replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/g, "");
    xml = xml.replace(/<p:pic\b[\s\S]*?<\/p:pic>/g, all => { const rid = (all.match(/<a:blip\b[^>]*\br:embed="([^"]*)"/) || [])[1]; return `<a:p><a:t>${rid ? pic.img(rid).trim() : "[이미지]"}</a:t></a:p>`; });
    xml = xml.replace(/<c:chart\b[^>]*\/>/g, tag => { charts.push(pic.chart(attr(tag, "r:id")).trim()); return `<a:p><a:t>\u0000C${charts.length - 1}\u0000</a:t></a:p>`; });
    if (pic.smart) xml = xml.replace(/<dgm:relIds\b[^>]*\/>/g, tag => { charts.push(pic.smart(attr(tag, "r:dm")).trim()); return `<a:p><a:t>\u0000C${charts.length - 1}\u0000</a:t></a:p>`; });
  }
  // Wingdings 기호(사설 영역 글자 U+F0xx)를 보이는 기호로(2026-12-16 — 점검표 ✓·✗가 빈칸으로 나옴)
  xml = xml.replace(/<a:r>(\s*<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>)\s*<a:t>([^<]*)<\/a:t>/g, (all, pr, t) =>
    /typeface="Wingdings/.test(pr) && /[\uF000-\uF0FF]/.test(t) ? `<a:r>${pr}<a:t>${t.replace(/[\uF000-\uF0FF]/g, ch => dxp.symChar(ch.codePointAt(0).toString(16)))}</a:t>` : all);
  // 표를 먼저 떼어 내 자리표시로 바꾼다
  xml = xml.replace(/<a:tbl>([\s\S]*?)<\/a:tbl>/g, (all, body) => {
    const cells = []; let r = 0;
    for (const tr of body.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)) {
      let c = 0;
      for (const tc of tr[1].matchAll(/<a:tc\b([^>]*)>([\s\S]*?)<\/a:tc>|<a:tc\b([^>]*)\/>/g)) {
        const a = tc[1] || tc[3] || "";
        if (attr(a, "hMerge") === "1" || attr(a, "vMerge") === "1") { c++; continue; }
        const text = [...(tc[2] || "").matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)].map(p => [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(t => xmlUnescape(t[1])).join("")).filter(Boolean).join("\n");
        cells.push({ row: r, col: c, rowSpan: Number(attr(a, "rowSpan")) || 1, colSpan: Number(attr(a, "gridSpan")) || 1, text });
        c++;
      }
      r++;
    }
    tbls.push(renderTable(cells, r, 0, false));
    return `<a:p><a:t>\u0000T${tbls.length - 1}\u0000</a:t></a:p>`;
  });
  for (const p of xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
    const s = [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g)].map(t => t[1] !== undefined ? xmlUnescape(t[1]) : "\n").join("");
    const tm = s.match(/^\u0000T(\d+)\u0000$/);
    const cm = s.match(/^\u0000C(\d+)\u0000$/);
    if (tm) out.push(tbls[Number(tm[1])]); else if (cm) out.push(charts[Number(cm[1])]); else if (s.trim()) out.push(s.trim());
  }
  if (links.length) out.push(`[도형 연결 — 연결선으로 이어진 도형(→는 화살표 방향, 괄호는 선 옆 이름표)]\n${links.map(l => `- ${l}`).join("\n")}`);
  return out.join("\n");
}
async function pptxToText(zip) {
  const byName = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  if (!byName.length) throw new Error("파워포인트 슬라이드를 찾지 못함");
  // 발표 순서(sldIdLst)로 읽는다 — 파일 이름 번호와 다를 수 있다(2026-12-16). 목록을 못 읽으면 파일 이름 순서
  let ord = null; try { ord = await ppx.order(zip); } catch (e) { ord = null; }
  const list = ord ? ord.list : byName.map(part => ({ part, sldId: null }));
  const names = list.map(x => x.part);
  const secOf = {}; if (ord) for (const s of ord.sections) for (const id of s.ids) secOf[id] = s.name;
  let nMath = 0;
  const xmls = (await Promise.all(names.map(n => zip.file(n).async("string")))).map(x => drawMath(x, () => nMath++));
  const titles = xmls.map(x => ppx.slideTitle(x));
  const numOf = {}; names.forEach((n, i) => { numOf[n] = i + 1; });
  const slideNo = part => numOf[part] ? `${numOf[part]}${titles[numOf[part] - 1] ? ` '${titles[numOf[part] - 1]}'` : ""}` : null;
  let authors = { legacy: {}, modern: {} }; try { authors = await ppx.authorMaps(zip); } catch (e) { /* 메모 작성자 없이 */ }
  const parts = [], ctr = docimg.counter(); let oleN = 0;
  const hidden = [], extraCount = { notes: 0, comments: 0, links: 0, alt: 0, media: 0, off: 0 };
  for (let i = 0; i < names.length; i++) {
    const rels = await docimg.readRels(zip, names[i]), charts = await chartMap(zip, rels), smarts = await smartMap(zip, rels);
    const xml = xmls[i];
    const t = pptxSlide(xml, { img: rid => ctr.mark(rels[rid]), chart: rid => ctr.chart(charts[rid]), smart: rid => ctr.smart(smarts[rid]) });
    // 슬라이드에 삽입한 개체(엑셀·워드·PDF·패키지 첨부·옛 수식) — 슬라이드 끝에(2026-12-14)
    const emb = await embedded.embeddedMap(zip, rels, (b, d) => fileToText(b, d), 0);
    const eb = Object.values(emb).map(e => embedded.block(++oleN, e)).join("");
    // 화면 밖 정보(2026-12-16) — 발표자 노트·메모·링크·대체 텍스트·동영상·슬라이드 밖 글
    const extra = [];
    try {
      const all = await ppx.relsAll(zip, names[i]);
      const notes = await ppx.notesText(zip, all);
      if (notes) { extra.push(`- 발표자 노트: ${notes.replace(/\n/g, " / ")}`); extraCount.notes++; }
      const cm = await ppx.commentLines(zip, all, authors); if (cm.length) { extra.push(...cm); extraCount.comments += cm.filter(l => l.startsWith("- ")).length; }
      const ln = ppx.linkLines(xml, all, slideNo); if (ln.length) { extra.push(...ln); extraCount.links += ln.length; }
      const md = ppx.mediaLines(xml, all); if (md.length) { extra.push(...md); extraCount.media += md.length; }
      const al = ppx.altLines(xml); if (al.length) { extra.push(...al); extraCount.alt += al.length; }
      const of = ord ? ppx.offSlideLines(xml, ord.cx, ord.cy) : []; if (of.length) { extra.push(...of); extraCount.off += of.length; }
      const hv = ppx.hiddenTextLines(xml, await ppx.masterBgColor(zip, names[i]).catch(() => null)); if (hv.length) extra.push(...hv);
    } catch (e) { /* 화면 밖 정보를 못 읽어도 본문은 낸다 */ }
    const hid = ppx.isHidden(xml); if (hid) hidden.push(i + 1);
    const sec = list[i].sldId && secOf[list[i].sldId];
    const head = `[슬라이드 ${i + 1}${hid ? " — 숨긴 슬라이드(발표할 때 나오지 않음)" : ""}${sec ? ` · 구역 '${sec}'` : ""}]`;
    parts.push(`${head}\n${t}${eb}${extra.length ? `\n[슬라이드 ${i + 1} 화면 밖 정보]\n${extra.join("\n")}` : ""}`);
  }
  // 맨 앞: 문서 속성·발표 구조(구역·숨긴 슬라이드·파일 순서 차이)·슬라이드 마스터 공통 글
  const head = [];
  try {
    const props = await dxp.docProps(zip).catch(() => []);
    if (props.length) head.push(`[문서 속성 — 파일 정보(본문 아님)]\n${props.join("\n")}${zip.file("docProps/custom.xml") ? "" : "\n- 사용자 지정 속성: 없음(이 파일에 기록된 사용자 지정 속성이 없음)"}`);
    const st = [`- 슬라이드 수: ${names.length}장(숨긴 슬라이드 ${hidden.length}장 포함)${hidden.length ? ` — 숨긴 슬라이드: ${hidden.map(n => `${n}번${titles[n - 1] ? ` '${titles[n - 1]}'` : ""}`).join(", ")}` : ""}`,
      "- 아래 [슬라이드 N]의 N은 발표 순서 번호(숨긴 슬라이드도 셈)입니다."];
    const moved = names.map((n, i) => ({ n, i })).filter(x => Number((x.n.match(/(\d+)\.xml$/) || [])[1]) !== x.i + 1);
    if (ord && moved.length) st.push(`- 파일 안 순서와 발표 순서가 다름: ${moved.slice(0, 12).map(x => `발표 ${x.i + 1}번 = 파일 ${posix_base(x.n)}`).join(", ")}${moved.length > 12 ? " …" : ""} — 슬라이드 번호는 발표 순서로 답하세요.`);
    if (ord && ord.sections.length) {
      st.push("- 구역(섹션):");
      for (const s of ord.sections) {
        const nums = s.ids.map(id => list.findIndex(x => x.sldId === id) + 1).filter(n => n > 0);
        st.push(`  - '${s.name}': ${nums.length}장${nums.length ? ` — 슬라이드 ${nums[0]}${nums.length > 1 ? `~${nums[nums.length - 1]}` : ""}, 첫 슬라이드 '${titles[nums[0] - 1] || "(제목 없음)"}'` : ""}`);
      }
    }
    head.push(`[발표 구조]\n${st.join("\n")}`);
    const mb = await ppx.masterBlock(zip, names);
    if (mb.length) head.push(`[모든 슬라이드에 공통으로 보이는 글 — 슬라이드 마스터·레이아웃(본문 아님)]\n${mb.join("\n")}`);
  } catch (e) { /* 머리 정보가 없어도 본문은 낸다 */ }
  const notes = docimg.imageNotes(ctr.order, ctr.charts, ctr.noValue, ctr.smarts);
  if (nMath) notes.unshift(`수식 ${nMath}개는 [수식: …] 한 줄 글로 바꿨습니다(a/b는 분수, _는 아래 첨자, ^는 위 첨자, ∑_{아래}^{위}).`);
  notes.unshift(`글 맨 앞에 문서 속성·발표 구조(슬라이드 수·숨긴 슬라이드·구역·파일 순서 차이)·슬라이드 마스터의 공통 글이 있고, 슬라이드마다 [슬라이드 N 화면 밖 정보]에 발표자 노트·메모(해결 상태·답글)·링크 주소·단추의 이동 대상·그림 대체 텍스트·동영상이 파일 안에 있는지·슬라이드 영역 밖에 놓인 글·화면에 안 보이는 글(배경과 같은 색, 위 도형에 덮임)·비어 있는 본문 칸이 있습니다 — 이런 표시로 온 값은 '확인 불가'가 아니라 문서에 있는 값입니다. 슬라이드 번호는 발표 순서(숨긴 슬라이드 포함)입니다.`);
  return { kind: "pptx", text: tidy((head.length ? head.join("\n\n") + "\n\n" : "") + parts.join("\n\n")), notes, docImages: ctr.order.length ? ctr.order : undefined };
}
const posix_base = p => String(p).split("/").pop();

// 여러 부분(파일·시트)을 이은 긴 글 맨 앞에 부분별 시작 위치(start) 목차를 붙인다. 목차 길이가 위치를 바꾸므로 값이 멈출 때까지 다시 센다.
function withStartToc(lead, parts, names) {
  let head = lead, prev = "";
  for (let k = 0; k < 5 && head !== prev; k++) {
    prev = head;
    let pos = head.length + 2;
    const toc = parts.map((x, i) => { const line = `- ${names[i]} — start=${pos}`; pos += x.length + 2; return line; });
    head = `${lead}(이 위치를 start로 넣으면 그 부분부터 읽음):\n${toc.join("\n")}`;
  }
  return `${head}\n\n${parts.join("\n\n")}`;
}
// 시트가 많은 엑셀(실측: 에너지통계월보 xlsb 70여 시트·31만 자)은 시트별 시작 위치를 맨 앞에 둔다
const SHEET_TOC_MIN = 4;
function joinSheets(parts) {
  if (parts.length < SHEET_TOC_MIN) return parts.join("\n\n");
  const names = parts.map(x => x.split("\n")[0].replace(/^## /, ""));
  return withStartToc(`시트 ${parts.length}개 — 시트별 시작 위치`, parts, names);
}

// ---------------- 엑셀 바이너리(XLSB)·구형 엑셀(XLS) ----------------
// 공공기관 통계 첨부는 xlsb·xls가 흔하다(2026-12-01 에너지경제연구원 에너지통계월보 xlsb — 같은 자료의 PDF 표는 칸 복원 실패).
// SheetJS(CDN 0.20.3 — npm 0.18.5에는 조작된 파일 처리 취약점이 있어 쓰지 않음)로 읽고, 셀 서식이 적용된 글자(w)를 쓴다.
let XLSXlib = null;
function sheetjs() { if (!XLSXlib) XLSXlib = require("xlsx"); return XLSXlib; }
function sheetjsToText(buf, kind) {
  const X = sheetjs();
  let wb;
  // cellStyles: 숨긴 행·열(!rows·!cols)을 받으려고 켬(2026-12-16)
  try { wb = X.read(buf, { type: "buffer", cellDates: false, cellNF: false, cellStyles: true, dense: false, sheetRows: MAX_SHEET_ROWS + 1 }); }
  catch (e) { return null; }
  if (!wb || !wb.SheetNames || !wb.SheetNames.length) return null;
  const parts = [], notes = [];
  // 숨긴 시트도 읽고 제목에 상태를 적는다(2026-12-16 — 전에는 건너뜀: 시험 v5 구형 xls 숨긴 시트의 성장률 가정을 못 읽음)
  const hidState = new Map(((wb.Workbook || {}).Sheets || []).filter(x => x.Hidden).map(x => [x.name, x.Hidden]));
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]; if (!ws || !ws["!ref"]) continue;
    const hs = hidState.get(name), head = `## 시트: ${name}${hs === 2 ? " (아주 숨긴 시트 veryHidden — 숨기기 취소 목록에도 안 나옴)" : hs ? " (숨긴 시트 — 화면 탭에 안 보임)" : ""}`;
    const range = X.utils.decode_range(ws["!ref"]);
    const cells = []; let maxR = -1, maxC = -1, cut = range.e.r >= MAX_SHEET_ROWS || range.e.c >= MAX_SHEET_COLS;
    for (let r = range.s.r; r <= Math.min(range.e.r, MAX_SHEET_ROWS - 1); r++) {
      for (let c = range.s.c; c <= Math.min(range.e.c, MAX_SHEET_COLS - 1); c++) {
        const cell = ws[X.utils.encode_cell({ r, c })]; if (!cell) continue;
        let text = cell.w != null ? String(cell.w) : cell.v != null ? String(cell.v) : "";
        if (cell.t === "n" && cell.w == null && Number.isFinite(cell.v) && !Number.isInteger(cell.v)) text = plainNumber(cell.v);
        else if (cell.t === "n" && /^-?\d+(\.\d+)?[eE][-+]?\d+$/.test(text)) text = plainNumber(Number(cell.v));
        text = text.trim(); if (!text) continue;
        cells.push({ row: r, col: c, rowSpan: 1, colSpan: 1, text });
        maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
      }
    }
    for (const m of ws["!merges"] || []) {
      const c = cells.find(q => q.row === m.s.r && q.col === m.s.c);
      if (c) { c.rowSpan = m.e.r - m.s.r + 1; c.colSpan = m.e.c - m.s.c + 1; }
    }
    if (!cells.length) continue;
    // 숨긴 행·열, 메모, 하이퍼링크, 수식(2026-12-16)
    let infoText = "";
    try {
      const rowFirst = new Map(), colFirst = new Map();
      for (const c of cells.slice().sort((p, q) => p.row - q.row || p.col - q.col)) {
        const isTxt = !/^[-+\d.,%\s]+$/.test(c.text);
        if (isTxt && !rowFirst.has(c.row)) rowFirst.set(c.row, c.text);
        if (isTxt && !colFirst.has(c.col)) colFirst.set(c.col, c.text);
      }
      const lines = xlp.sjsExtras(X, ws, r => rowFirst.get(r) || "", c => colFirst.get(c) || "");
      if (lines.length) infoText = `\n\n[시트 '${name}' 화면 밖 정보 — 셀 값 밖의 설정·표시]\n${lines.join("\n")}`;
    } catch (e) { notes.push(`시트 '${name}'의 화면 밖 정보(메모·링크 등)를 읽다 멈춤: ${String(e.message || e).slice(0, 80)}`); }
    const r0 = Math.min(...cells.map(c => c.row)), c0 = Math.min(...cells.map(c => c.col));
    cells.forEach(c => { c.row -= r0; c.col -= c0; });
    parts.push(`${head}\n\n${renderTable(cells, maxR - r0 + 1, maxC - c0 + 1, false)}${infoText}`);
    if (cut) notes.push(`시트 '${name}'는 앞 ${MAX_SHEET_ROWS}행·${MAX_SHEET_COLS}열까지만 읽음`);
  }
  if (!parts.length) throw new Error("엑셀 문서에 값이 있는 시트가 없음");
  try { const hb = xlp.sjsHead(wb); if (hb) parts.unshift(hb); } catch (e) { /* 머리 정보가 없어도 본문은 낸다 */ }
  notes.push(`글 맨 앞에 문서 속성·시트 탭 순서(숨김 상태)·이름 정의가 있고, 시트마다 표 아래 [시트 … 화면 밖 정보]에 숨긴 행·열, 메모, 하이퍼링크 주소, 수식이 있습니다 — 이런 표시로 온 값은 '확인 불가'가 아니라 문서에 있는 값입니다.${hidState.size ? ` 숨긴 시트 ${hidState.size}개도 '(숨긴 시트 …)' 제목으로 읽었습니다.` : ""}${kind === "xls" ? " 구형 xls의 데이터 유효성·조건부 서식·인쇄 머리글/바닥글은 이 읽기에서 꺼내지 않습니다." : ""}`);
  return { kind, text: joinSheets(parts), notes };
}

// ---------------- ZIP 묶음 ----------------
// 게시판이 여러 첨부를 zip 하나로 묶어 주는 경우(2026-11-17 공정위 표준하도급계약서 묶음 — '글로 읽을 수 없는 파일'로 끝남).
// 안의 PDF·한글·오피스 문서를 하나씩 이 모듈로 읽어 '### 파일 N: 이름' 아래에 잇는다.
// 한국 게시판 zip은 파일 이름이 UTF-8 표시 없이 CP949인 경우가 많아, UTF-8로 깨지면 EUC-KR(CP949)로 읽는다.
// 압축 폭탄 대비: 문서 30개, 파일 하나 20MB, 풀어 읽는 합계 60MB, zip 안의 zip은 한 단계만.
const ARCHIVE_MAX_DOCS = 30, ARCHIVE_MAX_FILE = 20 * 1048576, ARCHIVE_MAX_TOTAL = 60 * 1048576;
const ARCHIVE_DOC_EXT = /\.(pdf|hwpx?|docx|xlsx|pptx|doc|xls|ppt|zip|7z|rar|eml|dxf|dwg|xlsb|txt|csv|rtf)$/i;
function zipName(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(u8); } catch (e) { /* UTF-8 아님 */ }
  try { return new TextDecoder("euc-kr").decode(u8); } catch (e) { return Buffer.from(u8).toString("latin1"); }
}
async function loadZip(buf) { return JSZip.loadAsync(buf, { decodeFileName: zipName }).catch(() => null); }
function entrySize(e) { return (e && e._data && Number(e._data.uncompressedSize)) || 0; }
async function archiveToText(zip, depth) {
  const all = Object.values(zip.files).filter(e => !e.dir && !ARCHIVE_JUNK.test(e.name));
  if (!all.length) throw new Error("압축 묶음에 파일이 없음");
  const docsIn = all.filter(e => ARCHIVE_DOC_EXT.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  // 묶음 안 사진·그림 파일(증빙 사진 묶음 등)은 글로 읽지 않고 이름을 번호와 함께 알려 준다 — fetch_page(url, zip_entry=번호나 이름, pdf_pages=[1])로 그림을 받는다(2026-12-12)
  const imgsIn = depth ? [] : archiveImages(all);
  const others = all.filter(e => !ARCHIVE_DOC_EXT.test(e.name) && !ARCHIVE_IMG_EXT.test(e.name));
  const parts = [], notes = [], skipped = [], over = [], imgDocs = [];
  let total = 0, n = 0;
  for (const e of docsIn) {
    const name = e.name.replace(/^.*\//, "") || e.name;
    if (n >= ARCHIVE_MAX_DOCS) { over.push(name); continue; }
    const size = entrySize(e);
    if (size > ARCHIVE_MAX_FILE) { skipped.push(`${name}(너무 큼)`); continue; }
    if (total + size > ARCHIVE_MAX_TOTAL) { over.push(name); continue; }
    let b;
    try { b = await e.async("nodebuffer"); } catch (err) { skipped.push(`${name}(풀지 못함 — 암호 걸린 묶음일 수 있음)`); continue; }
    total += b.length;
    if (/\.(txt|csv)$/i.test(name)) {
      let t = b.toString("utf8"); if (t.includes("\ufffd")) { try { t = new TextDecoder("euc-kr").decode(b); } catch (err) { /* 그대로 */ } }
      n++; parts.push(`### 파일 ${n}: ${e.name}\n\n${tidy(t)}`); continue;
    }
    if (isZip(b) && /\.zip$/i.test(name)) {
      if (depth >= 1) { skipped.push(`${name}(묶음 안의 묶음은 한 단계까지만)`); continue; }
      const inner = await loadZip(b);
      if (!inner) { skipped.push(`${name}(압축을 풀지 못함)`); continue; }
      try {
        const r = await archiveToText(inner, depth + 1);
        n++; parts.push({ head: `### 파일 ${n}: ${e.name} (안의 묶음)`, compose: r.compose }); (r.notes || []).forEach(x => notes.push(`${name} 안: ${x}`));
      } catch (err) { skipped.push(`${name}(${err.message})`); }
      continue;
    }
    try {
      const r = await fileToText(b, depth + 1);
      if (!r || !r.text) { skipped.push(`${name}(글로 읽을 수 없는 형식)`); continue; }
      n++; { const hd = `### 파일 ${n}: ${e.name} (${KIND_LABEL[r.kind] || r.kind})`; parts.push(r.compose ? { head: hd, compose: r.compose } : `${hd}\n\n${r.text}`); }
      (r.notes || []).filter(x => !/^★ 문서 안 그림/.test(x)).forEach(x => notes.push(`${name}: ${x}`));
      // 묶음 안 문서의 그림은 '파일 이름#번호'로 꺼낸다(2026-12-13)
      if (r.docImages) imgDocs.push({ name, full: e.name, n: r.docImages.length });
    } catch (err) { skipped.push(`${name}(${String(err.message || err).slice(0, 120)})`); }
  }
  if (imgDocs.length && imgDocs.length <= ARCHIVE_IMGDOC_EACH) imgDocs.forEach(x => notes.push(`★ ${x.name} 안 그림 ${x.n}개 — 글로 읽지 않아 그림 속 내용은 이 글에 없습니다(그 파일 본문에 [이미지 N]으로 표시). 그림이 답의 근거가 되면 fetch_page(url, zip_entry='${x.full}#N')로 그림을 받아 눈으로 읽으세요.`));
  // 그림 든 문서가 많으면 한 줄로 묶는다 — 같은 안내가 문서 수만큼 되풀이돼 정작 '읽지 않은 문서' 안내가 묻혔다(2026-12-22 공정위 묶음 실측 46줄)
  else if (imgDocs.length) notes.push(`★ 문서 ${imgDocs.length}개 안에 그림 ${imgDocs.reduce((t, x) => t + x.n, 0)}개 — 글로 읽지 않아 그림 속 내용은 이 글에 없습니다(각 파일 본문에 [이미지 N]으로 표시). 그림이 답의 근거가 되면 fetch_page(url, zip_entry='파일 이름#N')로 그림을 받아 눈으로 읽으세요.`);
  // 상한 때문에 읽지 않은 문서는 이름을 모두 알리고 골라 읽는 법을 준다 — 앞 10개만 적어 나머지 이름을 알 수 없었다(2026-12-22)
  if (over.length) notes.unshift(`★ 이 글에 내용이 없는 문서 ${over.length}개 — 한 번에 문서 ${ARCHIVE_MAX_DOCS}개·합계 ${ARCHIVE_MAX_TOTAL / 1048576}MB까지만 읽습니다. 필요하면 fetch_page(url, zip_entry='파일 이름')로 그 파일만 글로 읽으세요(도구에 zip_entry 인자가 보이지 않으면 주소 끝에 #entry=파일 이름): ${over.slice(0, ARCHIVE_OVER_LIST).join(" / ")}${over.length > ARCHIVE_OVER_LIST ? ` … 외 ${over.length - ARCHIVE_OVER_LIST}개` : ""}`);
  const imgNote = imgsIn.length ? `그림 파일 ${imgsIn.length}개(글로 읽지 않음 — fetch_page(url, zip_entry=번호 또는 이름, pdf_pages=[1])로 한 장씩 그림을 받아 눈으로 읽는다. 묶음 안 PDF의 쪽 그림은 zip_entry=파일 이름, pdf_pages=[쪽]): ${imgsIn.slice(0, ARCHIVE_IMG_LIST).map((e, i) => `${i + 1}) ${e.name}`).join(" / ")}${imgsIn.length > ARCHIVE_IMG_LIST ? ` … 외 ${imgsIn.length - ARCHIVE_IMG_LIST}개(번호는 이름순으로 이어짐)` : ""}` : "";
  if (!n && imgsIn.length) {
    const notes0 = [];
    if (skipped.length) notes0.push(`읽지 못한 파일 ${skipped.length}개: ${skipped.slice(0, 10).join(", ")}${skipped.length > 10 ? " …" : ""}`);
    return { kind: "zip", text: `압축 묶음 안 파일 ${all.length}개 — 글로 읽을 문서는 없고 ${imgNote}`, notes: notes0, zipImages: imgsIn.map(e => e.name) };
  }
  if (!n) throw new Error(`압축 묶음 안에서 읽을 수 있는 문서를 찾지 못함${skipped.length ? ` — ${skipped.slice(0, 5).join(", ")}` : ""}${others.length ? ` / 그 밖의 파일 ${others.length}개(${others.slice(0, 3).map(e => e.name.replace(/^.*\//, "")).join(", ")})` : ""}`);
  // 묶음이 크면(실측: 표준하도급계약서 28개 155만 자) 앞에서부터 이어 읽기만으로는 원하는 파일에 닿기 어렵다 —
  // 파일마다 시작 위치(start)를 맨 앞 목차에 적어 바로 건너뛰게 한다. 목차 길이가 위치를 바꾸므로 값이 멈출 때까지 다시 센다.
  const lead = `압축 묶음 안 파일 ${all.length}개 중 문서 ${n}개를 읽음`;
  const names = parts.map(x => (typeof x === "string" ? x.split("\n")[0] : x.head).replace(/^### /, ""));
  // base = 이 묶음 글이 전체 글에서 시작하는 위치. 안의 묶음 목차도 전체 글 기준 위치를 적는다 — 전에는 안쪽 글 기준이라 start로 넣으면 다른 문서로 갔다(2026-12-22)
  const compose = base => {
    let head = lead, prev = "", body = parts;
    for (let k = 0; k < 8 && head !== prev; k++) {
      prev = head;
      let pos = base + head.length + 2;
      const toc = [];
      body = parts.map((x, i) => {
        const t = typeof x === "string" ? x : `${x.head}\n\n${x.compose(pos + x.head.length + 2)}`;
        toc.push(`- ${names[i]} — start=${pos}`); pos += t.length + 2; return t;
      });
      head = parts.length > 1 ? `${lead}. 파일별 시작 위치(이 위치를 start로 넣으면 그 파일부터 읽음):\n${toc.join("\n")}` : lead;
    }
    return `${head}\n\n${body.join("\n\n")}`;
  };
  if (skipped.length) notes.push(`읽지 못한 파일 ${skipped.length}개: ${skipped.slice(0, 10).join(", ")}${skipped.length > 10 ? " …" : ""}`);
  if (others.length) notes.push(`문서가 아니라 읽지 않은 파일 ${others.length}개: ${others.slice(0, 5).map(e => e.name.replace(/^.*\//, "")).join(", ")}${others.length > 5 ? " …" : ""}`);
  if (imgNote) notes.push(imgNote);
  return { kind: "zip", text: compose(0), compose, notes, zipImages: imgsIn.length ? imgsIn.map(e => e.name) : undefined };
}
// 묶음 안 그림 파일(이름순) — 번호는 이 순서의 1부터
const ARCHIVE_IMG_EXT = /\.(jpe?g|png|gif|webp|bmp)$/i;
const ARCHIVE_IMG_LIST = 200, ARCHIVE_OVER_LIST = 200, ARCHIVE_IMGDOC_EACH = 3;
function archiveImages(all) { return all.filter(e => ARCHIVE_IMG_EXT.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, "ko", { numeric: true })); }
// 묶음 안 파일 이름으로 하나를 찾는다(안의 묶음 한 단계까지) — 정확한 경로 → 끝 이름 → 띄어쓰기·대소문자 무시 → 이름 일부 순.
// 같은 단계에서 여럿이 맞으면 고르지 않고 후보를 알린다(엉뚱한 파일을 읽고 답하지 않게). 2026-12-22 — 문서가 30개를 넘는 묶음에서 나머지를 읽을 길이 없었다.
const ARCHIVE_JUNK = /(^|\/)__MACOSX\/|(^|\/)\._|(^|\/)(Thumbs\.db|\.DS_Store)$/i;
async function openArchive(buf) {
  if (isZip(buf)) return loadZip(buf);
  if (fmts.is7z(buf) || fmts.isRar(buf)) { const z = new JSZip(); for (const f of await fmts.unpack7z(buf, fmts.is7z(buf) ? "7z" : "rar")) z.file(f.name, f.buf); return z; }
  return null;
}
async function findEntry(zip, key) {
  const base = x => x.replace(/^.*\//, ""), norm = x => x.normalize("NFC").toLowerCase().replace(/\s+/g, "");
  const k = String(key == null ? "" : key).trim();
  const list = Object.values(zip.files).filter(e => !e.dir && !ARCHIVE_JUNK.test(e.name)).map(e => ({ e, name: e.name, path: e.name }));
  const tests = [x => x.path === k || x.name === k, x => base(x.name) === k, x => norm(x.path) === norm(k) || norm(base(x.name)) === norm(base(k))];
  const one = (arr, t) => { const m = arr.filter(t); if (m.length > 1) throw new Error(`'${k.slice(0, 80)}'에 맞는 파일이 ${m.length}개 — 하나를 골라 이름을 그대로 넣으세요: ${m.slice(0, 20).map(x => x.path).join(" / ")}${m.length > 20 ? " …" : ""}`); return m[0] || null; };
  if (!k) throw new Error("zip_entry에 파일 이름이 없음");
  for (const t of tests) { const m = one(list, t); if (m) return m; }
  const all = list.slice(); let total = 0;
  for (const x of list.filter(x => /\.(zip|7z|rar)$/i.test(x.name))) {
    const size = entrySize(x.e); if (size > ARCHIVE_MAX_FILE || total + size > ARCHIVE_MAX_TOTAL) continue;
    total += size;
    let iz = null; try { iz = await openArchive(await x.e.async("nodebuffer")); } catch (err) { iz = null; }
    if (iz) for (const e of Object.values(iz.files)) if (!e.dir && !ARCHIVE_JUNK.test(e.name)) all.push({ e, name: e.name, path: `${x.name} › ${e.name}` });
  }
  for (const t of tests) { const m = one(all, t); if (m) return m; }
  const nk = norm(k); const m = nk.length >= 2 ? one(all, x => norm(x.path).includes(nk)) : null;
  if (m) return m;
  const imgs = archiveImages(list.map(x => x.e));
  throw new Error(`묶음 안에서 '${k.slice(0, 80)}'을 찾지 못함 — ${imgs.length ? `그림 파일 ${imgs.length}개(번호 1~${imgs.length}), ` : ""}전체 ${all.length}개: ${all.slice(0, 20).map(x => x.path).join(" / ")}${all.length > 20 ? " …" : ""}`);
}
async function entryBuf(x) {
  if (entrySize(x.e) > ARCHIVE_MAX_FILE) throw new Error(`${x.name}: 파일이 너무 큼`);
  try { return await x.e.async("nodebuffer"); } catch (err) { throw new Error(`${x.name}: 풀지 못함(암호 걸린 묶음일 수 있음)`); }
}
// 묶음에서 이름으로 고른 파일 하나 → { name, path, buf } (그 파일만 글로 읽을 때)
async function pickEntry(buf, key) {
  const zip = await openArchive(buf);
  if (!zip || zip.file("[Content_Types].xml") || zip.file("Contents/section0.xml")) throw new Error("압축 묶음(zip·7z·rar)이 아님 — 문서 안 그림이면 zip_entry에 [이미지 N]의 번호를 넣는다");
  const x = await findEntry(zip, key);
  return { name: x.name, path: x.path, buf: await entryBuf(x) };
}
// 묶음 안 파일 하나를 꺼낸다 — key: 그림 번호(1부터, 이름순) 또는 파일 이름(경로 포함·끝 이름·대소문자 무시 순으로 맞춤)
async function zipEntry(buf, key) {
  { const ok = oleKind(buf); if (ok === "ppt" || ok === "doc") buf = await convertOld(buf, ok); }
  if (isZip(buf)) { const plain = await hwp.hwpxUnlockBuffer(buf); if (plain) buf = plain; } // 배포용 HWPX는 풀어서 그림을 꺼낸다(2026-12-18)
  const zip = await openArchive(buf);
  // 워드·파워포인트·엑셀·한글 문서면 글 결과의 [이미지 N] 번호로 문서 안 그림을 꺼낸다(2026-12-13)
  const isDoc = zip ? !!(zip.file("word/document.xml") || zip.file("xl/workbook.xml") || zip.file("Contents/section0.xml") || Object.keys(zip.files).some(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))) : isOle(buf);
  if (isDoc) return docImageEntry(buf, zip, key);
  // 묶음 안 문서의 그림: '파일 이름#번호'
  { const m = /^(.+)#(\d+)$/.exec(String(key == null ? "" : key).trim());
    if (zip && m) { const inner = await findEntry(zip, m[1]); const ib = await entryBuf(inner); const iz = isZip(ib) ? await loadZip(ib) : null;
      const r = await docImageEntry(ib, iz, m[2]); return { ...r, name: `${inner.path} › ${r.name}` }; } }
  if (!zip) throw new Error("압축 묶음(zip)이 아님 — zip_entry는 zip 주소와 워드·파워포인트·엑셀·한글 문서 주소에만 쓴다");
  const imgs = archiveImages(Object.values(zip.files).filter(e => !e.dir && !ARCHIVE_JUNK.test(e.name)));
  const k = String(key == null ? "" : key).trim();
  const byNo = /^\d+$/.test(k) ? imgs[Number(k) - 1] : null;
  const x = byNo ? { e: byNo, name: byNo.name, path: byNo.name } : await findEntry(zip, k);
  return { name: x.path, buf: await entryBuf(x), images: imgs.length, index: imgs.indexOf(x.e) + 1 };
}

// 문서 안 그림 하나를 꺼낸다 — key: 글 결과의 [이미지 N] 번호(1부터)
async function docImageEntry(buf, zip, key) {
  const k = String(key == null ? "" : key).trim();
  const f = await fileToText(buf);
  const list = (f && f.docImages) || [];
  if (!list.length) throw new Error("이 문서에는 꺼낼 그림이 없음(글 결과에 [이미지 N] 표시가 없음)");
  if (!/^\d+$/.test(k) || Number(k) < 1 || Number(k) > list.length) throw new Error(`그림 번호는 1~${list.length} — 글 결과의 [이미지 N] 번호를 넣는다`);
  const it = list[Number(k) - 1];
  let b;
  if (zip) {
    const e = zip.file(it); if (!e) throw new Error(`문서 안에서 그림 '${it}'을 찾지 못함`);
    if (entrySize(e) > ARCHIVE_MAX_FILE) throw new Error(`${it}: 그림이 너무 큼`);
    b = await e.async("nodebuffer");
  } else b = hwp.hwpImage(buf, it);
  const name = typeof it === "string" ? it : it.path;
  return { name, buf: b, images: list.length, index: Number(k) };
}

// buf → { kind, text, notes } / 이 모듈이 다루지 않는 형식이면 null / 읽다 실패하면 throw
// 문서 안 EMF·WMF 그림의 글자를 [이미지 N] 아래에 넣는다(2026-12-14 — 엑셀에서 붙인 표·차트 그림의 숫자를 쪽 그림 없이 읽게)
async function fileToText(buf, depth) {
  const r = await fileToTextBase(buf, depth);
  if (!r || r.converted || !r.docImages || !r.docImages.length) return r;
  try { return await withVectorText(buf, r); } catch (e) { return r; }
}
async function withVectorText(buf, r) {
  const nameOf = it => typeof it === "string" ? it : (it && it.path) || "";
  const want = r.docImages.map((it, i) => ({ it, n: i + 1 })).filter(x => /\.(emf|wmf)$/i.test(nameOf(x.it)));
  if (!want.length) return r;
  let zip = null;
  if (r.kind !== "hwp") { const plain = r.kind === "hwpx" ? await hwp.hwpxUnlockBuffer(buf) : buf; zip = await JSZip.loadAsync(plain || buf); }
  let text = r.text, total = 0; const done = [], cut = [];
  for (const { it, n } of want) {
    if (total > 40000) break;
    let b = null;
    try { b = zip ? (zip.file(nameOf(it)) ? await zip.file(nameOf(it)).async("nodebuffer") : null) : hwp.hwpImage(buf, it); } catch (e) { b = null; }
    const v = b && vectortext.vectorText(b, nameOf(it));
    if (!v) continue;
    const re = new RegExp(`\\[이미지 ${n}\\](?!\\d)`);
    if (!re.test(text)) continue;
    const block = `[이미지 ${n}]\n[이미지 ${n} — 그림 속 글(${/\.wmf$/i.test(nameOf(it)) ? "WMF" : "EMF"}에 저장된 글자, 위치로 줄·칸을 맞춤 — 칸은 ' | ')]\n${v.lines.join("\n")}${v.cut ? "\n…(그림 속 글이 길어 앞부분만)" : ""}\n[그림 속 글 끝]\n`;
    text = text.replace(re, block); total += block.length; done.push(n); if (v.cut) cut.push(n);
  }
  if (!done.length) return r;
  const notes = (r.notes || []).map(x => x.replace(/ 이미지 ([0-9()A-Z·]+)은 그림으로 보여 줄 수 없는 형식입니다\./, (all, list) => {
    const rest = list.split("·").filter(t => !done.includes(Number(t.replace(/\(.*$/, ""))));
    return rest.length ? ` 이미지 ${rest.join("·")}은 그림으로 보여 줄 수 없는 형식입니다.` : "";
  }));
  notes.push(`★ EMF·WMF 그림 ${done.length}개(이미지 ${done.join("·")})는 그림 안에 저장된 글자를 [이미지 N — 그림 속 글] 아래에 넣었습니다 — 엑셀에서 붙인 표·차트 그림의 숫자는 이 글을 근거로 쓰세요(쪽 그림을 눈으로 읽는 것보다 정확). ` +
    `칸은 글자 위치로 맞춘 것이라, 열이 많은 표는 머리 줄의 열 이름과 대조하고 칸이 어긋나 보이면 그 쪽을 pdf_pages로 확인하세요. 차트 그림은 눈금·범례·값 표시가 섞여 나오므로 막대·선의 모양이 필요하면 쪽 그림으로 봅니다. 답에 쓸 때는 출처 줄에 '문서 그림 속 글(이미지 N)'로 적습니다.` +
    (cut.length ? ` 이미지 ${cut.join("·")}은 글이 길어 앞부분만 넣었습니다.` : ""));
  return { ...r, text, notes, vectorImages: done };
}
async function fileToTextBase(buf, depth) {
  buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  depth = depth || 0;
  if (isPdf(buf)) return pdfToText(buf);
  // 2026-12-18 더 읽는 형식 — 7z·RAR 묶음, 메일(.eml), CAD 도면(.dxf), 암호 걸린 오피스 문서
  if (depth < 4 && (fmts.is7z(buf) || fmts.isRar(buf))) {
    const ext = fmts.is7z(buf) ? "7z" : "rar";
    const files = await fmts.unpack7z(buf, ext);
    const z = new JSZip();
    for (const f of files) z.file(f.name, f.buf);
    const r = await archiveToText(z, depth);
    return r ? { ...r, notes: [`${ext === "7z" ? "7z" : "RAR"} 묶음을 풀어 안의 파일 ${files.length}개를 읽었습니다(zip 묶음과 같은 방식).`].concat(r.notes || []) } : r;
  }
  if (dwg.isDwg(buf)) return dwg.cadToText(buf, "dwg");
  if (fmts.isDxf(buf) === "binary") return dwg.cadToText(buf, "dxf");
  if (fmts.isDxf(buf)) return fmts.dxfToText(buf);
  if (rtf.isRtf(buf)) return rtf.rtfToText(buf);
  if (depth < 4 && fmts.isEml(buf)) return fmts.emlToText(buf, (b, d) => fileToText(b, d), depth);
  if (fmts.isEncryptedOoxml(buf)) {
    const plain = await fmts.decryptOoxml(buf);
    const r = await fileToText(plain, depth);
    return r ? { ...r, notes: ["암호가 걸린 오피스 문서를 password 인자의 암호로 풀어 읽었습니다."].concat(r.notes || []) } : r;
  }
  if (isZip(buf)) {
    const zip = await loadZip(buf);
    if (!zip) return null;
    if (zip.file("word/document.xml")) return docxToText(zip);
    if (zip.file("xl/workbook.xml")) return xlsxToText(zip);
    if (Object.keys(zip.files).some(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))) return pptxToText(zip);
    if (zip.file("xl/workbook.bin")) { const r = sheetjsToText(buf, "xlsb"); if (r) return r; throw new Error("엑셀 바이너리 통합문서(.xlsb)를 읽지 못함"); }
    // 오피스 문서 틀([Content_Types].xml)인데 위 형식이 아니면 묶음이 아니다(예: 매크로·템플릿 변종) — 묶음으로 풀지 않는다
    if (zip.file("[Content_Types].xml") && !zip.file("Contents/section0.xml")) throw new Error("읽지 못하는 오피스 문서 형식 — 같은 내용의 PDF·HWP·.docx·.xlsx 첨부가 있으면 그쪽을 읽으세요");
    // 한글(HWPX)도 zip 구조 — mimetype·Contents/가 있으면 아래 한글 처리로 넘긴다
    const isHwpx = !!zip.file("Contents/section0.xml") || Object.keys(zip.files).some(n => /^Contents\//.test(n));
    if (!isHwpx) return archiveToText(zip, depth);
  }
  const h = await hwp.hwpToText(buf);
  if (h) return { kind: h.kind, text: h.text, notes: (h.notes || []).concat(docimg.imageNotes(h.images || [], h.charts || 0, h.noValue || 0)), docImages: h.images && h.images.length ? h.images : undefined };
  if (isOle(buf)) { const x = sheetjsToText(buf, "xls"); if (x) return x; }
  { const ok = oleKind(buf);
    if (ok === "ppt" || ok === "doc") {
      const conv = await convertOld(buf, ok);
      const r = await fileToText(conv, depth);
      if (r) {
        // 바꾼 파일의 사용자 지정 속성 '없음'은 원본에 없다는 뜻이 아닐 수 있다(변환에서 빠질 수 있음)
        const text = String(r.text).replace("- 사용자 지정 속성: 없음(이 파일에 기록된 사용자 지정 속성이 없음)", "- 사용자 지정 속성: 바꾼 파일에는 없음(구형 원본에 있었는지는 이 결과로 확인하지 못함)");
        return { ...r, text, kind: ok, notes: [OLD_NOTE[ok]].concat(r.notes || []), converted: true };
      }
    } }
  if (isOle(buf)) throw new Error("읽지 못하는 구형 오피스 형식 — 같은 내용의 PDF·HWP·새 형식(.docx·.xlsx·.pptx) 첨부가 있으면 그쪽을 읽으세요");
  return null;
}

// PDF 쪽 그림(PNG) — 표 칸을 복원하지 못했을 때 눈으로 확인하는 다음 경로(2026-11-07). 한 번에 최대 3쪽.
// 표 확인 필요 표시 대상인지: 칸이 섞이면 답이 틀어질 '값'이 4개 이상 든 구역만 표시한다(2026-11-07).
// 값 = 천 단위 쉼표 숫자·소수·백분율·괄호/△ 음수·시각(13:00). 연도·쪽 번호 같은 맨 정수와 날짜는 세지 않는다.
// 숫자 없는 글상자·장식 선 구역(디자인형 보고서 94쪽에서 확인 필요 113개)은 경고 없이 일반 글로 낸다.
const VALUE_TOK = /^[-–−+(△▲▼▽]?(\d{1,3}(,\d{3})+(\.\d+)?|\d+\.\d+|\d+(\.\d+)?%p?|\d{1,2}:\d{2})[%)]*[↑↓]?\)?$/;
function valueCount(lines) {
  let n = 0;
  for (const l of lines) {
    const t = String(l).replace(/\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?/g, " ").replace(/\d{2,4}-\d{3,4}-\d{4}/g, " ");
    for (const w of t.split(/[\s|~]+/)) if (VALUE_TOK.test(w.replace(/[,\]]+$/, "").replace(/^\[/, ""))) n++;
  }
  return n;
}

// 쪽 그림의 CJK 글꼴: PDF에 글꼴이 들어 있지 않은 일본어·한국어 글자는 서버에 글꼴이 없어 네모(□)로 그려졌다
// (도요타 결산단신 머리글 실측). Noto Sans JP·KR을 등록하고 기본 글꼴 이름(sans-serif·serif 등)에 걸어 둔다.
let fontsReady = null;
async function ensureCjkFonts() {
  if (fontsReady) return fontsReady;
  fontsReady = (async () => {
    try {
      const { GlobalFonts } = await import("@napi-rs/canvas");
      const path = require("path"); const dir = path.join(__dirname, "..", "assets", "fonts");
      for (const [file, fam] of [["NotoSansKR_400Regular.ttf", "Noto Sans KR"], ["NotoSansJP_400Regular.ttf", "Noto Sans JP"]]) {
        const fp = path.join(dir, file);
        if (require("fs").existsSync(fp)) GlobalFonts.registerFromPath(fp, fam);
      }
      for (const alias of ["sans-serif", "serif", "monospace", "Arial", "Helvetica", "Times New Roman", "MS Gothic", "MS Mincho", "Malgun Gothic", "Batang", "Gulim", "Dotum"]) {
        try { GlobalFonts.setAlias("Noto Sans JP", alias); } catch (e) { /* 무시 */ }
      }
      return true;
    } catch (e) { return false; }
  })();
  return fontsReady;
}

// 쪽 그림 해상도: 긴 변 PAGE_IMG_EDGE 화소(기본 2000)를 목표로 그린다 — 1.5배(A4 892×1262)로는 표 안 작은 체크 표시·각주 숫자를 읽기 빠듯했다
// (2026-12-12 업무 에이전트 시험). 그림 합계가 PAGE_IMG_BYTES(기본 2.6MB — base64로 3.5MB, 함수 응답 한도 4.5MB 안)를 넘으면 배율을 낮춰 다시 그린다.
const PAGE_IMG_EDGE = Math.max(900, Math.min(3000, Number(process.env.PAGE_IMG_EDGE) || 2000));
const PAGE_IMG_BYTES = Math.max(500000, Number(process.env.PAGE_IMG_BYTES) || 2600000);
async function renderPdfPages(buf, pages, scale) {
  await ensureCjkFonts();
  const { getDocumentProxy, renderPageAsImage } = await import("unpdf");
  const doc = await getDocumentProxy(new Uint8Array(buf), PDF_OPTS);
  const want = pages.slice(0, 3);
  let k = 1, out = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    out = [];
    for (const p of want) {
      if (!Number.isInteger(p) || p < 1 || p > doc.numPages) { out.push({ page: p, error: `쪽 번호가 범위 밖(전체 ${doc.numPages}쪽)` }); continue; }
      let sc = scale || 1.5;
      if (!scale) {
        try {
          const vp = (await doc.getPage(p)).getViewport({ scale: 1 });
          sc = Math.max(1, Math.min(4, PAGE_IMG_EDGE / Math.max(vp.width, vp.height, 1)));
        } catch { sc = 2; }
      }
      const png = await renderPageAsImage(doc, p, { canvasImport: () => import("@napi-rs/canvas"), scale: sc * k });
      out.push({ page: p, png: Buffer.from(png), scale: Math.round(sc * k * 100) / 100 });
    }
    const total = out.reduce((n, i) => n + (i.png ? i.png.length : 0), 0);
    if (total <= PAGE_IMG_BYTES) break;
    k *= Math.max(0.5, Math.min(0.85, Math.sqrt(PAGE_IMG_BYTES / total) * 0.95));
  }
  return { total: doc.numPages, images: out };
}

// 그림 파일을 눈으로 볼 크기로(긴 변 PAGE_IMG_EDGE까지 줄임, PNG·JPEG는 작으면 그대로)
async function imageForView(buf) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const img = await fmts.loadImageSafe(buf); // TIFF·JPEG 2000을 그대로 넘기면 프로세스가 죽는다(formats.js)
  const k = Math.min(1, PAGE_IMG_EDGE / Math.max(img.width, img.height, 1));
  const isPng = buf[0] === 0x89 && buf[1] === 0x50, isJpg = buf[0] === 0xff && buf[1] === 0xd8;
  if (k === 1 && (isPng || isJpg) && buf.length <= PAGE_IMG_BYTES) return { buf, mime: isPng ? "image/png" : "image/jpeg", w: img.width, h: img.height };
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const cv = createCanvas(w, h); cv.getContext("2d").drawImage(img, 0, 0, w, h);
  return { buf: cv.toBuffer("image/jpeg", 88), mime: "image/jpeg", w, h };
}

const KIND_LABEL = { xlsb: "엑셀 문서(바이너리)", xls: "엑셀 문서(구형)", ppt: "파워포인트 문서(구형)", doc: "워드 문서(구형)", zip: "압축 묶음", pdf: "PDF 문서", docx: "워드 문서", xlsx: "엑셀 문서", pptx: "파워포인트 문서", hwp: "한글 문서", hwpx: "한글 문서", ocr: "스캔 PDF 글자 인식" };

// 오피스 문서 종류(쪽 그림을 Office 화면 확인 서버로 받을 수 있는 형식) — 아니면 null
async function officeKind(buf) {
  if (!isZip(buf)) return null;
  const zip = await loadZip(buf); if (!zip) return null;
  if (zip.file("word/document.xml")) return "docx";
  if (zip.file("xl/workbook.xml")) return "xlsx";
  if (Object.keys(zip.files).some(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))) return "pptx";
  return null;
}

module.exports = { officeKind, oleKind, _chart: { parseChart }, fileToText, isPdf, KIND_LABEL, renderTable, renderPdfPages, imageForView, zipEntry, pickEntry, _test: { pdfToText, docxBody, xlsxToText, pptxSlide, colIndex, cellRef, serialToDate, archiveToText, sheetjsToText, joinSheets, pctDecimals, formatPct, plainNumber, zipName } };
