// 엑셀(xlsx·xls) 화면 밖 정보 — 문서 속성, 시트 탭 순서·숨김 상태, 이름 정의, 표 개체, 시트별 숨긴 행·열,
// 자동 필터 조건, 머리글·바닥글, 데이터 유효성, 조건부 서식(걸린 칸), 하이퍼링크, 메모, 수식, 화면에 안 보이는 칸.
// 2026-12-16 문서 읽기 시험 v5에서 업무 에이전트가 이 요소들을 '확인 불가'로 답해 75.5점 — 셀 값만 글로 바꿨기 때문.
const { posix } = require("path");

function unesc(s) { return String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"); }
function attr(tag, name) { const m = String(tag).match(new RegExp(`(?:^|\\s)${name.replace(/:/g, "\\:")}="([^"]*)"`)); return m ? unesc(m[1]) : null; }
function colIndex(ref) { const m = String(ref || "").match(/^\$?([A-Z]+)/i); if (!m) return -1; let n = 0; for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }
function colName(c) { let s = ""; c += 1; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; }
function cellRef(ref) { const m = String(ref || "").replace(/\$/g, "").match(/^([A-Z]+)(\d+)$/i); return m ? { c: colIndex(m[1]), r: Number(m[2]) - 1 } : null; }
function rangeOf(s) { const [a, b] = String(s || "").replace(/\$/g, "").split(":"); const p = cellRef(a), q = cellRef(b || a); return p && q ? { r1: p.r, c1: p.c, r2: q.r, c2: q.c } : null; }
function texts(x) { return [...String(x).matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m => unesc(m[1])).join(""); }
function cut(s, n = 300) { s = String(s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; }
// 연속한 수를 '5~7' 같은 구간으로
function spans(nums, max = 40) {
  const a = [...new Set(nums)].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(i === j ? `${a[i]}` : `${a[i]}~${a[j]}`); i = j; }
  return out.length > max ? out.slice(0, max).join(", ") + ` … (구간 ${out.length}개 중 앞 ${max}개)` : out.join(", ");
}

// 공유 수식을 다른 칸으로 옮길 때 상대 참조만 칸 차이만큼 옮긴다($가 붙은 쪽은 그대로, 따옴표 글·함수 이름은 건드리지 않음)
function shiftFormula(f, dr, dc) {
  return String(f).split(/("(?:[^"]|"")*")/).map((part, i) => i % 2 ? part : part.replace(/(?<![A-Za-z_\d.])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(A-Za-z_])/g, (m, d1, col, d2, row) => {
    const c = d1 ? col : colName(colIndex(col) + dc), r = d2 ? row : String(Number(row) + dr);
    return Number(r) < 1 || !c ? m : `${d1}${c}${d2}${r}`;
  })).join("");
}
// ---------------- 표시 형식 ----------------
// 단위를 줄이는 쉼표(#,##0,, = 백만 단위)나 따옴표 글("백만원")이 붙은 숫자 서식은 저장값과 화면 글이 크게 다르다.
// 첫 구역(양수)만 흔한 꼴을 흉내 낸다 — 흉내 내지 못하면 null(저장값을 그대로 둠).
function isBlankFmt(code) { return /^\s*;\s*;\s*;?\s*$/.test(String(code || "")); }
function scaledDisplay(v, code) {
  const n = Number(v); if (!Number.isFinite(n) || !code) return null;
  const secs = String(code).split(";"); let sec = secs[0];
  if (n < 0 && secs[1] != null && secs[1] !== "") sec = secs[1];
  sec = sec.replace(/\[[^\]]*\]/g, "").replace(/_./g, "").replace(/\*./g, "");
  const m = sec.match(/^((?:"[^"]*"|\\.|[^#0?,.])*)([#0?,]*[0#?])(\.[0#?]+)?(,*)((?:"[^"]*"|\\.|[^#0?])*)$/);
  if (!m) return null;
  const scale = m[4].length, lit = (m[1] + m[5]).includes('"') || /\\./.test(m[1] + m[5]);
  if (!scale && !lit) return null;
  const dec = m[3] ? m[3].length - 1 : 0, grp = m[2].includes(",");
  let x = Math.abs(n) / Math.pow(1000, scale);
  let s = x.toFixed(dec); if (grp) { const [i, f] = s.split("."); s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : ""); }
  const lt = t => t.replace(/"([^"]*)"/g, "$1").replace(/\\(.)/g, "$1");
  const neg = n < 0 && !(secs[1] != null && secs[1] !== "") ? "-" : "";
  return `${lt(m[1])}${neg}${s}${lt(m[5])}`;
}

// ---------------- 머리글·바닥글 ----------------
const HF_CODE = { P: "(쪽 번호)", N: "(전체 쪽 수)", D: "(인쇄 날짜)", T: "(인쇄 시각)", F: "(파일 이름)", A: "(시트 이름)", Z: "(파일 경로)", G: "(그림)" };
function hfParts(s) {
  s = unesc(s || ""); if (!s.trim()) return null;
  const out = { L: "", C: "", R: "" }; let cur = "C";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== "&") { out[cur] += ch; continue; }
    const nx = s[i + 1];
    if (nx === "&") { out[cur] += "&"; i++; continue; }
    if (nx === "L" || nx === "C" || nx === "R") { cur = nx; i++; continue; }
    if (nx === '"') { const e = s.indexOf('"', i + 2); i = e < 0 ? s.length : e; continue; } // 글꼴 이름
    if (/\d/.test(nx || "")) { while (/\d/.test(s[i + 1] || "")) i++; continue; } // 글자 크기
    if (HF_CODE[nx]) { out[cur] += HF_CODE[nx]; i++; continue; }
    if (/[BIUESXYKO]/.test(nx || "")) { i++; if (nx === "K") i += 6; continue; } // 굵게·밑줄·색 등
    out[cur] += ch;
  }
  const lab = { L: "왼쪽", C: "가운데", R: "오른쪽" };
  const r = Object.entries(out).filter(([, v]) => v.trim()).map(([k, v]) => `${lab[k]} '${v.trim()}'`);
  return r.length ? r.join(", ") : null;
}

