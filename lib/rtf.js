// RTF(서식 있는 글, .rtf) → 글·표(2026-12-19)
// 외부 라이브러리 없이 RTF 낱말을 직접 읽는다. 다루는 것:
// · 글자: \uN(유니코드, 뒤따르는 대체 글자 \ucN개 건너뜀), \'hh(코드 페이지 — \ansicpg949·\fcharset129면 한국어 CP949로 풀이)
// · 문단·줄: \par \line \sect \page → 줄바꿈, \tab → 탭
// · 표: \trowd … \cell … \row → 마크다운 표(같은 열 수인 행이 이어지면 한 표)
// · 문서 정보: {\info {\title …}{\author …}{\creatim \yr…}} → [문서 정보]
// · 건너뛰는 묶음: 글꼴표·색표·서식표·그림(\pict)·개체(\object)·\* 로 시작하는 확장 묶음(단 \*\shppict 안 그림 수는 센다)
const SKIP_DEST = new Set(["fonttbl", "colortbl", "stylesheet", "listtable", "listoverridetable", "revtbl", "rsidtbl", "generator", "xmlnstbl", "themedata", "colorschememapping", "latentstyles", "datastore", "pgdsctbl", "filetbl", "header", "footer", "headerl", "headerr", "headerf", "footerl", "footerr", "footerf", "fldinst", "bkmkstart", "bkmkend", "pntext", "pntxta", "pntxtb", "listtext", "mmathPr", "fchars", "lchars", "xe", "tc", "objdata", "objclass", "result_skip", "nonshppict", "userprops", "wgrffmtfilter", "panose", "falt", "fname", "ftnsep", "ftnsepc", "aftnsep", "aftnsepc", "docvar", "background", "shpinst", "sp", "sn", "sv", "picprop", "blipuid"]);
const INFO_KEYS = { title: "제목", subject: "주제", author: "작성자", operator: "마지막 수정자", company: "회사", keywords: "키워드", doccomm: "설명" };
const CHARSET_CP = { 0: 1252, 128: 932, 129: 949, 130: 1361, 134: 936, 136: 950, 161: 1253, 162: 1254, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };
const CP_LABEL = { 949: "euc-kr", 932: "shift_jis", 936: "gbk", 950: "big5", 1250: "windows-1250", 1251: "windows-1251", 1252: "windows-1252", 1253: "windows-1253", 1254: "windows-1254", 1255: "windows-1255", 1256: "windows-1256", 1257: "windows-1257", 874: "windows-874", 1361: "euc-kr" };
const decoders = new Map();
function decoderFor(cp) {
  const label = CP_LABEL[cp] || "windows-1252";
  if (!decoders.has(label)) { try { decoders.set(label, new TextDecoder(label)); } catch (e) { decoders.set(label, new TextDecoder("windows-1252")); } }
  return decoders.get(label);
}

function isRtf(buf) { return buf && buf.length > 5 && buf.subarray(0, 5).toString("latin1") === "{\\rtf"; }

