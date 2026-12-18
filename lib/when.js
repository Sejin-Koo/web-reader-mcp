// 문서 안 날짜를 한국시간으로 — 2026-12-19(답변 비교 시험 41).
// Word·엑셀·PPT 속성과 변경 추적·메모 날짜는 UTC(끝에 Z)로 적히는 일이 많은데, 시각을 잘라 그대로 보여 주어
// 'UTC 10:30'이 '10:30'으로 읽혔다(한국시간 19:30). 시간대가 적힌 값은 한국시간으로 바꿔 '(한국시간)'을 붙이고,
// 시간대가 없는 값은 바꾸지 않고 '(시간대 표시 없음)'을 붙인다.
const pad = n => String(n).padStart(2, "0");
function parse(v) {
  if (v instanceof Date) return isNaN(v) ? null : { d: v, zoned: true };
  const s = String(v || "").trim();
  let m = /^D?:?(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}'?\d{2}'?)?/.exec(s); // PDF 날짜
  if (m && /^D?:?\d{8}/.test(s)) {
    const tz = m[7] ? (m[7] === "Z" ? "Z" : m[7].replace(/'/g, "").replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")) : "";
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4] || "00"}:${m[5] || "00"}:${m[6] || "00"}${tz}`;
    return { d: tz ? new Date(iso) : null, raw: iso, zoned: !!tz, time: !!m[4] };
  }
  m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m) return null;
  if (m[3] && m[2]) return { d: new Date(`${m[1]}T${m[2]}:00${m[3].length === 5 ? m[3].slice(0, 3) + ":" + m[3].slice(3) : m[3]}`), zoned: true, time: true };
  return { raw: m[1] + (m[2] ? " " + m[2] : ""), zoned: false, time: !!m[2] };
}
function kst(d) { const k = new Date(d.getTime() + 9 * 3600e3); return { day: `${k.getUTCFullYear()}-${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())}`, hm: `${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}` }; }
// 날짜와 시각: '2026-12-10 19:30(한국시간)'
function when(v) {
  const p = parse(v); if (!p) return String(v || "").trim();
  if (p.zoned && p.d && !isNaN(p.d)) { const k = kst(p.d); return `${k.day} ${k.hm}(한국시간)`; }
  return p.time ? `${p.raw.replace("T", " ").slice(0, 16)}(시간대 표시 없음)` : p.raw.slice(0, 10);
}
// 날짜만(한국시간 날짜): 변경 추적·메모 옆 날짜
function whenDay(v) {
  const p = parse(v); if (!p) return String(v || "").slice(0, 10);
  if (p.zoned && p.d && !isNaN(p.d)) return kst(p.d).day;
  return p.raw.slice(0, 10);
}
module.exports = { when, whenDay };
