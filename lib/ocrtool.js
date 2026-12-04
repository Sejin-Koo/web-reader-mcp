// ocr_layout 도구(2026-12-04) — 그림 한 장의 글자를 위치(줄·낱말 상자)와 함께 돌려준다.
// 번역 레이아웃 MCP가 스캔 쪽·그림 속 글자를 제자리에 바꿔 넣을 때 부르고(서버 간 호출), 계정에서도 표·도식 그림의 글을 위치와 함께 볼 때 쓴다.
// 엔진: auto(무료 tesseract → 신뢰도 낮으면 이번 달 5,000쪽 안에서 구글) | tesseract | google(유료, lib/gvision.js)
const ocr = require("./ocr");
const usage = require("./usage");

const MAX_IMAGE = 7 * 1024 * 1024;

const TOOL = {
  name: "ocr_layout",
  description: "그림 한 장(PNG·JPEG — 스캔한 쪽, 표·도식 그림)의 글자를 인식해 줄·낱말마다 글과 위치 상자(픽셀), 신뢰도를 돌려준다. 구글 인식은 줄·낱말마다 글 방향 rot(0 가로·90 아래→위·180·270 위→아래)도 준다(돌린 표·세로 글). engine: prefer_google(기본 — 이번 달 구글 5,000쪽 안이면 구글, 넘으면 무료 인식), auto(무료 인식 후 신뢰도가 낮으면 구글), tesseract(무료만 — 한글 스캔 글자를 8%쯤 틀림), google(구글만, 월 상한에서 멈춤). sparse=true는 도식·차트처럼 글이 흩어진 그림(무료 인식의 배치 판정 방식). 글만 필요하면 fetch_page(주소)가 낫다 — 이 도구는 위치가 필요할 때 쓴다.",
  inputSchema: { type: "object", properties: {
    image_base64: { type: "string", description: "그림 바이트(PNG·JPEG)를 base64로. 약 5MB 이하" },
    engine: { type: "string", enum: ["auto", "prefer_google", "tesseract", "google"], description: "prefer_google: 이번 달 구글 5,000쪽(처음 1,000쪽 무료) 안이면 구글, 넘으면 무료 인식 — 도식·표 그림용" },
    langs: { type: "array", items: { type: "string", enum: ["kor", "eng", "jpn"] }, description: "그림의 언어(앞이 주 언어). 기본 [eng, kor]" },
    sparse: { type: "boolean", description: "글이 흩어진 그림(도식·차트)" },
    words: { type: "boolean", description: "낱말 상자까지(기본 true)" }
  }, required: ["image_base64"], additionalProperties: false }
};

async function call(a, caller, channel) {
  let ok = false;
  try {
    const buf = Buffer.from(String(a.image_base64 || ""), "base64");
    if (!buf.length) throw new Error("image_base64가 비어 있습니다");
    if (buf.length > MAX_IMAGE) throw new Error(`그림이 너무 큽니다(${Math.round(buf.length / 1048576)}MB) — 해상도를 낮춰 주세요`);
    const langs = Array.isArray(a.langs) && a.langs.length ? a.langs.filter(x => ["kor", "eng", "jpn"].includes(x)) : ["eng", "kor"];
    const engine = ["auto", "prefer_google", "tesseract", "google"].includes(a.engine) ? a.engine : "prefer_google"; // 기본 = fetch_page·번역 서버와 같게(2026-12-04 사용자 결정)
    const t0 = Date.now();
    const r = await ocr.layout(buf, { engine, langs, sparse: !!a.sparse, caller });
    if (a.words === false) r.lines.forEach(l => { delete l.words; });
    r.ms = Date.now() - t0;
    ok = true;
    const head = `글자 인식(${r.engine === "google" ? "구글" : "무료 tesseract"}${r.fallback_from ? `, 무료 인식 신뢰도 ${r.fallback_from.conf}이라 구글로 다시 읽음` : ""}) — 그림 ${r.width}×${r.height}, 줄 ${r.lines.length}개, 신뢰도 ${r.conf}${r.note ? ` · ${r.note}` : ""}`;
    return { content: [{ type: "text", text: `${head}\n${JSON.stringify(r)}` }], structuredContent: r };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: `글자 인식 오류: ${e.message}` }] };
  } finally {
    usage.recordPath(caller, channel, "tool.ocr_layout", ok);
  }
}

module.exports = { TOOL, call };