// ---------------- 조건부 서식 ----------------
const OPS = { lessThan: "미만", lessThanOrEqual: "이하", greaterThan: "초과", greaterThanOrEqual: "이상", equal: "같음", notEqual: "같지 않음", between: "사이", notBetween: "사이 아님" };
function opTest(op, v, a, b) {
  switch (op) {
    case "lessThan": return v < a; case "lessThanOrEqual": return v <= a; case "greaterThan": return v > a; case "greaterThanOrEqual": return v >= a;
    case "equal": return v === a; case "notEqual": return v !== a; case "between": return v >= Math.min(a, b) && v <= Math.max(a, b); case "notBetween": return v < Math.min(a, b) || v > Math.max(a, b);
  }
  return false;
}
function argb(c) { if (!c) return null; const v = attr(c, "rgb"); if (v) return "#" + v.slice(-6).toUpperCase(); const th = attr(c, "theme"); return th != null ? `테마색 ${th}` : null; }
function dxfLabel(dxf) {
  if (!dxf) return "";
  const out = [];
  const fill = (dxf.match(/<fill\b[\s\S]*?<\/fill>/) || [])[0];
  if (fill) { const c = argb((fill.match(/<bgColor\b[^>]*\/?>/) || [])[0]) || argb((fill.match(/<fgColor\b[^>]*\/?>/) || [])[0]); if (c) out.push(`채우기 ${c}`); }
  const font = (dxf.match(/<font\b[\s\S]*?<\/font>/) || [])[0];
  if (font) { const c = argb((font.match(/<color\b[^>]*\/?>/) || [])[0]); if (c) out.push(`글자색 ${c}`); if (/<b\b(?![^>]*val="0")/.test(font)) out.push("굵게"); }
  return out.join(", ");
}
function cfRuleText(rule, formulas) {
  const type = attr(rule, "type"), op = attr(rule, "operator");
  const f = formulas.map(x => unesc(x));
  switch (type) {
    case "cellIs": return op === "between" || op === "notBetween" ? `값이 ${f[0]}~${f[1]} ${OPS[op]}` : `값이 ${f[0]} ${OPS[op] || op}`;
    case "expression": return `수식 =${f[0]}이 참`;
    case "colorScale": return "색조(값 크기에 따라 색 단계)";
    case "dataBar": return "데이터 막대";
    case "iconSet": return "아이콘 집합";
    case "top10": return `${attr(rule, "bottom") === "1" ? "하위" : "상위"} ${attr(rule, "rank") || 10}${attr(rule, "percent") === "1" ? "%" : "개"}`;
    case "aboveAverage": return attr(rule, "aboveAverage") === "0" ? "평균 미만" : "평균 초과";
    case "containsText": return `'${attr(rule, "text")}' 포함`;
    case "notContainsText": return `'${attr(rule, "text")}' 미포함`;
    case "beginsWith": return `'${attr(rule, "text")}'로 시작`;
    case "endsWith": return `'${attr(rule, "text")}'로 끝남`;
    case "duplicateValues": return "중복 값"; case "uniqueValues": return "고유 값";
    case "containsBlanks": return "빈 칸"; case "notContainsBlanks": return "빈 칸 아님";
    case "containsErrors": return "오류 값"; case "notContainsErrors": return "오류 값 아님";
    case "timePeriod": return `날짜 기간(${attr(rule, "timePeriod")})`;
  }
  return type || "규칙";
}

