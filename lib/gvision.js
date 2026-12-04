// 구글 Cloud Vision 글자 인식(2026-12-04) — 무료 tesseract가 약한 경우(신뢰도 낮은 쪽·표·그림 속 글자)와 호출자가 직접 고른 경우에 쓴다.
//
// 키: 환경변수 GOOGLE_VISION_API_KEY(구글 클라우드 'vision-ocr-translate' 키). 코드·문서에 값을 적지 않는다.
// 요금(2026-12 확인): DOCUMENT_TEXT_DETECTION 1,000쪽당 1.5달러, 매월 처음 1,000쪽 무료. 실제 청구액은 키로 조회할 수 없어
//   이 서버가 쪽 수를 센다 — gv:<YYYY-MM>(월 합계), gv:<YYYY-MM>:<호출자>(호출자별). 보관 400일.
// 구글을 쓰는 한도: 이번 달 합계 GV_HARD_LIMIT(기본 5000쪽 — 무료 1,000쪽을 넘는 4,000쪽 ≈ 6달러, 2026-12-04 사용자 결정).
//   자동 선택(prefer_google·auto의 다시 읽기)도 GV_AUTO_LIMIT(기본 = GV_HARD_LIMIT)까지 구글을 쓴다 — 2026-12-04 시험에서
//   tesseract가 한글 스캔 9~10% 글자를 틀리고 도표 글 상자를 놓쳐(사용자 판단: 실제로는 쓸 수 없는 품질) 무료분 1,000쪽 제한을 풀었다.
//   그 전에는 자동 선택이 무료분(1,000쪽) 안에서만 구글을 썼다.
const usage = require("./usage");

const ENDPOINT = "https://vision.googleapis.com/v1/images:annotate";
const FREE_PAGES = 1000;
const USD_PER_1000 = 1.5;
const RETAIN = 400 * 86400;

function key() { return (process.env.GOOGLE_VISION_API_KEY || "").trim(); }
function configured() { return !!key(); }
function month() { return usage.kstDate().slice(0, 7); }
function autoLimit() { return Math.max(0, Number(process.env.GV_AUTO_LIMIT) || hardLimit()); }
function hardLimit() { return Math.max(0, Number(process.env.GV_HARD_LIMIT) || 5000); }

async function used(m) {
  if (!usage.configured()) return 0;
  try { const [v] = await usage.pipeline([["GET", `gv:${m || month()}`]], 3000); return Number(v) || 0; } catch (e) { return 0; }
}
async function count(caller, pages) {
  if (!usage.configured()) return;
  const m = month(), c = String(caller || "(none)").replace(/[^A-Za-z0-9._@-]/g, "").slice(0, 64) || "(none)";
  try {
    await usage.pipeline([["INCRBY", `gv:${m}`, String(pages)], ["EXPIRE", `gv:${m}`, String(RETAIN)],
      ["HINCRBY", `gv:${m}:callers`, c, String(pages)], ["EXPIRE", `gv:${m}:callers`, String(RETAIN)]], 3000);
  } catch (e) { console.log(`[gvision] 사용량 기록 실패: ${e.message}`); }
}
// 자동 전환 가능 여부(GV_AUTO_LIMIT — 기본 5,000쪽 상한까지)
async function autoOk() { return configured() && (await used()) < autoLimit(); }
async function hardOk() { return configured() && (await used()) < hardLimit(); }

function bboxOf(poly, w, h) {
  const v = (poly && (poly.vertices || [])) || [];
  const xs = v.map(p => p.x || 0), ys = v.map(p => p.y || 0);
  if (!xs.length) return null;
  return { x0: Math.max(0, Math.min(...xs)), y0: Math.max(0, Math.min(...ys)), x1: Math.min(w || 1e9, Math.max(...xs)), y1: Math.min(h || 1e9, Math.max(...ys)) };
}
// 글 방향(2026-12-04): 낱말 테두리의 첫 두 꼭짓점(구글은 읽는 방향의 왼쪽 위부터 시계 방향)으로 읽는 방향을 구해
// 0(가로)·90(아래→위)·180(거꾸로)·270(위→아래)으로 돌려준다 — 번역 서버가 돌린 표·세로 글을 같은 방향으로 다시 쓰게(그림 화소 좌표, y 아래로)
function rotOf(poly) {
  const v = (poly && poly.vertices) || [];
  if (v.length < 2) return 0;
  const dx = (v[1].x || 0) - (v[0].x || 0), dy = (v[1].y || 0) - (v[0].y || 0);
  if (!dx && !dy) return 0;
  const a = Math.atan2(-dy, dx) * 180 / Math.PI;
  return ((Math.round(a / 90) * 90) % 360 + 360) % 360;
}
function union(a, b) { return !a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }; }

