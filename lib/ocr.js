// 스캔 PDF 글자 인식(OCR) — 글자가 없는 PDF를 쪽 그림으로 그린 뒤 tesseract.js(WASM)로 글자를 읽는다(2026-11-07).
//
// 왜: 업무 에이전트는 그림을 볼 수 없어 스캔 PDF(공문·사유서·결정문 스캔본)를 읽을 길이 없었다. 계정 채팅은 쪽 그림(#page=N)으로
//   읽을 수 있지만, 에이전트에는 글이 필요하다. 대체 경로(Tavily)는 사이트에 따라 파일을 가져오지 못했다(미국 국립기록원 실측).
// 한계: 글자 인식은 숫자·고유명사를 틀리게 읽을 수 있고 표의 칸은 복원하지 않는다. 결과 머리에 그 사실과 확인 방법을 붙인다.
// 언어 자료: assets/tessdata의 kor·eng·jpn(tessdata best_int, 압축 상태 약 6.5MB). 일본 사이트(.jp)는 jpn+eng, 국내(.kr)는 kor+eng, 그 밖은 eng+kor.
const path = require("path");

const TESSDATA = path.join(__dirname, "..", "assets", "tessdata");
const MAX_PAGES = 10;
const BUDGET_MS = 50000; // 함수 상한(120초) 안에서 렌더+인식에 쓸 시간
const LOW_CONF = Number(process.env.OCR_LOW_CONF) || 70; // 이 신뢰도 미만이면 구글로 다시 읽는다(자동 전환)
const SCALE = 2.5; // 약 180dpi — 2.0보다 숫자 인식이 낫고 3.5보다 빠름(지멘스 실적표 실측)