const SUBTOTAL_HINT = "- 참고: SUBTOTAL(101~111, …)은 손으로 숨긴 행의 값을 빼고 더하고, SUBTOTAL(1~11, …)은 넣고 더함(필터로 숨긴 행은 둘 다 뺌) — 엑셀 함수 규칙";
// ---------------- 통합문서 머리(xlsx) ----------------
const STATE = { hidden: "숨긴 시트(화면 탭에 안 보임 — '시트 숨기기 취소'로 볼 수 있음)", veryHidden: "아주 숨긴 시트(veryHidden — '시트 숨기기 취소' 목록에도 나오지 않음)" };
function workbookHead({ wbXml, sheets, valueOf, tables }) {
  const lines = [];
  lines.push("[통합문서 구조 — 시트 탭 순서(왼쪽부터), 본문 아님]");
  sheets.forEach((s, i) => lines.push(`${i + 1}. ${s.name}${STATE[s.state] ? ` — ${STATE[s.state]}` : ""}`));
  const names = [];
  for (const m of wbXml.matchAll(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g)) {
    const nm = attr(m[1], "name"), ref = unesc(m[2]).trim(), local = attr(m[1], "localSheetId");
    if (!nm || nm === "_xlnm._FilterDatabase") continue;
    const scope = local != null && sheets[Number(local)] ? ` (시트 '${sheets[Number(local)].name}' 전용)` : "";
    const label = nm === "_xlnm.Print_Area" ? "인쇄 영역" : nm === "_xlnm.Print_Titles" ? "인쇄 제목" : nm;
    let val = ""; try { const v = valueOf(ref); if (v != null && v !== "") val = ` → 값 ${v}`; } catch (e) { /* 무시 */ }
    names.push(`- ${label} = ${ref}${val}${scope}${attr(m[1], "hidden") === "1" ? " (숨긴 이름)" : ""}`);
  }
  if (names.length) lines.push("", "[이름 정의 — 수식에서 쓰는 이름]", ...names);
  if (tables.length) lines.push("", "[엑셀 표(표 개체)]", ...tables.map(t => `- ${t.name} — 시트 '${t.sheet}' ${t.ref}${t.cols ? ` (열: ${t.cols})` : ""}`));
  if (/<workbookProtection\b[^>]*lockStructure="(1|true)"/.test(wbXml)) lines.push("", "- 통합문서 구조 보호(시트 추가·삭제·숨기기 해제 잠금)가 켜져 있습니다.");
  return lines.join("\n");
}

