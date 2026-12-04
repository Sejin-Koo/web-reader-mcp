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
module.exports = { report };