function rtfToText(buf) {
  const s = buf.toString("latin1");
  let i = 0;
  const n = s.length;
  // 상태(묶음마다 쌓음)
  let st = { skip: false, uc: 1, cp: null, dest: "", font: null, intbl: false };
  const stack = [];
  let ansiCp = 1252;
  const fontCp = new Map(); // 글꼴 번호 → 코드 페이지(\fcharset)
  let curFontDef = null; // 글꼴표 안에서 지금 정의 중인 글꼴 번호
  let deffont = null;
  const info = {}; let infoKey = null; let infoText = "";
  const out = []; // 본문 조각
  let pendingBytes = []; // \'hh 연속 바이트(한 글자가 2바이트일 수 있음)
  let ucSkip = 0;
  let pict = 0, objects = 0;
  // 표
  let row = []; let cell = ""; let inRow = false; const tables = []; // 표는 자리 표시로 본문에 넣는다
  const flushBytes = () => {
    if (!pendingBytes.length) return;
    const cp = st.cp || (st.font != null && fontCp.get(st.font)) || (deffont != null && fontCp.get(deffont)) || ansiCp;
    const t = decoderFor(cp).decode(Buffer.from(pendingBytes));
    pendingBytes = [];
    emit(t);
  };
  const emit = (t) => {
    if (st.skip) return;
    if (st.dest === "info") { if (infoKey) infoText += t; return; }
    if (st.intbl || inRow) cell += t; else out.push(t);
  };
  const endCell = () => { flushBytes(); row.push(cell.replace(/\s+/g, " ").trim()); cell = ""; inRow = true; };
  const endRow = () => {
    flushBytes();
    if (cell.trim()) { row.push(cell.replace(/\s+/g, " ").trim()); cell = ""; }
    if (row.length) {
      const last = tables[tables.length - 1];
      const prevIsTable = out.length && out[out.length - 1] === `\u0000T${tables.length - 1}\u0000`;
      if (last && prevIsTable && last[0].length === row.length) last.push(row);
      else { tables.push([row]); out.push(`\u0000T${tables.length - 1}\u0000`); }
    }
    row = []; inRow = false;
  };
  while (i < n) {
    const c = s[i];
    if (c === "{") { flushBytes(); stack.push(st); st = Object.assign({}, st); i++; continue; }
    if (c === "}") {
      flushBytes();
      if (st.dest === "info" && infoKey && stack.length && stack[stack.length - 1].dest === "info") { { const t = infoText.trim(); info[infoKey] = st.ud ? t : (info[infoKey] || t); } infoKey = null; infoText = ""; }
      if (curFontDef != null && st.dest === "fonttbl") curFontDef = null;
      st = stack.pop() || st; i++; continue;
    }
    if (c === "\\") {
      const nx = s[i + 1];
      if (nx === undefined) break;
      if (nx === "'") { // \'hh
        const hh = s.substr(i + 2, 2); i += 4;
        if (ucSkip > 0) { ucSkip--; continue; }
        if (/^[0-9a-fA-F]{2}$/.test(hh)) pendingBytes.push(parseInt(hh, 16));
        continue;
      }
      if (nx === "\\" || nx === "{" || nx === "}") { flushBytes(); i += 2; if (ucSkip > 0) { ucSkip--; continue; } emit(nx); continue; }
      if (nx === "~") { flushBytes(); i += 2; emit("\u00a0"); continue; }
      if (nx === "-" || nx === "_") { flushBytes(); i += 2; if (nx === "_") emit("-"); continue; }
      if (nx === "*") { // 확장 묶음 — 아는 것이 아니면 통째로 건너뜀
        i += 2;
        const m = /^\\([a-zA-Z]+)/.exec(s.substr(i, 40));
        const w = m ? m[1] : "";
        // \*\ud: 같은 글의 유니코드판(\upr 묶음 — 앞의 ANSI판은 '??'로 깨져 있을 수 있음)
        if (w === "shppict") { /* 그림 — 아래 \pict에서 셈 */ } else if (w === "ud") { st.ud = true; i += 3; continue; } else st.skip = true;
        st.dest = st.dest || w;
        continue;
      }
      if (nx === "\r" || nx === "\n") { flushBytes(); i += 2; emit("\n"); continue; }
      const m = /^\\([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(s.substr(i, 48));
      if (!m) { i += 2; continue; }
      i += m[0].length;
      const w = m[1]; const p = m[2] !== undefined ? Number(m[2]) : null;
      if (w !== "u" && w !== "uc") flushBytes();
      if (ucSkip > 0 && w !== "u") { ucSkip--; continue; }
      switch (w) {
        case "ansicpg": if (p) ansiCp = p; break;
        case "deff": deffont = p; break;
        case "uc": st.uc = p == null ? 1 : p; break;
        case "u": {
          flushBytes();
          let cp = p; if (cp < 0) cp += 65536;
          emit(String.fromCharCode(cp));
          ucSkip = st.uc;
          break;
        }
        case "par": case "line": case "sect": case "page": if (!(st.intbl || inRow)) emit("\n"); else emit(" "); break;
        case "tab": emit("\t"); break;
        case "cell": endCell(); break;
        case "row": endRow(); break;
        case "intbl": st.intbl = true; break;
        case "pard": st.intbl = false; break;
        case "f": if (st.dest === "fonttbl") curFontDef = p; else st.font = p; break;
        case "fcharset": if (curFontDef != null && CHARSET_CP[p] !== undefined) fontCp.set(curFontDef, CHARSET_CP[p]); break;
        case "cpg": if (curFontDef != null && p) fontCp.set(curFontDef, p); break;
        case "pict": pict++; st.skip = true; break;
        case "object": objects++; st.skip = true; break;
        case "info": st.dest = "info"; break;
        case "bullet": emit("•"); break;
        case "emdash": emit("—"); break;
        case "endash": emit("–"); break;
        case "lquote": emit("‘"); break;
        case "rquote": emit("’"); break;
        case "ldblquote": emit("“"); break;
        case "rdblquote": emit("”"); break;
        default:
          if (SKIP_DEST.has(w)) { st.dest = w; if (w !== "fonttbl") st.skip = true; else st.skip = true; }
          else if (st.dest === "info" && INFO_KEYS[w]) { infoKey = w; infoText = ""; }
          else if (st.dest === "info" && w === "creatim") { infoKey = null; }
      }
      continue;
    }
    if (c === "\r" || c === "\n") { i++; continue; }
    // 일반 글자
    if (ucSkip > 0) { ucSkip--; i++; continue; }
    if (st.skip) { i++; continue; }
    const code = s.charCodeAt(i);
    if (code >= 0x80) pendingBytes.push(code); else { flushBytes(); emit(c); }
    i++;
  }
  flushBytes();
  if (inRow || row.length) endRow();
  // 표 자리 → 마크다운
  const tableMd = (rows) => {
    const w = Math.max(...rows.map(r => r.length));
    const esc = v => String(v || "").replace(/\|/g, "\\|");
    const norm = rows.map(r => r.concat(Array(w - r.length).fill("")));
    return ["| " + norm[0].map(esc).join(" | ") + " |", "| " + norm[0].map(() => "---").join(" | ") + " |"].concat(norm.slice(1).map(r => "| " + r.map(esc).join(" | ") + " |")).join("\n");
  };
  let body = out.join("").replace(/\u0000T(\d+)\u0000/g, (a, k) => `\n\n${tableMd(tables[Number(k)])}\n\n`);
  body = body.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const meta = Object.entries(INFO_KEYS).filter(([k]) => info[k]).map(([k, label]) => `- ${label}: ${info[k]}`);
  const text = (meta.length ? `[문서 정보 — 파일 정보(본문 아님)]\n${meta.join("\n")}\n\n` : "") + body;
  const notes = ["RTF(서식 있는 글) 문서의 글과 표를 읽었습니다(글꼴·색·크기 같은 꾸밈은 빠짐)."];
  if (pict) notes.push(`그림 ${pict}개는 글로 읽지 않았습니다(RTF 안 그림).`);
  if (objects) notes.push(`삽입 개체 ${objects}개(엑셀 표·도형 등)는 글로 읽지 않았습니다.`);
  if (!body) throw new Error("RTF 문서에 글이 없음(그림·개체만 있는 문서일 수 있음)");
  return { kind: "rtf", text, notes };
}

module.exports = { isRtf, rtfToText };
