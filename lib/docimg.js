// 문서(워드·파워포인트·엑셀·한글) 안에 넣은 그림 — 글로 바꿀 때 그림 자리에 [이미지 N]을 넣고, 같은 번호로 그림을 꺼낸다(2026-12-13).
// 전에는 글만 내고 그림은 말없이 빠졌다(그림 1장이 든 워드 → 글 두 줄만, 표시 없음). 공고 첨부의 조직도·일정표·차트 그림을
// 모른 채 답하는 일을 막으려고, 그림이 있다는 것과 그 자리를 알리고 fetch_page(url, zip_entry=번호)로 보게 한다.
// 번호는 문서에 처음 나온 순서(같은 그림을 여러 번 쓰면 같은 번호). 머리말·꼬리말의 그림(로고 등)은 세지 않는다.
const posix = require("path").posix;

// 관계 파일(.rels) → { rId: zip 안 경로 }. 외부 링크(TargetMode="External")는 뺀다.
async function readRels(zip, partPath) {
  const dir = posix.dirname(partPath);
  const f = zip.file(`${dir}/_rels/${posix.basename(partPath)}.rels`);
  if (!f) return {};
  const xml = await f.async("string");
  const out = {};
  for (const m of xml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const a = m[1];
    const id = (a.match(/\bId="([^"]*)"/) || [])[1], t = (a.match(/\bTarget="([^"]*)"/) || [])[1];
    if (!id || !t || /TargetMode="External"/i.test(a)) continue;
    out[id] = t.startsWith("/") ? t.slice(1) : posix.normalize(posix.join(dir, t));
  }
  return out;
}

// 번호 매기기 — mark(경로)는 '[이미지 N]', chart()는 '[차트 N]'
function counter() {
  const order = [], idx = new Map(); let charts = 0, noValue = 0, smarts = 0;
  return {
    order,
    mark(p) {
      if (!p) return " [이미지] ";
      if (!idx.has(p)) { order.push(p); idx.set(p, order.length); }
      return ` [이미지 ${idx.get(p)}] `;
    },
    // info: parseChart 결과 { head, table } — 저장된 값이 있으면 [차트 N — 종류: 제목] 아래에 값 표를 붙인다(2026-12-13)
    chart(info) {
      charts++;
      if (!info) { noValue++; return ` [차트 ${charts}] `; }
      if (!info.table) noValue++;
      return `\n[차트 ${charts}${info.head ? ` — ${info.head}` : ""}]${info.table ? `\n${info.table}` : " (파일에 저장된 값 없음)"}\n`;
    },
    // SmartArt(도식) — 글을 계층 목록으로
    smart(text) { smarts++; return text ? `\n[도식 ${smarts} — SmartArt 글(들여쓰기는 상하 관계)]\n${text}\n` : ` [도식 ${smarts}] `; },
    get smarts() { return smarts; },
    get charts() { return charts; },
    get noValue() { return noValue; },
  };
}

const VIEWABLE = /\.(jpe?g|png|gif|webp|bmp)$/i;

// 결과 안내(notes)에 넣을 문장
function imageNotes(order, charts, noValue, smarts) {
  const out = [];
  if (smarts) out.push(`문서 안 SmartArt(도식) ${smarts}개는 상자 글을 [도식 N] 아래 계층 목록으로 넣었습니다(들여쓰기가 상하 관계). 배치·화살표 모양까지 필요하면 쪽 그림으로 확인하세요.`);
  if (order.length) {
    const odd = order.map((p, i) => ({ i: i + 1, ext: (posix.extname(typeof p === "string" ? p : p.path) || "").slice(1).toLowerCase() }))
      .filter(x => x.ext && !VIEWABLE.test("." + x.ext));
    out.push(`★ 문서 안 그림 ${order.length}개 — 글로 읽지 않아 그림 속 내용(조직도·일정표·차트 그림·스캔 별지 등)은 이 글에 없습니다(본문에 [이미지 N]으로 표시 — 문서의 그림 번호·캡션과 다를 수 있음). ` +
      `그림이 답의 근거가 되면 fetch_page(url, zip_entry=N)로 그림을 받아 눈으로 읽으세요(도구에 zip_entry 인자가 보이지 않으면 주소 끝에 #entry=N). ` +
      `붙인 그림이 보이지 않는 환경이면 그 그림의 내용은 '원문 그림 미확인'으로 밝히세요.` +
      (odd.length ? ` 이미지 ${odd.map(x => `${x.i}(${x.ext.toUpperCase()})`).join("·")}은 그림으로 보여 줄 수 없는 형식입니다.` : ""));
  }
  if (charts) {
    const got = charts - (noValue || 0);
    out.push(`문서 안 차트 ${charts}개 — ${got ? `${noValue ? `${got}개는 ` : ""}파일에 저장된 계열·항목·값을 [차트 N — 종류: 제목] 아래 표로 넣었습니다(차트를 만들 때 저장된 값 — 원본 데이터를 고친 뒤 차트를 새로 고치지 않은 문서는 화면과 다를 수 있음). 답에 쓸 때는 출처 줄에 '문서 차트 값(차트 N)'이라고 적으세요.` : ""}${noValue ? ` ${noValue}개는 파일에 저장된 값이 없어 읽지 못했습니다(본문에 '(파일에 저장된 값 없음)') — 그 차트의 수치가 필요하면 같은 게시물의 PDF·엑셀 첨부나 원문에서 확인하세요.` : ""}`);
  }
  return out;
}

