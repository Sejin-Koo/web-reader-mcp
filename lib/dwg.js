// CAD 원본 도면(.dwg)과 이진 DXF → 글자 개체(2026-12-19)
// LibreDWG(WebAssembly, @mlightcad/libredwg-web — GPL-3.0)로 도면을 열어 글자 개체를 위치·레이어와 함께 꺼낸다.
// 서버 안에서 쓰기만 하고 이 코드를 배포하지 않으므로 GPL 공개 의무는 생기지 않는다(AGPL 아님).
// 다루는 것: TEXT·MTEXT(서식 코드 제거)·블록 속성(ATTRIB 태그=값)·속성 정의(ATTDEF)·치수 글(없으면 측정값)·블록 안 글자·삽입된 블록 이름별 개수·레이어·배치(Layout).
// 선·원·해치 같은 모양은 글로 옮기지 않는다(개수만 셈).
const path = require("path");
let libP = null;
async function lib() {
  if (!libP) {
    // UMD(cjs) 묶음은 require로 부르면 wasm 접착 코드를 찾지 못한다 — ESM으로 불러온다
    const dir = path.join(path.dirname(require.resolve("@mlightcad/libredwg-web")), "..", "wasm") + path.sep;
    // 라이브러리가 열 때 콘솔에 'Open dwg file with error code: N'을 찍는다(경고 수준 — 읽기는 됨). 그대로 둔다.
    libP = import("@mlightcad/libredwg-web").then(m => m.LibreDwg.create(dir).then(l => ({ l, m })));
    libP.catch(() => { libP = null; });
  }
  return libP;
}
const VER = { AC1009: "R11/R12", AC1012: "R13", AC1014: "R14", AC1015: "AutoCAD 2000", AC1018: "AutoCAD 2004", AC1021: "AutoCAD 2007", AC1024: "AutoCAD 2010", AC1027: "AutoCAD 2013", AC1032: "AutoCAD 2018" };
function isDwg(buf) {
  if (!buf || buf.length < 6) return false;
  const h = buf.subarray(0, 6).toString("latin1");
  return /^AC1\d{3}$/.test(h) ? h : false;
}
// MTEXT 서식 코드 → 글: \P 줄바꿈, {\fArial|b0;…} \H2.5; \C1; \A1; \L \l \O \o \~ \S1^2;
function mtextPlain(s) {
  return String(s || "")
    .replace(/\\[Pp]/g, "\n")
    .replace(/\\[fFhHcCtTqQaAwWpP][^;\\]*;/g, "")
    .replace(/\\S([^;^/#]*)[\^/#]([^;]*);/g, "$1/$2")
    .replace(/\\[LlOoKk]/g, "")
    .replace(/\\~/g, " ")
    .replace(/\\\\/g, "\\")
    .replace(/[{}]/g, "")
    .replace(/%%[cC]/g, "Ø").replace(/%%[dD]/g, "°").replace(/%%[pP]/g, "±")
    .replace(/%%[uUoOkK]/g, "") // 밑줄·윗줄·취소선 켜고 끄기(2026-12-19 실제 도면 'FRONT VIEW' 앞 %%U)
    .replace(/%%%/g, "%").replace(/%%(\d{3})/g, (a, n) => String.fromCharCode(Number(n)))
    .trim();
}
const r1 = v => (typeof v === "number" && isFinite(v) ? Math.round(v * 10) / 10 : "");
function textOf(e) {
  const t = e.type;
  if (t === "MTEXT") return { s: mtextPlain(e.text), p: e.insertionPoint };
  if (t === "TEXT") return { s: mtextPlain(e.text), p: e.startPoint };
  if (t === "ATTRIB" || t === "ATTDEF") {
    const v = e.text && typeof e.text === "object" ? e.text.text : e.text;
    const val = mtextPlain(v || (e.mtext && e.mtext.text) || "");
    const tag = e.tag || "";
    if (!val && !tag) return null;
    return { s: t === "ATTDEF" ? `[속성 정의 ${tag}${e.prompt ? ` — ${e.prompt}` : ""}]${val ? ` 기본값 ${val}` : ""}` : `${tag ? `${tag}=` : ""}${val}`, p: e.text && e.text.startPoint };
  }
  if (t === "DIMENSION") {
    const s = mtextPlain(e.text);
    const m = typeof e.measurement === "number" ? Math.round(e.measurement * 100) / 100 : null;
    if (!s && m === null) return null;
    return { s: `[치수] ${s && s !== "<>" ? s.replace("<>", m === null ? "" : String(m)) : m}`, p: e.textPoint };
  }
  if (t === "MULTILEADER" || t === "MLEADER") { const s = mtextPlain((e.contextData && e.contextData.mtext && e.contextData.mtext.text) || e.text || ""); return s ? { s: `[지시선] ${s}`, p: null } : null; }
  return null;
}

async function cadToText(buf, kind) {
  const { l, m } = await lib();
  const type = kind === "dxf" ? m.Dwg_File_Type.DXF : m.Dwg_File_Type.DWG;
  let dwg;
  try { dwg = l.dwg_read_data(buf, type); } catch (e) { throw new Error(`CAD 도면을 열지 못함(${String(e.message || e).slice(0, 80)})`); }
  if (!dwg) throw new Error("CAD 도면을 열지 못함(지원하지 않는 버전이거나 손상된 파일)");
  let db;
  try { db = l.convert(dwg); } finally { try { l.dwg_free(dwg); } catch (e) { /* 무시 */ } }
  const ents = db.entities || [];
  const counts = {}; for (const e of ents) counts[e.type] = (counts[e.type] || 0) + 1;
  const lines = [];
  const MAX = 3000;
  const push = (where, e) => {
    if (lines.length >= MAX) return;
    const t = textOf(e); if (!t || !t.s) return;
    const p = t.p || {};
    lines.push({ layer: e.layer || "", where, x: p.x, y: p.y, s: t.s.replace(/\n+/g, " / ") });
  };
  for (const e of ents) push("", e);
  // 블록 정의 안 글자(이름이 *로 시작하는 배치·치수 블록은 빼고)
  // 치수가 가리키는 익명 블록(*D·SolidWorks가 내보낸 _D_N)은 치수 글을 한 번 더 싣기만 해서 뺀다(2026-12-19 실제 도면)
  const dimBlocks = new Set(ents.filter(e => e.type === "DIMENSION" && e.name).map(e => e.name));
  const blocks = ((db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries) || []).filter(b => b.name && !b.name.startsWith("*") && !dimBlocks.has(b.name) && !/^_D(_\d+)?$/.test(b.name));
  for (const b of blocks) for (const e of (b.entities || [])) push(`블록 ${b.name}`, e);
  const inserts = {}; for (const e of ents) if (e.type === "INSERT" && e.name && !String(e.name).startsWith("*")) inserts[e.name] = (inserts[e.name] || 0) + 1;
  const layers = ((db.tables && db.tables.LAYER && db.tables.LAYER.entries) || []).map(x => x.name).filter(Boolean);
  const layouts = (db.objects && Array.isArray(db.objects.LAYOUT) ? db.objects.LAYOUT.map(x => x.layoutName).filter(Boolean) : []);
  const ver = kind === "dxf" ? "DXF(이진)" : (VER[isDwg(buf)] || isDwg(buf));
  lines.sort((a, b) => (a.where || "").localeCompare(b.where || "") || a.layer.localeCompare(b.layer, "ko") || (Number(b.y) || 0) - (Number(a.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0));
  const out = [];
  out.push(`[도면 정보 — 파일 정보(본문 아님)]\n- 형식: ${kind === "dxf" ? "CAD 도면 이진 DXF" : `CAD 원본 도면 DWG(${ver})`}\n- 레이어 ${layers.length}개: ${layers.slice(0, 40).join(", ")}${layers.length > 40 ? " …" : ""}${layouts.length ? `\n- 배치(Layout): ${layouts.join(", ")}` : ""}\n- 개체 수: ${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")}${Object.keys(inserts).length ? `\n- 삽입된 블록: ${Object.entries(inserts).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => `${k} ×${v}`).join(", ")}` : ""}`);
  let cur = null;
  for (const ln of lines) {
    const key = `${ln.where}|${ln.layer}`;
    if (key !== cur) { out.push(`\n## ${ln.where ? `${ln.where} · ` : ""}레이어 ${ln.layer || "(없음)"}`); cur = key; }
    out.push(`- ${ln.s}${ln.x !== undefined && ln.x !== "" ? ` (x ${r1(ln.x)}, y ${r1(ln.y)})` : ""}`);
  }
  if (!lines.length) throw new Error(`CAD 도면에 글자 개체가 없음 — 선·도형만 있는 도면(개체 ${ents.length}개)은 그림(PDF)으로 내보내 확인하세요`);
  const notes = [`CAD ${kind === "dxf" ? "이진 DXF" : "원본 도면(.dwg)"}의 글자 개체(글·여러 줄 글·블록 속성·치수 글)를 레이어별로 위치와 함께 넣었습니다(LibreDWG로 읽음). 선·도형 모양은 이 글에 없습니다 — 위치(x·y)가 가까운 글끼리 한 방·한 부품의 이름표입니다.`];
  if (lines.length >= MAX) notes.push(`글자 개체가 많아 앞 ${MAX}개만 넣었습니다.`);
  if (kind !== "dxf" && /^AC10(1[2-8])$/.test(isDwg(buf) || "")) notes.push("AutoCAD 2007 이전 도면은 글자가 도면의 코드 페이지로 저장돼 있어, 한글이 깨져 보이면 PDF로 내보낸 도면으로 확인하세요.");
  return { kind: kind === "dxf" ? "dxf" : "dwg", text: out.join("\n"), notes };
}

module.exports = { isDwg, cadToText, mtextPlain };
