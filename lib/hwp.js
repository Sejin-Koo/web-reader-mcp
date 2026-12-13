// 한글 문서(HWP·HWPX)를 글로 바꾼다 — 본문 문단과 표(마크다운 표)를 순서대로.
//
// 왜: 공공기관 보도자료·법령 별표·서식은 첨부가 HWP인 경우가 대부분인데, 웹 읽기 도구(Tavily·Nimble)는
// HWP를 글로 바꾸지 못한다. 표가 본체(명단·금액·부과기준)인 문서가 많아 표를 셀 단위로 살려 낸다.
//
// HWP 5.x(OLE 복합문서): BodyText/Section* 스트림(압축이면 raw deflate)을 레코드로 읽는다.
//   레코드 머리 4바이트 = tagId(10비트)·level(10비트)·size(12비트, 0xFFF면 다음 4바이트가 크기).
//   문단 글자는 PARA_TEXT(UTF-16LE). 표는 CTRL_HEADER('tbl ') 아래 TABLE + 셀마다 LIST_HEADER(셀 주소·병합) + 문단들.
// HWPX(zip): Contents/section*.xml의 hp:p·hp:t·hp:tbl·hp:tc(hp:cellAddr·hp:cellSpan).
// 배포용·암호 문서는 본문이 암호화돼 읽지 않는다(사유를 돌려준다).

const zlib = require("zlib");
const CFB = require("cfb");
const JSZip = require("jszip");

const TAG = { PARA_HEADER: 66, PARA_TEXT: 67, CTRL_HEADER: 71, LIST_HEADER: 72, TABLE: 77, SHAPE_PICTURE: 85, BIN_DATA: 18, EQEDIT: 88 };
const docimg = require("./docimg");
function parseChart(x) { return require("./docs")._chart.parseChart(x); } // docs.js가 이 파일을 먼저 불러 순환 — 쓸 때 불러온다

function isOle(buf) { return buf.length > 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0; }
function isZip(buf) { return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; }

function cleanCell(s) { return String(s || "").trim().replace(/\s*\n\s*/g, " / ").replace(/\|/g, "\\|").replace(/[ \t]+/g, " ").trim(); }

// grid: [{row, col, rowSpan, colSpan, text}], 병합된 칸은 왼쪽 위 칸에만 글을 두고 나머지는 비운다
function gridToMarkdown(cells, nRows, nCols) {
  if (!cells.length) return "";
  const R = Math.max(nRows || 0, ...cells.map(c => c.row + Math.max(1, c.rowSpan || 1)));
  let C = Math.max(nCols || 0, ...cells.map(c => c.col + Math.max(1, c.colSpan || 1)));
  if (R > 2000 || C > 100) return cells.map(c => cleanCell(c.text)).filter(Boolean).join("\n");
  const g = Array.from({ length: R }, () => Array(C).fill(""));
  for (const c of cells) if (c.row < R && c.col < C) g[c.row][c.col] = cleanCell(c.text);
  // 병합 때문에 생긴 빈 열은 뺀다(모든 행이 빈 열)
  const keep = []; for (let j = 0; j < C; j++) if (g.some(r => r[j])) keep.push(j);
  if (keep.length && keep.length < C) { for (let i = 0; i < R; i++) g[i] = keep.map(j => g[i][j]); C = keep.length; }
  if (C === 1) return g.map(r => r[0]).filter(Boolean).join("\n"); // 1열 표는 글상자처럼 쓰인 경우가 많다
  const lines = g.map(r => "| " + r.join(" | ") + " |");
  lines.splice(1, 0, "|" + Array(C).fill(" --- ").join("|") + "|");
  return lines.join("\n");
}

// ---------------- HWP 5.x ----------------
function readRecords(buf) {
  const recs = []; let p = 0;
  while (p + 4 <= buf.length) {
    const h = buf.readUInt32LE(p); p += 4;
    const tag = h & 0x3ff, level = (h >>> 10) & 0x3ff; let size = (h >>> 20) & 0xfff;
    if (size === 0xfff) { if (p + 4 > buf.length) break; size = buf.readUInt32LE(p); p += 4; }
    if (p + size > buf.length) break;
    recs.push({ tag, level, data: buf.subarray(p, p + size) });
    p += size;
  }
  return recs;
}