module.exports = { readRels, counter, imageNotes, VIEWABLE };

// ---------------- SmartArt(도식) 글과 도형 연결선 (2026-12-13) ----------------
function unesc(s) { return String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"); }
function runText(x) { return [...String(x || "").matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(m => unesc(m[1])).join("").replace(/\s+/g, " ").trim(); }
// SmartArt 자료 파일(diagrams/dataN.xml) → 계층을 살린 목록 글. 점(dgm:pt)의 글과 부모-자식 연결(dgm:cxn, type 없음 = parOf)로 나무를 만든다.
function smartArtText(xml) {
  if (!xml) return "";
  const pts = new Map(); let root = null;
  for (const m of xml.matchAll(/<dgm:pt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/dgm:pt>)/g)) {
    const id = (m[1].match(/\bmodelId="([^"]*)"/) || [])[1]; if (!id) continue;
    const type = (m[1].match(/\btype="([^"]*)"/) || [])[1] || "node";
    if (type === "doc") root = id;
    if (type === "node" || type === "asst" || type === "doc") pts.set(id, { type, text: runText((m[2] || "").match(/<dgm:t>([\s\S]*?)<\/dgm:t>/)?.[1] || ""), kids: [] });
  }
  const hasParent = new Set();
  const cx = [...xml.matchAll(/<dgm:cxn\b([^>]*?)\/?>/g)].map(m => ({ type: (m[1].match(/\btype="([^"]*)"/) || [])[1] || "parOf", src: (m[1].match(/\bsrcId="([^"]*)"/) || [])[1], dst: (m[1].match(/\bdestId="([^"]*)"/) || [])[1], ord: Number((m[1].match(/\bsrcOrd="(\d+)"/) || [])[1] || 0) }))
    .filter(c => c.type === "parOf" && pts.has(c.src) && pts.has(c.dst)).sort((a, b) => a.ord - b.ord);
  cx.forEach(c => { pts.get(c.src).kids.push(c.dst); hasParent.add(c.dst); });
  const lines = [];
  const walk = (id, d, seen) => { if (seen.has(id)) return; seen.add(id); const p = pts.get(id); if (p.type !== "doc" && p.text) lines.push(`${"  ".repeat(Math.max(0, d))}- ${p.text}`); p.kids.forEach(k => walk(k, p.type === "doc" ? d : d + 1, seen)); };
  const seen = new Set();
  if (root && pts.has(root)) walk(root, 0, seen);
  for (const [id, p] of pts) if (!seen.has(id) && !hasParent.has(id)) walk(id, 0, seen);
  for (const [id, p] of pts) if (!seen.has(id) && p.text && p.type !== "doc") { seen.add(id); lines.push(`- ${p.text}`); }
  return lines.join("\n");
}
// 도형 연결선: 도형(sp)의 id·글과 연결선(cxnSp)의 시작·끝 도형(a:stCxn·a:endCxn), 화살표 방향(a:headEnd 시작·a:tailEnd 끝)
// pre: 파워포인트 'p', 엑셀 'xdr'. 연결된 선만 쓴다(그냥 그은 선은 어디를 잇는지 알 수 없음).
function shapeLinks(xml, pre) {
  const name = new Map();
  for (const m of xml.matchAll(new RegExp(`<${pre}:sp\\b[\\s\\S]*?<\\/${pre}:sp>`, "g"))) {
    const id = (m[0].match(/<(?:\w+:)?cNvPr\b[^>]*\bid="(\d+)"/) || [])[1]; if (!id) continue;
    const t = runText(m[0]); name.set(id, t || `도형 ${id}`);
  }
  const out = [];
  for (const m of xml.matchAll(new RegExp(`<${pre}:cxnSp\\b[\\s\\S]*?<\\/${pre}:cxnSp>`, "g"))) {
    const st = (m[0].match(/<a:stCxn\b[^>]*\bid="(\d+)"/) || [])[1], en = (m[0].match(/<a:endCxn\b[^>]*\bid="(\d+)"/) || [])[1];
    if (!st || !en) continue;
    const arrow = t => { const x = m[0].match(new RegExp(`<a:${t}\\b[^>]*\\btype="([^"]*)"`)); return !!(x && x[1] !== "none"); };
    const h = arrow("headEnd"), tl = arrow("tailEnd");
    const sym = h && tl ? "↔" : tl ? "→" : h ? "←" : "—";
    out.push(`${name.get(st) || `도형 ${st}`} ${sym} ${name.get(en) || `도형 ${en}`}`);
  }
  return out;
}
module.exports.smartArtText = smartArtText;
module.exports.shapeLinks = shapeLinks;
module.exports.runText = runText;