async function ocrPdf(buf, { firstPage = 1, langs: langsIn = ["kor", "eng"], engine = "prefer_google", caller = "" } = {}) {
  const gv = require("./gvision");
  let langs = langsIn.slice();
  const docs = require("./docs");
  const { createWorker } = await import("tesseract.js");
  const t0 = Date.now();
  // 인식 엔진이 내부 오류로 멈추면(파일 누락 등) 응답이 함수 상한까지 매달리므로 단계마다 시간 한도를 건다
  const left = () => Math.max(1000, BUDGET_MS + 15000 - (Date.now() - t0));
  // 무료 인식 엔진은 필요할 때만 띄운다(구글로 먼저 읽는 쪽은 엔진 준비 시간이 들지 않게)
  let worker = null;
  const getWorker = async () => worker || (worker = await within(createWorker(langs, 1, { langPath: TESSDATA, gzip: true, cacheMethod: "none", logger: () => {}, errorHandler: e => console.log(`[ocr] 엔진 오류: ${e && e.message ? e.message : e}`) }), 20000, "인식 엔진 준비 시간 초과"));
  const pages = [];
  let total = 0, stoppedBy = "";
  try {
    // 쪽 그림은 3쪽씩 묶어 만든다(문서를 매번 다시 열지 않게)
    outer: for (let p = firstPage; p < firstPage + MAX_PAGES; p += 3) {
      if (Date.now() - t0 > BUDGET_MS) { stoppedBy = "time"; break; }
      const want = [p, p + 1, p + 2].filter(n => n < firstPage + MAX_PAGES && (!total || n <= total));
      if (!want.length) break;
      const r = await docs.renderPdfPages(buf, want, SCALE);
      total = r.total;
      for (const im of r.images) {
        if (!im.png) { if (!pages.length) throw new Error(im.error || "쪽 그림을 만들지 못함"); break outer; }
        if (Date.now() - t0 > BUDGET_MS) { stoppedBy = "time"; break outer; }
        // 구글 먼저: google(직접 지정, 월 상한 안) · prefer_google(기본, 이번 달 GV_AUTO_LIMIT 안). 실패하거나 글이 없으면 무료 인식으로
        if (engine === "google" ? await gv.hardOk() : engine === "prefer_google" && await gv.autoOk()) {
          try {
            const g = await gv.annotate(im.png, { langs, caller });
            const gt = tidy(g.lines.map(l => l.text).join("\n"));
            if (gt) {
              // 언어를 모르는 사이트(eng+kor)는 첫 쪽 글로 무료 인식 언어도 맞춰 둔다(뒤 쪽이 무료 인식으로 넘어갈 때)
              if (!pages.length && langs[0] === "eng" && langs.includes("kor")) { const h = hangulShare(gt); if (h < 0.02) langs = ["eng"]; else if (h > 0.3) langs = ["kor", "eng"]; }
              pages.push({ page: im.page, text: gt, conf: g.conf, engine: "google" });
              continue;
            }
          } catch (e) { console.log(`[ocr] 구글 인식 실패(${im.page}쪽): ${e.message} — 무료 인식으로`); }
        }
        await getWorker();
        let { data } = await within(worker.recognize(im.png), left(), "쪽 인식 시간 초과");
        // 언어를 모르는 사이트(eng+kor)에서 첫 쪽이 영문이면 한글 모델을 빼고 다시 인식한다 — 영문 스캔에 한글 잡음('님' 등)이 섞이는 것을 막는다(미국 국립기록원 실측)
        // 반대로 첫 쪽이 한글 위주면 한글을 주 언어로 바꿔 다시 인식한다(영문 우선이면 한글이 '보 도 자료'처럼 글자마다 띄어짐)
        const hs = !pages.some(x => x.engine === "tesseract") && langs[0] === "eng" && langs.includes("kor") ? hangulShare(data.text || "") : null;
        if (hs !== null && (hs < 0.02 || hs > 0.3)) {
          try { await worker.terminate(); } catch (e) { /* 무시 */ }
          langs = hs < 0.02 ? ["eng"] : ["kor", "eng"];
          worker = await within(createWorker(langs, 1, { langPath: TESSDATA, gzip: true, cacheMethod: "none", logger: () => {} }), 20000, "인식 엔진 준비 시간 초과");
          ({ data } = await within(worker.recognize(im.png), left(), "쪽 인식 시간 초과"));
        }
        let rec = { page: im.page, text: tidy(data.text || ""), conf: Math.round(data.confidence || 0), engine: "tesseract" };
        // 구글 인식: 호출자가 고른 경우, 또는 무료 인식 신뢰도가 낮은 쪽(이번 달 GV_AUTO_LIMIT — 기본 5,000쪽 안에서)
        const spaced = hangulShare(rec.text) > 0.3 && spacedHangul(rec.text.split("\n").map(x => ({ text: x })));
        // auto: 무료 인식 신뢰도가 낮거나 한글이 낱자로 띄어 읽힌 쪽만 구글로 다시(google·prefer_google은 위에서 이미 구글을 거침)
        const wantGoogle = engine === "auto" && (rec.conf < LOW_CONF || spaced) && await gv.autoOk();
        if (wantGoogle && Date.now() - t0 < BUDGET_MS) {
          try {
            const g = await gv.annotate(im.png, { langs, caller });
            const gt = tidy(g.lines.map(l => l.text).join("\n"));
            if (gt.length >= rec.text.length * 0.5) rec = { page: im.page, text: gt, conf: g.conf, engine: "google" };
          } catch (e) { console.log(`[ocr] 구글 인식 실패(${im.page}쪽): ${e.message}`); }
        }
        pages.push(rec);
      }
      if (p + 2 >= total) break;
    }
  } finally {
    try { if (worker) await worker.terminate(); } catch (e) { /* 무시 */ }
  }
  const last = pages.length ? pages[pages.length - 1].page : firstPage - 1;
  return { total, pages, next: last < total ? last + 1 : null, stoppedBy, ms: Date.now() - t0, langs };
}

// 한글 낱자가 하나씩 띄어진 비율이 높은가(무료 인식의 한글 띄어 읽기)
function spacedHangul(lines) {
  const toks = lines.flatMap(l => String(l.text || "").split(/\s+/)).filter(x => /[가-힣]/.test(x));
  if (toks.length < 8) return false;
  return toks.filter(x => /^[가-힣]$/.test(x)).length / toks.length > 0.25;
}
function hangulShare(t) {
  const h = (t.match(/[가-힣]/g) || []).length, l = (t.match(/[A-Za-z]/g) || []).length;
  return h + l ? h / (h + l) : 1;
}
function within(p, ms, msg) {
  let t; return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); })]).finally(() => clearTimeout(t));
}