// PARA_TEXT → 글. 제어문자: 확장·인라인 제어는 8 WCHAR, 문자 제어는 1 WCHAR
const EXT_INLINE = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
function paraText(data) {
  let out = ""; let i = 0; const n = Math.floor(data.length / 2);
  while (i < n) {
    const ch = data.readUInt16LE(i * 2);
    if (ch < 32) {
      if (EXT_INLINE.has(ch)) { if (ch === 9) out += "\t"; i += 8; continue; }
      if (ch === 10) out += "\n";
      else if (ch === 24) out += "-";
      else if (ch === 30 || ch === 31) out += " ";
      i += 1; continue;
    }
    out += String.fromCharCode(ch); i += 1;
  }
  return out;
}

function ctrlId(data) {
  if (data.length < 4) return "";
  const v = data.readUInt32LE(0);
  return String.fromCharCode((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
}

// 레코드 배열을 문단 단위로 걷는다. 표는 그 표가 들어 있는 문단 글 뒤에 둔다.
function walkParas(recs, start, end, baseLevel, ctx) {
  const out = [];
  let i = start;
  while (i < end) {
    const r = recs[i];
    if (r.tag === TAG.PARA_HEADER && r.level === baseLevel) {
      // 이 문단의 범위: 다음 같은 수준 PARA_HEADER(또는 더 얕은 레코드) 전까지
      let j = i + 1;
      while (j < end && !(recs[j].level <= baseLevel)) j++;
      let text = "", pics = ""; const tables = [];
      for (let k = i + 1; k < j; k++) {
        const c = recs[k];
        if (c.tag === TAG.PARA_TEXT && c.level === baseLevel + 1) text += paraText(c.data);
        else if (c.tag === TAG.CTRL_HEADER && c.level === baseLevel + 1 && ctrlId(c.data) === "tbl ") {
          let m = k + 1; while (m < j && recs[m].level > c.level) m++;
          tables.push(readTable(recs, k + 1, m, c.level + 1, ctx));
          k = m - 1;
        } else if (ctx && c.tag === TAG.CTRL_HEADER && c.level === baseLevel + 1 && ctrlId(c.data) === "gso ") {
          // 그리기 개체 안의 그림(SHAPE_COMPONENT_PICTURE — 71바이트 위치에 BinData 번호, pyhwp 시료로 확인) → [이미지 N] (2026-12-13)
          let m = k + 1; while (m < j && recs[m].level > c.level) m++;
          for (let q = k + 1; q < m; q++) if (recs[q].tag === TAG.SHAPE_PICTURE && recs[q].data.length >= 73) pics += ctx.img(recs[q].data.readUInt16LE(71));
          // 글상자·도형 안 글과 캡션(2026-12-13 — 전에는 말없이 빠짐, pyhwp 시료 textbox·shaperect로 확인): 개체 안 LIST_HEADER마다 그 아래 문단을 읽는다.
          // 개체 바로 아래(레벨 +1) 목록은 캡션, 더 깊은 목록은 도형 안 글
          for (let q = k + 1; q < m; q++) {
            const L = recs[q]; if (L.tag !== TAG.LIST_HEADER) continue;
            let e = q + 1; while (e < m && !(recs[e].level < L.level) && !(recs[e].tag === TAG.LIST_HEADER && recs[e].level <= L.level)) e++;
            const t = walkParas(recs, q + 1, e, L.level, ctx).join(" / ").trim();
            if (t) pics += ` [${L.level === c.level + 1 ? "캡션" : "도형 글"}: ${t}] `;
          }
        } else if (c.tag === TAG.CTRL_HEADER && c.level === baseLevel + 1 && ctrlId(c.data) === "eqed") {
          // 수식(EQEDIT: 속성 4바이트 · 스크립트 길이 2바이트 · 스크립트 UTF-16) → [수식: 스크립트] — 시료가 없어 글이 정상일 때만 쓴다
          let m = k + 1; while (m < j && recs[m].level > c.level) m++;
          let eq = "";
          for (let q = k + 1; q < m; q++) if (recs[q].tag === TAG.EQEDIT && recs[q].data.length >= 6) {
            const n = recs[q].data.readUInt16LE(4);
            if (n > 0 && 6 + n * 2 <= recs[q].data.length) eq = recs[q].data.subarray(6, 6 + n * 2).toString("utf16le");
          }
          pics += eq && !/[\u0000-\u0008\uFFFD]/.test(eq) ? ` [수식: ${eq.replace(/\s+/g, " ").trim()}] ` : " [수식] ";
          if (ctx.eq) ctx.eq();
        }
      }
      const t = (text.replace(/\r/g, "").trim() + (pics ? " " + pics.replace(/\s+/g, " ").trim() : "")).trim();
      if (t) out.push(t);
      for (const tb of tables) if (tb) out.push(tb);
      i = j;
    } else i++;
  }
  return out;
}

function readTable(recs, start, end, lvl, ctx) {
  let nRows = 0, nCols = 0, seenTable = false; const cells = [], caps = [];
  for (let k = start; k < end; k++) {
    const r = recs[k];
    if (r.tag === TAG.TABLE && r.level === lvl && r.data.length >= 8) { nRows = r.data.readUInt16LE(4); nCols = r.data.readUInt16LE(6); seenTable = true; }
    // 표 캡션: TABLE 레코드 앞의 목록(2026-12-13 — 전에는 칸으로 잘못 섞임, pyhwp 시료 table-caption으로 확인)
    if (r.tag === TAG.LIST_HEADER && r.level === lvl && !seenTable) {
      let m = k + 1; while (m < end && !(recs[m].tag === TAG.LIST_HEADER && recs[m].level === lvl) && !(recs[m].tag === TAG.TABLE && recs[m].level === lvl) && recs[m].level >= lvl) m++;
      const t = walkParas(recs, k + 1, m, lvl, ctx).join(" / ").trim(); if (t) caps.push(t);
      k = m - 1; continue;
    }
    if (r.tag === TAG.LIST_HEADER && r.level === lvl) {
      // LIST_HEADER: 문단 수(2) · 여분(2) · 속성(4) · [셀] 열 주소(2) · 행 주소(2) · 열 병합(2) · 행 병합(2) · …
      // (실측 2026-10-23 법제처 별표 HWP 3건: 셀 주소는 8바이트 위치. pyhwp의 ListHeader 정의와 같다)
      const d = r.data;
      let addr = d.length >= 16 ? { col: d.readUInt16LE(8), row: d.readUInt16LE(10), colSpan: d.readUInt16LE(12), rowSpan: d.readUInt16LE(14) } : null;
      if (!addr || addr.colSpan < 1 || addr.rowSpan < 1 || addr.colSpan > 200 || addr.rowSpan > 2000) addr = { col: 0, row: cells.length, colSpan: 1, rowSpan: 1 };
      let m = k + 1; while (m < end && !(recs[m].tag === TAG.LIST_HEADER && recs[m].level === lvl) && recs[m].level >= lvl) m++;
      const text = walkParas(recs, k + 1, m, lvl, ctx).join("\n");
      cells.push({ ...addr, text });
      k = m - 1;
    }
  }
  const md = gridToMarkdown(cells, nRows, nCols);
  return caps.length ? `[캡션: ${caps.join(" / ")}]\n${md}` : md;
}

function parseHwp5(buf) {
  const cfb = CFB.read(buf, { type: "buffer" });
  const header = CFB.find(cfb, "FileHeader");
  if (!header) throw new Error("HWP 파일 머리를 찾지 못함");
  const hb = Buffer.from(header.content);
  if (!hb.subarray(0, 17).toString("latin1").startsWith("HWP Document File")) throw new Error("HWP 형식이 아님");
  const props = hb.readUInt32LE(36);
  if (props & 2) throw new Error("암호가 걸린 문서라 읽을 수 없음");
  if (props & 4) throw new Error("배포용 문서(본문 암호화)라 읽을 수 없음");
  const compressed = !!(props & 1);
  // DocInfo의 BIN_DATA 목록(1부터) → BinData 스트림 이름·압축 여부
  const bins = [];
  const di = CFB.find(cfb, "DocInfo");
  if (di) {
    let dd = Buffer.from(di.content);
    try { if (compressed) dd = zlib.inflateRawSync(dd); } catch (e) { dd = null; }
    if (dd) for (const r of readRecords(dd)) {
      if (r.tag !== TAG.BIN_DATA || r.data.length < 2) continue;
      const fl = r.data.readUInt16LE(0), type = fl & 0xf, zmode = (fl >> 4) & 3;
      if (type === 1 && r.data.length >= 6) {
        const id = r.data.readUInt16LE(2), n = r.data.readUInt16LE(4);
        const ext = r.data.subarray(6, 6 + n * 2).toString("utf16le");
        bins.push({ path: `BinData/BIN${id.toString(16).toUpperCase().padStart(4, "0")}.${ext}`, z: zmode === 1 || (zmode === 0 && compressed) });
      } else bins.push(null); // 연결(LINK)·저장소(STORAGE) 그림은 문서 안에 없다
    }
  }
  const ctr = docimg.counter(), byPath = new Map();
  const ctx = { img: id => { const b = bins[id - 1]; if (!b) return " [이미지] "; if (!byPath.has(b.path)) byPath.set(b.path, b); return ctr.mark(b.path); } };
  const sections = cfb.FullPaths
    .map((p, i) => ({ p, e: cfb.FileIndex[i] }))
    .filter(x => /BodyText\/Section\d+$/i.test(x.p))
    .sort((a, b) => Number(a.p.match(/(\d+)$/)[1]) - Number(b.p.match(/(\d+)$/)[1]));
  if (!sections.length) throw new Error("본문 구역을 찾지 못함");
  const parts = [];
  for (const s of sections) {
    let data = Buffer.from(s.e.content);
    if (compressed) data = zlib.inflateRawSync(data);
    const recs = readRecords(data);
    parts.push(walkParas(recs, 0, recs.length, 0, ctx).join("\n\n"));
  }
  return { text: parts.join("\n\n").replace(/\n{3,}/g, "\n\n").trim(), images: ctr.order.map(p => byPath.get(p)) };
}

// ---------------- HWPX ----------------
function xmlUnescape(s) { return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"); }
function attr(tag, name) { const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`)); return m ? m[1] : null; }

function parseHwpxSection(xml, pic) {
  const tok = /<(\/?)([\w:]+)([^>]*?)(\/?)>|([^<]+)/g;
  const stack = [{ kind: "root", text: "" }];
  const top = () => stack[stack.length - 1];
  const buf = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "cell" || stack[i].kind === "root") return stack[i]; return stack[0]; };
  let inT = 0, inScript = 0, scriptBuf = "", m;
  while ((m = tok.exec(xml))) {
    if (m[5] !== undefined) { if (inScript) scriptBuf += m[5]; else if (inT) buf().text += xmlUnescape(m[5]); continue; }
    const close = m[1] === "/", name = m[2].replace(/^\w+:/, ""), attrs = m[3], selfClose = m[4] === "/";
    if (name === "t") { if (!selfClose) inT += close ? -1 : 1; continue; }
    // 그림(hp:pic 안 hc:img binaryItemIDRef) → [이미지 N] (2026-12-13)
    if (pic && name === "img" && !close) { const id = attr(attrs, "binaryItemIDRef"); if (id) buf().text += pic.img(id); continue; }
    // 차트(hp:chart chartIDRef → 꾸러미 안 OOXML 차트 파일) → [차트 N] + 저장된 값 (2026-12-13 — 실물 HWPX 차트로는 아직 확인 못 함)
    if (pic && pic.chart && name === "chart" && !close) { buf().text += pic.chart(attr(attrs, "chartIDRef")); continue; }
    // 수식(hp:equation 안 hp:script) → [수식: 스크립트] (2026-12-13, python-hwpx 시료로 확인)
    if (name === "script") { if (!close && !selfClose) { inScript = 1; scriptBuf = ""; } else if (close && inScript) { inScript = 0; buf().text += ` [수식: ${xmlUnescape(scriptBuf).replace(/\s+/g, " ").trim()}] `; } continue; }
    if (name === "tab" && !close) { buf().text += "\t"; continue; }
    if (name === "lineBreak" && !close) { buf().text += "\n"; continue; }
    if (name === "tbl") {
      if (!close) stack.push({ kind: "tbl", cells: [], rows: Number(attr(attrs, "rowCnt")) || 0, cols: Number(attr(attrs, "colCnt")) || 0 });
      else { const t = stack.pop(); if (t.kind === "tbl") { const md = gridToMarkdown(t.cells, t.rows, t.cols); const b = buf(); b.text += (b.text && !b.text.endsWith("\n") ? "\n" : "") + md + "\n"; } }
      continue;
    }
    if (name === "tc") {
      if (!close) stack.push({ kind: "cell", text: "", row: 0, col: 0, rowSpan: 1, colSpan: 1 });
      else { const c = stack.pop(); for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "tbl") { stack[i].cells.push(c); break; } }
      continue;
    }
    if (name === "cellAddr" && top().kind === "cell") { top().col = Number(attr(attrs, "colAddr")) || 0; top().row = Number(attr(attrs, "rowAddr")) || 0; continue; }
    if (name === "cellSpan" && top().kind === "cell") { top().colSpan = Number(attr(attrs, "colSpan")) || 1; top().rowSpan = Number(attr(attrs, "rowSpan")) || 1; continue; }
    if (name === "p" && close) { const b = buf(); if (!b.text.endsWith("\n")) b.text += "\n"; }
  }
  return stack[0].text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function parseHwpx(buf) {
  const zip = await JSZip.loadAsync(buf);
  const mt = zip.file("mimetype");
  const mime = mt ? (await mt.async("string")).trim() : "";
  const names = Object.keys(zip.files).filter(n => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)[1]) - Number(b.match(/(\d+)\.xml$/i)[1]));
  if (!names.length) throw new Error(mime ? `한글 문서 본문을 찾지 못함(${mime})` : "HWPX 형식이 아님");
  // 꾸러미 목록(content.hpf)의 그림 id → BinData 경로
  const items = {};
  const hpfName = Object.keys(zip.files).find(n => /^Contents\/content\.hpf$/i.test(n));
  if (hpfName) for (const m of (await zip.file(hpfName).async("string")).matchAll(/<(?:\w+:)?item\b([^>]*?)\/?>/g)) { const id = attr(m[1], "id"), href = attr(m[1], "href"); if (id && href) items[id] = href.replace(/^\//, ""); }
  const ctr = docimg.counter();
  // 차트 파일(Chart/*.xml 등 chartSpace) 미리 읽기 — 경로·끝 이름 둘 다로 찾는다
  const chartXml = {};
  for (const n of Object.keys(zip.files)) if (/\.xml$/i.test(n) && /chart/i.test(n) && !/^Contents\/section/i.test(n)) { const x = await zip.file(n).async("string"); if (/chartSpace/.test(x)) { chartXml[n] = x; chartXml[n.replace(/^.*\//, "")] = x; } }
  const pic = { chart: ref => { const x = ref && (chartXml[ref] || chartXml[ref.replace(/^\//, "")] || chartXml[ref.replace(/^.*\//, "")] || chartXml[`${ref}.xml`]); return ctr.chart(x ? parseChart(x) : null); }, img: id => ctr.mark(items[id] || (zip.file(`BinData/${id}`) ? `BinData/${id}` : Object.keys(zip.files).find(n => n.startsWith(`BinData/${id}.`)) || null)) };
  const parts = [];
  for (const n of names) {
    const sx = await zip.file(n).async("string");
    let t = parseHwpxSection(sx, pic);
    const lk = hwpxLinks(sx);
    if (lk.length) t += `\n[도형 연결 — 연결선으로 이어진 도형(→는 화살표 방향)]\n${lk.map(l => `- ${l}`).join("\n")}`;
    parts.push(t);
  }
  return { text: parts.join("\n\n").trim(), images: ctr.order, charts: ctr.charts, noValue: ctr.noValue };
}

// HWPX 연결선(hp:connectLine — startPt·endPt의 subjectIDRef가 이은 도형의 instid) → '도형 A → 도형 B' (2026-12-13, python-hwpx 시료로 구조 확인)
function hwpxLinks(xml) {
  if (!/<hp:connectLine\b/.test(xml)) return [];
  const name = new Map(), KO = { rect: "사각형", ellipse: "타원", polygon: "다각형", arc: "호", curve: "곡선", pic: "그림", container: "묶음 도형" }, seq = {};
  for (const m of xml.matchAll(/<hp:(rect|ellipse|polygon|arc|curve|pic|container)\b([^>]*)>([\s\S]*?)<\/hp:\1>/g)) {
    const iid = attr(m[2], "instid"), id = attr(m[2], "id");
    const t = [...m[3].matchAll(/<hp:t>([\s\S]*?)<\/hp:t>/g)].map(x => xmlUnescape(x[1])).join("").replace(/\s+/g, " ").trim();
    seq[m[1]] = (seq[m[1]] || 0) + 1;
    const label = t || `${KO[m[1]]} ${seq[m[1]]}(글 없음)`;
    if (iid) name.set(iid, label); if (id) name.set(id, label);
  }
  const out = [];
  for (const m of xml.matchAll(/<hp:connectLine\b([^>]*)>([\s\S]*?)<\/hp:connectLine>/g)) {
    const st = attr((m[2].match(/<hp:startPt\b[^>]*>/) || [""])[0], "subjectIDRef"), en = attr((m[2].match(/<hp:endPt\b[^>]*>/) || [""])[0], "subjectIDRef");
    if (!st || !en || st === "0" || en === "0") continue;
    const ls = (m[2].match(/<hp:lineShape\b[^>]*>/) || [""])[0];
    const head = (attr(ls, "headStyle") || "NORMAL") !== "NORMAL", tail = (attr(ls, "tailStyle") || "NORMAL") !== "NORMAL";
    const sym = head && tail ? "↔" : tail ? "→" : head ? "←" : "—";
    out.push(`${name.get(st) || `도형 ${st}`} ${sym} ${name.get(en) || `도형 ${en}`}`);
  }
  return out;
}

// buf → { kind: "hwp" | "hwpx", text } / 한글 문서가 아니면 null
async function hwpToText(buf) {
  buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (isOle(buf)) {
    let cfbOk = false;
    try { const c = CFB.read(buf, { type: "buffer" }); cfbOk = !!CFB.find(c, "FileHeader"); } catch (e) { cfbOk = false; }
    if (!cfbOk) return null; // 한글이 아닌 OLE 문서(구형 doc·xls 등)
    const r = parseHwp5(buf);
    return { kind: "hwp", text: r.text, images: r.images };
  }
  if (isZip(buf)) {
    const zip = await JSZip.loadAsync(buf).catch(() => null);
    if (!zip) return null;
    const mt = zip.file("mimetype");
    const mime = mt ? (await mt.async("string")).trim() : "";
    if (!/hwp/i.test(mime) && !Object.keys(zip.files).some(n => /^Contents\/section\d+\.xml$/i.test(n))) return null;
    const r = await parseHwpx(buf);
    return { kind: "hwpx", text: r.text, images: r.images, charts: r.charts, noValue: r.noValue };
  }
  return null;
}

// HWP 5.x 문서 안 그림 하나(parseHwp5의 images 항목 {path, z}) → 그림 바이트
function hwpImage(buf, it) {
  const cfb = CFB.read(buf, { type: "buffer" });
  const e = CFB.find(cfb, it.path) || CFB.find(cfb, it.path.replace(/^BinData\//, ""));
  if (!e) throw new Error(`문서 안에서 그림 '${it.path}'을 찾지 못함`);
  let b = Buffer.from(e.content);
  if (it.z) { try { b = zlib.inflateRawSync(b); } catch (err) { /* 압축 표시와 달리 압축되지 않은 그림 */ } }
  return b;
}

module.exports = { hwpToText, hwpImage, _test: { parseHwp5, parseHwpx, parseHwpxSection, gridToMarkdown, paraText } };
