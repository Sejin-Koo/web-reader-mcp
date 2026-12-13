// 도구 결과에 붙은 그림(쪽 그림·문서 안 그림 등)의 장수와 추정 토큰을 센다(2026-12-13).
// 원본은 agent-relay-mcp/lib/imgcount.js — 이 파일은 사본(계정 경로 집계용, 고칠 때 함께 고칠 것). 저장 키는 둘이 같다:
//   wi:<YYYY-MM-DD>:callers(집합), wi:<YYYY-MM-DD>:<caller>(해시) — 필드 "<channel>|<agent>|<tool>"=장수, 같은 필드 + "#tok"=추정 토큰.
//   channel: agent(업무 에이전트 — 중계 서버가 relay_call 결과에서 셈) / account(계정 채팅 — 각 서버가 자기 결과에서 셈, 중계 서버 경유분은 세지 않음).
// 추정 토큰: 28×28 화소 조각 1개 = 1토큰. 긴 변 2576화소·장당 4,784토큰(고해상도 단계 상한)에 맞춰 줄여 셈 — 표준 단계 모델이면 장당 최대 1,568.
function dims(b64) {
  try {
    const b = Buffer.from(String(b64 || "").slice(0, 120000), "base64");
    if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
    if (b.length > 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
      const t = b.toString("latin1", 12, 16);
      if (t === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      if (t === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
      if (t === "VP8L") { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
    }
  } catch (e) { /* 크기를 모르면 아래에서 상한으로 셈 */ }
  return null;
}
function tokensOf(w, h) {
  if (!w || !h) return 1568;
  const s = Math.min(1, 2576 / Math.max(w, h));
  let W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
  let t = Math.ceil(W / 28) * Math.ceil(H / 28);
  if (t > 4784) { const f = Math.sqrt(4784 / t); W = Math.floor(W * f); H = Math.floor(H * f); t = Math.ceil(W / 28) * Math.ceil(H / 28); }
  return t;
}
// MCP 결과 content에서 그림 장수·추정 토큰
function stats(content) {
  let n = 0, tok = 0;
  for (const c of Array.isArray(content) ? content : []) {
    if (!c || c.type !== "image" || !c.data) continue;
    const d = dims(c.data);
    n += 1; tok += d ? tokensOf(d[0], d[1]) : 1568;
  }
  return { n, tok };
}
function clean(x, len) { return String(x || "").replace(/[^A-Za-z0-9._@-]/g, "").slice(0, len || 64); }
// pipeline: (cmds, timeoutMs) => Promise, day: 'YYYY-MM-DD'(한국시간)
async function record(pipeline, day, caller, channel, agent, tool, content, retainSec) {
  const { n, tok } = stats(content);
  if (!n) return { n, tok };
  const c = clean(caller) || "(none)", ch = channel === "agent" ? "agent" : "account";
  const f = `${ch}|${clean(agent, 40)}|${clean(tool, 80)}`, h = `wi:${day}:${c}`, s = `wi:${day}:callers`, ttl = String(retainSec || 90 * 86400);
  try {
    await pipeline([["SADD", s, c], ["HINCRBY", h, f, String(n)], ["HINCRBY", h, `${f}#tok`, String(tok)], ["EXPIRE", s, ttl], ["EXPIRE", h, ttl]], 1500);
  } catch (e) { console.log(`[img] 기록 실패: ${e.message}`); }
  return { n, tok };
}
module.exports = { dims, tokensOf, stats, record };