// 인식 결과 다듬기: 빈 줄 몰림·줄 끝 공백 정리(글자 자체는 고치지 않는다)
function tidy(t) {
  return t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---- 글자 위치까지 돌려주는 인식(2026-12-04) — 번역 레이아웃 MCP가 스캔 쪽·그림 속 글자를 제자리에 바꿔 넣을 때 쓴다 ----
// 결과 공통 형식: { engine, width, height, conf, lines:[{ bbox:{x0,y0,x1,y1}, text, conf, para, words:[{bbox,text,conf}] }] } — 좌표는 그림 픽셀
async function imageSize(img) {
  const im = await require("./formats").loadImageSafe(Buffer.from(img)); // TIFF·JPEG 2000을 그대로 넘기면 프로세스가 죽는다
  return { width: im.width, height: im.height };
}
async function layoutTesseract(img, { langs = ["eng", "kor"], sparse = false } = {}) {
  const { createWorker } = await import("tesseract.js");
  const worker = await within(createWorker(langs, 1, { langPath: TESSDATA, gzip: true, cacheMethod: "none", logger: () => {} }), 20000, "인식 엔진 준비 시간 초과");
  try {
    // sparse: 그림·도식처럼 글이 흩어진 그림(PSM 11). 문서는 PSM 3(자동)
    await worker.setParameters({ tessedit_pageseg_mode: sparse ? "11" : "3" });
    const { data } = await within(worker.recognize(Buffer.from(img), {}, { blocks: true, text: true }), 60000, "인식 시간 초과");
    const lines = [];
    let para = 0;
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) {
      para++;
      for (const l of p.lines || []) {
        const words = (l.words || []).filter(w => (w.text || "").trim()).map(w => ({ bbox: w.bbox, text: w.text, conf: Math.round(w.confidence || 0) }));
        if (!words.length) continue;
        lines.push({ bbox: l.bbox, text: (l.text || "").trim(), conf: Math.round(l.confidence || 0), para, words });
      }
    }
    const sz = await imageSize(img);
    return { engine: "tesseract", width: sz.width, height: sz.height, conf: Math.round(data.confidence || 0), lines };
  } finally {
    try { await worker.terminate(); } catch (e) { /* 무시 */ }
  }
}
// engine: auto(무료 인식 → 신뢰도 낮으면 월 5,000쪽 안에서 구글) | prefer_google(월 5,000쪽 안이면 구글) | tesseract | google
async function layout(img, { engine = "auto", langs = ["eng", "kor"], sparse = false, caller = "" } = {}) {
  const gv = require("./gvision");
  if (engine === "google") {
    if (!(await gv.hardOk())) throw new Error("구글 글자 인식을 쓸 수 없습니다(키 없음 또는 이번 달 상한 도달)");
    return gv.annotate(img, { langs, caller });
  }
  // prefer_google: 이번 달 5,000쪽(GV_AUTO_LIMIT) 안이면 처음부터 구글, 넘으면 무료 인식(도식·표 그림처럼 무료 인식이 약한 그림용)
  if (engine === "prefer_google" && await gv.autoOk()) {
    try { return await gv.annotate(img, { langs, caller }); } catch (e) { /* 무료 인식으로 */ }
  }
  const t = await layoutTesseract(img, { langs, sparse });
  // 한글이 많은 그림은 무료 인식이 신뢰도는 높게 내면서 글자마다 띄어 읽는다('신 경 퇴행' — 2026-12-04 실측) → 한도 안이면 구글
  const hs = hangulShare(t.lines.map(l => l.text).join(" "));
  if (engine === "auto" && (t.conf < LOW_CONF || (hs > 0.3 && spacedHangul(t.lines))) && await gv.autoOk()) {
    try { const g = await gv.annotate(img, { langs, caller }); g.fallback_from = { engine: "tesseract", conf: t.conf }; return g; }
    catch (e) { t.note = `구글 인식 실패로 무료 인식 결과: ${e.message.slice(0, 120)}`; }
  }
  return t;
}

module.exports = { ocrPdf, MAX_PAGES, layout, layoutTesseract, LOW_CONF };