// 그림 하나(PNG·JPEG 바이트)를 인식 → 공통 형식 { engine, width, height, conf, lines:[{bbox,text,conf,para,words:[{bbox,text,conf}]}] }
async function annotate(img, { langs = [], caller = "", timeoutMs = 30000 } = {}) {
  const k = key();
  if (!k) throw new Error("구글 글자 인식 키(GOOGLE_VISION_API_KEY)가 설정되지 않았습니다");
  const hints = langs.map(l => ({ kor: "ko", eng: "en", jpn: "ja", chi_sim: "zh", chi_tra: "zh-Hant" }[l] || l)).filter(Boolean);
  const body = { requests: [{ image: { content: Buffer.from(img).toString("base64") }, features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
    imageContext: hints.length ? { languageHints: hints } : undefined }] };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let j;
  try {
    const r = await fetch(`${ENDPOINT}?key=${encodeURIComponent(k)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    j = await r.json();
    if (!r.ok) throw new Error(`구글 응답 HTTP ${r.status}: ${((j && j.error && j.error.message) || "").slice(0, 200)}`);
  } catch (e) {
    if (e.name === "AbortError") throw new Error(`구글 글자 인식이 ${timeoutMs / 1000}초 안에 끝나지 않음`);
    throw e;
  } finally { clearTimeout(t); }
  const res = (j.responses || [])[0] || {};
  if (res.error) throw new Error(`구글 글자 인식 오류: ${res.error.message || JSON.stringify(res.error).slice(0, 200)}`);
  await count(caller, 1);
  const page = ((res.fullTextAnnotation || {}).pages || [])[0];
  if (!page) return { engine: "google", width: 0, height: 0, conf: 0, lines: [] };
  const W = page.width || 0, H = page.height || 0;
  const lines = [];
  let para = 0, confSum = 0, confN = 0;
  for (const b of page.blocks || []) {
    for (const p of b.paragraphs || []) {
      para++;
      let cur = null;
      const flush = () => {
        if (cur && cur.words.length) {
          cur.text = cur.text.trim();
          const c = {}; cur.words.forEach(x => { c[x.rot] = (c[x.rot] || 0) + (x.text || "").length; });
          cur.rot = Number(Object.keys(c).sort((a, b) => c[b] - c[a])[0]) || 0;  // 줄 방향 = 글자 수가 가장 많은 낱말 방향
          lines.push(cur);
        }
        cur = null;
      };
      for (const w of p.words || []) {
        const syms = w.symbols || [];
        const text = syms.map(s => s.text || "").join("");
        const wb = bboxOf(w.boundingBox, W, H);
        const wc = Math.round(100 * (w.confidence || 0));
        if (!cur) cur = { bbox: null, text: "", conf: 0, para, words: [], _c: [] };
        const br = (((syms[syms.length - 1] || {}).property || {}).detectedBreak || {}).type || "";
        // sp: 이 낱말 뒤에 띄어쓰기가 있는가(구글은 '코호트'+'에서'처럼 낱말을 잘게 나누므로 다시 이을 때 필요)
        cur.words.push({ bbox: wb, text, conf: wc, rot: rotOf(w.boundingBox), sp: br === "SPACE" || br === "SURE_SPACE" || br === "EOL_SURE_SPACE" || br === "LINE_BREAK" });
        cur.bbox = union(cur.bbox, wb);
        cur._c.push(wc); confSum += wc; confN++;
        cur.text += text + (br === "SPACE" || br === "SURE_SPACE" ? " " : br === "HYPHEN" ? "-" : "");
        if (br === "EOL_SURE_SPACE" || br === "LINE_BREAK") {
          cur.conf = Math.round(cur._c.reduce((a, x) => a + x, 0) / cur._c.length); delete cur._c; flush();
        }
      }
      if (cur) { cur.conf = Math.round(cur._c.reduce((a, x) => a + x, 0) / Math.max(1, cur._c.length)); delete cur._c; flush(); }
    }
  }
  return { engine: "google", width: W, height: H, conf: confN ? Math.round(confSum / confN) : 0, lines };
}

// 대시보드용 이번 달 사용량
async function report() {
  const m = month(), n = await used(m);
  let callers = {};
  if (usage.configured()) {
    try { const [h] = await usage.pipeline([["HGETALL", `gv:${m}:callers`]], 3000); for (let i = 0; h && i < h.length; i += 2) callers[h[i]] = Number(h[i + 1]) || 0; } catch (e) { /* 무시 */ }
  }
  const billable = Math.max(0, n - FREE_PAGES);
  return { configured: configured(), month: m, pages: n, free_pages: FREE_PAGES, billable_pages: billable,
    est_usd: Math.round(billable * USD_PER_1000 / 1000 * 100) / 100, usd_per_1000: USD_PER_1000,
    auto_limit: autoLimit(), hard_limit: hardLimit(), by_caller: callers,
    note: "서버가 센 쪽 수로 낸 추정액 — 실제 청구는 구글 클라우드 결제 화면 기준(키로는 조회 불가)" };
}

module.exports = { annotate, configured, autoOk, hardOk, report, used, FREE_PAGES };
