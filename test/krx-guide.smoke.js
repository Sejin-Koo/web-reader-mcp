// 거래소 해설 쪽 — 메뉴 빼고 본문만, 탭 이어 붙이기, 사이트맵 목차, 첨부 PDF를 본문으로 이어 읽지 않기. 실행: node test/krx-guide.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
const usage = require("../lib/usage"); const kv = new Map();
usage.configured = () => true; usage.recordPath = async () => {};
usage.pipeline = async cmds => cmds.map(([op, k, ...r]) => {
  if (op === "GET") return kv.get(k) ?? null;
  if (op === "SET") { kv.set(k, r[0]); return "OK"; }
  if (op === "INCR" || op === "DECR") { const n = (Number(kv.get(k)) || 0) + (op === "INCR" ? 1 : -1); kv.set(k, String(n)); return n; }
  return 1;
});
const B = "https://regulation.krx.co.kr/contents/", menu = "<nav>" + "<a href='/x'>메뉴 항목</a>".repeat(900) + "</nav>";
const wrap = (t, b) => `<!DOCTYPE html><html><head><title>${t}</title></head><body>${menu}<article class="body-content">${b}</article><footer>바닥글</footer></body></html>`;
const li = (h, t, sub) => `<li><a href="${h}">${t}</a>${sub ? `<ul>${sub}</ul>` : ""}</li>`;
const leaf = Array.from({ length: 12 }, (_, i) => li(`/contents/RGL/03/030103${String(i).padStart(2, "0")}/RGL030103${String(i).padStart(2, "0")}.jsp`, `- 제목${i}`)).join("") + li("/contents/RGL/03/03010410/RGL03010410T1.jsp", "- 시장조성자제도") + li("/contents/ETC/a.jsp", "- 예외 주소");
const SITE = {
  "COM/Sitemap.jsp": wrap("Sitemap", `<div class="sitemap-wrap"><div class="ms-list"><ul>${li("#", "매매거래제도", li("#", "유가증권시장", li("#", "<span>접힘</span>매매계약체결의 특례", leaf)))}</ul></div></div>`),
  "RGL/03/03010301/RGL03010301.jsp": wrap("Regulation | 매매거래제도 | 유가증권시장 | 시간외종가", `<p>짧은 본문 5천만원 이상</p><table><tr><th>구분</th><td>15:40~20:00</td></tr></table><a href="/contents/RGL/03/03010301/안내서.pdf">안내서 다운로드</a>`),
  "RGL/03/03010100/RGL03010100.jsp": wrap("Regulation | 일반", `<div class="design-tabs"><ul>${li("/contents/RGL/03/03010100/RGL03010100T1.jsp", "휴장일")}${li("/contents/RGL/03/03010100/RGL03010100T2.jsp", "호가")}${li("/contents/RGL/03/03010100/RGL03010100T3.jsp", "기세")}</ul></div>`),
  "RGL/03/03010100/RGL03010100T1.jsp": "<html><head><title>Regulation | </title></head><body><p>휴장일은 토요일</p></body></html>",
  "RGL/03/03010100/RGL03010100T2.jsp": "<html><head><title>Regulation | </title></head><body><p>호가가격단위</p></body></html>"
};
const paid = []; let pdf = 0, open = false, failN = 0;
global.fetch = async (u, o) => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("User-Agent : *\nAllow : /", { headers: { "content-type": "text/plain" } });
  if (/\.pdf/.test(u)) { pdf++; return new Response("x", { status: 404 }); }
  const page = x => SITE[decodeURI(x).replace(B, "")];
  if (u.includes("nimbleway")) { const b = JSON.parse(o.body); paid.push(b); const h = failN > 0 ? (failN--, null) : page(b.url); return h ? new Response(JSON.stringify({ status: "success", data: { html: h, markdown: (b.formats || []).includes("markdown") ? "* 메뉴 항목\n".repeat(3000) + "사이트맵 본문" : "" } })) : new Response("{}", { status: 500 }); }
  if (u.startsWith(B)) return open ? new Response(page(u), { headers: { "content-type": "text/html; charset=utf-8" } }) : new Response("no", { status: 403 });
  return new Response("{}", { status: 500 });
};
require("dns").promises.lookup = async () => [{ address: "210.118.0.1" }];
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const get = async p => (await web.call("fetch_page", { url: B + p }, "koo")).content[0].text;
(async () => {
  let t = await get("COM/Sitemap.jsp");
  ok(/번호 03010300 → https:\/\/regulation\.krx\.co\.kr\/contents\/RGL\/03\/03010300\/RGL03010300\.jsp/.test(t) && /전체 14쪽/.test(t) && /매매거래제도 > 유가증권시장 > 매매계약체결의 특례: 제목0 03010300 · /.test(t) && !/접힘|메뉴 항목/.test(t), "사이트맵 — 메뉴 없이 묶음별 목차");
  ok(/시장조성자제도 03010410T1/.test(t) && /예외 주소 \/contents\/ETC\/a\.jsp/.test(t), "사이트맵 — 탭 번호는 번호로, 규칙 밖 주소는 그대로");
  t = await get("RGL/03/03010301/RGL03010301.jsp");
  ok(/5천만원/.test(t) && /15:40~20:00/.test(t) && !/메뉴 항목|바닥글/.test(t), "해설 쪽 — 짧아도 본문만");
  ok(/이 쪽의 첨부: 안내서 다운로드 https:/.test(t) && pdf === 0, "첨부 PDF는 주소만 알리고 이어 읽지 않음");
  t = await get("RGL/03/03010100/RGL03010100.jsp");
  ok(/## \[탭\] 휴장일\n휴장일은 토요일/.test(t) && /호가가격단위/.test(t), "탭 내용을 이어 붙임");
  ok(/기세\n\(읽지 못함/.test(t) && /1개는 읽지 못했으니/.test(t), "못 읽은 탭은 '내용 없음'이 아니라 못 읽음으로");
  ok(paid.length > 0 && paid.every(b => b.driver === "vx6"), "정적 드라이버로만 부름");
  kv.clear(); failN = 1; t = await get("COM/Sitemap.jsp");
  ok(/전체 14쪽/.test(t) && !/메뉴 항목/.test(t), "한 번 실패하면 다시 시도");
  kv.clear(); failN = 2; ok(/전용 읽기에 실패해/.test(await get("COM/Sitemap.jsp")), "전용 읽기 실패를 밝힘"); t = await get("COM/Sitemap.jsp");
  ok(/전체 14쪽/.test(t) && !/메뉴 항목/.test(t), "두 번 실패해 남은 일반 글 보관본을 다음 호출에 쓰지 않음");
  const m = paid.length; t = await get("COM/Sitemap.jsp");
  ok(/전체 14쪽/.test(t) && paid.length === m, "전용 읽기 보관본은 다시 씀");
  const n = paid.length; open = true; kv.clear();
  t = await get("RGL/03/03010301/RGL03010301.jsp");
  ok(/5천만원/.test(t) && !/메뉴 항목/.test(t) && paid.length === n, "직접 접속이 풀리면 무료로 읽음");
  console.log(`\n${pass} 통과, ${fail} 실패`); process.exit(fail ? 1 : 0);
})();
