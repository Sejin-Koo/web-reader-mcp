// LlamaParse(LlamaIndex 문서 읽기) 크레딧 잔액 조회 — 운영 현황 대시보드 '유료 웹 서비스' 카드용(2026-12-05)
// 키: Vercel 환경변수 LLAMA_CLOUD_API_KEY. 회사 계정의 무료 크레딧 묶음(매월 지급, 이월 없음)별 시작·잔액을 그대로 돌려준다.
const BASE = "https://api.cloud.llamaindex.ai";
let orgCache = null;
async function getJson(path) {
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${process.env.LLAMA_CLOUD_API_KEY}`, Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`LlamaParse ${path.split("/").slice(0, 4).join("/")} HTTP ${r.status}`);
  return r.json();
}
async function report() {
  if (!process.env.LLAMA_CLOUD_API_KEY) return { configured: false };
  if (!orgCache) { const orgs = await getJson("/api/v1/organizations"); if (!orgs.length) throw new Error("LlamaParse 조직 없음"); orgCache = orgs[0].id; }
  const d = await getJson(`/api/v1/organizations/${orgCache}/usage`);
  const plan = d.plan || {}, u = d.usage || {}, lim = plan.limits || {}, per = plan.current_billing_period || {};
  const grants = (u.active_free_credits_usage || []).map(g => ({ name: g.grant_name, start: g.starting_balance || 0, remaining: g.remaining_balance || 0, expires: g.expires_at }));
  const free = grants.reduce((a, g) => a + g.start, 0), remaining = grants.reduce((a, g) => a + g.remaining, 0);
  return { configured: true, plan: plan.name || null, pay_as_you_go: lim.allow_pay_as_you_go === true, free_credits: free, remaining, used: Math.max(0, free - remaining), grants,
    period_start: (per.start_date || "").slice(0, 10), period_end: (per.end_date || "").slice(0, 10), invoice_usd: u.current_invoice_total_usd_cents == null ? null : u.current_invoice_total_usd_cents / 100,
    usd_per_1k_credits: plan.credit_pack_rate_usd_cents_per_1k == null ? null : plan.credit_pack_rate_usd_cents_per_1k / 100 };
}

// ── 표 다시 읽기(2026-12-05) — fetch_page가 PDF 표 칸을 확실히 복원하지 못한 쪽([표 확인 필요])만 LlamaParse로 다시 읽는다.
// 무료 크레딧 안에서만: 계정 잔액이 LP_RESERVE(기본 1,000) 아래로 내려가면 부르지 않는다(지금 방식 그대로 [표 확인 필요]).
const crypto = require("crypto");
const usage = require("./usage");
const COST = { cost_effective: 3, agentic: 10 };
const RESERVE = () => Number(process.env.LP_RESERVE || 1000);
const MAX_PAGES = () => Number(process.env.LP_MAX_PAGES || 12);
const WAIT_MS = () => Number(process.env.LP_WAIT_MS || 60000);
let repCache = null;
async function balance() {
  if (repCache && Date.now() - repCache.at < 300000) return repCache.v;
  let v; try { v = await report(); } catch (e) { v = { configured: !!process.env.LLAMA_CLOUD_API_KEY, error: e.message }; }
  repCache = { at: Date.now(), v }; return v;
}
function enabled() { return !!process.env.LLAMA_CLOUD_API_KEY && process.env.LP_TABLES !== "off"; }
function clean(md) {
  return String(md || "").split("\n").filter(l => !/^\s*(photo|image|logo|icon|illustration)\s*:/i.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
// buf: PDF 바이트, pages: 다시 읽을 쪽 번호(1부터), tier: cost_effective | agentic → { pages: {쪽: 마크다운}, tier, cached } 또는 { skip: 사유 }
async function reparse(buf, pages, tier) {
  if (!enabled()) return { skip: "LlamaParse 미설정" };
  const all = [...new Set(pages)].sort((a, b) => a - b), want = all.slice(0, MAX_PAGES());
  if (!want.length) return { skip: "대상 쪽 없음" };
  const key = `lp:${crypto.createHash("sha1").update(buf).digest("hex")}:${tier}:${want.join(",")}`;
  try { const [v] = await usage.pipeline([["GET", key]], 3000); if (v) return Object.assign(JSON.parse(v), { cached: true, left: all.length - want.length }); } catch (e) { /* 보관소 없음 — 그대로 진행 */ }
  const bal = await balance();
  if (!bal || bal.error) return { skip: `LlamaParse 잔액 조회 실패(${bal && bal.error ? bal.error : "응답 없음"})` };
  const need = want.length * (COST[tier] || 10);
  if (bal.remaining - need < RESERVE()) return { skip: `이번 달 LlamaParse 무료 크레딧이 거의 소진됨(남은 ${bal.remaining})` };
  const t0 = Date.now();
  const fd = new FormData();
  fd.append("configuration", JSON.stringify({ tier, version: "latest", page_ranges: { target_pages: want.join(",") }, output_options: { markdown: { tables: { output_tables_as_markdown: true } } } }));
  fd.append("file", new Blob([buf], { type: "application/pdf" }), "document.pdf");
  const H = { Authorization: `Bearer ${process.env.LLAMA_CLOUD_API_KEY}`, Accept: "application/json" };
  const r = await fetch(BASE + "/api/v2/parse/upload", { method: "POST", headers: H, body: fd, signal: AbortSignal.timeout(30000) });
  if (!r.ok) return { skip: `LlamaParse 접수 실패(HTTP ${r.status})` };
  const job = await r.json(), id = job.id || (job.job && job.job.id);
  if (!id) return { skip: "LlamaParse 접수 응답에 작업 번호 없음" };
  let st = "";
  while (Date.now() - t0 < WAIT_MS()) {
    await new Promise(res => setTimeout(res, 2500));
    const g = await fetch(`${BASE}/api/v2/parse/${id}`, { headers: H, signal: AbortSignal.timeout(15000) });
    if (!g.ok) continue;
    const j = await g.json(); st = String(j.status || (j.job && j.job.status) || "").toUpperCase();
    if (["COMPLETED", "SUCCESS", "FAILED", "ERROR", "CANCELLED"].includes(st)) break;
  }
  if (!["COMPLETED", "SUCCESS"].includes(st)) return { skip: `LlamaParse가 시간 안에 끝나지 않음(${st || "대기"})` };
  const g = await fetch(`${BASE}/api/v2/parse/${id}?expand=markdown`, { headers: H, signal: AbortSignal.timeout(20000) });
  if (!g.ok) return { skip: `LlamaParse 결과 받기 실패(HTTP ${g.status})` };
  const out = {};
  (((await g.json()).markdown || {}).pages || []).forEach(p => { const md = clean(p.markdown); if (md) out[p.page_number] = md; });
  if (!Object.keys(out).length) return { skip: "LlamaParse 결과가 비어 있음" };
  if (repCache && repCache.v && typeof repCache.v.remaining === "number") repCache.v.remaining -= need; // 다음 잔액 조회 전까지 어림
  const res = { pages: out, tier, ms: Date.now() - t0 };
  try { await usage.pipeline([["SET", key, JSON.stringify(res), "EX", 86400]], 3000); } catch (e) { /* 무시 */ }
  console.log(`[llamaparse] ${tier} ${want.length}쪽 ${res.ms}ms`);
  return Object.assign(res, { left: all.length - want.length });
}
module.exports = { report, reparse, enabled };