// ---------------- 시트 화면 밖 정보(xlsx) ----------------
// cellInfo: Map 'A1' → { text, num, fmt, white } (값이 있는 칸), rowLabel(r): 그 행의 첫 글
async function sheetExtras({ zip, x, path, name, cells, rowLabel, colHead, valueOf, dxfs, personNames, readAllRels }) {
  const out = [], { inner, ext } = await readAllRels(zip, path);
  const where = ref => { const p = cellRef(ref); const lab = p ? rowLabel(p.r) : ""; return lab ? `${ref}('${cut(lab, 40)}' 행)` : ref; };
  // 숨긴 열
  const hc = [];
  for (const m of x.matchAll(/<col\b([^>]*)\/?>/g)) {
    if (!/\bhidden="(1|true)"/.test(m[1])) continue;
    const a = Number(attr(m[1], "min")) - 1, b = Number(attr(m[1], "max")) - 1;
    for (let c = a; c <= Math.min(b, a + 50); c++) { const h = colHead(c); hc.push(`${colName(c)}열${h ? `('${cut(h, 30)}')` : ""}`); }
  }
  if (hc.length) out.push(`- 숨긴 열: ${hc.join(", ")} — 값은 위 표에 들어 있지만 화면에는 안 보이는 열`);
  // 자동 필터
  const af = (x.match(/<autoFilter\b[^>]*?(?:\/>|>[\s\S]*?<\/autoFilter>)/) || [])[0];
  let afr = null;
  if (af) {
    afr = rangeOf(attr(af, "ref"));
    const conds = [];
    for (const fc of af.matchAll(/<filterColumn\b([^>]*)>([\s\S]*?)<\/filterColumn>/g)) {
      const c = (afr ? afr.c1 : 0) + Number(attr(fc[1], "colId") || 0), h = colHead(c), body = fc[2], col = `${colName(c)}열${h ? `('${cut(h, 30)}')` : ""}`;
      const vals = [...body.matchAll(/<filter\b([^>]*)\/?>/g)].map(f => `'${attr(f[1], "val")}'`);
      if (/<filters\b[^>]*blank="1"/.test(body)) vals.push("(빈 칸)");
      if (vals.length) { conds.push(`${col} = ${vals.join(" 또는 ")}만 표시`); continue; }
      const cf = [...body.matchAll(/<customFilter\b([^>]*)\/?>/g)].map(f => `${OPS[attr(f[1], "operator")] ? `${attr(f[1], "val")} ${OPS[attr(f[1], "operator")]}` : `'${attr(f[1], "val")}'`}`);
      if (cf.length) { conds.push(`${col} 사용자 조건: ${cf.join(/<customFilters\b[^>]*and="1"/.test(body) ? " 그리고 " : " 또는 ")}`); continue; }
      const t10 = body.match(/<top10\b([^>]*)\/?>/); if (t10) { conds.push(`${col} ${attr(t10[1], "top") === "0" ? "하위" : "상위"} ${attr(t10[1], "val")}${attr(t10[1], "percent") === "1" ? "%" : "개"}`); continue; }
      const dy = body.match(/<dynamicFilter\b([^>]*)\/?>/); if (dy) { conds.push(`${col} 동적 조건(${attr(dy[1], "type")})`); continue; }
      if (/<colorFilter\b/.test(body)) { conds.push(`${col} 색 기준`); continue; }
      if (/<iconFilter\b/.test(body)) conds.push(`${col} 아이콘 기준`);
    }
    out.push(`- 자동 필터: 범위 ${attr(af, "ref")}${conds.length ? ` — 조건: ${conds.join(" / ")}` : " — 조건 없음(필터 단추만 있음)"}`);
  }
  // 숨긴 행(필터로 숨김·접힌 그룹·그냥 숨김)
  const byFilter = [], byGroup = [], plain = [];
  for (const m of x.matchAll(/<row\b([^>]*?)(?:\/>|>)/g)) {
    if (!/\bhidden="(1|true)"/.test(m[1])) continue;
    const r = Number(attr(m[1], "r")); if (!r) continue;
    if (afr && /<filterColumn\b/.test(af) && r - 1 > afr.r1 && r - 1 <= afr.r2) byFilter.push(r);
    else if (Number(attr(m[1], "outlineLevel") || 0) > 0) byGroup.push(r);
    else plain.push(r);
  }
  if (byFilter.length) out.push(`- 필터 때문에 숨겨진 행: ${byFilter.length}개 — 행 ${spans(byFilter)} (값은 위 표에 들어 있음, 화면에는 필터 조건에 맞는 행만 보임)`);
  if (byGroup.length) out.push(`- 접힌 그룹(개요)으로 숨겨진 행: ${byGroup.length}개 — 행 ${spans(byGroup)}${byGroup.length <= 12 ? ` (${byGroup.map(r => `${r}행 '${cut(rowLabel(r - 1), 30)}'`).join(", ")})` : ""} — 값은 위 표에 있음`);
  if (plain.length) out.push(`- 숨긴 행: ${plain.length}개 — 행 ${spans(plain)}${plain.length <= 12 ? ` (${plain.map(r => `${r}행 '${cut(rowLabel(r - 1), 30)}'`).join(", ")})` : ""} — 값은 위 표에 있음`);
  // 엑셀 표
  for (const tp of x.matchAll(/<tablePart\b[^>]*r:id="([^"]*)"/g)) {
    const t = inner[tp[1]], f = t && zip.file(t.path); if (!f) continue;
    const tx = await f.async("string"), tg = (tx.match(/<table\b[^>]*>/) || [""])[0];
    out.push(`- 엑셀 표(표 개체): 이름 '${attr(tg, "displayName") || attr(tg, "name")}', 범위 ${attr(tg, "ref")}`);
  }
  // 머리글·바닥글
  const hf = (x.match(/<headerFooter\b([^>]*)>([\s\S]*?)<\/headerFooter>/) || []);
  if (hf[2]) {
    const lab = { oddHeader: "머리글", oddFooter: "바닥글", evenHeader: "짝수 쪽 머리글", evenFooter: "짝수 쪽 바닥글", firstHeader: "첫 쪽 머리글", firstFooter: "첫 쪽 바닥글" };
    for (const [tag, l] of Object.entries(lab)) { const m = hf[2].match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`)); const p = m && hfParts(m[1]); if (p) out.push(`- 인쇄 ${l}: ${p}`); }
  }
  // 데이터 유효성(목록 등) — 기본 꼴과 x14 확장 꼴
  const dvs = [];
  const dvLine = (type, sqref, f1, f2, op, prompt) => {
    if (!sqref) return;
    let what;
    if (type === "list") {
      const f = String(f1 || "").trim();
      if (/^".*"$/.test(f)) what = `목록에서 고름 — 고를 수 있는 값: ${f.slice(1, -1).split(",").map(s => s.trim()).join(" · ")}`;
      else { let v = null; try { v = valueOf(f, true); } catch (e) { /* 무시 */ } what = `목록에서 고름 — 원본 ${f}${Array.isArray(v) && v.length ? ` (값: ${v.filter(Boolean).join(" · ")})` : ""}`; }
    } else if (type) what = `${({ whole: "정수", decimal: "소수", date: "날짜", time: "시각", textLength: "글자 수", custom: "사용자 수식" })[type] || type}${f1 ? ` ${op && OPS[op] ? `${OPS[op]} ` : ""}${f1}${f2 ? `~${f2}` : ""}` : ""}`;
    else return;
    dvs.push(`- 데이터 유효성 ${sqref}: ${what}${prompt ? ` (안내: ${cut(prompt, 80)})` : ""}`);
  };
  for (const m of x.matchAll(/<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/g)) {
    const f1 = (m[2].match(/<formula1>([\s\S]*?)<\/formula1>/) || [])[1], f2 = (m[2].match(/<formula2>([\s\S]*?)<\/formula2>/) || [])[1];
    dvLine(attr(m[1], "type"), attr(m[1], "sqref"), f1 && unesc(f1), f2 && unesc(f2), attr(m[1], "operator"), attr(m[1], "prompt"));
  }
  for (const m of x.matchAll(/<x14:dataValidation\b([^>]*)>([\s\S]*?)<\/x14:dataValidation>/g)) {
    const f1 = (m[2].match(/<x14:formula1>\s*<xm:f>([\s\S]*?)<\/xm:f>/) || [])[1], f2 = (m[2].match(/<x14:formula2>\s*<xm:f>([\s\S]*?)<\/xm:f>/) || [])[1], sq = (m[2].match(/<xm:sqref>([\s\S]*?)<\/xm:sqref>/) || [])[1];
    dvLine(attr(m[1], "type"), sq, f1 && unesc(f1), f2 && unesc(f2), attr(m[1], "operator"), attr(m[1], "prompt"));
  }
  out.push(...dvs);
  // 조건부 서식 — 규칙과, 숫자 비교 규칙이면 지금 값으로 걸리는 칸
  for (const m of x.matchAll(/<conditionalFormatting\b([^>]*)>([\s\S]*?)<\/conditionalFormatting>/g)) {
    const sq = attr(m[1], "sqref");
    for (const r of m[2].matchAll(/<cfRule\b([^>]*)(?:\/>|>([\s\S]*?)<\/cfRule>)/g)) {
      const fs = [...(r[2] || "").matchAll(/<formula>([\s\S]*?)<\/formula>/g)].map(q => q[1]);
      const look = dxfLabel(dxfs[Number(attr(r[1], "dxfId"))]);
      let hit = "";
      const op = attr(r[1], "operator"), a = Number(unesc(fs[0] || "")), b = Number(unesc(fs[1] || ""));
      if (attr(r[1], "type") === "cellIs" && Number.isFinite(a)) {
        const got = [];
        for (const part of String(sq).split(/\s+/)) {
          const rg = rangeOf(part); if (!rg) continue;
          for (let rr = rg.r1; rr <= rg.r2 && got.length < 60; rr++) for (let cc = rg.c1; cc <= rg.c2; cc++) {
            const ci = cells.get(`${colName(cc)}${rr + 1}`); if (!ci || ci.num == null) continue;
            if (opTest(op, ci.num, a, b)) got.push(`${where(`${colName(cc)}${rr + 1}`)} ${ci.text}`);
          }
        }
        hit = got.length ? ` — 지금 걸리는 칸: ${got.join(", ")}` : " — 지금 걸리는 칸 없음(숫자 칸 기준)";
      }
      out.push(`- 조건부 서식 ${sq}: ${cfRuleText(r[1], fs)}이면 ${look || "서식 적용"}${hit}`);
    }
  }
  // 하이퍼링크
  for (const m of x.matchAll(/<hyperlink\b([^>]*)\/?>/g)) {
    const ref = attr(m[1], "ref"), rid = attr(m[1], "r:id"), loc = attr(m[1], "location"), ci = cells.get(String(ref).split(":")[0]);
    const tgt = rid && ext[rid] ? ext[rid] : rid && inner[rid] ? inner[rid].path : null;
    const dest = tgt && /^#/.test(tgt) ? `문서 안 위치 ${tgt.slice(1)}` : [tgt ? tgt + (loc ? `#${loc}` : "") : null, !tgt && loc ? `문서 안 위치 ${loc}` : null].filter(Boolean).join("");
    out.push(`- 하이퍼링크 ${ref}${ci ? ` '${cut(ci.text, 60)}'` : ""} → ${dest || "(대상 없음)"}${attr(m[1], "tooltip") ? ` (풍선 도움말 '${attr(m[1], "tooltip")}')` : ""}`);
  }
  // 메모(옛 메모)·스레드 메모
  for (const rel of Object.values(inner)) {
    const f = zip.file(rel.path); if (!f) continue;
    if (/\/comments$/.test(rel.type)) {
      const cx = await f.async("string");
      const authors = [...cx.matchAll(/<author>([\s\S]*?)<\/author>/g)].map(a => unesc(a[1]));
      for (const c of cx.matchAll(/<comment\b([^>]*)>([\s\S]*?)<\/comment>/g)) {
        const ref = attr(c[1], "ref"), au = authors[Number(attr(c[1], "authorId"))] || "";
        let body = texts(c[2]).trim(); if (au && body.startsWith(au + ":")) body = body.slice(au.length + 1).trim();
        if (/^\[Threaded comment\]/i.test(body)) continue; // 스레드 메모의 옛 사본
        out.push(`- 메모 ${where(ref)} — 작성자 ${au || "(없음)"}: ${cut(body.replace(/\n+/g, " / "), 400)}`);
      }
    } else if (/\/threadedComment$/.test(rel.type)) {
      const cx = await f.async("string");
      for (const c of cx.matchAll(/<threadedComment\b([^>]*)>([\s\S]*?)<\/threadedComment>/g)) {
        const au = personNames[attr(c[1], "personId")] || "", reply = attr(c[1], "parentId") ? "↳ 답글 " : "", done = attr(c[1], "done") === "1" ? " (해결됨)" : "";
        out.push(`- ${reply}스레드 메모 ${where(attr(c[1], "ref"))}${done} — 작성자 ${au || "(없음)"}: ${cut(texts(c[2]).replace(/\n+/g, " / "), 400)}`);
      }
    }
  }
  // 화면에 안 보이는 칸(;;; 형식·흰 글씨)과 표시 형식으로 크게 바뀌어 보이는 칸
  const blank = [], white = [], shown = [];
  for (const [ref, ci] of cells) {
    if (ci.fmt && isBlankFmt(ci.fmt)) blank.push(`${ref} '${cut(ci.text, 80)}'`);
    else if (ci.white) white.push(`${ref} '${cut(ci.text, 80)}'`);
    if (ci.shown && shown.length < 40) shown.push(`${ref} 화면 '${ci.shown}' / 저장값 ${ci.raw}`);
  }
  if (blank.length) out.push(`- 화면에 안 보이는 칸(표시 형식 ';;;' — 값은 있으나 칸이 비어 보임): ${blank.slice(0, 30).join(", ")}`);
  if (white.length) out.push(`- 흰 글씨 칸(흰 바탕이면 화면에 안 보임): ${white.slice(0, 30).join(", ")}`);
  if (shown.length) out.push(`- 표시 형식으로 바뀌어 보이는 칸(위 표에는 화면 글을 적음): ${shown.join(", ")}`);
  // 수식
  const fl = [...cells.entries()].filter(([, ci]) => ci.f);
  if (fl.length) {
    const max = 60;
    out.push(`- 수식 ${fl.length}개${fl.length > max ? `(앞 ${max}개)` : ""}: ${fl.slice(0, max).map(([ref, ci]) => `${ref} =${cut(ci.f, 120)} → ${ci.text === "" ? "(빈 결과)" : ci.text}`).join(" ; ")}`);
    if (fl.some(([, ci]) => /SUBTOTAL\s*\(/i.test(ci.f))) out.push(SUBTOTAL_HINT);
  }
  if (/<sheetProtection\b[^>]*sheet="(1|true)"/.test(x)) out.push("- 시트 보호가 켜져 있습니다(잠긴 칸은 고칠 수 없음).");
  return out;
}

// ---------------- 구형 xls·xlsb(SheetJS) ----------------
function sjsHead(wb) {
  const lines = [], P = wb.Props || {}, C = wb.Custprops || {};
  const map = [["Title", "제목"], ["Subject", "주제"], ["Author", "작성자"], ["LastAuthor", "마지막 수정자"], ["Company", "회사"], ["Manager", "관리자"], ["Category", "범주"], ["Keywords", "키워드"], ["Comments", "설명"]];
  const fmtD = v => { const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? String(v) : d.toISOString().slice(0, 16).replace("T", " "); };
  const props = [];
  for (const [k, l] of map) if (P[k] != null && String(P[k]).trim()) props.push(`- ${l}: ${String(P[k]).trim()}`);
  if (P.CreatedDate && !/^1601-/.test(fmtD(P.CreatedDate))) props.push(`- 만든 날짜: ${fmtD(P.CreatedDate)}`);
  if (P.ModifiedDate && !/^1601-/.test(fmtD(P.ModifiedDate))) props.push(`- 수정한 날짜: ${fmtD(P.ModifiedDate)}`);
  const std = new Set(["SystemIdentifier", "CodePage", "FMTID", "RevNumber", "EditTime", "LastPrinted", "CreatedDate", "ModifiedDate", "Application", "DocSecurity", "ScaleCrop", "LinksUpToDate", "SharedDoc", "HyperlinksChanged", "AppVersion", "Worksheets", "SheetNames", "TitlesOfParts", "HeadingPairs", ...map.map(m => m[0])]);
  const cust = Object.entries(C).filter(([k, v]) => !std.has(k) && v != null && typeof v !== "object").map(([k, v]) => `- ${k}: ${v}`);
  if (props.length || cust.length) lines.push("[문서 속성 — 파일 정보(본문 아님)]", ...props, ...(cust.length ? ["사용자 지정 속성", ...cust] : []), "");
  const sh = ((wb.Workbook || {}).Sheets || []);
  lines.push("[통합문서 구조 — 시트 탭 순서(왼쪽부터), 본문 아님]");
  wb.SheetNames.forEach((n, i) => { const h = (sh.find(s => s.name === n) || {}).Hidden; lines.push(`${i + 1}. ${n}${h === 1 ? ` — ${STATE.hidden}` : h === 2 ? ` — ${STATE.veryHidden}` : ""}`); });
  const names = (((wb.Workbook || {}).Names) || []).filter(n => n.Name && n.Name !== "_xlnm._FilterDatabase" && !/^_FilterDatabase$/i.test(n.Name));
  if (names.length) lines.push("", "[이름 정의 — 수식에서 쓰는 이름]", ...names.map(n => `- ${n.Name === "_xlnm.Print_Area" ? "인쇄 영역" : n.Name} = ${n.Ref}${n.Sheet != null && wb.SheetNames[n.Sheet] ? ` (시트 '${wb.SheetNames[n.Sheet]}' 전용)` : ""}${n.Hidden ? " (숨긴 이름)" : ""}`));
  return lines.join("\n");
}
function sjsExtras(X, ws, rowLabel, colHead) {
  const out = [];
  const hc = []; (ws["!cols"] || []).forEach((c, i) => { if (c && c.hidden) { const h = colHead(i); hc.push(`${colName(i)}열${h ? `('${cut(h, 30)}')` : ""}`); } });
  if (hc.length) out.push(`- 숨긴 열: ${hc.join(", ")} — 값은 위 표에 들어 있지만 화면에는 안 보이는 열`);
  const grp = [], plain = [];
  (ws["!rows"] || []).forEach((r, i) => { if (r && r.hidden) (r.level ? grp : plain).push(i + 1); });
  if (grp.length) out.push(`- 접힌 그룹(개요)으로 숨겨진 행: ${grp.length}개 — 행 ${spans(grp)}${grp.length <= 12 ? ` (${grp.map(r => `${r}행 '${cut(rowLabel(r - 1), 30)}'`).join(", ")})` : ""} — 값은 위 표에 있음`);
  if (plain.length) out.push(`- 숨긴 행: ${plain.length}개 — 행 ${spans(plain)}${plain.length <= 12 ? ` (${plain.map(r => `${r}행 '${cut(rowLabel(r - 1), 30)}'`).join(", ")})` : ""} — 값은 위 표에 있음`);
  if (ws["!autofilter"] && ws["!autofilter"].ref) out.push(`- 자동 필터: 범위 ${ws["!autofilter"].ref}`);
  const links = [], notes = [], forms = [];
  for (const k of Object.keys(ws)) {
    if (k[0] === "!") continue;
    const c = ws[k]; if (!c) continue;
    const p = cellRef(k), lab = p ? rowLabel(p.r) : "", wh = lab ? `${k}('${cut(lab, 40)}' 행)` : k;
    const shown = c.w != null ? String(c.w) : c.v != null ? String(c.v) : "";
    if (c.l && c.l.Target) links.push(`- 하이퍼링크 ${k}${shown ? ` '${cut(shown, 60)}'` : ""} → ${/^#/.test(c.l.Target) ? `문서 안 위치 ${c.l.Target.slice(1)}` : c.l.Target}`);
    for (const cm of c.c || []) {
      const t = String(cm.t || "").split("\u0000")[0].replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
      notes.push(`- 메모 ${wh} — 작성자 ${cm.a || "(없음)"}: ${cut(t.replace(/\n+/g, " / "), 400)}`);
    }
    if (c.f && forms.length < 60) forms.push(`${k} =${cut(c.f, 120)} → ${shown || "(빈 결과)"}`);
  }
  out.push(...links, ...notes);
  if (forms.length) out.push(`- 수식: ${forms.join(" ; ")}`);
  if (forms.some(f => /SUBTOTAL\s*\(/i.test(f))) out.push(SUBTOTAL_HINT);
  if (ws["!protect"]) out.push("- 시트 보호가 켜져 있습니다(잠긴 칸은 고칠 수 없음).");
  return out;
}

module.exports = { shiftFormula, scaledDisplay, isBlankFmt, hfParts, workbookHead, sheetExtras, sjsHead, sjsExtras, colName, rangeOf, spans, _t: { cfRuleText, dxfLabel } };
