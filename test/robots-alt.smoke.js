// 검색 결과 robots 표시 · 막힌 기사의 대체 기사(2026-12-01) 스모크테스트 — 가짜 Redis·가짜 네트워크. 실행: node test/robots-alt.smoke.js
process.env.TAVILY_API_KEY = "x"; process.env.NIMBLE_API_KEY = "x";
const usage = require("../lib/usage");
const kv = new Map();
usage.configured = () => true;
usage.pipeline = async cmds => cmds.map(([op, k, ...r]) => {
  if (op === "GET") return kv.get(k) ?? null;
  if (op === "SET") { kv.set(k, r[0]); return "OK"; }
  if (op === "INCR") { const n = (Number(kv.get(k)) || 0) + 1; kv.set(k, String(n)); return n; }
  if (op === "DECR") { const n = (Number(kv.get(k)) || 0) - 1; kv.set(k, String(n)); return n; }
  return 1;
});
require("dns").promises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
const TITLE = "에어테크엔지니어링 매각 본입찰에 3곳 참여 - 블락뉴스";
const body = "에어테크엔지니어링 매각 본입찰에 세 곳이 참여했다. 매각 측은 다음 달 우선협상대상자를 정할 계획이다. ".repeat(12);
let tavilyQueries = [], tavilyBodies = [];
let altResults = null;
global.fetch = async (u, o) => {
  u = String(u);
  const json = x => new Response(JSON.stringify(x), { status: 200, headers: { "content-type": "application/json" } });
  if (u.endsWith("/robots.txt")) {
    if (u.includes("blocked.example")) return new Response("User-agent: *\nDisallow: /\n", { status: 200, headers: { "content-type": "text/plain" } });
    if (u.includes("slow.example")) return new Promise(() => {}); // 응답 없음 → 표시 없음
    return new Response("User-agent: *\nDisallow: /admin/\n", { status: 200, headers: { "content-type": "text/plain" } });
  }
  if (u.includes("api.tavily.com/search")) {
    const b = JSON.parse(o.body); tavilyQueries.push(b.query); tavilyBodies.push(b);
    if (altResults) return json({ results: altResults });
    return json({ results: [
      { title: TITLE, url: "https://www.blocked.example/news/1", content: "에어테크엔지니어링 매각 본입찰", score: 0.9 },
      { title: "에어테크엔지니어링 매각 본입찰 3곳", url: "https://open.example/a/2", content: "에어테크엔지니어링 매각 본입찰에 3곳", score: 0.8 },
      { title: "에어테크 관련", url: "https://slow.example/a/3", content: "에어테크엔지니어링 매각", score: 0.7 }
    ] });
  }
  if (u.includes("nimbleway")) return new Response("{}", { status: 500 });
  if (u.startsWith("https://www.blocked.example/free/")) return new Response(`<html><head><title>무료 공개 기사</title><meta property="og:type" content="article"></head><body><article><h1>무료 공개 기사</h1><p>${body}</p></article></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  if (u.startsWith("https://www.blocked.example/stub/")) return new Response(`<script src="/js/jquery.js"></script>\n<script type="text/javascript">\n$(window).on("load", function(){ var isPC = true; if (isPC==false) { top.location.href='http://m.blocked.example/m/newsview.asp?newskey=1'; } else { top.location.href = "/free/redirected?click=F&key=1"; } });\n</script>`, { status: 200, headers: { "content-type": "text/html" } });
  if (u.startsWith("https://www.blocked.example/footer/")) return new Response(`<html><head><title>유료 브리프</title><meta property="og:type" content="article"></head><body><article><p>주)회사 주소 서울시 종로구 등록번호 서울아00000 문의 TEL 02-000-0000 copyright all rights reserved.</p></article></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  if (u.startsWith("https://www.blocked.example/paid/")) return new Response(`<html><head><title>유료 기사</title><meta property="og:type" content="article"></head><body><article><h1>유료 기사</h1><p>기업회생절차를 밟고 있는 회사는 지난 9일 매각 공고를 냈다. 이 콘텐츠는 자본시장 미디어 유료회원 전용 입니다. 로그인 해주세요</p></article></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  if (u.startsWith("https://open.example/")) return new Response(`<html><head><title>에어테크엔지니어링 매각 본입찰 3곳 - 열린신문</title><meta property="og:type" content="article"></head><body><article><h1>에어테크엔지니어링 매각 본입찰 3곳</h1><p>${body}</p></article></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
};
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
(async () => {
  // 1) 검색 결과 표시
  const t0 = Date.now();
  let r = await web.call("web_search", { query: "에어테크엔지니어링 매각 본입찰" }, "t1");
  const res = r.structuredContent.results;
  ok(res[0].readable === false && res[1].readable === undefined, "막힌 결과만 readable=false");
  ok(res[2].readable === undefined, "판정이 시간 안에 안 끝난 결과는 표시 없음");
  ok(Date.now() - t0 < 6000, `검색 지연은 시간 예산 안(${Date.now() - t0}ms)`);
  ok(/\[robots 차단\]/.test(r.content[0].text) && /title\(결과의 제목\)/.test(r.content[0].text), "본문에 [robots 차단] 표시와 title 안내");

  // 2) 막힌 주소 + title → 대체 기사
  tavilyQueries = [];
  r = await web.call("fetch_page", { url: "https://www.blocked.example/news/1", title: TITLE }, "t1", "agent");
  const t = r.content[0].text, sc = r.structuredContent || {};
  ok(!r.isError && /^\[대체 기사\]/.test(t) && t.includes("open.example/a/2") && t.includes("우선협상대상자"), "대체 기사 본문을 읽어 돌려줌");
  ok(tavilyQueries[0] === "에어테크엔지니어링 매각 본입찰에 3곳 참여", "검색어에서 매체명 꼬리를 뗌");
  ok(sc.alternative === true && sc.blocked_url === "https://www.blocked.example/news/1" && String(sc.text || "").includes("우선협상대상자"), "구조화 결과에 대체 표시·본문");
  ok(!/브라우저/.test(t) && /출처는 대신 읽은 기사/.test(t), "에이전트: 브라우저 언급 없음, 출처 안내");

  // 3) title 없이 — 검색에서 기억한 제목으로
  r = await web.call("fetch_page", { url: "https://www.blocked.example/news/1" }, "t1");
  ok(!r.isError && /^\[대체 기사\]/.test(r.content[0].text) && /브라우저 도구로 그 주소를 열 수/.test(r.content[0].text), "title 없어도 검색 결과 제목으로 대체 기사(계정: 브라우저 안내 한 줄)");

  // 4) 맞는 후보 없음 → 거부 + 사유
  altResults = [{ title: "전혀 다른 주제의 기사", url: "https://open.example/x/9", content: "날씨 소식", score: 0.5 }];
  r = await web.call("fetch_page", { url: "https://www.blocked.example/news/2", title: TITLE }, "t1", "agent");
  ok(r.isError && /읽을 수 있는 것이 없었습니다/.test(r.content[0].text) && /robots\.txt/.test(r.content[0].text), "후보 없으면 거부와 사유");

  // 4-1) 요약만 겹치는 소개 페이지보다 제목이 겹치는 기사를 고름, 검색은 뉴스 위주
  tavilyBodies = [];
  altResults = [
    { title: "블락파트너스 - 기업정보 | 투자, 매출", url: "https://open.example/company/1", content: "에어테크엔지니어링 매각 본입찰에 3곳 참여 소식", score: 0.9 },
    { title: "에어테크엔지니어링 매각 본입찰 3곳 몰려", url: "https://open.example/a/7", content: "본입찰", score: 0.6 }
  ];
  r = await web.call("fetch_page", { url: "https://www.blocked.example/news/4", title: TITLE }, "t1", "agent");
  ok(!r.isError && r.structuredContent.url === "https://open.example/a/7" && !/open\.example\/company\/1/.test(r.content[0].text), "제목이 겹치는 기사를 고르고 제목이 안 맞는 페이지는 후보에서 뺌");
  ok(tavilyBodies[0] && tavilyBodies[0].topic === "news", "대체 기사 검색은 topic=news");

  // 6) robots 예외 읽기 — 브라우저로 볼 수 있는 무료 본문은 원문을 읽음(보관 안 함)
  altResults = null;
  const pcBefore = [...kv.keys()].filter(k => k.startsWith("w:pc:")).length;
  r = await web.call("fetch_page", { url: "https://www.blocked.example/free/1", title: TITLE }, "t1", "agent");
  ok(!r.isError && /^\[robots 예외 읽기\]/.test(r.content[0].text) && r.structuredContent.robots_exception === true && r.structuredContent.text.includes("우선협상대상자"), "robots 차단 사이트의 무료 본문을 예외로 읽음");
  ok([...kv.keys()].filter(k => k.startsWith("w:pc:")).length === pcBefore, "예외로 읽은 본문은 보관하지 않음(대체 경로 보관 키 w:pc: 늘지 않음)");
  // 7) 유료·회원 전용 안내뿐이면 쓰지 않고 대체 기사로
  r = await web.call("fetch_page", { url: "https://www.blocked.example/paid/1", title: TITLE }, "t1", "agent");
  ok(!r.isError && /^\[대체 기사\][^\n]*유료·회원 전용/.test(r.content[0].text) && !/회원 전용 입니다/.test(r.content[0].text), "유료 기사는 버리고 대체 기사(사유 표시)");
  // 7-1) 자바스크립트로 넘기는 빈 페이지는 PC 주소를 따라가 읽음
  r = await web.call("fetch_page", { url: "https://www.blocked.example/stub/1" }, "t1", "agent");
  ok(!r.isError && /자바스크립트로 넘기는 주소를 따라 읽었습니다/.test(r.content[0].text) && r.structuredContent.url.includes("/free/redirected") && r.structuredContent.text.includes("우선협상대상자"), "JS 이동 페이지는 PC 주소를 따라 본문을 읽음");
  // 7-2) 바닥글만 남은 짧은 본문은 쓰지 않음
  r = await web.call("fetch_page", { url: "https://www.blocked.example/footer/1", title: TITLE }, "t1", "agent");
  ok(!r.isError && /^\[대체 기사\][^\n]*(거의 얻지 못했습니다|읽지 못했습니다)/.test(r.content[0].text), "본문이 400자 미만이면 쓰지 않고 대체 기사로");
  // 8) 끄기
  process.env.ROBOTS_EXCEPTION = "off";
  r = await web.call("fetch_page", { url: "https://www.blocked.example/free/2" }, "t1", "agent");
  ok(r.isError && /읽지 않습니다/.test(r.content[0].text), "ROBOTS_EXCEPTION=off면 예외 읽기 안 함");
  delete process.env.ROBOTS_EXCEPTION;

  // 5) title도 기억도 없으면 title 안내
  r = await web.call("fetch_page", { url: "https://www.blocked.example/news/3" }, "t1", "agent");
  ok(r.isError && /title에 이 기사의 제목을 넣어/.test(r.content[0].text), "제목이 없으면 title 안내");
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
