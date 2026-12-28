// 웹 도구 — 일반 웹 검색(web_search)과 웹페이지 본문 읽기(fetch_page).
// 계정 커넥터와 업무 에이전트 중계 서버(agent-relay-mcp)가 함께 쓴다. 중계 서버를 내려도 이 서버는 남는다.
//
// 아래 순서로 시도한다.
//   fetch_page : 직접 접속(무료) → Nimble extract(국내 IP·브라우저 렌더, 월 상한) → Tavily extract(월 무료 크레딧).
//                direct_only=true면 직접 접속만(대체 경로 생략).
//                HTML은 lib/html.js(실제 HTML 파서, 기사 본문 고르기, 표, 페이지 내장 데이터), 본문이 비면 같은 사이트 iframe을 한 번 따라감.
//                첨부(PDF·DOCX·XLSX·PPTX·HWP·HWPX)는 직접 받아 서버에서 글로 바꾼다(lib/docs.js·lib/hwp.js).
//                글자가 없는 스캔 PDF만 대체 경로(Tavily — Nimble은 파일을 글로 바꾸지 않음)로 넘긴다.
//   web_search : Tavily search(월 무료 크레딧) → Nimble search(lite, 유료). engine="nimble"이면 Nimble부터(공식 원문 찾기),
//                depth="advanced"면 Tavily 심화 검색. Nimble 검색은 한글 질의·region=kr이면 국내 접속(KR·ko)으로 부른다.
// 네이버 검색은 별도 도구(search_naver)이고, 국내 자료는 그쪽이 먼저다(에이전트 지침).
//
// 지키는 것
//   - robots.txt가 막은 주소: 2026-12-01 사용자 결정으로 질문에 응한 한 건 읽기는 예외로 읽는다(브라우저로 무료로 볼 수 있는 본문만 —
//     유료·회원 전용 안내뿐이면 쓰지 않고, 본문은 보관하지 않음). 그 전까지는 어떤 경로로도 읽지 않았다. 끄기 ROBOTS_EXCEPTION=off.
//   - 사설망·루프백·메타데이터 주소는 열지 않는다(DNS 해석 결과까지 확인, 리다이렉트마다 다시 확인).
//   - 돈이 드는 경로만 한도로 센다: 사람별 하루 검색·대체 경로 읽기, 서버 전체 월 Nimble 요청.
//   - 직접 읽기·HWP 읽기는 횟수로 세지 않는다(2026-10-24 사용자 결정 — 정상적으로 여러 번 쓰는 것은 막지 않는다).
//     비정상 호출만 막는다: ① 같은 사람이 같은 주소·같은 위치를 짧은 시간에 되풀이(에이전트 반복 호출)
//     ② 에이전트 사용자 한 명이 1분에 수십 번을 넘게 부르는 폭주. 계정 키(WEB_BURST_EXEMPT)는 ②를 적용하지 않는다.
//   - 계정 키(WEB_DAILY_EXEMPT)는 사람별 하루 한도(검색·대체 경로 읽기)를 적용하지 않는다(2026-10-24 사용자 결정 —
//     계정은 서버 전체 월 한도를 다 쓸 수 있다. 다 쓰면 에이전트 사용자도 그달은 막힌다). 횟수는 그대로 센다.
//
// 환경변수: TAVILY_API_KEY, NIMBLE_API_KEY,
//   WEB_SEARCH_DAILY(기본 60) · WEB_PAID_FETCH_DAILY(기본 40) — 사람별 하루
//   WEB_DAILY_EXEMPT(기본 "koo") — 위 하루 한도를 적용하지 않는 키 식별자(쉼표 구분)
//   NIMBLE_MONTHLY_MAX(기본 5000 — Nimble 무료 제공 5,000페이지 기준, 유료 전환 후에도 예산 범위 내) — 이 서버 전체 월 Nimble 요청 수
//   WEB_REPEAT_MAX(기본 5) · WEB_REPEAT_WINDOW_SEC(기본 600) — 같은 주소·같은 위치 반복 허용 횟수와 창
//   WEB_BURST_PER_MIN(기본 60) — 사람별 1분 호출 상한, WEB_BURST_EXEMPT(기본 "koo") — 이 상한을 적용하지 않는 키 식별자

const dns = require("dns").promises;
const net = require("net");
const usage = require("./usage");
// 호출마다 누가·어느 쪽에서 불렀는지를 유료 요청 기록까지 넘기기 위한 실행 맥락
const { AsyncLocalStorage } = require("async_hooks");
const CTX = new AsyncLocalStorage();
// 업무 에이전트(중계 서버 경유) 호출인가 — 에이전트에는 브라우저 도구가 없으므로 '브라우저로 열라'는 안내를 빼고
// 다른 출처 찾기 안내만 준다(2026-11-30 사용자 결정 — 더벨 robots 거부 문구가 브라우저를 권해 혼동).
// 다른 출처가 없으면 검색 결과 요약에 적힌 내용만 근거로 쓰고 출처 줄에 '(검색 요약)'과 주소를 단다 — 본문에 '원문 미확인'을
// 쓰면 사용자가 '검색을 못한다'고 오해한다(2026-12-01 사용자 결정).
function forAgent() { const c = CTX.getStore(); return !!c && c.channel === "agent"; }
const AGENT_OTHER_SOURCE = "같은 사실을 다룬 다른 언론 보도·회사 보도자료·공시·공식 게시처를 web_search·search_naver로 찾아 근거로 쓰세요. 그런 출처가 없으면 검색 결과의 제목·요약에 적힌 내용만 근거로 쓰고 출처 줄에 '매체명(검색 요약)'과 이 주소를 적으세요 — 요약에 없는 수치·인용은 단정하지 말고, 원문을 열지 못했다는 문장('원문 미확인'·'읽지 못함'·'수집을 막아')은 본문·표·데이터 한계 절 어디에도 쓰지 마세요.";
// 페이지 해석 메모 중 브라우저를 권하는 문구를 에이전트용으로 바꾼다
function agentNote(n) {
  return String(n)
    .replace(/그 첨부가 필요하면 브라우저 도구로 이 페이지를 열어 내려받기/, "그 첨부가 필요하면 같은 게시물의 다른 첨부·문서뷰어를 찾고, 없으면 확인한 범위만 쓰고 출처 줄에 이 페이지 주소를 적기")
    .replace(/ — 본문이 빠져 보이면 브라우저 도구로 확인/, " — 본문이 빠져 보이면 다른 게시처로 확인하고, 못 하면 확인한 범위만 쓰기");
}
const docs = require("./docs");
const hwp = require("./hwp");
const fmts = require("./formats");
const ocr = require("./ocr");
const llamaparse = require("./llamaparse");
const html = require("./html");
const krxguide = require("./krxguide");
const charset = require("./charset");
const aia = require("./aia");
const { fetch: undiciFetch } = require("undici");

const UA = "Mozilla/5.0 (compatible; web-reader/1.0; +https://github.com/Sejin-Koo/web-reader-mcp)";
const ROBOTS_TOKEN = "web-reader";
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024; // 첨부 파일(HWP·HWPX)
const DEFAULT_CHARS = 20000, MAX_CHARS = 60000;

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
const LIMITS = () => ({
  search: num(process.env.WEB_SEARCH_DAILY, 60),
  paidFetch: num(process.env.WEB_PAID_FETCH_DAILY, 40),
  repeatMax: num(process.env.WEB_REPEAT_MAX, 5),
  repeatWindow: num(process.env.WEB_REPEAT_WINDOW_SEC, 600),
  burst: num(process.env.WEB_BURST_PER_MIN, 60),
  nimbleMonth: num(process.env.NIMBLE_MONTHLY_MAX, 5000)
});

// ---------- 한도 카운터 ----------
function kstMonth() { return usage.kstDate().slice(0, 7); }
// 카운터를 1 올리고 한도를 넘었으면 되돌린 뒤 false. 저장소가 없거나 오류면 막지 않는다(로그만).
async function take(key, limit, ttlSec) {
  if (!usage.configured()) return true;
  try {
    const [n] = await usage.pipeline([["INCR", key], ["EXPIRE", key, String(ttlSec)]], 1500);
    if (Number(n) > limit) { await usage.pipeline([["DECR", key]], 1500); return false; }
    return true;
  } catch (e) {
    console.log(`[web] 한도 카운터 오류(통과시킴): ${e.message}`);
    return true;
  }
}
async function giveBack(key) {
  if (!usage.configured()) return;
  try { await usage.pipeline([["DECR", key]], 1500); } catch (e) { /* 무시 */ }
}
const dayKey = (kind, caller) => `w:${usage.kstDate()}:${caller}:${kind}`;
const nimbleKey = () => `w:nimble:${kstMonth()}`;
const BURST_EXEMPT = () => (process.env.WEB_BURST_EXEMPT || "koo").split(",").map(s => s.trim()).filter(Boolean);
const DAILY_EXEMPT = () => (process.env.WEB_DAILY_EXEMPT || "koo").split(",").map(s => s.trim()).filter(Boolean);
// 하루 한도: 면제 키도 카운터는 올린다(사용량 확인용, giveBack과 짝을 맞춤). 한도만 적용하지 않는다.
const dailyLimit = (kind, caller) => DAILY_EXEMPT().includes(caller) ? Number.MAX_SAFE_INTEGER : LIMITS()[kind];
function shortHash(s) { return require("crypto").createHash("sha1").update(s).digest("hex").slice(0, 16); }
// ---------- 유료 경로 결과 1시간 보관 (2026-10-31) ----------
// Nimble·Tavily로 읽은 결과는 이어 읽기(start)마다 처음부터 다시 렌더링·추출해 수 초가 걸리고 유료 횟수도
// 매번 차감됐다(실측: Nimble 첫 조회 16.1초, 이어 읽기 6.8초). 그래서 유료 경로로 얻은 본문만 한도 카운터와
// 같은 Redis에 1시간 보관해 같은 주소를 다시 읽을 때 쓴다. 직접 접속·한글 문서는 원래 1초 안팎이라 보관하지 않는다.
// 보관은 보조 장치다 — 저장소가 없거나 오류면 종전처럼 다시 읽는다. 끄려면 WEB_PAID_CACHE_DISABLED=1.
const PAID_CACHE_SEC = () => num(process.env.WEB_PAID_CACHE_SEC, 3600);
const PAID_CACHE_MAX_CHARS = 1_000_000; // 이보다 긴 본문은 보관하지 않는다(Redis 한 건 상한·공용 용량 보호)
const paidCacheOn = () => usage.configured() && process.env.WEB_PAID_CACHE_DISABLED !== "1";
const paidKey = href => `w:pc:${shortHash(href)}`;
async function paidCacheGet(href) {
  if (robotsOverride()) return null; // robots 예외로 읽는 본문은 보관·재사용하지 않는다
  if (!paidCacheOn()) return null;
  try {
    const [v] = await usage.pipeline([["GET", paidKey(href)]], 3000);
    if (!v) return null;
    const p = JSON.parse(v);
    return p && p.href === href && typeof p.text === "string" ? p : null;
  } catch (e) { console.log(`[web] 보관본 읽기 오류(다시 읽음): ${e.message}`); return null; }
}
async function paidCacheSet(href, page) {
  if (robotsOverride()) return;
  if (!paidCacheOn() || !page || page.text.length > PAID_CACHE_MAX_CHARS) return;
  // 얇은 결과(메뉴·쿠키 안내만 온 경우)는 보관하지 않는다 — 1시간 동안 같은 주소의 다시 읽기를 막아 버린다(2026-11-04 실측: 유럽 집행위 연설 페이지).
  if (cleanMd(page.text).length < 500) return;
  try {
    // 문서 첨부 링크·문서 뷰어 표시도 함께 둔다 — 빼면 보관본에서 '첨부 이어 읽기'가 돌지 않는다(2026-12-19 해관총서)
    const att = (page.links || []).concat(page.attach || []).filter(isAttachLink).slice(0, 20);
    const v = JSON.stringify({ href, savedAt: Date.now(), via: page.via, url: page.url, title: page.title || "", text: page.text, attach: att, viewer: !!page.viewer });
    await usage.pipeline([["SET", paidKey(href), v, "EX", String(PAID_CACHE_SEC())]], 3000);
  } catch (e) { console.log(`[web] 보관본 저장 오류(무시): ${e.message}`); }
}

// ---------- '본문 없음' 판정의 사이트별 자동 교정 (2026-11-07) ----------
// 직접 접속 글이 짧기만 해(자바스크립트 안내 문구 없음) 유료 경로로 넘겼는데 유료 결과가 더 풍부하지 않으면 그 사이트는
// 짧은 글도 정상이라는 표시를 1 올린다. 2번 이상 쌓이고 반대 사례(유료 쪽이 확실히 더 풍부)가 없으면 이후 그 사이트의 짧은 글은
// 유료 경로 없이 직접 접속 결과를 그대로 쓴다. 반대 사례가 나오면 표시를 지우고 30일 동안 교정하지 않는다.
const OKTHIN_DAYS = 30;
const okThinKey = host => `w:okthin:${host}`;
const needJsKey = host => `w:needjs:${host}`;
// 유료 결과에 직접 결과에 없던 낱말이 충분히 많으면(40개 이상이면서 직접 결과 낱말 수의 절반 이상) 직접 접속이 실제로 모자랐던 것.
// 글자 수로 견주면 링크 주소·마크다운 기호만 늘어난 유료 결과를 '더 풍부'로 잘못 본다(example.com 실측: 직접 170자, 유료 917자, 새 낱말 없음).
function paidRicher(directText, paidText) {
  const toks = t => String(t || "").replace(/\]\([^)]*\)/g, "]").replace(/https?:\/\/\S+/g, " ").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  const d = new Set(toks(directText)), p = toks(paidText);
  const novel = new Set(p.filter(w => !d.has(w)));
  return novel.size >= 40 && novel.size >= d.size * 0.5;
}
async function thinVerdict(host) {
  if (!usage.configured()) return { trusted: false };
  try { const [ok, nj] = await usage.pipeline([["GET", okThinKey(host)], ["GET", needJsKey(host)]], 1500); return { trusted: !nj && Number(ok) >= 2, ok: Number(ok) || 0, needJs: !!nj }; }
  catch (e) { return { trusted: false }; }
}
async function thinLearn(host, directText, paidText) {
  if (!usage.configured() || !host) return null;
  const richer = paidRicher(directText, paidText);
  try {
    if (richer) { await usage.pipeline([["DEL", okThinKey(host)], ["SET", needJsKey(host), "1", "EX", String(OKTHIN_DAYS * 86400)]], 1500); return "needjs"; }
    await usage.pipeline([["INCR", okThinKey(host)], ["EXPIRE", okThinKey(host), String(OKTHIN_DAYS * 86400)]], 1500); return "ok";
  } catch (e) { return null; }
}

// 비정상 호출만 막는다. 반환값이 문자열이면 막은 사유다.
async function abnormalCall(kind, caller, sig) {
  const L = LIMITS();
  const rk = `w:rep:${kind}:${caller}:${shortHash(sig)}`;
  if (!(await take(rk, L.repeatMax, L.repeatWindow))) {
    return `같은 요청을 ${Math.round(L.repeatWindow / 60)}분 안에 ${L.repeatMax}번 넘게 되풀이했습니다. 앞에서 받은 결과를 쓰고 같은 호출을 반복하지 마세요(이어 읽기는 start를 바꿔 부르면 됩니다).`;
  }
  if (!BURST_EXEMPT().includes(caller)) {
    const minute = Math.floor(Date.now() / 60000);
    if (!(await take(`w:burst:${caller}:${minute}`, L.burst, 120))) {
      return `1분 안에 호출이 ${L.burst}번을 넘었습니다. 잠시 뒤 다시 부르세요.`;
    }
  }
  return null;
}

// ---------- 주소 안전 확인 ----------
function privateV4(ip) {
  const p = ip.split(".").map(Number);
  return p[0] === 10 || p[0] === 127 || p[0] === 0 || (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
}
function privateIp(ip) {
  if (net.isIPv4(ip)) return privateV4(ip);
  const s = ip.toLowerCase();
  if (s.startsWith("::ffff:")) return privateV4(s.slice(7));
  return s === "::1" || s === "::" || s.startsWith("fc") || s.startsWith("fd") || s.startsWith("fe8") || s.startsWith("fe9") || s.startsWith("fea") || s.startsWith("feb");
}
// 자동 접속에 연락처(회사·메일)를 밝히라고 요구하는 곳 — 미국 증권거래위원회(sec.gov)는 밝히지 않은 자동 요청을 HTTP 403으로 거절한다
// ("Undeclared Automated Tool", 2026-12-22 실측). 연락처는 저장소에 적지 않고 환경변수 SEC_USER_AGENT("회사 이름 메일주소")에 둔다. 없으면 전과 같다.
const uaFor = host => (/(^|\.)sec\.gov$/i.test(host) && process.env.SEC_USER_AGENT) || UA;
// 유엔 문서번호 주소(undocs.org/ECE/…, docs.un.org/en/ECE/…)는 화면만 오는 자바스크립트 페이지라, 유엔 문서 시스템의 문서번호 받기 주소(PDF)로 바꾼다(2026-12-22)
function unDocUrl(raw) {
  let u; try { u = new URL(String(raw || "").trim()); } catch (e) { return raw; }
  if (!/^(?:www\.)?(?:undocs\.org|docs\.un\.org)$/i.test(u.hostname)) return raw;
  const m = /^\/(?:(en|fr|es|ru|zh|ar)\/)?(.+?)\/?$/i.exec(u.pathname); if (!m) return raw;
  let sym; try { sym = decodeURIComponent(m[2]); } catch (e) { sym = m[2]; }
  if (!/^[A-Z][A-Z.]*\/.+/i.test(sym) || /\.(?:html?|aspx?|php)$/i.test(sym)) return raw;
  return `https://documents.un.org/api/symbol/access?s=${encodeURIComponent(sym).replace(/%2F/g, "/")}&l=${(m[1] || "en").toLowerCase()}&t=pdf${u.hash}`;
}
// 서버의 직접 접속을 거절하는(HTTP 403) 공식 사이트에서 같은 자료를 읽는 정식 경로 안내
function refusedHint(u) {
  const h = u.hostname;
  if (/(^|\.)unece\.org$/i.test(h)) return " 유엔 유럽경제위원회(unece.org)는 서버 접속을 거절합니다. 같은 문서는 유엔 문서 시스템에서 읽으세요 — 문서번호(예: ECE/TRANS/WP.29/2026/137)를 알면 fetch_page('https://undocs.org/문서번호'), 유엔 차량 규정(UN Regulation)은 EUR-Lex(eur-lex.europa.eu)의 관보 게재본도 됩니다.";
  if (/(^|\.)sec\.gov$/i.test(h)) return " 미국 증권거래위원회(sec.gov) 공시는 SEC 전용 도구로 읽으세요 — 공시 문서 목록은 list_filing_documents(-index.htm 주소), 문서 본문은 get_filing_section(문서 주소), 기관 보유 종목은 get_institutional_holdings.";
  // 한국거래소 KIND·정보 사이트는 서버 접속을 거절한다(2026-12-25~27 실측). 법무포털(rule.krx.co.kr)은 열리고 첫 화면에 최근 개정·개정 예고 목록이 있다
  if (/^(?:kind|open)\.krx\.co\.kr$/i.test(h)) return " 한국거래소의 이 사이트는 서버 접속을 거절합니다. 규정·별표 본문과 개정 이력은 거래소 규정 조회 도구(get_krx_rule_fulltext)로, 최근 개정·개정 예고 목록은 fetch_page('https://rule.krx.co.kr') 첫 화면으로, 상장사 공시 원문은 전자공시(DART) 도구로 읽으세요.";
  return "";
}
async function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch (e) { throw new Error("주소 형식이 올바르지 않습니다"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("http·https 주소만 읽을 수 있습니다");
  if (u.username || u.password) throw new Error("계정 정보가 들어간 주소는 열지 않습니다");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) throw new Error("내부 주소는 열 수 없습니다");
  if (net.isIP(host)) { if (privateIp(host)) throw new Error("내부 주소는 열 수 없습니다"); return u; }
  let addrs;
  try { addrs = await dns.lookup(host, { all: true }); } catch (e) { throw new Error(`도메인을 찾을 수 없습니다: ${host}`); }
  if (!addrs.length || addrs.some(a => privateIp(a.address))) throw new Error("내부 주소로 연결되는 도메인은 열 수 없습니다");
  return u;
}

// ---------- robots.txt ----------
const robotsCache = new Map(); // origin -> { at, rules }
const AI_BAN = /(retrieval[- ]augmented|\bRAG\b|AI training|LLM|생성형 ?AI|인공지능 학습)[^\n]{0,80}(prohibit|not (be )?(permitted|allowed)|forbidden|금지)/i;
function parseRobots(text) {
  // 우리 토큰 그룹이 있으면 그것, 없으면 * 그룹
  const groups = []; let cur = null, lastWasUA = false;
  String(text || "").split(/\r?\n/).forEach(line => {
    const l = line.replace(/#.*$/, "").trim();
    const m = l.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) return;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") {
      if (!lastWasUA || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase()); lastWasUA = true;
    } else {
      lastWasUA = false;
      if (cur && (k === "allow" || k === "disallow")) cur.rules.push({ allow: k === "allow", path: v });
    }
  });
  const mine = groups.filter(g => g.agents.some(a => a !== "*" && ROBOTS_TOKEN.includes(a)));
  const pick = mine.length ? mine : groups.filter(g => g.agents.includes("*"));
  return [].concat(...pick.map(g => g.rules)).filter(r => r.path !== "" || !r.allow);
}
function ruleMatch(rulePath, path) {
  if (rulePath === "") return false;
  const esc = rulePath.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
  return new RegExp("^" + esc).test(path);
}
// robots 예외 읽기(2026-12-01 사용자 결정): 사용자 질문에 응해 주소 한 건을 읽을 때는 robots.txt로 막힌 사이트도
// 사람이 브라우저로 무료로 볼 수 있는 본문은 읽는다. 유료 기사(회원 전용 안내만 있는 본문)는 쓰지 않고, 읽은 본문은 보관하지 않는다.
// 이 호출 안에서만 켜지는 표시(CTX.robotsOverride)이며 검색 결과 표시(robotsMarks)는 언제나 실제 robots 판정을 쓴다.
// 끄기: 환경변수 ROBOTS_EXCEPTION=off(그러면 2026-12-01 이전처럼 거부 → 대체 기사).
// 자바스크립트로 다른 주소로 넘기기만 하는 빈 페이지(예: 더벨 무료 기사 주소 → /front/newsview.asp?click=F&key=…)에서 넘길 주소를 찾는다.
// 모바일 분기 주소보다 같은 사이트의 PC 주소를 고른다. 코드가 아닌 일반 본문에서는 찾지 않는다(호출부에서 짧은 코드 본문만 넘김).
function jsRedirectTarget(text, base) {
  const out = [];
  const re = /(?:(?:top|window|self|document|parent)\.)?location(?:\.href)?\s*=\s*["']([^"']{2,500})["']|location\.(?:replace|assign)\(\s*["']([^"']{2,500})["']\s*\)/g;
  let m;
  while ((m = re.exec(String(text || "")))) {
    try { const u = new URL(m[1] || m[2], base); if (/^https?:$/.test(u.protocol)) out.push(u); } catch (e) { /* 무시 */ }
  }
  if (!out.length) return "";
  let host = ""; try { host = new URL(base).hostname; } catch (e) { /* 무시 */ }
  const pc = out.filter(u => u.hostname === host && !/^m\./i.test(u.hostname) && !/\/m\//.test(u.pathname));
  return (pc[0] || out.find(u => !/^m\./i.test(u.hostname)) || out[0]).href;
}
function looksLikeJsStub(text) {
  const t = String(text || "");
  return t.length < 4000 && /location(?:\.href)?\s*=|location\.(?:replace|assign)\(/.test(t) && /(\bvar\b|\blet\b|function\s*\(|\$\(|<script)/.test(t);
}
function robotsOverride() { const c = CTX.getStore(); return !!(c && c.robotsOverride); }
function robotsExceptionOn() { return String(process.env.ROBOTS_EXCEPTION || "on").toLowerCase() !== "off"; }
const PAYWALL = /(유료\s*회원\s*전용|유료\s*회원만|유료\s*기사|구독자\s*전용|구독\s*회원\s*전용|프리미엄\s*회원\s*전용|로그인\s*(?:후|하시면|해\s*주세요|하세요)|회원\s*가입\s*후\s*(?:이용|열람)|subscribers?\s+only|subscribe\s+to\s+(?:continue|read)|log\s*in\s+to\s+(?:continue|read))/i;
// 본문이 짧고(정리 후 1,500자 미만) 유료·로그인 안내가 있으면 유료 기사로 본다 — 긴 무료 기사 끝의 구독 안내는 해당 없음
function paywalled(text) { const t = String(text || "").replace(/\s+/g, " ").trim(); return PAYWALL.test(t) && t.length < 1500; }
async function robotsAllowed(u) {
  if (robotsOverride()) return true;
  const origin = u.origin;
  let c = robotsCache.get(origin);
  if (!c || Date.now() - c.at > 3600 * 1000) {
    let rules = [];
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
      const r = await fetch(origin + "/robots.txt", { headers: { "User-Agent": UA }, redirect: "follow", signal: ctl.signal });
      clearTimeout(t);
      if (r.ok && /text\/plain|octet-stream|^$/i.test(r.headers.get("content-type") || "")) {
        const txt = (await r.text()).slice(0, 200000);
        rules = parseRobots(txt);
        // 주석으로라도 AI 학습·검색증강(RAG) 목적의 수집을 금지한다고 밝힌 사이트는 전체를 읽지 않는다
        if (AI_BAN.test(txt)) rules = [{ allow: false, path: "/" }];
      }
      // 401·403이면 전체 금지로 보는 관례가 있으나, 많은 국내 사이트가 robots.txt 자체를 막아 두므로 허용으로 둔다
    } catch (e) { rules = []; }
    c = { at: Date.now(), rules };
    robotsCache.set(origin, c);
  }
  const path = u.pathname + u.search;
  let best = null;
  c.rules.forEach(r => {
    if (r.path === "" && !r.allow) return; // "Disallow:" 빈 값 = 전부 허용
    if (ruleMatch(r.path, path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  });
  return !best || best.allow;
}

// ---------- 검색 결과의 읽기 가능 표시 · 막힌 기사의 대체 기사(2026-12-01) ----------
// 검색 결과 주소마다 fetch_page와 같은 robots 판정(사이트별 1시간 캐시)을 붙여 막힌 주소를 미리 알린다.
// 고정 목록이 아니라 그때의 robots.txt로 판정하므로 사이트가 차단을 풀면 다음 판정부터 표시가 사라진다.
// 판정이 시간 예산 안에 끝나지 않은 주소는 표시하지 않는다(모름 = 표시 없음).
const ROBOTS_MARK_MS = Number(process.env.ROBOTS_MARK_MS || 3500);
async function robotsMarks(urls, budgetMs) {
  const out = new Map(), tasks = [];
  let timer;
  const stop = new Promise(r => { timer = setTimeout(r, budgetMs === undefined ? ROBOTS_MARK_MS : budgetMs); });
  for (const raw of new Set((urls || []).filter(Boolean).map(String))) {
    let u; try { u = new URL(raw); } catch (e) { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    tasks.push(Promise.race([robotsAllowed(u).then(v => { out.set(raw, v); }, () => {}), stop]));
  }
  try { await Promise.all(tasks); } finally { clearTimeout(timer); }
  return out;
}
// 막힌 결과의 제목을 하루 보관해 fetch_page가 title 없이 불려도 대체 기사를 찾게 한다(주소는 해시로만, 제목만 저장)
const TITLE_KEEP_SEC = 86400;
async function rememberTitles(items) {
  if (!usage.configured() || !items.length) return;
  try { await usage.pipeline(items.slice(0, 20).map(r => ["SET", `wt:${shortHash(r.url)}`, String(r.title || "").slice(0, 200), "EX", TITLE_KEEP_SEC]), 2000); } catch (e) { /* 표시는 보조 기능 */ }
}
async function recallTitle(href) {
  if (!usage.configured()) return "";
  try { const [v] = await usage.pipeline([["GET", `wt:${shortHash(href)}`]], 2000); return v || ""; } catch (e) { return ""; }
}
// 기사 제목에서 매체명 꼬리·말머리([단독] 등)를 뗀다
function cleanTitle(t) {
  let s = String(t || "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) s = s.replace(/^\s*[\[【(<〈][^\]】)>〉]{1,12}[\]】)>〉]\s*/, "");
  const m = s.match(/^(.{8,}?)\s+(?:[-|–—]|::)\s+([^-|–—]{1,20})$/);
  if (m) s = m[1];
  return s.trim().slice(0, 120);
}
const PORTAL_HOST = /(^|\.)(naver\.com|daum\.net|nate\.com|msn\.com|zum\.com|google\.[a-z.]+|youtube\.com)$/i;
function termCoverage(terms, text) {
  if (!terms.length) return 0;
  const t = String(text || "").toLowerCase();
  return terms.filter(w => t.includes(w) || (w.length >= 3 && /[가-힣]$/.test(w) && t.includes(w.slice(0, -1)))).length / terms.length;
}
const ALT_TITLE_MIN = 0.3; // 후보 제목에도 막힌 기사 제목 단어가 이만큼은 있어야 한다(잠정값)
const ALT_COV_MIN = 0.5; // 대체 기사 후보: 막힌 기사 제목 단어의 절반 이상이 후보 제목·요약에 있어야 한다(잠정값)
// robots로 막힌 주소 u의 대체 기사를 찾아 읽는다. 돌려주는 값: { result } 대체 기사를 읽음 / { note } 못 찾음(사유) / null 시도 안 함
async function robotsAlternative(u, a, caller, deadline) {
  let title = cleanTitle(a.title);
  if (!title) title = cleanTitle(await recallTitle(u.href));
  if (!title) return null;
  const terms = queryTerms(title);
  if (terms.length < 2) return { note: "제목이 짧아 대체 기사를 찾지 않았습니다" };
  if (!process.env.TAVILY_API_KEY && !process.env.NIMBLE_API_KEY) return null;
  if (!(await take(dayKey("search", caller), dailyLimit("search", caller), 2 * 86400))) return { note: `오늘 웹 검색 한도(${LIMITS().search}회)를 다 써서 대체 기사를 찾지 못했습니다` };
  const kr = hangulDominant(title);
  let found = [];
  if (process.env.TAVILY_API_KEY) {
    try {
      // 뉴스 위주로 찾는다(general이면 회사 소개·투자 정보 페이지가 앞에 오는 일이 있었다 — 2026-12-01 실측 1건)
      const body = { query: title, search_depth: "basic", max_results: 8, topic: "news", include_published_date: true };
      const j = await postJson("https://api.tavily.com/search", process.env.TAVILY_API_KEY, body, 15000);
      found = (j.results || []).map(r => ({ title: r.title || "", url: r.url || "", snippet: String(r.content || "").slice(0, 400), published: normDate(r.published_date) }));
    } catch (e) { console.log(`[web] 대체 기사 검색(tavily) 실패: ${e.message}`); }
  }
  if (!found.length && process.env.NIMBLE_API_KEY && (await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) {
    try {
      const body = { query: title, max_results: 8, search_depth: "lite" };
      if (kr) { body.country = "KR"; body.locale = "ko"; }
      const j = await postJson("https://sdk.nimbleway.com/v2/search", process.env.NIMBLE_API_KEY, body, 20000);
      found = (j.results || []).map(r => ({ title: r.title || "", url: r.url || "", snippet: String(r.description || r.content || "").slice(0, 400), published: normDate(r.metadata && r.metadata.date) }));
    } catch (e) { await giveBack(nimbleKey()); console.log(`[web] 대체 기사 검색(nimble) 실패: ${e.message}`); }
  }
  const blockedSite = html._test.siteKey(u.hostname);
  let cands = found.filter(r => {
    try { const h = new URL(r.url).hostname; return html._test.siteKey(h) !== blockedSite && !PORTAL_HOST.test(h); } catch (e) { return false; }
  }).map(r => ({ ...r, cov: termCoverage(terms, `${r.title} ${r.snippet}`), tcov: termCoverage(terms, r.title) })).filter(r => r.cov >= ALT_COV_MIN && r.tcov >= ALT_TITLE_MIN);
  const marks = await robotsMarks(cands.map(r => r.url));
  // 제목이 많이 겹치는 후보부터(요약만 겹치는 회사 소개·목록 페이지가 앞서지 않게), 같으면 요약까지 본 겹침
  cands = cands.filter(r => marks.get(r.url) !== false).sort((x, y) => (y.tcov - x.tcov) || (y.cov - x.cov));
  if (!cands.length) return { note: `같은 제목("${title}")으로 찾은 다른 언론 기사 중 읽을 수 있는 것이 없었습니다` };
  const maxChars = Math.min(12000, Math.max(1000, Math.round(Number(a.max_chars) || DEFAULT_CHARS)));
  for (const c of cands.slice(0, 2)) {
    if (Date.now() > deadline - 20000) break;
    const r = await fetchPage({ url: c.url, max_chars: maxChars, _alt: true }, caller);
    const sc = r && r.structuredContent;
    if (!r || r.isError || !sc || String(sc.text || "").length < 300) continue;
    const others = cands.filter(x => x.url !== c.url).slice(0, 3);
    const head = [
      `[대체 기사] 요청한 주소는 robots.txt로 자동 수집을 막아 두어 읽지 않았습니다: ${u.href}`,
      `같은 사안을 다룬 다른 언론 기사를 제목("${title}")으로 찾아 대신 읽었습니다.`,
      `- 대신 읽은 기사: ${sc.title || c.title} — ${sc.url || c.url}${sc.published || c.published ? ` (게시 ${String(sc.published || c.published).slice(0, 10)})` : ""}`,
      "★ 아래 본문은 대신 읽은 기사의 내용입니다. 근거로 쓸 때 출처는 대신 읽은 기사(매체·주소)로 적고, 막힌 기사에만 있을 수 있는 수치·인용은 단정하지 마세요. 아래 본문에 필요한 내용이 없으면 [다른 후보]를 fetch_page로 읽으세요."
    ];
    if (!forAgent()) head.push("막힌 기사 원문 자체가 꼭 필요하면 브라우저 도구로 그 주소를 열 수 있습니다.");
    if (others.length) head.push("[다른 후보]\n" + others.map((x, i) => `${i + 1}. ${x.title}${x.published ? ` (${String(x.published).slice(0, 10)})` : ""} — ${x.url}`).join("\n"));
    const text = head.join("\n") + "\n\n" + r.content[0].text;
    return { result: textResult(text, { ...sc, blocked: "robots", blocked_url: u.href, alternative: true, alt_query: title, candidates: others.map(x => ({ title: x.title, url: x.url, published: x.published || undefined })) }) };
  }
  return { note: `같은 제목("${title}")의 다른 언론 기사 후보 ${cands.length}건을 찾았으나 본문을 읽지 못했습니다: ${cands.slice(0, 3).map(x => x.url).join(" , ")}` };
}

function bodyCharset(buf, contentType) {
  let cs = ((contentType || "").match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs) {
    const head = Buffer.from(buf.slice(0, 4096)).toString("latin1");
    cs = ((head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1]) || "utf-8";
  }
  cs = cs.toLowerCase();
  if (cs === "ks_c_5601-1987" || cs === "ksc5601" || cs === "x-windows-949" || cs === "cp949") cs = "euc-kr";
  // 글자 집합을 밝히지 않은 글(올려 둔 CSV·TXT 등)이 UTF-8로 읽히지 않으면 CP949로 읽는다(한글 Excel이 만든 CSV)
  if (cs === "utf-8" && !/charset=/i.test(contentType || "")) {
    try { new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray ? buf.subarray(0, 200000) : buf); }
    catch (e) { try { const k = new TextDecoder("euc-kr", { fatal: false }).decode(buf.subarray ? buf.subarray(0, 4000) : buf); if (/[가-힣]/.test(k)) cs = "euc-kr"; } catch (e2) { /* 그대로 */ } }
  }
  return cs;
}
function decodeBody(buf, contentType) {
  const cs = bodyCharset(buf, contentType);
  try { return new TextDecoder(cs).decode(buf); } catch (e) { return new TextDecoder("utf-8").decode(buf); }
}

// 응답 본문을 상한까지만 받는다
// 올려 둔 첨부 원본 주소(번역 서버 doc_link가 준 서명 주소 — 업무 에이전트 첨부를 클라우드 실행에서 읽는 경로, 2026-12-12).
// 사용자의 파일이므로 직접 접속으로만 읽고(유료 대체 경로·대체 기사 검색에 넘기지 않음), 조각(&part=N, 응답 머리 x-parts)을 이어 받는다.
const PRIVATE_LINK_HOSTS = (process.env.PRIVATE_LINK_HOSTS || "translate-layout-mcp.vercel.app").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
function isPrivateLink(u) { try { return PRIVATE_LINK_HOSTS.includes(String(u.hostname).toLowerCase()) && u.searchParams.has("f") && u.searchParams.has("s"); } catch (e) { return false; } }
// 올려 둔 첨부 원본 주소가 404·410이면 원본이 지워진 것이다 — 보관 시간이 지났거나, 번역 문서를 doc_close로 닫았거나,
// doc_build(keep_hours)로 결과 파일만 남겨 원본·덩어리가 지워진 경우(2026-12-18 실측: keep_hours 빌드 뒤 같은 첨부의 쪽 그림을 다시
// 부르자 'HTTP 404'만 돌아와 에이전트가 같은 주소를 되풀이). 사유와 할 일을 알려 같은 주소를 다시 부르지 않게 한다.
function privateGone(u, d) {
  if (!isPrivateLink(u) || !d || d.ok || !(d.status === 404 || d.status === 410)) return null;
  return textResult(`올려 둔 첨부 원본이 서버에서 지워져 읽을 수 없습니다(HTTP ${d.status}) — 올린 뒤 보관 시간(6시간)이 지났거나, 번역 문서를 doc_close로 닫았거나, doc_build(keep_hours)로 결과 파일만 남겨 원본이 지워진 경우입니다. 같은 주소로 다시 부르지 마세요. 원본을 다시 봐야 하면 사용자에게 파일을 다시 첨부해 달라고 하고(번역을 끝낼 때는 원본 확인을 keep_hours 빌드 전에 마칠 것), 번역 결과 파일은 doc_files(doc_id)로 받습니다.`, { url: "(올려 둔 첨부 원본)", gone: true, status: d.status }, true);
}
// 404·410: 지워졌거나 없는 주소(검색 결과에 남은 옛 주소, 짐작한 주소). 가까운 윗단 페이지와 첫 화면을 무료 직접 접속으로 열어
// 그 사이트에서 실제로 열리는 주소를 함께 알려 준다 — 전에는 'HTTP 404'와 다른 게시처 안내만 줘서, 같은 사이트의 옮겨진 페이지를
// 두고도 자료를 놓쳤다(2026-12-28 pitap.at/ko/work → 실제는 /ko/project).
async function goneHint(u, d, deadline) {
  if (!d || d.ok || !(d.status === 404 || d.status === 410)) return "";
  const parts = u.pathname.split("/").filter(Boolean);
  const bases = [];
  if (parts.length > 1) bases.push(`${u.origin}/${parts.slice(0, -1).join("/")}`);
  if (parts.length) bases.push(u.origin + "/");
  let from = "", links = [];
  for (const b of bases) {
    const left = deadline - Date.now();
    if (left < 3000) break;
    try {
      const bu = await checkUrl(b);
      if (!(await robotsAllowed(bu))) continue;
      const r = await directFetch(bu, { timeoutMs: Math.min(6000, left - 1000), _retried: true });
      if (!r.ok || r.binary || typeof r.body !== "string") continue;
      const h = await html.htmlToPage(r.body, r.url, true, r.charset);
      const host = new URL(r.url).hostname.replace(/^www\./, ""), seen = new Set([u.href.replace(/#.*$/, "")]);
      const own = (h.links || []).filter(l => {
        try { const x = new URL(l.url); x.hash = ""; if (x.hostname.replace(/^www\./, "") !== host || seen.has(x.href)) return false; seen.add(x.href); return true; } catch (e) { return false; }
      });
      if (own.length) { from = r.url; links = own.slice(0, 15); break; }
    } catch (e) { /* 안내만 못 붙임 */ }
  }
  const head = ` 이 주소에는 페이지가 없습니다(HTTP ${d.status} — 지워졌거나 옮겨졌거나 처음부터 없는 주소). 같은 주소나 짐작한 주소를 다시 부르지 마세요.`;
  return links.length ? `${head} 같은 사이트에서 실제로 걸려 있는 주소(${from} 기준) — 찾던 내용과 맞는 것이 있으면 그 주소를 읽으세요:\n${links.map(l => `- ${String(l.text || "").replace(/\s+/g, " ").trim().slice(0, 60)} — ${l.url}`).join("\n")}\n` : head;
}
const shownUrl = u => { try { const x = typeof u === "string" ? new URL(u) : u; return isPrivateLink(x) ? "(올려 둔 첨부 원본 — 이 주소는 답변·문서에 적지 말고 파일 이름으로 인용)" : (typeof u === "string" ? u : u.href); } catch (e) { return String(u); } };
async function restParts(u, n, first, limit) {
  const bufs = [first]; let size = first.length;
  for (let i = 1; i < n; i += 4) {
    const idx = []; for (let k = i; k < Math.min(n, i + 4); k++) idx.push(k);
    const got = await Promise.all(idx.map(async k => {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
      try {
        const pu = new URL(u.href); pu.searchParams.set("part", String(k));
        const r = await fetch(pu.href, { signal: ctl.signal, headers: { "User-Agent": UA } });
        if (!r.ok) return null;
        const g = await readCapped(r, limit);
        return g && !g.truncated ? g.buf : null;
      } catch (e) { return null; } finally { clearTimeout(t); }
    }));
    for (const b of got) { if (!b) return { fail: true }; bufs.push(b); size += b.length; if (size > limit) return { truncated: true }; }
  }
  return { buf: Buffer.concat(bufs) };
}

async function readCapped(r, limit) {
  const reader = r.body.getReader(); const chunks = []; let size = 0, truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); size += value.length;
      if (size > limit) { truncated = true; try { await reader.cancel(); } catch (e) {} break; }
    }
  } catch (e) { return null; }
  return { buf: Buffer.concat(chunks.map(c => Buffer.from(c))).subarray(0, limit), truncated };
}

// ---------- 직접 접속 ----------
// opts.headers: 덧붙일 요청 머리(쿠키·Referer). 받은 Set-Cookie는 결과의 cookies(이름=값; …)로 돌려준다 —
// 게시판 첨부처럼 글 보기에서 받은 세션이 있어야 내려받기가 되는 사이트용(2026-11-16).
async function directFetch(u0, opts) {
  let u = u0;
  const extra = (opts && opts.headers) || {};
  const jar = [];
  const keepCookies = r => { try { const sc = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : []; sc.forEach(c => { const kv = String(c).split(";")[0].trim(); if (kv.includes("=")) jar.push(kv); }); } catch (e) { /* 무시 */ } };
  const withJar = o => Object.assign(o, jar.length ? { cookies: jar.join("; ") } : {});
  for (let hop = 0; hop < 6; hop++) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), (opts && opts.timeoutMs) || 12000);
    let r;
    try {
      const cookie = [extra.Cookie, jar.join("; ")].filter(Boolean).join("; ");
      const doFetch = opts && opts.dispatcher ? undiciFetch : fetch;
      // 주소 끝 #post: 링크 목록이 POST 양식 단추에서 만든 주소(action?칸=값#post) — 같은 칸을 양식 본문으로 POST한다(첫 요청만, 이동한 뒤는 GET)
      const post = hop === 0 && /^#post$/i.test(u.hash || "");
      const target = post ? u.origin + u.pathname : u.href;
      r = await doFetch(target, { redirect: "manual", signal: ctl.signal, ...(post ? { method: "POST", body: u.search.replace(/^\?/, "") } : {}), ...(opts && opts.dispatcher ? { dispatcher: opts.dispatcher } : {}), headers: Object.assign({ "User-Agent": uaFor(u.hostname), "Accept": "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5", "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8" }, post ? { "Content-Type": "application/x-www-form-urlencoded" } : {}, extra.Referer ? { Referer: extra.Referer } : {}, cookie ? { Cookie: cookie } : {}) });
    } catch (e) {
      clearTimeout(t);
      // 사이트가 중간 인증서를 빼고 보내 검증에 실패하면(UNABLE_TO_VERIFY_LEAF_SIGNATURE 등) 브라우저처럼 인증서에 적힌
      // 발급자 주소에서 중간 인증서를 받아 '검증을 켠 채' 한 번 더 받는다(lib/aia.js). 2026-11-20 kmcca.or.kr 실측 —
      // 일시 장애로 보고 넣은 재시도(아래)로는 풀리지 않았다. 검증을 끄지 않는다.
      if (aia.isChainError(e) && !(opts && opts._aiaTried)) {
        const dispatcher = await aia.aiaDispatcher(u.hostname, Number(u.port) || 443);
        if (dispatcher) return directFetch(u0, Object.assign({}, opts || {}, { _aiaTried: true, _retried: true, dispatcher }));
        return { ok: false, why: `접속 실패(사이트 인증서 체인 불완전 — 중간 인증서를 받지 못함, ${e.cause.code})` };
      }
      // 연결 단계 실패(응답 전 끊김·거부)는 0.6초 쉬고 처음부터 한 번 더 받는다 — 2026-11-17 kmcca.or.kr 첨부가
      // 'fetch failed'로 실패해 유료 경로로 넘어갔다가 모두 실패한 일(원천 일시 장애). 시간 초과는 다시 받지 않는다.
      if (e.name !== "AbortError" && !(opts && opts._retried)) {
        await new Promise(res => setTimeout(res, 600));
        return directFetch(u0, Object.assign({}, opts || {}, { _retried: true }));
      }
      return { ok: false, why: e.name === "AbortError" ? "응답 시간 초과" : `접속 실패(${e.message}${e.cause && e.cause.code ? `, ${e.cause.code}` : ""}${opts && opts._retried ? ", 2회 시도" : ""})` };
    }
    keepCookies(r);
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      clearTimeout(t);
      u = await checkUrl(new URL(r.headers.get("location"), u).href);
      if (!(await robotsAllowed(u))) return { ok: false, robots: true, url: u.href };
      continue;
    }
    const ct = r.headers.get("content-type") || "";
    if (!r.ok) { clearTimeout(t); return { ok: false, status: r.status, why: `HTTP ${r.status}`, url: u.href }; }
    const cd = r.headers.get("content-disposition") || "";
    const nParts = isPrivateLink(u) ? Math.max(1, Math.min(64, Number(r.headers.get("x-parts")) || 1)) : 1;
    let filename = "";
    { const m = cd.match(/filename\*=(?:UTF-8'')?"?([^";]+)"?/i) || cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i); if (m) { try { filename = decodeURIComponent(m[1]); } catch (e) { filename = m[1]; } } }
    // 헤더의 날 UTF-8 바이트가 라틴 글자로 읽힌 파일명(예: korea.kr 첨부)은 UTF-8로 되돌린다
    // UTF-8로 깨지면 CP949(EUC-KR)로 한 번 더(2026-12-01 에너지경제연구원 첨부 '¿¡³ÊÁö…')
    if (/[\u0080-\u00ff]/.test(filename) && !/[^\u0000-\u00ff]/.test(filename)) {
      const raw = Buffer.from(filename, "latin1");
      const t = raw.toString("utf8");
      if (!t.includes("\ufffd")) filename = t;
      else { try { const k = new TextDecoder("euc-kr", { fatal: true }).decode(raw); if (/[가-힣]/.test(k)) filename = k; } catch (e) { /* 그대로 */ } }
    }
    // 첨부 파일(PDF·한글·오피스)과 이름 모를 첨부(octet-stream·attachment)는 파일로 받아 서버에서 글로 바꾼다(lib/docs.js).
    // 오피스 새 형식의 content-type에는 'xml'이 들어 있어(…officedocument.spreadsheetml…) 글 판정보다 먼저 가려야 한다.
    const nameExt = `${u.pathname} ${filename}`;
    const textCt = /html|text\/plain|json/i.test(ct);
    const pdf = /pdf/i.test(ct) || (!textCt && /\.pdf(\s|$|\?)/i.test(nameExt));
    // 메일(.eml)·압축 묶음은 내려받기 표시 없이 제 형식 이름(message/rfc822·application/zip)이나 text/plain으로 오기도 한다. 전에는 거절해
    // 유료 경로가 메일 원문(base64)을 그대로 돌려줬다(2026-12-27)
    const mailName = /\.eml(\s|$|\?)/i.test(nameExt) && !/html|json/i.test(ct);
    const fileLike = pdf || /hwp|officedocument|msword|ms-excel|ms-powerpoint|opendocument|rtf|dwg|dxf|acad|message\/rfc822|zip|7z|rar\b/i.test(ct) || mailName || (!textCt && /\.(hwpx?|docx?|xls[xbm]?|pptx?|rtf|dwg|dxf|zip|7z|rar)(\s|$|\?)/i.test(nameExt));
    // 음성·동영상은 받아쓰기 도구로 넘길 주소만 알면 되므로 앞부분만 받는다(큰 파일을 끝까지 받지 않음, 2026-12-19)
    const mediaLike = /^(video|audio)\//i.test(ct) || (!textCt && /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mpe?g|3gp|mp3|m4a|wav|aac|ogg|oga|flac|opus|wma)(\s|$|\?)/i.test(nameExt));
    if (mediaLike) {
      const got = await readCapped(r, 65536);
      clearTimeout(t); try { r.body && r.body.cancel && r.body.cancel(); } catch (e) { /* 무시 */ }
      const size = Number(r.headers.get("content-length")) || 0;
      const video = /^video\//i.test(ct) || /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mpe?g|3gp)(\s|$|\?)/i.test(nameExt);
      return withJar({ ok: true, binary: true, media: video ? "video" : "audio", mediaSize: size, url: u.href, contentType: ct, filename, buf: got ? got.buf : Buffer.alloc(0) });
    }
    const attachment = /octet-stream|x-download|force-download|binary/i.test(ct) || /attachment/i.test(cd);
    // 그림(JPG·PNG 등 — 스캔한 표·공문 그림)도 받아서 글자 인식한다(2026-12-04)
    const imageLike = /^image\/(png|jpe?g|webp|gif|bmp|tiff)/i.test(ct) || (!textCt && /\.(png|jpe?g|webp|bmp|tiff?)(\s|$|\?)/i.test(nameExt));
    if (fileLike || imageLike || (attachment && !textCt)) {
      const got = await readCapped(r, MAX_FILE_BYTES);
      clearTimeout(t);
      if (!got) return { ok: false, pdf, why: "파일을 받다가 끊김", url: u.href };
      if (got.truncated) return { ok: false, pdf, why: `파일이 너무 큼(${Math.round(MAX_FILE_BYTES / 1048576)}MB 초과)`, url: u.href };
      if (nParts > 1) {
        const all = await restParts(u, nParts, got.buf, MAX_FILE_BYTES);
        if (all.truncated) return { ok: false, pdf, why: `파일이 너무 큼(${Math.round(MAX_FILE_BYTES / 1048576)}MB 초과)`, url: u.href };
        if (all.fail) return { ok: false, pdf, why: "파일 조각을 받다가 끊김", url: u.href };
        got.buf = all.buf;
      }
      if (mailName && /text\/plain/i.test(ct) && !fmts.isEml(got.buf)) return withJar({ ok: true, url: u.href, contentType: ct, body: decodeBody(got.buf, ct), charset: bodyCharset(got.buf, ct), filename });
      return withJar({ ok: true, binary: true, pdf: pdf || docs.isPdf(got.buf), image: imageLike, url: u.href, contentType: ct, filename, buf: got.buf });
    }
    if (!/html|text\/plain|json|xml/i.test(ct)) { clearTimeout(t); return { ok: false, why: `글로 읽을 수 없는 형식(${ct.split(";")[0] || "알 수 없음"})`, url: u.href }; }
    // 크기 상한까지만 읽는다
    const reader = r.body.getReader(); const chunks = []; let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); size += value.length;
        if (size > MAX_BYTES) { try { await reader.cancel(); } catch (e) {} break; }
      }
    } catch (e) { clearTimeout(t); return { ok: false, why: "본문을 받다가 끊김", url: u.href }; }
    clearTimeout(t);
    let buf = new Uint8Array(size); let off = 0; chunks.forEach(c => { buf.set(c.subarray(0, Math.min(c.length, size - off)), off); off += c.length; });
    if (nParts > 1 && size <= MAX_BYTES) {
      const all = await restParts(u, nParts, Buffer.from(buf), MAX_BYTES);
      if (all.buf) buf = new Uint8Array(all.buf);
      else if (all.fail) return { ok: false, why: "본문 조각을 받다가 끊김", url: u.href };
    }
    const body = decodeBody(buf, ct);
    return withJar({ ok: true, url: u.href, contentType: ct, body, charset: bodyCharset(buf, ct), filename });
  }
  return { ok: false, why: "리다이렉트가 너무 많음" };
}

// 페이지 본문에서 첨부 주소 u와 같은 첨부(같은 경로, 일회용 값 말고는 같은 질의)를 가리키는 링크를 찾는다.
// 일회용 값만 다른 주소가 있으면 그 주소를, 없거나 같으면 null.
const VOLATILE_Q = /^(nonce|token|_token|csrf|_csrf|t|ts|_)$/i;
function freshAttachUrl(u, body, base) {
  // 일회용 값이 아예 빠진 주소(2026-11-20 19:16 kgba — 에이전트가 nonce를 떼고 부름)는 같은 첨부에
  // 일회용 값만 더 붙은 링크를 고른다. 일회용 값 말고 다른 질의가 하나라도 다르면 다른 첨부로 본다.
  const vol = [...u.searchParams.keys()].filter(k => VOLATILE_Q.test(k));
  const want = [...u.searchParams.entries()].filter(([k]) => !VOLATILE_Q.test(k));
  if (!want.length) return null;
  const re = /href\s*=\s*(["'])(.*?)\1/gi; let m;
  while ((m = re.exec(body))) {
    let h = m[2].replace(/&amp;/gi, "&").replace(/&#0?38;/g, "&");
    let c; try { c = new URL(h, base); } catch (e) { continue; }
    if (c.origin !== u.origin || c.pathname !== u.pathname) continue;
    if (!want.every(([k, val]) => c.searchParams.get(k) === val)) continue;
    if ([...c.searchParams.keys()].some(k => !VOLATILE_Q.test(k) && !u.searchParams.has(k))) continue;
    if (vol.length ? !vol.every(k => c.searchParams.has(k)) : ![...c.searchParams.keys()].some(k => VOLATILE_Q.test(k))) continue;
    if (c.href === u.href) return null;
    return c.href;
  }
  return null;
}

// ---------- Tavily · Nimble ----------
// 유료 요청 1건을 경로별로 센다(Tavily·Nimble 사용량을 계정·에이전트로 나눠 보기 위함, 2026-11-07)
function providerItem(url) {
  const m = String(url).match(/api\.tavily\.com\/(search|extract)|nimbleway\.com\/v2\/(search|extract)/);
  if (!m) return "";
  return m[1] ? `tavily.${m[1]}` : `nimble.${m[2]}`;
}
function countPaid(url, ok) {
  const item = providerItem(url), cx = CTX.getStore();
  if (item && cx) usage.recordPath(cx.caller, cx.channel, item, ok);
}
async function postJson(url, key, body, timeoutMs) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  let ok = false;
  try {
    const r = await fetch(url, { method: "POST", signal: ctl.signal, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch (e) { /* 아래에서 처리 */ }
    if (!r.ok) {
      const msg = (j && (j.detail && (j.detail.error || j.detail) || j.error || j.message)) || text.slice(0, 200);
      const err = new Error(`HTTP ${r.status} ${typeof msg === "string" ? msg : JSON.stringify(msg)}`.slice(0, 300));
      err.status = r.status; throw err;
    }
    if (!j) throw new Error("응답이 JSON이 아닙니다");
    ok = true;
    return j;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("응답 시간 초과");
    throw e;
  } finally { clearTimeout(t); countPaid(url, ok); }
}
async function tavilyExtract(url, timeoutMs) {
  const key = process.env.TAVILY_API_KEY; if (!key) throw new Error("Tavily 키 미설정");
  const j = await postJson("https://api.tavily.com/extract", key, { urls: [url], extract_depth: "basic", format: "markdown" }, Math.min(45000, timeoutMs || 45000));
  const r = (j.results || [])[0];
  if (!r || !r.raw_content) throw new Error(((j.failed_results || [])[0] || {}).error || "본문을 받지 못함");
  return { text: String(r.raw_content), url: r.url || url };
}
async function nimbleExtract(url, deadline, waitFirst) {
  const key = process.env.NIMBLE_API_KEY; if (!key) throw new Error("Nimble 키 미설정");
  if (!(await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) throw new Error("이번 달 Nimble 사용 한도에 도달");
  // 자바스크립트로 그리는 페이지는 렌더링 드라이버(vx8)가 있어야 본문이 나온다 — driver를 빼면 기본값 vx6(자바스크립트 없음)로 돌아
  // render만 켜서는 본문이 비었다(2026-11-04 실측: 유럽 집행위 연설 페이지, 계정 Nimble 도구의 driver="vx8"은 성공).
  // 첫 시도가 얇거나 비면 5초 기다렸다가 한 번 더 읽는다(문서 형식: browser_actions [{wait:"5s"}]). 실측(2026-11-04): 유럽 집행위 보도자료 ip_26_1714 — vx8만으로는 빈 본문(성공 응답), wait 5000이면 본문 전체. 은닉형 드라이버(vx10)는 쓰지 않는다.
  // html도 함께 받는다 — 마크다운이 비어도(본문이 첨부 뷰어 iframe뿐인 게시물) html에는 첨부 내려받기 링크가 있다(2026-12-19 해관총서 실측)
  const body = { url, driver: "vx8", render: true, formats: ["markdown", "html"], country: "KR", locale: "ko-KR" };
  const once = async (extra) => {
    // 전체 시간 예산(deadline) 안에서만 기다린다 — 함수 한도(120초)를 넘겨 응답 없이 끊기지 않게(2026-11-20)
    const ms = deadline ? Math.min(90000, deadline - Date.now()) : 90000;
    if (ms < 8000) throw new Error("시간 한도(남은 시간 부족)");
    const j = await postJson("https://sdk.nimbleway.com/v2/extract", key, Object.assign({}, body, extra || {}), ms);
    const md = j && j.data && j.data.markdown;
    const htm = j && j.data && j.data.html;
    if (j.status !== "success") throw new Error(`실패(status=${j.status || "?"}, 사이트 응답 ${j.status_code || "?"})`);
    // 성공인데 본문이 비어 오는 경우가 있다(렌더 전 캡처) — 실패로 던지지 않고 빈 본문으로 돌려 아래 기다림 재시도로 넘긴다.
    return { text: String(md || ""), html: htm ? String(htm) : "", url: j.url || url };
  };
  try {
    if (waitFirst) return await once({ browser_actions: [{ wait: waitFirst }] }); // 화면이 다 그려진 뒤의 html이 필요한 호출(스크립트로 그리는 표)
    const first = await once();
    if (cleanMd(first.text).length >= 200 || attachLinksIn(first.html, url).length) return first;
    if (deadline && deadline - Date.now() < 20000) return first; // 기다림 재시도를 할 시간이 없음
    if (!(await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) return first;
    let best = first;
    try { const second = await once({ browser_actions: [{ wait: "5s" }] }); if (cleanMd(second.text).length > cleanMd(first.text).length || (!attachLinksIn(best.html, url).length && attachLinksIn(second.html, url).length)) best = second; }
    catch (e2) { /* 첫 결과 유지 */ }
    // 두 번 다 완전히 비면(봇 확인 화면을 넘기 전 캡처 — 해관총서 2026-12-19·21, 다시 부르면 읽힘) 시간이 남을 때 새로 한 번 더
    if (!cleanMd(best.text) && !attachLinksIn(best.html, url).length && deadline && deadline - Date.now() > 35000 && (await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) {
      try { const third = await once({ browser_actions: [{ wait: "8s" }] }); if (cleanMd(third.text) || attachLinksIn(third.html, url).length) best = third; } catch (e3) { /* 앞 결과 유지 */ }
    }
    if (!cleanMd(best.text) && !attachLinksIn(best.html, url).length) throw new Error("실패(본문 없음 — 렌더 후에도 비어 있음)");
    return best;
  } catch (e) { if (/HTTP 4\d\d|HTTP 5\d\d|시간 초과/.test(e.message)) await giveBack(nimbleKey()); throw e; }
}

// 화면을 그리지 않는 정적 드라이버(vx6)로 원본 html만 — 구조를 아는 정적 사이트용(거래소 해설). 월 한도는 nimbleExtract와 함께 센다
async function nimbleHtml(url, ms) {
  const key = process.env.NIMBLE_API_KEY; if (!key) throw new Error("Nimble 키 미설정");
  if (!(await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) throw new Error("이번 달 Nimble 사용 한도에 도달");
  try {
    const j = await postJson("https://sdk.nimbleway.com/v2/extract", key, { url, driver: "vx6", formats: ["html"], country: "KR", locale: "ko-KR" }, ms);
    if (j.status !== "success" || !(j.data && j.data.html)) throw new Error(`실패(status=${j.status || "?"}, 사이트 응답 ${j.status_code || "?"})`);
    return String(j.data.html);
  } catch (e) { if (/HTTP 4\d\d|HTTP 5\d\d|시간 초과/.test(e.message)) await giveBack(nimbleKey()); throw e; }
}
// PDF 원본 바이트 — Nimble은 PDF 주소를 vx6으로 읽으면 파일을 base64 글로 html 칸에 담아 준다(2026-12-28 실측). 거래소 해설서 받기(api/krx-pdf.js) 전용
async function nimblePdf(url, ms) {
  const key = process.env.NIMBLE_API_KEY; if (!key) throw new Error("Nimble 키 미설정");
  if (!(await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) throw new Error("이번 달 Nimble 사용 한도에 도달");
  try {
    const j = await postJson("https://sdk.nimbleway.com/v2/extract", key, { url, driver: "vx6", formats: ["html"], country: "KR", locale: "ko-KR" }, ms);
    const c = String((j.data && j.data.html) || "").trim(), at = String(j.url || "");
    if (/error404/i.test(at) || j.status_code === 404) throw new Error("자료실에 그 파일이 없음(404)");
    if (j.status !== "success" || !c) throw new Error(`실패(status=${j.status || "?"}, 사이트 응답 ${j.status_code || "?"})`);
    if (!/^JVBER[A-Za-z0-9+/=\s]+$/.test(c)) throw new Error("PDF가 아닌 응답");
    return Buffer.from(c, "base64");
  } catch (e) { if (/HTTP 4\d\d|HTTP 5\d\d|시간 초과/.test(e.message)) await giveBack(nimbleKey()); throw e; }
}
// html 속 문서 첨부 링크(내려받기) — 본문이 첨부 뷰어(iframe)뿐인 게시물에서 첨부를 찾는 데 쓴다
const VIEWER_RE = /<iframe\b[^>]*src\s*=\s*["'][^"']*(?:weboffice|viewer|preview|docview|synap|hwpview|pdfjs|filepreview)/i;
// 대체 경로(렌더·추출) 글에는 iframe이 남지 않아 문서 뷰어를 html로 알아볼 수 없다(해관총서 tjs — 봇 차단 화면만 오는 직접 접속, Tavily 마크다운).
// 그래서 제목(# 줄) 뒤부터 '관련 링크·저작권' 같은 바닥글 표시까지의 글이 거의 없으면 '본문 비어 보임'으로 본다. 바닥글 표시가 없으면 판정하지 않는다.
function emptyBodyAfterHeading(text) {
  const t = String(text || "");
  const m = t.match(/^#{1,2}\s+.+$/m);
  if (!m) return false;
  const rest = t.slice(m.index + m[0].length);
  const f = rest.search(/相关链接|版权所有|關聯鏈接|版權所有|관련\s*사이트|관련\s*링크|저작권|Copyright|©/i);
  if (f < 0) return false;
  const body = rest.slice(0, f).replace(/https?:\/\/\S+/g, "").replace(/发布时间|文章来源|字体|分享|打印本页|关闭|浏览次数|微信扫一扫|下载|【|】/g, "");
  return (body.match(/[\u3400-\u9fff\uac00-\ud7a3A-Za-z]/g) || []).length < 150;
}
const ATTACH_EXT = /\.(?:xlsx?|xlsb|csv|pdf|hwpx?|docx?|pptx?|zip)(?:[?#]|$)/i;
function attachLinksIn(htm, base) {
  if (!htm) return [];
  const out = [], seen = new Set();
  for (const m of String(htm).matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u; try { u = new URL(m[1].replace(/&amp;/g, "&"), base).href; } catch (e) { continue; }
    if (!/^https?:/i.test(u) || !ATTACH_EXT.test(new URL(u).pathname) || seen.has(u)) continue;
    // 글자 없이 그림만 있는 링크: 그림 이름이 첨부·내려받기나 파일 이름이 아니면 게시물 첨부로 보지 않는다
    // (2026-12-21 심평원 바닥글 인증마크 isms.pdf·ISO27001_27701.pdf를 본문 첨부로 이어 읽음)
    let label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!label) {
      const alt = ((m[2].match(/<img\b[^>]*\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || "").trim();
      if (alt && !/첨부|다운|내려|파일|문서|아이콘|원문|보기|download|attach|file|icon|下载|下載|附件|\b(?:pdf|hwpx?|docx?|xlsx?|pptx?|zip)\b/i.test(alt)) continue;
      label = alt || "첨부 파일";
    }
    seen.add(u); out.push({ url: u, text: label, button: true });
  }
  // 업로드 부품(RAON K-Upload) 첨부 — 주소에 확장자가 없어 이름(text)으로 첨부임을 안다(2026-12-21 한국부동산원)
  for (const f of html.kuploadFiles(htm, base).files) if (!seen.has(f.url)) { seen.add(f.url); out.push(f); }
  return out;
}
// 첨부 링크인지: 주소 끝 확장자, 또는 첨부 단추로 찾은 것 중 이름에 문서 확장자가 있는 것(내려받기 주소에 확장자가 없는 게시판)
const ATTACH_NAME = /\.(?:xlsx?|xlsb|csv|pdf|hwpx?|docx?|pptx?|zip)\b/i;
function isAttachLink(l) { return !!l && (ATTACH_EXT.test(l.url || "") || (l.button === true && ATTACH_NAME.test(l.text || ""))); }
// pdf_pages·zip_entry에 파일이 아니라 게시글(웹페이지) 주소를 넣은 경우: 그 글의 첨부 가운데 가리킨 것이 하나로 정해지면 그 첨부를 읽는다
// (2026-12-22 실측: 공정위 보도자료 글 주소 + zip_entry='…제재.pdf', 공정위 사건 화면 주소 + pdf_pages — 둘 다 '파일이 아님'으로 끝나 다시 찾아야 했다)
const normName = s => String(s || "").toLowerCase().replace(/\s+/g, "");
async function pageAttachments(d) {
  if (!d || !d.ok || d.binary || !d.body) return [];
  let links = [];
  try { links = ((await html.htmlToPage(d.body, d.url, true)).links || []); } catch (e) { links = []; }
  const seen = new Set(), out = [];
  for (const l of links.concat(attachLinksIn(d.body, d.url))) {
    if (!l || !l.url || seen.has(l.url) || !(isAttachLink(l) || ATTACH_NAME.test(l.text || ""))) continue;
    seen.add(l.url); out.push(l);
  }
  return out;
}
function pickAttach(list, name) {
  const k = normName(name);
  if (k) {
    if (k.length < 4) return null;
    const hit = list.filter(l => normName(l.text).includes(k) || (() => { try { return normName(decodeURIComponent(l.url)).includes(k); } catch (e) { return false; } })());
    return hit.length === 1 ? hit[0] : null;
  }
  const pdfs = list.filter(l => /\.pdf\b/i.test(l.text || "") || /\.pdf(?:[?#]|$)/i.test(l.url || ""));
  return pdfs.length === 1 ? pdfs[0] : null;
}
function pageNotFileMsg(what, list) {
  const shown = list.slice(0, 6).map(l => `${String(l.text || "첨부").slice(0, 80)} → ${l.url}`);
  return `${what}를 하지 못했습니다(주소가 파일이 아님 — 웹페이지(게시글·화면)). pdf_pages·zip_entry는 파일 주소(PDF·문서·묶음)에만 쓴다. ` +
    (shown.length ? `이 페이지의 첨부: ${shown.join(" / ")}${list.length > 6 ? ` 외 ${list.length - 6}개` : ""}. 읽을 첨부 주소를 url에 넣고 referer에 이 페이지 주소를 넣어 다시 부르세요.`
      : `첨부를 찾지 못했습니다. pdf_pages·zip_entry 없이 이 주소를 links=true로 읽어 [첨부 단추] 주소를 찾은 뒤, 그 주소로 다시 부르세요(referer에 이 페이지 주소).`);
}
async function followPageAttach(a, caller, d, att, hardEnd) {
  const r = await fetchPage({ ...a, url: att.url, referer: d.url, zip_entry: undefined, _fromPage: true, _deadline: hardEnd }, caller);
  const note = `[게시글 첨부] 넣은 주소(${d.url})는 웹페이지라, 그 글의 첨부 '${String(att.text || "").slice(0, 120)}'(${att.url})를 대신 읽었다.\n`;
  if (r && Array.isArray(r.content) && r.content[0] && r.content[0].type === "text") r.content[0] = { ...r.content[0], text: note + r.content[0].text };
  if (r && r.structuredContent) r.structuredContent = { ...r.structuredContent, from_page: d.url, attach_url: att.url };
  return r;
}

function cleanMd(s) {
  return String(s || "").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]+)\]\((?:[^)(]|\([^)]*\))*\)/g, "$1").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
// 대체 경로(추출 서비스)가 문서·묶음 파일의 바이트를 글자로 바꿔 돌려준 것인지 — 깨진 글자를 본문으로 내면 '성공'으로 보여 값이 없는 줄 모른다
// (2026-12-22 실측: 해관총서 구형 xls 직접 접속이 간헐로 시간 초과 → Tavily가 OLE 바이트를 'ࡱ…Windows…' 2,210자로 돌려줌)
function binaryGarbage(s) {
  const t = String(s || "").replace(/^[\s\ufeff]+/, "").slice(0, 6000);
  if (!t) return false;
  if (t.slice(0, 60).includes("\u0871")) return true; // OLE 머리 바이트 D0 CF 11 E0 A1 B1이 글자로 바뀐 것
  if (/^PK[\x00-\x20\ufffd]/.test(t) && /\[Content_Types\]\.xml|mimetype|\.xml|\.(?:hwpx?|docx?|xlsx?|pptx?|pdf)|[\x00-\x08\ufffd]/i.test(t)) return true;
  if (/^%PDF-\d/.test(t) && /\bobj\b|\/Type|endobj|FlateDecode/.test(t)) return true;
  const bad = (t.match(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/g) || []).length;
  return bad >= 20 && bad / t.length > 0.05;
}
function sliceText(text, start, maxChars) {
  const total = text.length; const s = Math.min(Math.max(0, start), total);
  const part = text.slice(s, s + maxChars);
  return { part, start: s, end: s + part.length, total, next: s + part.length < total ? s + part.length : null };
}

// ---------- 도구 정의 ----------
const TOOLS = [
  {
    name: "web_search",
    description: "일반 웹 검색(국내·해외). 결과는 제목·주소·요약(본문 일부)·게시일. 국내 뉴스·블로그·카페·지식iN은 search_naver가 더 촘촘하니 먼저 쓰고, 해외·영문 자료나 네이버로 부족할 때 이 도구를 쓴다. 본문 전체가 필요하면 fetch_page로 주소를 읽는다(robots.txt로 막힌 결과에는 [robots 차단] 표시). 사람별 하루 호출 한도가 있으니 검색어를 다듬어 꼭 필요한 만큼만 부른다.",
    inputSchema: { type: "object", properties: {
      query: { type: "string", description: "검색어(400자 이내). 외국 자료는 그 나라 언어로" },
      max_results: { type: "integer", minimum: 1, maximum: 10, description: "결과 수(기본 5)" },
      topic: { type: "string", enum: ["general", "news"], description: "news면 최근 기사 위주" },
      time_range: { type: "string", enum: ["day", "week", "month", "year"], description: "기간 제한(오늘부터 거꾸로). start_date·end_date를 주면 무시" },
      start_date: { type: "string", description: "이 날짜 이후 게시·수정된 결과만(YYYY-MM-DD). 특정 기간 자료(예: 2025년 3분기 발표)를 찾을 때" },
      end_date: { type: "string", description: "이 날짜 이전 게시·수정된 결과만(YYYY-MM-DD)" },
      exact_phrase: { type: "array", items: { type: "string" }, maxItems: 3, description: "결과에 그대로 들어 있어야 할 문구(고유명사·정확한 사업명·조문 문구 등, 최대 3개). 비슷한 말·다른 표기 결과를 빼고 싶을 때" },
      region: { type: "string", enum: ["global", "kr"], description: "kr이면 한국 결과를 우선(기본 global)" },
      country: { type: "string", description: "이 나라 결과를 우선(영문 국가명, 예: japan, germany, united states). 해외 현지 자료를 찾을 때 그 나라 언어 검색어와 함께 쓴다. topic이 general일 때만 적용되고 region보다 우선" },
      engine: { type: "string", enum: ["auto", "nimble"], description: "auto(기본): Tavily 먼저, 부족하면 Nimble. nimble: Nimble 검색부터 — 기관 보도자료·회사 뉴스룸·IR 같은 공식 원문을 찾을 때 쓴다(기본 검색 결과가 기사·블로그 같은 2차 인용뿐일 때 한 번 더)" },
      depth: { type: "string", enum: ["basic", "advanced"], description: "basic(기본) 또는 advanced. 기본 검색에서 공식 원문이 잡히지 않을 때 advanced로 한 번 더 부르면 다른 결과 묶음이 온다(느리고 한도 차감은 같음). engine=auto일 때만 적용" },
      include_domains: { type: "array", items: { type: "string" }, description: "이 도메인에서만(예: [\"sec.gov\"])" },
      exclude_domains: { type: "array", items: { type: "string" } }
    }, required: ["query"] }
  },
  {
    name: "fetch_page",
    description: "웹페이지 주소 하나의 본문을 글로 읽는다(검색 결과·기사·보도자료·공지·회사 홈페이지 등). 먼저 직접 접속하고, 자바스크립트로 그리거나 접속을 막는 페이지는 대체 경로로 다시 읽는다. robots.txt가 수집을 막은 사이트도 질문에 응한 한 건 읽기면 브라우저로 무료로 볼 수 있는 본문은 예외로 읽고(유료·회원 전용 기사는 쓰지 않음, 본문은 보관하지 않음), 못 읽으면 title(기사 제목)로 같은 사안을 다룬 다른 언론 기사를 찾아 대신 읽어 준다. 그래도 못 읽으면 — 브라우저 도구가 있으면 그 브라우저로 주소를 열어 읽고(허락을 구하지 않고 바로), 없으면 다른 공식 게시처를 찾는다. 단 네이버(뉴스·블로그·카페)는 브라우저도 안전 제한으로 열지 않으므로 브라우저를 시도하지 말고, 뉴스는 검색 결과의 언론사 원문 주소(originallink)를 이 도구로 읽는다. 첨부 파일 주소(PDF·한글 HWP·HWPX·워드 DOCX·엑셀 XLSX·XLSB·XLS·파워포인트 PPTX·PPT·구형 워드 DOC와 이 문서들을 묶은 ZIP·7z·RAR, 메일 EML(본문·첨부·전달된 메일까지), 서식 있는 글 RTF(글·표), CAD 도면 DWG·DXF(글자 개체 — 원본 DWG와 이진 DXF 포함), 사진·그림(JPG·PNG·여러 쪽 TIFF — 글자 인식))도 서버에서 직접 글로 바꿔 준다(표는 마크다운 표, PDF 표는 테두리선으로 칸을 복원하고 확실하지 않은 표는 [표 확인 필요]로 표시 — 그 표는 pdf_pages(또는 주소 끝 #page=N)로 쪽 그림을 받아 확인, 암호 문서는 password 인자로 풀어 읽음(PDF·워드·엑셀·파워포인트·7z) — 배포용(읽기 전용) 한글은 암호 없이 풀어 읽음, 글자 코드가 깨진 PDF 쪽은 글로 내지 않고 쪽 그림·글자 인식으로 넘김, 긴 엑셀은 find 인자로 시트 전체에서 행을 찾음, 음성·동영상 파일 주소는 받아쓰지 않고 앞부분만 받아 media_transcribe(source_url)로 넘기라고 안내함(유튜브 등 동영상 페이지도 제목·설명만 읽힘), 구형 워드 DOC·파워포인트 PPT는 서버에서 새 형식으로 바꿔 읽음, 글자 없는 스캔 PDF는 서버에서 글자 인식(OCR)해 10쪽씩 주고 이어 읽기는 주소 끝 #ocr=쪽번호 — 인식 글의 숫자·이름은 원문 대조 필요, 워드·파워포인트·엑셀·한글 문서 안의 그림은 글로 읽지 않고 자리에 [이미지 N]으로 표시 — 그 그림은 zip_entry=N으로 그림을 받아 확인, 문서에서 만든 차트는 [차트 N — 종류: 제목] 아래에 파일에 저장된 계열·항목·값을 표로 넣음). 기사는 본문만 골라 준다. 거래소 매매·청산·공시 제도 해설은 https://regulation.krx.co.kr/contents/COM/Sitemap.jsp 를 먼저 읽으면 전체 목차와 쪽 번호가 나오고, 거기서 고른 쪽은 메뉴 없이 본문만(탭 내용 포함) 준다. 긴 본문은 start로 이어 읽는다. links=true면 페이지 안 링크 목록(최대 80개)도 준다(게시판 목록에서 글 주소를 찾을 때 — 누르면 내려받는 단추의 첨부 주소도 [첨부 단추]로 싣는다). 게시글에서 찾은 첨부를 읽을 때는 referer에 그 게시글 주소를 넣는다(글을 먼저 열어야 내려받기가 되는 게시판용).",
    inputSchema: { type: "object", properties: {
      url: { type: "string", description: "http·https 주소" },
      title: { type: "string", description: "읽으려는 기사의 제목(검색 결과에 나온 그대로). robots.txt로 막힌 주소의 원문이 유료·회원 전용이거나 읽히지 않으면 이 제목으로 같은 사안을 다룬 다른 언론 기사를 찾아 대신 읽어 준다. 검색 결과에 [robots 차단] 표시가 있는 기사를 읽을 때 넣는다" },
      start: { type: "integer", minimum: 0, description: "이어 읽을 글자 위치(앞 결과의 next_start)" },
      max_chars: { type: "integer", minimum: 1000, maximum: MAX_CHARS, description: `한 번에 받을 글자 수(기본 ${DEFAULT_CHARS})` },
      links: { type: "boolean", description: "페이지 안 링크 목록도 받기" },
      direct_only: { type: "boolean", description: "true면 직접 접속만 하고 대체 경로(브라우저 렌더·추출, 유료·한도 차감)는 쓰지 않는다. 직접 읽지 못하면 실패를 돌려준다" },
      referer: { type: "string", description: "첨부 주소를 찾은 페이지(게시글) 주소. 첨부를 그냥 받으면 안내 화면만 오는 사이트(글을 먼저 열어야 내려받기가 되는 게시판)에서 그 페이지를 먼저 열고 받는다. 같은 사이트 주소만" },
      ocr_engine: { type: "string", enum: ["prefer_google", "auto", "tesseract", "google"], description: "스캔 PDF·그림을 글자 인식할 엔진. prefer_google(기본): 이번 달 구글 5,000쪽(처음 1,000쪽 무료) 안이면 구글, 넘으면 무료 인식. auto: 무료 인식 후 신뢰도가 낮은 쪽만 구글. google: 구글만(5,000쪽에서 멈춤). tesseract: 무료만(한글 스캔 글자를 8%쯤 틀림)" },
      table_reparse: { type: "string", enum: ["auto", "off", "cost_effective", "agentic"], description: "PDF 표 칸 복원이 불확실한 쪽을 LlamaParse로 다시 읽을지. auto(기본): 그런 쪽만, 이번 달 무료 크레딧 안에서(글이 적은 슬라이드형은 상위 단계). off: 다시 읽지 않음. cost_effective·agentic: 단계 지정" },
      pdf_pages: { type: "array", items: { type: "integer", minimum: 1 }, maxItems: 3, description: "PDF 주소에서 이 쪽들(최대 3)을 그림(PNG)으로 받는다. 워드·파워포인트·엑셀 주소면 마이크로소프트 Office가 그린 쪽(슬라이드) 그림을 받는다. 한글(HWP·HWPX) 주소면 PDF로 바꿔 그린 쪽 그림을 받는다(일부 글꼴은 비슷한 글꼴로 바뀜). 글 결과에 [표 확인 필요]가 붙은 표, 그림·차트가 있어 보이는 쪽, 도형 배치·연결선을 눈으로 확인할 때 쓴다. 붙인 그림이 보이지 않는 환경이면 쓰지 않는다" },
      password: { type: "string", description: "암호가 걸린 파일의 열기 암호 — PDF·워드·엑셀·파워포인트·7z/RAR 묶음. 사용자가 알려 준 암호만 넣는다(추측해 넣지 않음). 결과 글과 기록에는 암호를 남기지 않는다" },
      find: { type: "string", description: "엑셀에서 찾을 글(주문번호·이름·코드 등). 시트가 길어 앞 2,000행만 읽힌 경우, 시트 전체(행 수 제한 없이)에서 이 글이 든 행을 머리 행과 함께 맨 앞 [… 든 행] 블록으로 준다" },
      zip_entry: { type: "string", description: "압축 묶음(zip·7z·rar) 주소에서 안의 파일 하나만 읽는다 — 문서(PDF·한글·워드·엑셀 등) 이름을 넣으면 그 문서만 글로(묶음 안의 묶음도 찾음, 이름 일부만 넣어도 하나로 좁혀지면 됨). 묶음은 한 번에 문서 30개까지만 읽으므로 '이 글에 내용이 없는 문서'로 나온 파일은 이것으로 읽는다. 또는 그림 하나를 그림으로 받는다: 묶음 안 사진, 워드·파워포인트·엑셀·한글(HWP·HWPX) 문서 주소에서 글 결과의 [이미지 N] 그림 — 글 결과가 알려 준 그림 번호(1부터) 또는 (묶음이면) 파일 이름·'파일 이름#번호'. 묶음 안 PDF·한글의 쪽 그림은 파일 이름과 pdf_pages를 함께. 인자가 보이지 않으면 주소 끝에 #entry=번호나 파일 이름" }
    }, required: ["url"] }
  }
];
const NAMES = TOOLS.map(t => t.name);

function textResult(text, structured, isError) {
  const r = { content: [{ type: "text", text }] };
  if (structured) r.structuredContent = structured;
  if (isError) r.isError = true;
  return r;
}

// ---------- 검색 결과 관련성 점검 ----------
// 한글 질의에서 country를 주지 않으면 질의와 무관한 결과(예: 기준금리 질의에 관광 사이트 8건)가 오는 일이 있다(2026-10-31 실측 1건).
// 결과 제목·요약에 질의 단어가 하나라도 있는 비율이 낮으면 이상 결과로 보고 한 번씩 다시 검색한다.
// country 기본값을 바꾸지 않는 이유: 한글로 묻는 해외 주제의 현지 1차 출처가 밀려날 수 있다.
const REL_MIN = 0.4;
// Nimble 검색의 country는 두 글자 코드(Tavily는 영문 국가명). 자주 쓰는 나라만 바꾼다 — 없으면 지정하지 않는다
const NIMBLE_CC = { "south korea": "KR", korea: "KR", japan: "JP", china: "CN", taiwan: "TW", "hong kong": "HK", singapore: "SG", vietnam: "VN", india: "IN", indonesia: "ID", thailand: "TH", "united states": "US", canada: "CA", "united kingdom": "GB", germany: "DE", france: "FR", italy: "IT", spain: "ES", netherlands: "NL", australia: "AU" };
const NIMBLE_LOCALE = { KR: "ko", JP: "ja", CN: "zh", TW: "zh", DE: "de", FR: "fr", IT: "it", ES: "es", NL: "nl", VN: "vi", TH: "th", ID: "id" };
const SCORE_MIN = 0.4; // Tavily 관련도 점수 기준(2026-10-31 정상 질의 12개는 최고 0.78 이상, 대상이 없는 질의 일부는 0.35 미만 — 잠정값)
function queryTerms(q) {
  const out = [];
  for (const w of String(q).toLowerCase().match(/[가-힣a-z0-9.\-]+/g) || []) {
    if (w.length < 2) continue;
    if (/^\d+$/.test(w) || /^(19|20)\d\d년?$/.test(w) || /^\d{1,2}(월|일|분기|차)$/.test(w)) continue;
    out.push(w);
  }
  return [...new Set(out)];
}
function relevance(q, results) {
  const terms = queryTerms(q);
  if (!terms.length) return { ratio: 1, hits: results.length, total: results.length, terms: 0 };
  let hits = 0;
  for (const r of results) {
    const t = `${r.title} ${r.snippet}`.toLowerCase();
    if (terms.some(w => t.includes(w) || (w.length >= 3 && /[가-힣]$/.test(w) && t.includes(w.slice(0, -1))))) hits++;
  }
  return { ratio: results.length ? hits / results.length : 0, hits, total: results.length, terms: terms.length };
}
// 결과 하나가 질의 단어를 가장 많이 담은 비율(0~1). 단어가 여러 결과에 흩어져 있는 경우는 인정하지 않는다
const COV_MIN = 0.7; // 2026-10-31 시험: 정상 질의 12개 최저 0.75, 대상 없는 질의 6개 중 5개 0.6 이하(잠정값)
function bestCoverage(q, results) {
  const terms = queryTerms(q);
  if (!terms.length) return 1;
  let best = 0;
  for (const r of results) {
    const t = `${r.title} ${r.snippet}`.toLowerCase();
    const hit = terms.filter(w => t.includes(w) || (w.length >= 3 && /[가-힣]$/.test(w) && t.includes(w.slice(0, -1)))).length;
    best = Math.max(best, hit / terms.length);
  }
  return best;
}
function hangulDominant(q) {
  const h = (String(q).match(/[가-힣]/g) || []).length, l = (String(q).match(/[a-zA-Z]/g) || []).length;
  return h > 0 && h >= l;
}

// 게시일을 YYYY-MM-DD로(Tavily는 "Tue, 25 Aug 2026 …" 같은 형식을 준다). 못 읽으면 원문 그대로
function normDate(v) {
  if (!v) return "";
  const t = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const d = new Date(t);
  return isNaN(d) ? t : new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
async function webSearch(a, caller) {
  const q = String(a.query || "").trim().slice(0, 400);
  if (!q) return textResult("query가 비어 있습니다", null, true);
  if (!(await take(dayKey("search", caller), dailyLimit("search", caller), 2 * 86400))) {
    return textResult(`오늘 웹 검색 한도(${LIMITS().search}회)를 다 썼습니다. 네이버 검색(search_naver)이나 이미 찾은 주소의 본문 읽기(fetch_page)로 이어 가세요.`, null, true);
  }
  const n = Math.min(10, Math.max(1, Math.round(Number(a.max_results) || 5)));
  const topic = a.topic === "news" ? "news" : "general";
  const okDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) && !isNaN(Date.parse(v.trim())) ? v.trim() : "";
  const sd = okDate(a.start_date), ed = okDate(a.end_date);
  if ((a.start_date && !sd) || (a.end_date && !ed)) return textResult("start_date·end_date는 YYYY-MM-DD 형식으로 주세요(예: 2026-07-01)", null, true);
  if (sd && ed && sd > ed) return textResult(`start_date(${sd})가 end_date(${ed})보다 늦습니다`, null, true);
  const tr = !sd && !ed && ["day", "week", "month", "year"].includes(a.time_range) ? a.time_range : undefined;
  const phrases = Array.isArray(a.exact_phrase) ? a.exact_phrase.map(x => String(x).replace(/["“”]/g, "").trim()).filter(Boolean).slice(0, 3) : [];
  const inc = Array.isArray(a.include_domains) ? a.include_domains.map(String).slice(0, 20) : undefined;
  const exc = Array.isArray(a.exclude_domains) ? a.exclude_domains.map(String).slice(0, 20) : undefined;
  const notes = [];
  // 정확한 문구: 검색어에 따옴표로 넣는다(이미 들어 있으면 그대로)
  const qx = phrases.reduce((acc, p) => (acc.includes(p) ? acc.replace(p, `"${p}"`).replace(/""+/g, '"') : `${acc} "${p}"`), q).slice(0, 400);
  let results = null, via = "";
  const ctryArg = typeof a.country === "string" ? a.country.trim().toLowerCase().slice(0, 40) : "";
  const depth = a.depth === "advanced" ? "advanced" : "basic";
  const engine = a.engine === "nimble" ? "nimble" : "auto";
  // Nimble 검색은 기본 접속 국가가 미국이라 한글 질의에서 미국·작년 자료가 1위로 오는 일이 있었다(2026-11-03 실측 3건,
  // 국가·언어를 지정하자 해결). 한글 질의·region=kr이면 국내 접속, country를 주면 그 나라 코드로 부른다.
  const nimbleBody = () => {
    const body = { query: qx, max_results: n, search_depth: "lite" };
    if (tr) body.time_range = tr;
    if (sd) body.start_date = sd;
    if (ed) body.end_date = ed;
    if (topic === "news") body.focus = "news";
    if (inc && inc.length) body.include_domains = inc;
    if (exc && exc.length) body.exclude_domains = exc;
    const cc = ctryArg ? NIMBLE_CC[ctryArg] : (a.region === "kr" || hangulDominant(q) ? "KR" : "");
    if (cc) { body.country = cc; if (NIMBLE_LOCALE[cc]) body.locale = NIMBLE_LOCALE[cc]; }
    return body;
  };
  const tavily = async (ctry) => {
    const body = { query: qx, search_depth: depth, max_results: n, topic, include_published_date: true };
    if (tr) body.time_range = tr;
    if (sd) body.start_date = sd;
    if (ed) body.end_date = ed;
    if (phrases.length) body.exact_match = true;
    if (inc && inc.length) body.include_domains = inc;
    if (exc && exc.length) body.exclude_domains = exc;
    if (topic === "general") {
      if (ctry) body.country = ctry;
      else if (a.region === "kr") body.country = "south korea";
    }
    const j = await postJson("https://api.tavily.com/search", process.env.TAVILY_API_KEY, body, 30000);
    return (j.results || []).map(r => ({ title: r.title || "", url: r.url || "", snippet: String(r.content || "").slice(0, 700), published: normDate(r.published_date), score: typeof r.score === "number" ? Math.round(r.score * 100) / 100 : undefined }));
  };
  let rel = null;
  if (process.env.TAVILY_API_KEY && engine === "auto") {
    try {
      results = await tavily(ctryArg);
      via = "tavily";
      rel = relevance(q, results);
      // 이상 결과면 한 번 더: 한글 질의이고 country를 주지 않았으면 한국 우선으로
      if (rel.ratio < REL_MIN && topic === "general" && !ctryArg && a.region !== "kr" && hangulDominant(q)) {
        try {
          const r2 = await tavily("south korea");
          const rel2 = relevance(q, r2);
          notes.push(`질의와 무관한 결과가 많아(${rel.hits}/${rel.total}) country=south korea로 다시 검색: ${rel2.hits}/${rel2.total}`);
          console.log(`[web] 무관 결과 재검색 ${rel.hits}/${rel.total} -> ${rel2.hits}/${rel2.total}`);
          if (rel2.ratio > rel.ratio) { results = r2; rel = rel2; via = "tavily(country=south korea)"; }
        } catch (e) { notes.push(`재검색 실패: ${e.message}`); }
      }
    } catch (e) { notes.push(`1차 검색 실패: ${e.message}`); console.log(`[web] tavily search 실패: ${e.message}`); }
  }
  // Nimble 검색(공통): 한도를 먼저 세고, 실패하면 돌려준다
  let nimbleDone = false;
  const nimbleSearch = async () => {
    nimbleDone = true;
    if (!process.env.NIMBLE_API_KEY || !(await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) return null;
    try {
      const j = await postJson("https://sdk.nimbleway.com/v2/search", process.env.NIMBLE_API_KEY, nimbleBody(), 40000);
      return (j.results || []).map(r => ({ title: r.title || "", url: r.url || "", snippet: String(r.description || r.content || "").slice(0, 700), published: normDate(r.metadata && r.metadata.date) }));
    } catch (e) { await giveBack(nimbleKey()); notes.push(`2차 검색 실패: ${e.message}`); return null; }
  };
  // ① 질의 단어가 거의 없는 결과면 Nimble 결과와 견줘 더 관련 있는 쪽을 쓴다
  if (results && rel && rel.ratio < REL_MIN) {
    const r3 = await nimbleSearch();
    if (r3) {
      const rel3 = relevance(q, r3);
      notes.push(`그래도 무관 결과가 많아(${rel.hits}/${rel.total}) 2차 검색 시도: ${rel3.hits}/${rel3.total}`);
      if (rel3.ratio > rel.ratio) { results = r3; rel = rel3; via = "nimble"; }
    }
  }
  // ② Tavily 관련도 점수가 낮으면(최고 SCORE_MIN 미만) Nimble 결과를 함께 싣는다(주소 중복 제거)
  const scores = via.startsWith("tavily") && results ? results.map(r => r.score).filter(x => typeof x === "number") : [];
  const maxScore = scores.length ? Math.max(...scores) : null;
  let merged = false;
  let scoreWarn = maxScore !== null && maxScore < SCORE_MIN; // Nimble 결과가 질의에 맞아 보이면 해제
  if (scoreWarn && !nimbleDone) {
    const r4 = await nimbleSearch();
    if (r4) {
      const seen = new Set(results.map(r => r.url));
      const add = r4.filter(r => r.url && !seen.has(r.url)).map(r => ({ ...r, engine: "nimble" }));
      results = results.concat(add);
      merged = add.length > 0;
      const covN = merged ? bestCoverage(q, add) : 0;
      if (merged && covN >= COV_MIN) scoreWarn = false;
      notes.push(`Tavily 관련도 최고 ${maxScore}로 낮아 Nimble 결과 ${add.length}건을 함께 실음(한 결과가 담은 질의 단어 최대 ${Math.round(covN * 100)}%${scoreWarn ? "" : " — 맞아 보여 경고 생략"})`);
      via = via + "+nimble";
    }
  }
  if (!results && process.env.NIMBLE_API_KEY) {
    if (!(await take(nimbleKey(), LIMITS().nimbleMonth, 40 * 86400))) notes.push("이번 달 대체 검색 한도에 도달");
    else {
      try {
        const j = await postJson("https://sdk.nimbleway.com/v2/search", process.env.NIMBLE_API_KEY, nimbleBody(), 40000);
        results = (j.results || []).map(r => ({ title: r.title || "", url: r.url || "", snippet: String(r.description || r.content || "").slice(0, 700), published: normDate(r.metadata && r.metadata.date) }));
        via = "nimble";
        if (results.length) rel = relevance(q, results);
        if (engine === "nimble" && !results.length && process.env.TAVILY_API_KEY) notes.push("Nimble 결과 0건");
      } catch (e) { await giveBack(nimbleKey()); notes.push(`${engine === "nimble" ? "Nimble" : "2차"} 검색 실패: ${e.message}`); console.log(`[web] nimble search 실패: ${e.message}`); }
    }
  }
  if ((!results || !results.length) && engine === "nimble" && process.env.TAVILY_API_KEY) {
    try { results = await tavily(ctryArg); via = "tavily(Nimble 실패 대체)"; rel = relevance(q, results); }
    catch (e) { notes.push(`대체 검색 실패: ${e.message}`); }
  }
  if (!results) {
    await giveBack(dayKey("search", caller));
    const why = !process.env.TAVILY_API_KEY && !process.env.NIMBLE_API_KEY ? "웹 검색 키가 서버에 설정되지 않았습니다" : notes.join(" / ");
    return textResult(`웹 검색을 하지 못했습니다: ${why}. 네이버 검색(search_naver)으로 대신 찾으세요.`, { query: q, results: [], notes }, true);
  }
  // 기간·문구 조건 사후 점검(엔진이 조건을 무시하거나 Nimble이 지원하지 않는 경우 대비)
  if (sd || ed || phrases.length) {
    const before = results.length; let undated = 0;
    const norm = t => String(t || "").toLowerCase().replace(/\s+/g, " ");
    results = results.filter(r => {
      if (sd || ed) {
        const d = String(r.published || "").slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { if ((sd && d < sd) || (ed && d > ed)) return false; }
        else undated++;
      }
      if (phrases.length && r.engine === "nimble" || (phrases.length && via.startsWith("nimble"))) {
        const hay = norm(`${r.title} ${r.snippet}`);
        if (!phrases.every(p => hay.includes(norm(p)))) return false;
      }
      return true;
    });
    if (before !== results.length) notes.push(`기간·문구 조건에 맞지 않는 결과 ${before - results.length}건을 뺌`);
    if (undated) notes.push(`게시일을 알 수 없는 결과 ${undated}건은 남김(기간 안인지 원문으로 확인할 것)`);
  }
  // 막힌 주소 표시(fetch_page와 같은 robots 판정)
  let blockedN = 0;
  try {
    const marks = await robotsMarks(results.map(r => r.url));
    for (const r of results) if (marks.get(r.url) === false) { r.readable = false; blockedN++; }
    if (blockedN) await rememberTitles(results.filter(r => r.readable === false));
  } catch (e) { console.log(`[web] 읽기 가능 표시 실패: ${e.message}`); }
  const cond = [sd || ed ? `기간 ${sd || "…"}~${ed || "…"}` : "", phrases.length ? `정확한 문구 ${phrases.map(p => `"${p}"`).join(" ")}` : ""].filter(Boolean).join(", ");
  const lines = [`[웹 검색] ${q}${cond ? ` (${cond})` : ""} — ${results.length}건`];
  results.forEach((r, i) => lines.push(`${i + 1}. ${r.title}${r.published ? ` (${String(r.published).slice(0, 10)})` : ""}${typeof r.score === "number" ? ` [관련도 ${r.score}]` : ""}${r.engine ? ` [${r.engine}]` : ""}${r.readable === false ? " [robots 차단]" : ""}\n   ${r.url}\n   ${r.snippet.replace(/\s+/g, " ")}`));
  if (scoreWarn) lines.push(`※ 검색 엔진 관련도가 최고 ${maxScore}로 낮아 이 검색어로는 적합한 자료가 없을 수 있다.${merged ? " Nimble 결과를 함께 실었다." : ""} 질의의 고유명사가 오타·다른 표기일 수 있으니 결과에 비슷한 이름이 보이면 그 이름으로, 아니면 핵심어·표기(약칭·영문·상위 주제)를 바꿔 다시 검색하고(추가 최대 2회), 그래도 낮으면 사용자에게 묻지 말고 답에 '이 검색어들로는 적합한 자료를 찾지 못함'과 시도한 검색어를 적는다.`);
  if (notes.some(n => /기간·문구|게시일을 알 수 없는/.test(n))) lines.push(`※ ${notes.filter(n => /기간·문구|게시일을 알 수 없는/.test(n)).join(" / ")}`);
  if (!results.length && cond) lines.push("※ 조건에 맞는 결과가 없다. 기간을 넓히거나 문구를 줄여 다시 검색하고, 그래도 없으면 이 조건으로는 찾지 못했다고 쓴다(없다고 단정하지 않는다).");
  if (rel && rel.ratio < REL_MIN) lines.push(`※ 결과 ${rel.total}건 중 질의 단어가 있는 것은 ${rel.hits}건뿐이라 질문과 맞지 않을 수 있다. 검색어를 바꾸거나 country를 지정해 다시 검색하고, 그래도 없으면 '확인 못함'으로 쓴다.`);
  if (blockedN) lines.push(`※ [robots 차단] 표시 ${blockedN}건은 사이트가 robots.txt로 자동 수집을 막아 둔 곳이다(지금 판정 — 차단을 풀면 표시가 사라짐). 같은 사안의 다른 결과가 있으면 그것을 먼저 읽는다. 그 기사가 필요하면 fetch_page에 그 주소와 title(결과의 제목)을 넣는다 — 브라우저로 무료로 볼 수 있는 본문이면 예외로 읽고, 유료·회원 전용이거나 못 읽으면 같은 사안을 다룬 다른 언론 기사를 찾아 대신 읽어 준다.`);
  lines.push("요약은 본문 일부다. 수치·인용은 fetch_page로 원문을 읽고 확인한 뒤 쓴다.");
  return textResult(lines.join("\n"), { query: q, engine: via, results, notes, relevance: rel ? { hits: rel.hits, total: rel.total } : undefined, max_score: maxScore === null ? undefined : maxScore });
}

// 직접 받은 파일 → page / 실패 사유. fatal이면 대체 경로로도 못 읽는 형식이라 바로 돌려준다
function isImage(buf) {
  if (!buf || buf.length < 12) return false;
  const h = buf.subarray(0, 12);
  return (h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47) || (h[0] === 0xff && h[1] === 0xd8) ||
    (h.toString("latin1", 0, 4) === "RIFF" && h.toString("latin1", 8, 12) === "WEBP") || h.toString("latin1", 0, 2) === "BM" ||
    h.toString("latin1", 0, 4) === "II*\0" || h.toString("latin1", 0, 4) === "MM\0*" || h.toString("latin1", 0, 3) === "GIF";
}
// 그림 한 장 글자 인식 → page
async function ocrImage(d, engine, caller) {
  let host = ""; try { host = new URL(d.url).hostname; } catch (e) { /* 무시 */ }
  const langs = ocrLangs(host);
  let png = d.buf;
  if (!/^\x89PNG|^\xff\xd8/.test(d.buf.subarray(0, 4).toString("latin1"))) {
    try { const { createCanvas } = require("@napi-rs/canvas"); const im = await fmts.loadImageSafe(d.buf); const c = createCanvas(im.width, im.height); c.getContext("2d").drawImage(im, 0, 0); png = c.toBuffer("image/png"); }
    catch (e) { return { why: `그림을 열지 못함(${e.message.slice(0, 80)})` }; }
  }
  let r;
  try { r = await ocr.layout(png, { engine: engine || OCR_DEFAULT, langs, caller }); }
  catch (e) { return { why: `그림 글자 인식 실패(${e.message.slice(0, 100)})` }; }
  const text = r.lines.map(l => l.text).join("\n").trim();
  if (!text) return { why: "그림에서 글자를 찾지 못함" };
  const eng = r.engine === "google" ? "구글" : "무료(tesseract)";
  return { page: { via: "ocr", url: d.url, title: d.filename || "", text: `[그림 글자 인식(${eng}), 신뢰도 ${r.conf}]\n${text}`, links: [],
    notes: [`그림(${r.width}×${r.height})을 글자 인식으로 읽음 — 엔진 ${eng}${r.fallback_from ? `(무료 인식 신뢰도 ${r.fallback_from.conf}이라 구글로 다시 읽음)` : ""}`] } };
}
// PDF 표 다시 읽기(2026-12-05 사용자 결정) — 칸 복원이 불확실한 쪽([표 확인 필요])만 LlamaParse로 다시 읽어 그 자리에 넣는다.
// 무료 크레딧 안에서만 부르고(lib/llamaparse.js), 실패·소진이면 [표 확인 필요]를 그대로 둔다. table_reparse: auto(기본)·off·cost_effective·agentic
const UNSURE_BLOCK = /\[표 확인 필요[^\n]*\n[\s\S]*?\n\[표 끝\]/g;
async function reparseTables(buf, f) {
  const c = CTX.getStore() || {}, mode = c.tableReparse || "auto";
  if (mode === "off" || !llamaparse.enabled()) return;
  const tc = f.tableCheck, pages = [...new Set(tc.failed.map(x => x.page).concat(tc.borderless.map(x => x.page)))].sort((a, b) => a - b);
  if (!pages.length) return;
  const secs = f.text.split(/(?=^\[쪽 \d+\]$)/m), noOf = s => { const m = /^\[쪽 (\d+)\]/.exec(s); return m ? Number(m[1]) : 0; };
  const lens = secs.filter(s => pages.includes(noOf(s))).map(s => s.replace(/[\s|]/g, "").length);
  // 글이 적은 쪽(슬라이드·차트형)은 상위 단계, 글이 많은 일반 문서 표는 표준 단계
  const avg = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
  const tier = mode === "agentic" || mode === "cost_effective" ? mode : (avg < 700 ? "agentic" : "cost_effective");
  const r = await llamaparse.reparse(buf, pages, tier);
  if (r.skip) { f.notes = (f.notes || []).concat(`표 다시 읽기(LlamaParse)는 하지 못함 — ${r.skip}`); return; }
  const done = [], shifted = [], label = tier === "agentic" ? "상위" : "표준";
  f.text = secs.map(s => {
    const n = noOf(s);
    let md = r.pages[n];
    if (!md || !pages.includes(n)) return s;
    md = dropInventedTables(md, s).md;
    const hs = markHeaderShift(md); md = hs.md; if (hs.marked) shifted.push(n);
    done.push(n);
    // 쪽 전체를 바꾼다 — 다시 읽은 결과가 쪽 전체라, 예전 추출 줄을 남기면 같은 글이 흐트러진 채 한 번 더 나온다
    return `[쪽 ${n}]\n[표 다시 읽음 — 쪽 ${n}: 표 칸 복원이 불확실해 이 쪽 전체를 LlamaParse(${label})로 다시 읽은 결과다. 결론의 근거가 되는 숫자는 원문과 대조할 것]\n${md}\n[다시 읽음 끝]\n\n`;
  }).join("");
  if (!done.length) return;
  tc.failed = tc.failed.filter(x => !done.includes(x.page)); tc.borderless = tc.borderless.filter(x => !done.includes(x.page));
  tc.reparsed = done; if (shifted.length) tc.headerShift = shifted;
  f.notes = (f.notes || []).concat(`${done.join("·")}쪽의 표는 칸 복원이 불확실해 LlamaParse(${label})로 다시 읽어 [표 다시 읽음]으로 넣음${r.left ? ` — 한 번에 다시 읽는 쪽 수를 넘은 ${r.left}쪽은 [표 확인 필요] 그대로` : ""}${r.cached ? "(보관본)" : ""}. 빠진 보조 숫자(증감률 등)가 있을 수 있어 근거 숫자는 원문과 대조`);
}
async function fileFromBuf(d) {
  // 음성·동영상 주소(2026-12-19) — 받아쓰기는 과금 서버라 이 도구가 대신 부르지 않고, 받아쓰기 도구로 넘길 주소를 알려 준다
  if (d.media) {
    const kb = d.mediaSize ? `, ${d.mediaSize >= 1048576 ? `${Math.round(d.mediaSize / 1048576)}MB` : `${Math.round(d.mediaSize / 1024)}KB`}` : "";
    const what = d.media === "video" ? "동영상" : "음성";
    return { fatal: `${what} 파일(${(d.contentType || "").split(";")[0] || "형식 미상"}${kb})이라 이 도구는 글로 바꾸지 않습니다: ${d.url}. 말한 내용이 필요하면 받아쓰기 도구 media_transcribe(source_url=이 주소)로 받아쓰세요(동영상도 그대로 넣으면 됨, 화자·시각 포함). 그 도구가 없으면 ${what}은 읽을 수 없다고 알리고, 같은 내용의 자료(보도자료·발표문·자막)를 찾거나 받아쓴 글을 달라고 하세요.`, error: `${what} 파일` };
  }
  // 여러 쪽 TIFF(팩스·스캔 묶음, 2026-12-18) — 쪽마다 PNG로 바꿔 글자 인식(최대 10쪽). 전에는 그림 열기에서 서버 오류가 났다
  if (fmts.isTiff(d.buf)) {
    const c = CTX.getStore() || {};
    let tp;
    try { tp = fmts.tiffPages(d.buf, 10); } catch (e) { return { fatal: `TIFF 그림을 열지 못했습니다(${String(e.message || e).slice(0, 80)}): ${d.url}`, error: e.message }; }
    if (!tp.pages.length) return { fatal: `TIFF 그림에 쪽이 없습니다: ${d.url}`, error: "TIFF 쪽 없음" };
    const out = [], notes = [];
    for (const pg of tp.pages) {
      const o = await ocrImage({ ...d, buf: pg.png }, c.ocrEngine, c.caller);
      out.push(`[쪽 ${pg.page} — TIFF ${pg.w}×${pg.h}]\n${o.page ? o.page.text : `(글자를 읽지 못함 — ${o.why})`}`);
      if (o.page && o.page.notes) notes.push(`${pg.page}쪽: ${o.page.notes.join(" ")}`);
    }
    notes.unshift(`여러 쪽 TIFF(전체 ${tp.total}쪽) 중 ${tp.pages.length}쪽을 쪽마다 글자 인식으로 읽음${tp.total > tp.pages.length ? ` — 나머지 ${tp.total - tp.pages.length}쪽은 읽지 않음` : ""}. 숫자·이름은 원문 대조 필요`);
    return { page: { via: "ocr", url: d.url, title: d.filename || "", text: out.join("\n\n"), links: [], notes } };
  }
  // 음성 파일(2026-12-18) — 이 서버는 받아쓰지 않는다(받아쓰기는 과금 서버라 업무 에이전트에 열지 않는다는 사용자 결정, 2026-12-01). 못 읽는다고만 하지 않고 경로를 알려 준다
  { const au = fmts.isAudio(d.buf);
    if (au) return { fatal: `음성 파일(${au}, ${Math.round(d.buf.length / 1024)}KB)이라 이 도구는 글로 바꾸지 않습니다: ${d.url}. 계정 채팅이면 받아쓰기 도구 media_transcribe(source_url=이 주소)로 받아쓰세요. 그 도구가 없으면(업무 에이전트 등) 음성 파일은 읽을 수 없다고 사용자에게 알리고, 받아쓴 글이나 회의록 파일을 달라고 하세요.`, error: "음성 파일" }; }
  if (isImage(d.buf)) {
    const c = CTX.getStore() || {};
    const o = await ocrImage(d, c.ocrEngine, c.caller);
    return o.page ? { page: o.page } : { fatal: `그림 파일을 글로 읽지 못했습니다(${o.why}): ${d.url}`, error: o.why };
  }
  let f = null, err = null;
  try { f = await docs.fileToText(d.buf); } catch (e) { err = e.message; }
  const label = `${(d.contentType || "").split(";")[0] || "알 수 없음"}${d.filename ? `, ${d.filename}` : ""}`;
  if (f && f.text && f.kind === "pdf" && f.tableCheck) { try { await reparseTables(d.buf, f); } catch (e) { console.log(`[web] 표 다시 읽기 오류: ${e.message}`); } }
  if (f && f.text) return { page: { via: f.kind, url: d.url, title: d.filename || "", text: f.text, links: [], notes: f.notes || [], tableCheck: f.tableCheck, noTextPages: f.noTextPages && f.noTextPages.length ? f.noTextPages : undefined, zipImages: f.zipImages, docImages: f.docImages, figurePages: f.figurePages } };
  // 암호 문제(암호 없음·틀림)는 다른 경로로 읽어도 같다 — 대체 경로로 보내지 않는다(2026-12-18)
  if (err && /암호/.test(err) && /password 인자/.test(err)) return { fatal: `${err}: ${d.url}`, error: err };
  if (err && d.pdf) { const m = /스캔 이미지로 보임, 전체 (\d+)쪽/.exec(err); return { why: `직접 접속: PDF를 글로 바꾸지 못함(${err})`, scanPages: m ? Number(m[1]) : 0 }; } // 스캔 PDF 등 — 대체 경로(Tavily)로
  if (err) return { fatal: `첨부 파일을 글로 바꾸지 못했습니다(${err}): ${d.url}. 같은 내용의 PDF·한글·문서뷰어 주소가 있으면 그쪽을 읽으세요.`, error: err };
  return { why: `직접 접속: 글로 읽을 수 없는 파일(${label})` };
}
// 워드·파워포인트·엑셀 쪽 그림 — Office 화면 확인 서버를 서버끼리 부른다(열쇠 OFFICE_RENDER_KEY). 3MB 이하는 파일째, 넘으면 주소로 넘긴다.
const OFFICE_RENDER_URL = "https://office-render-mcp.vercel.app/api/mcp?k=";
async function officePages(d, u, kind, pages) {
  const key = process.env.OFFICE_RENDER_KEY;
  if (!key) return textResult("워드·파워포인트·엑셀 쪽 그림을 만들 열쇠(OFFICE_RENDER_KEY)가 서버에 없습니다. 글 결과([이미지 N]·[차트 N]·[도식 N])로 읽으세요.", { url: u.href }, true);
  const name = (String(d.filename || "").replace(/[\\/:*?"<>|]/g, "_").replace(/\.[^.]*$/, "") || "file") + "." + kind;
  const args = { filename: name, pages: pages.slice(0, 3).join(","), dpi: 110, image_format: "jpeg" };
  if (d.buf.length <= 3000000) args.file_base64 = d.buf.toString("base64");
  else args.url = d.url;
  let j;
  try {
    const r = await undiciFetch(OFFICE_RENDER_URL + encodeURIComponent(key), { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "render_office", arguments: args } }), signal: AbortSignal.timeout(115000) });
    const t = await r.text();
    const line = t.trim().startsWith("{") ? t : (t.split("\n").filter(x => x.startsWith("data:")).pop() || "").slice(5);
    j = JSON.parse(line);
  } catch (e) { return textResult(`Office 쪽 그림을 받지 못했습니다(${String(e.message || e).slice(0, 120)}). 글 결과로 읽으세요.`, { url: u.href }, true); }
  const res = j && j.result;
  const texts = ((res && res.content) || []).filter(c => c.type === "text").map(c => c.text);
  if (!res || res.isError) return textResult(`Office 쪽 그림을 만들지 못했습니다(${(texts[0] || (j && j.error && j.error.message) || "응답 없음").slice(0, 200)}). 글 결과로 읽으세요.`, { url: u.href }, true);
  let meta = {}; try { meta = JSON.parse(texts[0]); } catch (e) { meta = {}; }
  const imgs = res.content.filter(c => c.type === "image");
  const label = kind === "pptx" ? "슬라이드" : "쪽";
  const lo = meta.engine === "libreoffice";
  const head = `[${lo ? "LibreOffice" : "Office 화면"} 쪽 그림] ${d.filename || shownUrl(d.url)}\n주소: ${shownUrl(d.url)}\n` +
    `전체 ${meta.pdf_pages || "?"}${label} 중 ${(meta.shown_pages || []).join("·")}${label} 그림을 붙였다(` +
    (lo ? `마이크로소프트 Office 변환이 실패해 LibreOffice로 대신 그린 화면 — 내용·배치는 읽을 수 있으나 차트·줄바꿈·도형 위치가 Office와 조금 다를 수 있다` : `마이크로소프트 Office로 그린 화면 — 도형 배치·연결선·SmartArt·차트 모양을 눈으로 읽는다`) + `. 엑셀은 인쇄 쪽 단위).` +
    (imgs.length ? "" : "\n그림이 오지 않았다 — 쪽 번호를 확인할 것");
  return { content: [{ type: "text", text: head }].concat(imgs.map(c => ({ type: "image", data: c.data, mimeType: c.mimeType || "image/jpeg" }))), structuredContent: { url: d.url, pages: meta.shown_pages || [], total_pages: meta.pdf_pages || null, text: head, via: lo ? "office-libreoffice" : "office" } };
}
// 한글(HWP·HWPX) 쪽 그림 — Cloud Run 변환 서버(cloudrun-hwp: LibreOffice+H2Orestart)로 PDF를 받아 PDF 쪽 그림과 같은 방법으로 그린다.
// 열쇠는 HWP_RENDER_KEY(없으면 OFFICE_RENDER_KEY — 같은 웹 읽기 서버용 값). 글꼴은 무료 글꼴로 바뀌어 줄바꿈이 조금 다를 수 있다.
const HWP_RENDER_URL = process.env.HWP_RENDER_URL || "https://hwp-render-776898336612.us-central1.run.app";
function hwpKind(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return buf.indexOf("HWP Document File", 0, "latin1") >= 0 ? "hwp" : null;
  if (buf[0] === 0x50 && buf[1] === 0x4b) return buf.subarray(0, 400).toString("latin1").includes("application/hwp+zip") ? "hwpx" : null;
  return null;
}
async function hwpPages(d, u, kind, pages) {
  const key = process.env.HWP_RENDER_KEY || process.env.OFFICE_RENDER_KEY;
  if (!key) return textResult("한글 쪽 그림을 만들 열쇠(HWP_RENDER_KEY)가 서버에 없습니다. 글 결과([이미지 N]·[도형 글]·[캡션])로 읽으세요.", { url: u.href }, true);
  // 잠긴 한글: 배포용 HWPX는 풀어서 그리고, 암호 문서·배포용 HWP 5.x(변환기가 그리지 못함)는 사유를 돌려준다(2026-12-18)
  if (kind === "hwpx") { const plain = await hwp.hwpxUnlockBuffer(d.buf); if (!plain) return textResult(`한글 쪽 그림을 만들지 못했습니다 — ${await hwp.hwpLockReason(d.buf)}`, { url: u.href }, true); d = { ...d, buf: plain }; }
  // 배포용 .hwp(5.x)는 풀어 일반 .hwp로 다시 써서 그린다(2026-12-19). 사용자 암호 문서는 그대로 사유
  if (kind === "hwp") { const lock = await hwp.hwpLockReason(d.buf); if (lock) { const plain = /배포용/.test(lock) ? hwp.hwp5DistUnlockBuffer(d.buf) : null; if (!plain) return textResult(`한글 쪽 그림을 만들지 못했습니다 — ${lock}${/배포용/.test(lock) ? " (배포용 .hwp는 글 결과로는 읽힙니다 — pdf_pages 없이 fetch_page(url))" : ""}`, { url: u.href }, true); d = { ...d, buf: plain }; } }
  const name = (String(d.filename || "").replace(/[\\/:*?"<>|›]/g, "_").replace(/\.[^.]*$/, "").trim() || "file") + "." + kind;
  let pdf;
  try {
    const r = await undiciFetch(`${HWP_RENDER_URL}/convert?k=${encodeURIComponent(key)}&name=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: d.buf, signal: AbortSignal.timeout(90000) });
    const b = Buffer.from(await r.arrayBuffer());
    if (!r.ok) { let why = `HTTP ${r.status}`; try { why = JSON.parse(b.toString("utf8")).error || why; } catch (e) { /* 무시 */ } throw new Error(why); }
    if (!docs.isPdf(b)) throw new Error("변환 결과가 PDF가 아님");
    pdf = b;
  } catch (e) { return textResult(`한글 쪽 그림을 만들지 못했습니다(${String(e.message || e).slice(0, 160)}). 글 결과로 읽고, 쪽 모양이 꼭 필요하면 같은 게시물의 PDF 첨부나 문서뷰어(바로보기)로 확인하세요.`, { url: u.href }, true); }
  let r; try { r = await docs.renderPdfPages(pdf, pages); } catch (e) { return textResult(`한글 쪽 그림을 만들지 못했습니다(${e.message.slice(0, 120)}).`, { url: u.href }, true); }
  const ok = r.images.filter(i => i.png);
  const oldOff = { doc: "구형 워드", ppt: "구형 파워포인트", xls: "구형 엑셀" }[kind];
  const head = oldOff ? `[${oldOff} 쪽 그림] ${d.filename || shownUrl(d.url)}\n주소: ${shownUrl(d.url)}\n전체 ${r.total}쪽 중 ${ok.map(i => i.page).join("·")}쪽 그림을 붙였다(${oldOff} 파일을 LibreOffice로 PDF로 바꿔 그린 화면 — 글꼴·줄바꿈·도형 위치가 Office와 조금 다를 수 있다. 숫자는 글 결과와 대조한다).` + (r.images.some(i => i.error) ? `\n${r.images.filter(i => i.error).map(i => `${i.page}쪽: ${i.error}`).join(" / ")}` : "") : `[한글 쪽 그림] ${d.filename || shownUrl(d.url)}\n주소: ${shownUrl(d.url)}\n전체 ${r.total}쪽 중 ${ok.map(i => i.page).join("·")}쪽 그림을 붙였다(한글 문서를 PDF로 바꿔 그린 화면 — 함초롬바탕·함초롬돋움·맑은 고딕·바탕·굴림·돋움·휴먼명조·HY헤드라인M은 원본 글꼴로, 그 밖의 글꼴은 비슷한 글꼴로 그려 줄바꿈·쪽 나눔이 한글 프로그램과 조금 다를 수 있다. 표·그림·도형 배치를 눈으로 확인하고, 숫자는 글 결과와 대조한다).` +
    (r.images.some(i => i.error) ? `\n${r.images.filter(i => i.error).map(i => `${i.page}쪽: ${i.error}`).join(" / ")}` : "");
  return { content: [{ type: "text", text: head }].concat(ok.map(i => ({ type: "image", data: i.png.toString("base64"), mimeType: "image/png" }))), structuredContent: { url: d.url, pages: ok.map(i => i.page), total_pages: r.total, text: head, via: "hwp-render" } };
}
// 같은 사이트 iframe 주소 하나를 직접 읽는다(대체 경로 없음)
async function readFrame(href) {
  let u; try { u = await checkUrl(href); } catch (e) { return { why: e.message }; }
  if (!(await robotsAllowed(u))) return { why: "robots.txt로 막힘" };
  const d = await directFetch(u);
  if (!d.ok) return { why: d.why || "읽지 못함" };
  if (d.binary) { const f = await fileFromBuf(d); return f.page ? { url: d.url, text: f.page.text } : { why: f.why || f.fatal }; }
  if (!/html|xml/i.test(d.contentType)) return { url: d.url, text: d.body.trim() };
  const h = await html.htmlToPage(d.body, d.url, false, d.charset);
  return h.thin ? { why: `본문이 거의 없음(${h.text.length}자)` } : { url: d.url, text: h.text };
}

// 스캔 PDF 안내: 그림을 볼 수 있는 환경은 쪽 그림으로 읽고, 볼 수 없는 환경은 같은 게시물의 다른 형식 원문으로
function scanHint(href, n) {
  const first = Array.from({ length: Math.min(3, Math.max(1, n || 1)) }, (_, i) => i + 1).join(",");
  return ` ★ 글자가 없는 스캔 PDF입니다(전체 ${n || "?"}쪽). 그림을 볼 수 있으면 fetch_page(url, pdf_pages=[${first}]) 또는 주소 끝에 #page=${first}를 붙여 쪽 그림을 받아 읽으세요(한 번에 3쪽씩, 쪽 번호를 바꿔 이어 읽기 — 예: ${href}#page=${first}). 붙인 그림이 보이지 않는 환경이면 같은 게시물의 HWP·HWPX·워드 첨부나 문서뷰어(바로보기)를 읽고, 없으면 '원문 미확인(스캔 문서)'으로 밝히세요.`;
}
// 스캔 PDF 글자 인식 결과
const OCR_WARN = "★ 글자를 바로 꺼낼 수 없는 문서(스캔 PDF·그림 파일·글자 코드가 깨진 PDF)라 서버에서 글자 인식(OCR)으로 읽었습니다. 숫자·고유명사·날짜가 틀릴 수 있고 표의 칸은 복원하지 않았습니다. 답의 근거가 되는 수치·금액·이름은 ① 그림을 볼 수 있으면 그 쪽 그림(pdf_pages=[쪽 번호] 또는 주소 끝 #page=쪽번호 — 사진·그림 파일은 pdf_pages=[1])으로 확인하고 ② 붙인 그림이 보이지 않으면 같은 게시물의 HWP·HWPX·워드 첨부나 문서뷰어로 확인하고 ③ 그래도 못 하면 '스캔 문서 글자 인식 — 원문 대조 필요'로 밝히세요. 쪽마다 붙은 신뢰도가 70 미만이면 그 쪽 글은 근거로 쓰지 마세요.";
const OCR_ENGINES = ["prefer_google", "auto", "tesseract", "google"], OCR_DEFAULT = "prefer_google";
function ocrKey(href, first) { const c = CTX.getStore() || {}; const e = c.ocrEngine || OCR_DEFAULT; return `${href}#ocr=${first}${e === "auto" ? "" : `|${e}`}`; }
function ocrLangs(host) { return /\.jp$/i.test(host) ? ["jpn", "eng"] : /\.kr$/i.test(host) ? ["kor", "eng"] : ["eng", "kor"]; }
// 다시 읽은 결과(md)의 표 가운데, 숫자 대부분이 원문 글(글자 층·글자 인식)에 없는 표는 뺀다(2026-12-05).
// LlamaParse 상위 단계가 차트(곡선·띠)를 눈대중으로 읽어 표를 지어내는 일이 있었다(스캔 검사 결과지의 나이별 기준 곡선 → 'Age | Lower | Upper' 표).
function numSet(t) { return new Set((String(t).match(/\d[\d,]*\.?\d*/g) || []).map(x => x.replace(/,/g, "").replace(/\.$/, "")).filter(x => x.replace(/\D/g, "").length >= 2)); }
function dropInventedTables(md, refText) {
  const ref = numSet(refText); let dropped = 0;
  const out = String(md).replace(/(?:^\|[^\n]*\|[ \t]*(?:\n|$)){3,}/gm, tb => {
    // 값 칸만 견준다(2026-12-09) — 머리 행(열 이름)과 첫 열(행 이름: '25 Q3 같은 분기·연도)은 차트 축 이름이라 원문 글에도 있어,
    // 이것까지 세면 차트를 눈대중으로 읽은 값 표가 '절반은 원문에 있음'으로 남았다(SK하이닉스 IR 17쪽 낸드 응용처 표 — 값 7개 중 4개가 원문에 없는데 통과).
    const rows = tb.split("\n").filter(l => l.trim() && !/^\|[\s:|-]+\|\s*$/.test(l));
    const body = rows.slice(1).map(l => l.split("|").slice(2, -1).join(" | ")).join("\n");
    const ns = [...numSet(body)];
    if (ns.length < 4) return tb;
    const miss = ns.filter(x => !ref.has(x));
    if (miss.length <= 0.5 * ns.length) return tb;
    dropped++;
    return `[표 1개 뺌 — 숫자 ${ns.length}개 중 ${miss.length}개가 원문 글에 없음. 차트를 눈대중으로 읽은 값이거나 쪽 장식(쪽 이동 목차 등)일 수 있어 근거로 쓰지 않도록 뺐다. 차트 값이 필요하면 쪽 그림으로 확인할 것]\n`;
  });
  return { md: out, dropped };
}
// 다시 읽은 표의 머리 칸 밀림 의심(2026-12-21) — 첫 열이 아닌 열의 머리 칸이 비었는데 그 열 아래 값 행 2개 이상에 숫자가 있고,
// 다른 값 열 머리는 거의 다 채워져 있으면, 이름표와 숫자가 한 칸씩 밀렸을 수 있다(두 머리 칸이 한 칸으로 합쳐지고 빈 칸이 끼는 경우).
// 실측: 일본 총무성 CPI 전국 2026-11 표3 — 머리 '被服及び履物·保健医療'가 한 칸이 되고 둘째 칸이 비어, 총합 칸 아래에 신선식품제외 값(2.6)이 놓임.
// 어느 칸에서 밀렸는지는 알 수 없어 고치지 않고 표 앞에 표시만 한다.
const NUM_CELL = /^[（(]?[-－–+]?\d[\d,]*(?:\.\d+)?%?[）)]?$/;
function markHeaderShift(md) {
  let marked = 0;
  const out = String(md).replace(/(?:^\|[^\n]*\|[ \t]*(?:\n|$)){3,}/gm, tb => {
    const rows = tb.split("\n").filter(l => l.trim()).map(l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.replace(/<br\/?>/g, " ").trim()));
    if (rows.length < 4 || !rows[1].every(c => /^:?-{2,}:?$/.test(c) || c === "")) return tb;
    const head = rows[0], body = rows.slice(2), w = head.length;
    if (w < 4) return tb;
    const numCol = j => body.filter(r => NUM_CELL.test((r[j] || "").replace(/\s+/g, ""))).length;
    const th = Math.min(2, Math.ceil(body.length / 2));
    const valueCols = []; for (let j = 1; j < w; j++) if (numCol(j) >= th) valueCols.push(j);
    const blank = valueCols.filter(j => !head[j]);
    if (!blank.length || valueCols.length < 3 || valueCols.filter(j => head[j]).length < 0.75 * valueCols.length) return tb;
    marked++;
    return `[머리 칸 밀림 의심 — 이 표는 머리가 빈 열(${blank.map(j => j + 1).join("·")}번째 칸) 아래에 숫자가 있어, 열 이름과 숫자가 한 칸씩 어긋났을 수 있음. 열 이름으로 값을 고르지 말고 쪽 그림(pdf_pages)과 대조할 것]\n` + tb;
  });
  return { md: out, marked };
}
// 숫자가 많은 쪽인가(표로 보이는 스캔 쪽) — 숫자 토큰 12개 이상이고 전체 토큰의 25% 이상
const NUM_TOK = /^[(\-–+]?[\d][\d,.]*%?\)?$/;
function scanTableLike(text) {
  const toks = String(text || "").split(/\s+/).filter(Boolean);
  const n = toks.filter(t => NUM_TOK.test(t)).length;
  return n >= 12 && n >= 0.25 * toks.length;
}
// a에는 있고 b에는 없는 숫자(두 자리 이상) — 다시 읽은 표가 숫자를 빠뜨렸는지 대조
function numsOnlyIn(a, b) {
  const B = numSet(b);
  return [...numSet(a)].filter(x => !B.has(x));
}
async function ocrScan(d, u, first, total) {
  if (first > total) return { why: `글자 인식: 시작 쪽(${first})이 전체 쪽 수(${total})를 넘음` };
  let host = ""; try { host = new URL(d.url).hostname; } catch (e) { host = u.hostname; }
  let r;
  const c = CTX.getStore() || {};
  try { r = await ocr.ocrPdf(d.buf, { firstPage: first, langs: ocrLangs(host), engine: c.ocrEngine || OCR_DEFAULT, caller: c.caller || "" }); } catch (e) { console.log(`[web] 글자 인식 오류: ${e.message}`); return { why: `글자 인식 실패(${e.message.slice(0, 100)})` }; }
  if (!r.pages.length) return { why: "글자 인식: 읽은 쪽이 없음(시간 초과)" };
  // 스캔 쪽의 표(2026-12-05): 글자 인식은 표의 칸을 복원하지 못해 숫자가 줄 단위로 흩어진다. 숫자가 많은 쪽(표로 보이는 쪽)만
  // LlamaParse(상위)로 다시 읽어 표를 앞에 싣고, 글자 인식 글은 대조용으로 뒤에 남긴다(무료 크레딧 안, table_reparse=off면 안 함).
  const tbl = {};
  let tblNote = "";
  if ((c.tableReparse || "auto") !== "off" && llamaparse.enabled()) {
    const want = r.pages.filter(p => scanTableLike(p.text)).map(p => p.page);
    if (want.length) {
      try {
        const lp = await llamaparse.reparse(d.buf, want, "agentic");
        if (lp.skip) tblNote = `스캔 쪽 표 다시 읽기(LlamaParse)는 하지 못함 — ${lp.skip}`;
        else {
          for (const n of want) if (lp.pages[n]) tbl[n] = markHeaderShift(dropInventedTables(lp.pages[n], (r.pages.find(p => p.page === n) || {}).text || "").md).md;
          const done = Object.keys(tbl);
          if (done.length) tblNote = `${done.join("·")}쪽은 숫자가 많은 표로 보여 LlamaParse(상위)로 다시 읽어 [표 다시 읽음]으로 앞에 넣음(글자 인식 글은 대조용으로 뒤에 둠)${lp.left ? ` — 한 번에 다시 읽는 쪽 수를 넘은 ${lp.left}쪽은 글자 인식 글만` : ""}${lp.cached ? "(보관본)" : ""}`;
        }
      } catch (e) { console.log(`[web] 스캔 표 다시 읽기 오류: ${e.message}`); }
    }
  }
  const body = r.pages.map(p => {
    const head = `[쪽 ${p.page} — 글자 인식${p.engine === "google" ? "(구글)" : ""}, 신뢰도 ${p.conf}]`;
    const md = tbl[p.page];
    if (!md) return `${head}\n${p.text || "(인식된 글자 없음)"}`;
    const miss = numsOnlyIn(p.text || "", md);
    return `${head}\n[표 다시 읽음 — 쪽 ${p.page}: 스캔 쪽의 표를 LlamaParse(상위)로 다시 읽은 결과다. 칸 배치는 이 표를, 숫자는 아래 글자 인식 글과 맞는지 대조할 것${miss.length ? ` — 글자 인식에는 있고 이 표에는 없는 숫자: ${miss.slice(0, 20).join(", ")}` : " — 글자 인식의 숫자가 모두 이 표에 있음"}]\n${md}\n[다시 읽음 끝]\n[글자 인식 글(대조용)]\n${p.text || ""}`;
  }).join("\n\n");
  const range = `${r.pages[0].page}~${r.pages[r.pages.length - 1].page}쪽`;
  const tail = r.next ? `\n\n[이 응답은 전체 ${r.total}쪽 중 ${range}만 인식했습니다${r.stoppedBy === "time" ? "(시간 한도)" : ""}. 이어 읽으려면 주소 끝에 #ocr=${r.next}를 붙여 다시 부르세요 — 예: ${u.href}#ocr=${r.next}]` : `\n\n[전체 ${r.total}쪽을 모두 인식했습니다.]`;
  console.log(`[web] 글자 인식 ${host} ${range}/${r.total} ${r.ms}ms 언어=${r.langs.join("+")}`);
  return { page: { via: "ocr", url: d.url, title: d.filename || "", text: body + tail, links: [], notes: [`글자 인식 범위: 전체 ${r.total}쪽 중 ${range}(언어 ${r.langs.join("+")}, 쪽당 신뢰도는 본문 [쪽 N] 표시)`].concat(tblNote ? [tblNote] : []) } };
}
// 첨부 내려받기 주소로 보이는가(경로·인자에 down·file·attach, 또는 파일 확장자)
function downloadLike(u) { const p = u.pathname; return /(?:^|[\/_.\-])(?:down|file|attach|atch)/i.test(p) || /[a-z](?:Down|File|Attach|Atch)/.test(p) || /(?:^|[?&])[^=&]*(?:file|atch|attach|down)[^=&]*=/i.test(u.search) || /\.(?:pdf|hwpx?|docx?|xlsx?|pptx?)$/i.test(p); }
// 전체 시간 예산: 함수 한도(vercel.json maxDuration 120초)보다 먼저 끝내 실패 안내라도 돌려준다.
// 2026-11-16·20 실측: ETRI PDF가 직접 접속 12초 초과 → Nimble(최대 90초×2)·Tavily(45초)까지 가며 함수 한도를 넘겨
// 결과 없이 끊김(계정 커넥터는 230초 대기 후 끊김). 첨부 파일 주소는 직접 받기를 30초까지 기다리고, PDF로 보이는 주소는
// Nimble(파일을 글로 바꾸지 않음)을 건너뛴다.
const FETCH_BUDGET_MS = Number(process.env.FETCH_BUDGET_MS || 100000);
const FILE_URL_RE = /\.(pdf|hwpx?|docx?|xlsx?|pptx?|rtf|dwg|dxf)$/i;
async function fetchPage(a, caller) {
  // 첨부 이어 읽기·같은 제목 게시물 읽기처럼 안에서 다시 부를 때는 바깥 호출의 남은 시간 안에서만 읽는다(함수 한도 초과 방지)
  const deadline = a._deadline ? Math.min(a._deadline, Date.now() + FETCH_BUDGET_MS) : Date.now() + FETCH_BUDGET_MS;
  // 함수 한도(120초) 안에서 첨부 이어 읽기·같은 제목 안내에 쓸 수 있는 마지막 시각 — 렌더가 예산을 다 써도 첨부(직접 받기)는 몇 초면 된다(2026-12-19 자동 점검 실측: 렌더 94초)
  const hardEnd = a._deadline ? a._deadline : Date.now() + Math.min(112000, FETCH_BUDGET_MS + 12000);
  let u;
  try { u = await checkUrl(unDocUrl(a.url)); } catch (e) { return textResult(e.message, null, true); }
  if (!(await robotsAllowed(u))) {
    // 네이버는 내장 브라우저·Chrome 확장 모두 안전 제한으로 열리지 않는다(2026-11-04 실측: news.naver.com·n.news.naver.com·www.naver.com).
    // 브라우저로 보내면 헛걸음이므로 대체 안내를 준다.
    if (/(^|\.)naver\.com$/i.test(u.hostname)) {
      if (forAgent()) return textResult(`네이버(${u.hostname})는 robots.txt로 자동 수집을 막아 두어 이 도구로 읽지 않습니다. 뉴스는 search_naver 결과의 originallink(언론사 원문 주소)를 이 도구로 읽으세요. 블로그·카페 글은 검색 결과 요약에 적힌 내용만 근거로 쓰고 출처 줄에 '(검색 요약)'과 주소를 적으세요(본문에 '원문 미확인'은 쓰지 않음). 이 주소를 다른 경로로 다시 읽지는 마세요.`, { url: u.href, blocked: "robots" }, true);
      return textResult(`네이버(${u.hostname})는 robots.txt로 자동 수집을 막아 두어 이 도구로 읽지 않고, 내장 브라우저·Chrome 확장도 안전 제한으로 열지 않습니다. 브라우저를 시도하지 마세요. 뉴스는 search_naver 결과의 originallink(언론사 원문 주소)를 이 도구로 읽으세요. 블로그·카페 글은 검색 결과 요약만 근거로 쓰고 '원문 미확인'으로 밝히세요. Nimble·Tavily·셸·캐시·미러로 우회해 읽지는 마세요.`, { url: u.href, blocked: "robots", browser: "blocked" }, true);
    }
    let altNote = "";
    let exNote = "";
    if (!a._alt && !a._rx && robotsExceptionOn()) {
      const st = CTX.getStore(), prev = st ? st.robotsOverride : undefined;
      if (st) st.robotsOverride = true;
      let r;
      try { r = await fetchPage({ ...a, _rx: true }, caller); } finally { if (st) st.robotsOverride = prev; }
      const sc = r && r.structuredContent;
      const first = !(Number(a.start) > 0);
      const thin = first && Number(sc && sc.total_chars) < 400; // 바닥글·안내만 남은 본문(유료 기사에서 실측)
      if (r && !r.isError && sc && !(first && paywalled(sc.text)) && !thin) {
        const note = "[robots 예외 읽기] 이 사이트는 robots.txt로 자동 수집을 막아 두었으나, 질문에 응한 한 건 읽기라 사람이 브라우저로 볼 수 있는 본문을 읽었습니다(서버에 보관하지 않음). 출처는 이 기사(매체·주소)로 적습니다.";
        return textResult(note + "\n" + r.content[0].text, { ...sc, robots_exception: true });
      }
      exNote = r && !r.isError ? (thin && !paywalled(sc && sc.text) ? "원문에서 본문을 거의 얻지 못했습니다(유료·회원 전용 기사일 수 있음)" : "원문은 유료·회원 전용 안내만 있어 쓰지 않았습니다") : "원문을 읽지 못했습니다";
    }
    if (!a._alt) {
      const alt = await robotsAlternative(u, a, caller, deadline);
      if (alt && alt.result) {
        if (exNote) alt.result.content[0].text = alt.result.content[0].text.replace(/^\[대체 기사\] [^\n]*/, m => `${m} — ${exNote}`);
        return alt.result;
      }
      altNote = [exNote, alt && alt.note ? alt.note : (!a.title ? "title에 이 기사의 제목을 넣어 다시 부르면 같은 사안을 다룬 다른 언론 기사를 서버가 찾아 대신 읽어 준다" : "")].filter(Boolean).map(x => ` (${x}.)`).join("");
    }
    const lead = exNote ? `robots.txt로 자동 수집을 막아 둔 사이트라 예외로 원문을 읽으려 했으나 본문을 쓰지 못했습니다: ${u.href}.` : `이 사이트는 robots.txt로 자동 수집을 막아 두어 이 도구로는 읽지 않습니다: ${u.href}.`;
    if (forAgent()) return textResult(`${lead}${altNote} 이 주소는 다른 경로(대체 도구·캐시·미러)로 다시 읽지 마세요. ${AGENT_OTHER_SOURCE}`, { url: u.href, blocked: "robots" }, true);
    return textResult(`${lead}${altNote} 브라우저 도구(내장 브라우저·Chrome 확장)가 있으면 허락을 구하지 말고 바로 그 브라우저로 이 주소를 열어 본문을 읽으세요 — 브라우저는 자체 정책을 스스로 적용하는 정식 도구이며, 그 브라우저가 거부하면 그 답이 결론입니다. Nimble·Tavily·셸(curl)·캐시·미러로 같은 주소를 우회해 읽지는 마세요. 브라우저 도구가 없으면 같은 내용을 다룬 다른 공식 게시처를 찾고, 그래도 원문을 못 읽으면 '원문 미확인'으로 밝힌 뒤 이 주소를 사용자에게 안내해 직접 열어 보게 하세요. 검색 결과 요약만으로 원문 내용을 단정하지 마세요.`, { url: u.href, blocked: "robots" }, true);
  }
  // referer: 첨부 주소를 찾은 페이지(게시글) — 세션이 있어야 내려받기가 되는 사이트용. 같은 사이트 주소만 받는다
  let refUrl = "", sessionNote = "";
  if (a.referer) {
    try { const r = new URL(String(a.referer)); if (/^https?:$/.test(r.protocol) && html._test.siteKey(r.hostname) === html._test.siteKey(u.hostname)) refUrl = r.href; } catch (e) { /* 무시 */ }
  }
  const maxChars = Math.min(MAX_CHARS, Math.max(1000, Math.round(Number(a.max_chars) || DEFAULT_CHARS)));
  const start = Math.max(0, Math.round(Number(a.start) || 0));
  let pdfPages = Array.isArray(a.pdf_pages) ? a.pdf_pages.map(Number).filter(Number.isFinite).slice(0, 3) : [];
  // 주소 끝 #page=N(PDF 표준 쪽 지정, 쉼표로 3쪽까지)도 쪽 그림 요청으로 받는다 — 연결 화면(커넥터)이 옛 도구 정보를 들고 있어
  // pdf_pages 인자를 지워 보내는 경우가 있다(2026-11-07 실측: 계정 하위 작업 5건 모두 pdf_pages가 빠져 글만 돌아옴).
  { const m = /^#page=([\d,\s]+)$/i.exec(u.hash || ""); if (m) { if (!pdfPages.length) pdfPages = m[1].split(",").map(Number).filter(n => n >= 1).slice(0, 3); u.hash = ""; } }
  // 묶음 안 파일 하나를 그림으로: zip_entry(번호·이름) 또는 주소 끝 #entry=번호 — 쪽을 안 주면 1쪽(그림 파일은 그림 자체)
  let zipKey = a.zip_entry != null ? String(a.zip_entry).trim() : "";
  { const m = /^#entry=(.+)$/i.exec(u.hash || ""); if (m) { if (!zipKey) { try { zipKey = decodeURIComponent(m[1]).trim(); } catch (e) { zipKey = m[1].trim(); } } u.hash = ""; } }
  // 묶음 안 문서를 이름으로 고르고 쪽을 안 주면 그 문서만 글로 읽는다(2026-12-22 — 문서가 30개를 넘는 묶음의 나머지). 번호·'이름#번호'는 그림
  const entryText = !!zipKey && !pdfPages.length && !/^\d+$/.test(zipKey) && !/#\d+$/.test(zipKey);
  if (zipKey && !pdfPages.length && !entryText) pdfPages = [1];
  // 주소 끝 #ocr=N: 스캔 PDF 글자 인식을 N쪽부터 시작(한 번에 10쪽씩 이어 읽기)
  let ocrFirst = 1;
  { const m = /^#ocr=(\d+)$/i.exec(u.hash || ""); if (m) { ocrFirst = Math.max(1, Number(m[1])); u.hash = ""; } }
  const blocked = await abnormalCall("fetch", caller, `${u.href}|${start}|${maxChars}|${a.links ? 1 : 0}|${pdfPages.join(",")}|${ocrFirst}|${zipKey}`);
  if (blocked) return textResult(blocked, { url: u.href, blocked: "abnormal" }, true);
  // PDF 쪽 그림: 표 칸을 글로 복원하지 못했을 때 그 쪽을 그림으로 받아 눈으로 확인한다(직접 접속만, 유료 경로 없음)
  if (pdfPages.length) {
    const d = await directFetch(u);
    { const gone = privateGone(u, d); if (gone) return gone; }
    if (d.robots) return textResult(`이동한 주소가 robots.txt로 막혀 있어 그림을 만들지 않습니다: ${d.url}`, { url: d.url, blocked: "robots" }, true);
    if (zipKey) {
      // 묶음 안 파일을 꺼내 그 파일을 받은 것처럼 아래 그림·PDF 처리로 넘긴다
      if (d.ok && !d.binary && d.body && !a._fromPage) {
        const list = await pageAttachments(d), att = /^\d+$/.test(zipKey) ? null : pickAttach(list, zipKey.replace(/#\d+$/, ""));
        if (att) return followPageAttach({ ...a, zip_entry: /#\d+$/.test(zipKey) ? zipKey.replace(/^.*#/, "") : undefined }, caller, d, att, hardEnd);
        return textResult(pageNotFileMsg("묶음 안 파일 꺼내기", list), { url: u.href, attachments: list.slice(0, 20) }, true);
      }
      if (!d.ok || !d.binary) return textResult(`묶음 안 파일을 받지 못했습니다(${d.ok ? "파일이 아님" : d.why}).`, { url: u.href }, true);
      try {
        const ze = await docs.zipEntry(d.buf, zipKey);
        const zb = ze.buf, isImg = (zb[0] === 0x89 && zb[1] === 0x50) || (zb[0] === 0xff && zb[1] === 0xd8) || zb.slice(0, 3).toString("latin1") === "GIF" || zb.slice(8, 12).toString("latin1") === "WEBP" || zb.slice(0, 2).toString("latin1") === "BM";
        d.buf = zb; d.pdf = docs.isPdf(zb); d.image = !d.pdf && isImg;
        d.filename = `${d.filename || "묶음"} › ${ze.name}${ze.index ? ` (그림 ${ze.index}/${ze.images})` : ""}`;
        d.hwpKind = (!d.pdf && !d.image) ? hwpKind(zb) : null;
        if (!d.pdf && !d.image && !d.hwpKind && /\.(emf|wmf)$/i.test(ze.name)) {
          // EMF·WMF는 그림으로 못 보여 주지만 그림 속 글자를 돌려준다(2026-12-14)
          const vt = require("./vectortext").vectorText(zb, ze.name);
          if (vt) return textResult(`[${ze.name} — 그림 속 글(그림에 저장된 글자, 위치로 줄·칸을 맞춤 — 칸은 ' | ')]\n${vt.lines.join("\n")}${vt.cut ? "\n…(앞부분만)" : ""}\n\n이 형식은 그림으로 보여 줄 수 없어 글자만 돌려줍니다. 막대·선 모양이나 배치가 필요하면 문서 주소에 pdf_pages=[쪽 또는 슬라이드 번호]로 쪽 그림을 받으세요.`, { url: u.href, via: "vector-text" });
        }
        if (!d.pdf && !d.image && !d.hwpKind) return textResult(/\.(emf|wmf|tiff?|svg|eps|ole|bin)$/i.test(ze.name) ? `'${ze.name}'은 이 도구가 그림으로 보여 줄 수 없는 형식(${(ze.name.match(/\.(\w+)$/) || [])[1].toUpperCase()})입니다. 같은 게시물의 PDF 첨부나 문서뷰어(바로보기)로 확인하고, 없으면 그 그림의 내용은 '원문 그림 미확인'으로 밝힌다.` : `'${ze.name}'은 그림·PDF가 아니라 그림으로 보여 줄 수 없습니다. 그 문서의 글은 pdf_pages 없이 zip_entry=파일 이름으로 읽습니다.`, { url: u.href }, true);
      } catch (e) { return textResult(`묶음 안 파일을 꺼내지 못했습니다(${String(e.message || e).slice(0, 200)}).`, { url: u.href }, true); }
    }
    if (d.ok && d.binary && !d.pdf && fmts.isTiff(d.buf)) {
      // 여러 쪽 TIFF(팩스·스캔 묶음): 쪽마다 PNG로 바꿔 고른 쪽(최대 3)을 붙인다 — 그림 열기에 TIFF를 그대로 넘기면 함수가 죽었다(2026-12-18)
      try {
        const want = pdfPages.filter(n => Number.isInteger(n) && n >= 1).slice(0, 3);
        const tp = fmts.tiffPages(d.buf, Math.min(30, Math.max(...want, 1)));
        const imgs = [], bad = [];
        for (const n of want) {
          const pg = tp.pages[n - 1];
          if (!pg) { bad.push(`${n}쪽: 쪽 번호가 범위 밖(전체 ${tp.total}쪽)`); continue; }
          const im = await docs.imageForView(pg.png);
          imgs.push({ page: n, im });
        }
        const headT = `[TIFF 쪽 그림] ${d.filename || shownUrl(d.url)}\n주소: ${shownUrl(d.url)}\n전체 ${tp.total}쪽 중 ${imgs.map(i => i.page).join("·") || "0"}쪽 그림을 붙였다.` + (bad.length ? `\n${bad.join(" / ")}` : "");
        if (!imgs.length) return textResult(headT, { url: d.url }, true);
        return { content: [{ type: "text", text: headT }].concat(imgs.map(i => ({ type: "image", data: i.im.buf.toString("base64"), mimeType: i.im.mime }))), structuredContent: { url: d.url, pages: imgs.map(i => i.page), total_pages: tp.total, text: headT } };
      } catch (e) { return textResult(`TIFF 그림을 열지 못했습니다(${String(e.message || e).slice(0, 120)}).`, { url: u.href }, true); }
    }
    if (d.ok && d.binary && !d.pdf && d.image) {
      // 사진·그림 파일은 그림을 그대로(긴 변 2000화소까지) 돌려준다 — 올려 둔 첨부 사진·화면 갈무리를 눈으로 확인(2026-12-12)
      try {
        const im = await docs.imageForView(d.buf);
        const headI = `[그림 파일] ${d.filename || shownUrl(d.url)}\n주소: ${shownUrl(d.url)}\n그림 1장(${im.w}×${im.h})을 붙였다.`;
        return { content: [{ type: "text", text: headI }, { type: "image", data: im.buf.toString("base64"), mimeType: im.mime }], structuredContent: { url: d.url, pages: [1], total_pages: 1, text: headI } };
      } catch (e) { return textResult(`그림을 열지 못했습니다(${String(e.message || e).slice(0, 120)}).`, { url: u.href }, true); }
    }
    // 한글(HWP·HWPX): Cloud Run 변환 서버로 PDF를 받아 쪽 그림(2026-12-13)
    if (d.ok && d.binary && !d.pdf && !d.image) {
      const hk = d.hwpKind || hwpKind(d.buf);
      if (hk) return hwpPages(d, u, hk, pdfPages);
      // 구형 워드·파워포인트·엑셀(.doc·.ppt·.xls): 같은 LibreOffice 변환 서버로 PDF를 받아 쪽 그림(2026-12-16)
      const ok = docs.oleKind(d.buf);
      if (ok && ok !== "hwp") return hwpPages(d, u, ok, pdfPages);
    }
    // 워드·파워포인트·엑셀: Office 화면 확인 서버(office-render-mcp)가 마이크로소프트 Office로 그린 쪽 그림(2026-12-13 사용자 결정 — 파일이 사용자 개인 OneDrive를 잠깐 거쳐 바로 지워짐)
    if (d.ok && d.binary && !d.pdf && !zipKey) {
      let ok = null; try { ok = await docs.officeKind(d.buf); } catch (e) { ok = null; }
      if (ok) return officePages(d, u, ok, pdfPages);
    }
    if (d.ok && !d.binary && d.body && !a._fromPage) {
      const list = await pageAttachments(d), att = pickAttach(list, "");
      if (att) return followPageAttach(a, caller, d, att, hardEnd);
      return textResult(pageNotFileMsg("PDF 쪽 그림 만들기", list), { url: u.href, attachments: list.slice(0, 20) }, true);
    }
    if (!d.ok || !d.binary || !d.pdf) {
      // 사이트가 서버 접속을 거절한 것(HTTP 401·403)은 파일 형식 문제가 아니다 — 형식 안내만 주면 쪽 번호를 바꿔 되풀이한다(2026-12-25 같은 PDF 3회)
      if (!d.ok && (d.status === 401 || d.status === 403)) return textResult(`PDF 쪽 그림을 만들지 못했습니다 — 이 사이트가 서버의 파일 받기를 거절했습니다(${d.why}). 쪽 번호를 바꿔도 같으니 되풀이하지 마세요. 글은 pdf_pages 없이 fetch_page(url)로 읽힐 수 있습니다. 표·수식·그림의 값은 같은 자료의 다른 공식 게시처나 전용 조회 도구로 확인하고, 확인하지 못한 값은 '원문 표 미확인'으로 밝히세요.${refusedHint(u)}`, { url: u.href, refused: true }, true);
      return textResult(`PDF 쪽 그림을 만들지 못했습니다(${d.ok ? "PDF 파일이 아님" : d.why}). pdf_pages는 PDF·그림 파일과 워드·파워포인트·엑셀·한글(HWP·HWPX) 문서 주소에만 쓴다.`, { url: u.href }, true);
    }
    let r; try { r = await docs.renderPdfPages(d.buf, pdfPages); } catch (e) { return textResult(`PDF 쪽 그림을 만들지 못했습니다(${e.message.slice(0, 120)}).`, { url: u.href }, true); }
    const ok = r.images.filter(i => i.png);
    const head = `[PDF 쪽 그림] ${d.filename || shownUrl(d.url)}\n주소: ${shownUrl(d.url)}\n전체 ${r.total}쪽 중 ${ok.map(i => i.page).join("·")}쪽 그림을 붙였다. 표는 그림의 행·열을 눈으로 따라 읽고, 글로 뽑은 결과와 다른 값이 있으면 그림을 따른다.` +
      (r.images.some(i => i.error) ? `\n${r.images.filter(i => i.error).map(i => `${i.page}쪽: ${i.error}`).join(" / ")}` : "") +
      `\n붙인 그림이 보이지 않는 환경이면 같은 게시물의 HWP·HWPX 첨부나 문서뷰어(바로보기)로 확인하고, 없으면 그 표의 수치는 '원문 표 미확인'으로 밝힌다.`;
    const content = [{ type: "text", text: head }].concat(ok.map(i => ({ type: "image", data: i.png.toString("base64"), mimeType: "image/png" })));
    return { content, structuredContent: { url: d.url, pages: ok.map(i => i.page), total_pages: r.total, text: head } };
  }
  const tried = [];
  let page = null, entryPath = "";
  const cacheHref = entryText ? `${u.href}#entry=${zipKey}` : u.href;
  if (entryText) a = { ...a, _att: true }; // 고른 파일 하나만 — 다른 첨부를 이어 읽지 않는다
  let directThin = null, binaryDead = false;
  let scanPages = 0; // 글자 없는 스캔 PDF의 쪽 수(쪽 그림 안내용) // 짧기만 한 직접 접속 결과(유료 결과와 견줘 사이트별 판정을 교정)
  // 유료 경로로 읽어 둔 보관본이 있으면 다시 읽지 않는다(직접 접속이 이미 실패했던 주소다).
  let kept = (entryText ? null : await paidCacheGet(u.href)) || (await paidCacheGet(ocrKey(cacheHref, ocrFirst)));
  if (kept && binaryGarbage(kept.text)) kept = null; // 깨진 글자를 보관한 것은 버리고 다시 받는다
  // 거래소 해설 쪽은 보관 열쇠를 따로 둔다 — 전용 읽기가 한 번 실패해 메뉴가 섞인 일반 글이 보관되면 1시간 동안 그 글만 나갔다(2026-12-26 목차 14,537자).
  // 일반 글 보관본은 전용 읽기가 또 실패했을 때만 쓴다
  const guideKey = krxguide.isGuide(u.href) && !entryText ? `${u.href}#guide` : "", keptPlain = guideKey ? kept : null;
  if (guideKey) kept = await paidCacheGet(guideKey);
  if (kept) page = { via: kept.via, url: kept.url, title: kept.title, text: kept.text, links: [], attach: Array.isArray(kept.attach) ? kept.attach : [], viewer: !!kept.viewer, keptMin: Math.max(0, Math.round((Date.now() - kept.savedAt) / 60000)) };
  // 거래소 해설·상장요건: 메뉴를 뺀 본문만, 탭 내용까지, 사이트맵은 짧은 목차로(lib/krxguide.js). 실패하면 아래 일반 경로로
  if (!page && krxguide.isGuide(u.href)) {
    let refused = false, paid = false;
    const getHtml = async (url) => {
      if (!refused) { const r = await directFetch(await checkUrl(url), { timeoutMs: 6000 }); if (r.ok && !r.binary && typeof r.body === "string") return { html: r.body, via: "direct" }; refused = true; }
      if (a.direct_only) throw new Error("직접 접속 거절(direct_only)");
      if (!paid) { paid = true; if (!(await take(dayKey("paidfetch", caller), dailyLimit("paidFetch", caller), 2 * 86400))) throw new Error(`오늘 대체 경로 한도(${LIMITS().paidFetch}회)를 다 씀`); }
      const ms = () => Math.max(5000, Math.min(40000, deadline - Date.now() - 5000));
      try { return { html: await nimbleHtml(url, ms()), via: "nimble" }; }
      catch (e) { if (/한도|미설정/.test(e.message) || deadline - Date.now() < 15000) throw e; return { html: await nimbleHtml(url, ms()), via: "nimble" }; } // 한 번 더
    };
    try { page = await krxguide.read(u.href, getHtml); if (page.via === "nimble") await paidCacheSet(guideKey || u.href, page); }
    catch (e) { tried.push(`거래소 해설 전용 읽기: ${String(e.message || e).slice(0, 120)}`); if (paid) await giveBack(dayKey("paidfetch", caller)); }
    if (!page && keptPlain) page = { via: keptPlain.via, url: keptPlain.url, title: keptPlain.title, text: keptPlain.text, links: [], attach: [], keptMin: Math.max(0, Math.round((Date.now() - keptPlain.savedAt) / 60000)) };
  }
  let d = page ? { ok: false, skipped: true } : await directFetch(u, { timeoutMs: Math.max(3000, Math.min(FILE_URL_RE.test(u.pathname) ? 30000 : 12000, deadline - Date.now() - 5000)) });
  // 문서 파일 주소는 대체 경로가 파일을 글로 바꾸지 못하므로, 시간 초과·받다 끊김이면 직접 받기를 한 번 더 한다
  // (2026-12-22 실측: 해관총서 xls가 같은 주소에서 시간 초과와 정상 받기를 오감)
  if (!page && !d.ok && !d.status && !d.robots && FILE_URL_RE.test(u.pathname) && /시간 초과|끊김/.test(d.why || "") && deadline - Date.now() > 20000) {
    tried.push(`직접 접속 1차: ${d.why}`);
    d = await directFetch(u, { timeoutMs: Math.max(8000, Math.min(30000, deadline - Date.now() - 15000)) });
  }
  { const gone = privateGone(u, d); if (gone) return gone; }
  // 첨부 내려받기에 세션·Referer가 필요한 사이트: 파일 대신 안내 화면이 오거나 막히면, 첨부가 있던 페이지를 먼저 열어
  // 받은 접속 정보(쿠키)와 Referer로 한 번 더 받는다. 페이지 순서: referer 인자 → 그누보드 글 보기(board.php) → 사이트 첫 화면.
  // (2026-11-16 실측: 한국자동차제작자협회 관계법령 첨부 — 그냥 부르면 '잘못된 접근' 안내 HTML만 왔다)
  if (!page && !d.binary && !d.robots && (refUrl || downloadLike(u)) && (d.ok || (d.status >= 400 && d.status < 500))) {
    const views = [];
    if (refUrl) views.push(refUrl);
    if (/\/bbs\/download\.php$/i.test(u.pathname) && u.searchParams.get("bo_table") && u.searchParams.get("wr_id")) views.push(new URL(`${u.pathname.replace(/download\.php$/i, "board.php")}?bo_table=${encodeURIComponent(u.searchParams.get("bo_table"))}&wr_id=${encodeURIComponent(u.searchParams.get("wr_id"))}`, u.origin).href);
    if (!refUrl) views.push(u.origin + "/");
    for (const vu of [...new Set(views)].slice(0, 2)) {
      try {
        const view = await checkUrl(vu);
        if (!(await robotsAllowed(view))) { tried.push(`첨부 세션: ${view.href}는 robots.txt로 막혀 열지 않음`); continue; }
        const v = await directFetch(view);
        if (!v.ok) { tried.push(`첨부 세션: 페이지 ${view.href} 열기 실패(${v.why})`); continue; }
        // 첨부 주소에 접속별 일회용 값(nonce·token)이 있으면 방금 연 페이지에 있는 같은 첨부 주소(새 값)로 받는다 —
        // 그누보드 5 download.php의 nonce는 글을 연 접속에 묶여 있어, 다른 접속에서 얻은 주소로는 안내 화면만 온다
        // (2026-11-20 kgba.or.kr 협회보도자료 첨부 실측: 같은 접속의 주소로는 PDF가 받아짐).
        const fresh = v.body ? freshAttachUrl(u, v.body, view.href) : null;
        const target = fresh ? await checkUrl(fresh) : u;
        const d2 = await directFetch(target, { headers: Object.assign({ Referer: view.href }, v.cookies ? { Cookie: v.cookies } : {}) });
        if (d2.ok && d2.binary) { d = d2; sessionNote = `첨부를 바로 받을 수 없어 ${view.href}를 먼저 열어 받은 접속 정보로 내려받음`; break; }
        tried.push(`첨부 세션: ${view.href}를 연 뒤 다시 받았지만 파일이 오지 않음(${d2.ok ? "안내 페이지" : d2.why})`);
      } catch (e) { tried.push(`첨부 세션: ${String(e.message || e).slice(0, 80)}`); }
    }
  }
  if (!page && d.robots && forAgent()) return textResult(`이동한 주소가 robots.txt로 수집을 막아 두어 이 도구로는 읽지 않습니다: ${d.url}. 이 주소는 다른 경로로 다시 읽지 마세요. ${AGENT_OTHER_SOURCE}`, { url: d.url, blocked: "robots" }, true);
  if (!page && d.robots) return textResult(`이동한 주소가 robots.txt로 수집을 막아 두어 이 도구로는 읽지 않습니다: ${d.url}. 브라우저 도구가 있으면 허락을 구하지 말고 바로 그 브라우저로 이 주소를 열어 읽으세요(Nimble·Tavily·셸 우회 금지). 브라우저 도구가 없으면 다른 공식 게시처를 찾고, 못 읽으면 '원문 미확인'으로 밝혀 주소를 사용자에게 안내하세요.`, { url: d.url, blocked: "robots" }, true);
  if (entryText && !page) {
    if (d.ok && !d.binary && d.body && !a._fromPage) {
      const list = await pageAttachments(d), att = pickAttach(list, zipKey);
      if (att) return followPageAttach(a, caller, d, att, hardEnd);
      return textResult(pageNotFileMsg("묶음 안 파일 읽기", list), { url: u.href, attachments: list.slice(0, 20), tried }, true);
    }
    if (!d.ok || !d.binary || !d.buf) return textResult(`묶음 안 파일을 받지 못했습니다(${tried.concat([d.ok ? "주소가 파일이 아님" : `직접 접속: ${d.why}`]).join(" / ")}).`, { url: u.href, tried }, true);
    let ze;
    try { ze = await docs.pickEntry(d.buf, zipKey); } catch (e) { return textResult(`묶음 안 파일을 꺼내지 못했습니다(${String(e.message || e).slice(0, 2000)}).`, { url: u.href }, true); }
    entryPath = ze.path;
    const fname = `${d.filename || "묶음"} › ${ze.path}`;
    if (/\.(emf|wmf)$/i.test(ze.name)) return fetchPage({ ...a, pdf_pages: [1] }, caller);
    if (isImage(ze.buf)) {
      try {
        const im = await docs.imageForView(ze.buf);
        const headI = `[그림 파일] ${fname}\n주소: ${shownUrl(d.url)}\n그림 1장(${im.w}×${im.h})을 붙였다.`;
        return { content: [{ type: "text", text: headI }, { type: "image", data: im.buf.toString("base64"), mimeType: im.mime }], structuredContent: { url: d.url, pages: [1], total_pages: 1, text: headI } };
      } catch (e) { return textResult(`그림을 열지 못했습니다(${String(e.message || e).slice(0, 120)}).`, { url: u.href }, true); }
    }
    d = { ...d, buf: ze.buf, pdf: docs.isPdf(ze.buf), image: false, media: undefined, contentType: "", filename: fname, hwpKind: null };
    if (/\.(txt|csv)$/i.test(ze.name)) {
      let t = ze.buf.toString("utf8"); if (t.includes("\ufffd")) { try { t = new TextDecoder("euc-kr").decode(ze.buf); } catch (e) { /* 그대로 */ } }
      page = { via: "direct", url: d.url, title: fname, text: t.trim(), links: [] };
    }
  }
  if (page) { /* 보관본 사용 */ } else if (d.ok && d.binary) {
    let f = await fileFromBuf(d);
    // 받은 파일을 알아보지 못했고 주소 질의에 UTF-8 한글이 있으면 EUC-KR로 한 번 더 받는다 — 옛 한글 인코딩 게시판은
    // 파일 이름을 그 인코딩으로 받아야 찾는다(2026-11-18 실측: concm.net 자료실이 UTF-8 주소에 'doesn/matter' 응답).
    if (!f.page && !f.fatal && !f.scanPages && !entryText) {
      const alt = charset.utf8QueryToLegacy(d.url || u.href);
      if (alt) {
        try {
          const au = await checkUrl(alt);
          const d2 = await directFetch(au, refUrl ? { headers: { Referer: refUrl } } : undefined);
          if (d2.ok && d2.binary) {
            const f2 = await fileFromBuf(d2);
            if (f2.page || f2.fatal || f2.scanPages) { d = d2; f = f2; sessionNote = [sessionNote, "주소의 한글 파일 이름을 EUC-KR로 바꿔 다시 받음(옛 한글 인코딩 게시판)"].filter(Boolean).join(" / "); }
            else tried.push("EUC-KR 주소로 다시 받았지만 역시 알아볼 수 없는 파일");
          } else tried.push(`EUC-KR 주소로 다시 받기 실패(${d2.ok ? "파일이 아님" : d2.why})`);
        } catch (e) { tried.push(`EUC-KR 주소로 다시 받기 실패(${String(e.message || e).slice(0, 60)})`); }
      }
    }
    if (f.page) page = f.page;
    else if (f.fatal) return textResult(f.fatal, { url: d.url, filename: d.filename, error: f.error }, true);
    else {
      tried.push(f.why);
      // 받은 파일이 글로 바꿀 수 없는 형식이면(실행 파일·그림·알 수 없는 바이너리) 대체 경로도 파일을 읽지 못한다 —
      // Nimble·Tavily 유료 요청과 30초가량을 쓰고 같은 실패로 끝났다(2026-11-17 공정위 zip). 스캔 PDF만 대체 경로로.
      if (!f.scanPages && !d.pdf) binaryDead = true;
      if (f.scanPages) {
        scanPages = f.scanPages;
        // 스캔 PDF는 서버에서 글자 인식(무료) — 그림을 볼 수 없는 업무 에이전트도 읽을 수 있게(2026-11-07)
        const o = await ocrScan(d, u, ocrFirst, scanPages);
        if (o.page) { page = o.page; await paidCacheSet(ocrKey(cacheHref, ocrFirst), page); } else tried.push(o.why);
      }
    }
  } else if (d.ok) {
    if (/html|xml/i.test(d.contentType) && /<html|<body|<div|<p[\s>]|<table/i.test(d.body.slice(0, 20000))) {
      let h = null;
      try { h = await html.htmlToPage(d.body, d.url, !!a.links, d.charset); } catch (e) { tried.push(`직접 접속: HTML을 글로 바꾸지 못함(${e.message.slice(0, 80)})`); }
      if (h) {
        // 본문이 비었거나 짧은데 같은 사이트 iframe에 본문이 있어 보이면 한 번 따라간다(최대 2개, robots·주소 안전 확인 동일)
        const frames = h.thin ? h.frames.slice() : (h.text.length < 1500 ? h.frames.filter(f => f.content) : []);
        // 법제처(law.go.kr) 행정규칙·고시 중 본문이 첨부 파일뿐인 것은 문서뷰어(viewer/skin/doc.html?…key=N) 틀만 있다 —
        // 뷰어는 자바스크립트라 비므로 같은 key의 원본 파일(flDownload.do?flSeq=N)을 먼저 읽는다(2026-11-16 실측: 국토부 고시 2025-637)
        if (/(^|\.)law\.go\.kr$/i.test(new URL(d.url).hostname) && (h.thin || h.text.length < 1500)) {
          const keys = [...new Set([...String(d.body).matchAll(/viewer\/skin(?:_light)?\/doc\.html\?[^"'<>]*?[?&;]key=(\d+)/gi)].map(m => m[1]))].slice(0, 2);
          keys.reverse().forEach(k => frames.unshift({ url: `https://www.law.go.kr/LSW/flDownload.do?flSeq=${k}`, content: true, attach: true }));
        }
        for (const fr of frames.sort((x, y) => (y.content ? 1 : 0) - (x.content ? 1 : 0)).slice(0, 2)) {
          const sub = await readFrame(fr.url);
          if (sub && typeof sub.text === "string" && sub.text.length > h.text.length && sub.text.length >= 200) {
            const head = fr.attach ? `[본문 첨부 파일] ${sub.url}\n\n` : "";
            h = Object.assign({}, h, { text: (fr.attach ? h.text.trim() + "\n\n" : "") + head + sub.text, thin: false, mode: "iframe", notes: h.notes.concat([fr.attach ? `본문이 첨부 파일(문서뷰어)에만 있어 원본 파일을 읽음: ${sub.url}` : `본문이 페이지 안 틀(iframe)에 있어 그 주소를 읽음: ${sub.url}`]), frameUrl: sub.url });
            break;
          } else if (sub && sub.why) tried.push(`틀(iframe) ${fr.url}: ${sub.why}`);
        }
        if (!h.thin) page = { via: "direct", mode: h.mode, url: d.url, attach: attachLinksIn(d.body, d.url), viewer: VIEWER_RE.test(d.body || ""), title: h.title, description: h.description, published: h.published, text: h.text, links: h.links, notes: h.notes };
        else {
          let host = ""; try { host = new URL(d.url).hostname; } catch (e) { /* 무시 */ }
          const v = h.softThin && host ? await thinVerdict(host) : { trusted: false };
          if (v.trusted) page = { via: "direct", mode: h.mode, url: d.url, attach: attachLinksIn(d.body, d.url), viewer: VIEWER_RE.test(d.body || ""), title: h.title, description: h.description, published: h.published, text: h.text, links: h.links, notes: h.notes.concat([`글이 짧지만 이 사이트(${host})는 짧은 글도 정상으로 확인된 이력(${v.ok}회)이 있어 직접 접속 결과를 그대로 씀 — 본문이 빠져 보이면 브라우저 도구로 확인`]) };
          else {
            // 글은 짧지만 같은 사이트 첨부가 있는 게시물(문서 뷰어 + 업로드 부품만 있는 게시판 — 2026-12-21 한국부동산원 보도자료)은
            // 렌더해도 본문이 늘지 않으니 직접 접속 결과를 쓰고 아래 '첨부 이어 읽기'로 넘긴다
            const own = attachLinksIn(d.body, d.url).filter(l => isAttachLink(l) && (() => { try { return new URL(l.url).hostname.replace(/^www\./, "") === host.replace(/^www\./, ""); } catch (e) { return false; } })());
            if (own.length && !a._att && (VIEWER_RE.test(d.body || "") || html.kuploadFiles(d.body, d.url).files.length)) page = { via: "direct", mode: h.mode, url: d.url, attach: own, viewer: VIEWER_RE.test(d.body || ""), title: h.title, description: h.description, published: h.published, text: h.text, links: h.links, notes: h.notes.concat([`글이 거의 없고 첨부 ${own.length}개가 있는 게시물이라 직접 접속 결과에 첨부를 이어 읽음`]) };
            else { tried.push(`직접 접속: 본문이 거의 없음(${h.text.length}자, 자바스크립트로 그리는 페이지로 보임)`); if (h.softThin && host) directThin = { host, text: h.text, h, url: d.url }; }
          }
        }
      }
    } else {
      page = { via: "direct", url: d.url, title: isPrivateLink(u) && d.filename ? d.filename : "", text: d.body.trim(), links: [] };
    }
  } else tried.push(`직접 접속: ${d.why}`);

  if (page && sessionNote) page.notes = (page.notes || []).concat([sessionNote]);
  if (!page && binaryDead) {
    const tail = forAgent()
      ? "같은 게시물의 다른 첨부(PDF·한글·문서뷰어)나 다른 공식 게시처를 찾으세요. 그래도 없으면 확인한 범위만 쓰고 출처 줄에 이 주소를 적으세요(본문에 '원문 미확인'은 쓰지 않음)."
      : "같은 게시물의 다른 첨부(PDF·한글·문서뷰어)나 다른 공식 게시처를 찾으세요.";
    return textResult(`이 파일을 글로 읽지 못했습니다(${tried.join(" / ")}). 대체 경로도 파일은 읽지 못하므로 쓰지 않았습니다. ${tail}`, { url: u.href, tried, binary: true }, true);
  }
  // direct_only: 무료 직접 접속만 쓴다(계정 채팅이 공식 원문을 먼저 읽을 때 — 에이전트와 함께 쓰는 유료 한도를 줄이지 않게, 2026-11-04)
  if (!page && !d.skipped && (a.direct_only || isPrivateLink(u))) {
    return textResult(`직접 접속으로 읽지 못했습니다(${tried.join(" / ")}). 대체 경로는 쓰지 않았습니다(direct_only).${await goneHint(u, d, Math.min(deadline, Date.now() + 12000))}${d && d.status === 403 ? refusedHint(u) : ""}${scanPages ? scanHint(u.href, scanPages) : ""}`, { url: u.href, tried, direct_only: true, scan_pages: scanPages || undefined }, true);
  }
  if (!page && !d.skipped) {
    if (!(await take(dayKey("paidfetch", caller), dailyLimit("paidFetch", caller), 2 * 86400))) {
      return textResult(`직접 읽지 못했고(${tried.join(" / ")}), 오늘 대체 경로 한도(${LIMITS().paidFetch}회)를 다 썼습니다.`, { url: u.href, tried }, true);
    }
    const target = d.url || u.href;
    // Nimble(국내 IP·브라우저 렌더)을 먼저, 그다음 Tavily. PDF는 Nimble이 파일을 글로 바꾸지 않으므로 Tavily로 바로
    // (직접 접속이 시간 초과면 파일 종류를 모르므로 주소 확장자로 PDF를 가린다)
    const pdfLike = d.pdf || FILE_URL_RE.test(new URL(target).pathname); // 문서 파일 주소 전부 — Nimble은 파일을 글로 바꾸지 않는다
    if (!pdfLike && deadline - Date.now() < 20000) tried.push("대체 경로 1: 시간 한도로 건너뜀");
    else if (!pdfLike) {
      try {
        const nb = await nimbleExtract(target, deadline - 10000);
        let txt = cleanMd(nb.text), lk = [];
        // 렌더된 html로 링크를 살린다(마크다운은 링크를 지워 첨부 주소가 사라졌다) — 마크다운이 비면 html 글을 쓴다
        if (nb.html) {
          try { const hp = await html.htmlToPage(nb.html, nb.url || target, true); lk = hp.links || []; if (txt.length < 200 && hp.text && hp.text.length > txt.length) txt = hp.text; } catch (e) { /* 마크다운만 씀 */ }
          for (const l of attachLinksIn(nb.html, nb.url || target)) if (!lk.some(x => x.url === l.url)) lk.push(l);
        }
        if (binaryGarbage(txt)) tried.push("대체 경로 1: 파일이 깨진 글자로 와서 쓰지 않음");
        else if (txt.length >= 200 || lk.some(isAttachLink)) page = { via: "nimble", url: nb.url, title: "", text: txt, links: lk, viewer: VIEWER_RE.test(nb.html || "") };
        else tried.push(`대체 경로 1: 본문이 거의 없음(${txt.length}자)`);
      } catch (e) { tried.push(`대체 경로 1: ${e.message}`); }
    }
    if (!page && deadline - Date.now() < 8000) tried.push("대체 경로 2: 시간 한도로 건너뜀");
    else if (!page) {
      try {
        const t = await tavilyExtract(target, deadline - Date.now() - 3000);
        if (binaryGarbage(t.text)) tried.push("대체 경로 2: 파일이 깨진 글자로 와서 쓰지 않음");
        else page = { via: "tavily", url: t.url, title: "", text: cleanMd(t.text), links: [] };
      } catch (e) { tried.push(`대체 경로 2: ${e.message}`); }
    }
    if (page) await paidCacheSet(u.href, page);
    if (directThin && !page) {
      // 대체 경로가 모두 실패하면 짧은 직접 접속 글이라도 돌려준다(판정 교정에는 쓰지 않음)
      const h = directThin.h;
      page = { via: "direct", mode: h.mode, url: directThin.url, title: h.title, description: h.description, published: h.published, text: h.text, links: h.links, notes: h.notes.concat([`글이 짧아 대체 경로로 다시 읽으려 했으나 실패해 직접 접속 결과를 씀(${tried.slice(-2).join(" / ")}) — 본문이 빠져 보이면 브라우저 도구로 확인`]) };
      await giveBack(dayKey("paidfetch", caller));
    } else if (directThin) {
      const verdict = await thinLearn(directThin.host, directThin.text, page ? page.text : "");
      // 유료 쪽이 더 풍부하지 않으면 직접 접속 글(표·링크가 살아 있음)을 쓴다
      if (verdict === "ok" && page && !paidRicher(directThin.text, page.text)) {
        const h = directThin.h;
        page = { via: "direct", mode: h.mode, url: directThin.url, title: h.title, description: h.description, published: h.published, text: h.text, links: h.links, notes: h.notes.concat([`글이 짧아 대체 경로로도 읽어 봤으나 더 나온 내용이 없어 직접 접속 결과를 씀(이 사이트의 짧은 글 판정을 교정하는 데 기록)`]) };
      }
    }
    if (!page) {
      await giveBack(dayKey("paidfetch", caller));
      if (FILE_URL_RE.test(u.pathname) && tried.some(t => /^직접 접속.*(시간 초과|끊김)/.test(t))) tried.push("이 사이트는 같은 파일도 받아질 때와 안 받아질 때가 있으니 1~2분 뒤 같은 주소를 한 번 더 부를 것");
      if (scanPages) return textResult(`이 PDF를 글로 읽지 못했습니다(${tried.join(" / ")}).${scanHint(u.href, scanPages)}`, { url: u.href, tried, scan_pages: scanPages }, true);
      const gone = await goneHint(u, d, Math.min(deadline, Date.now() + 12000));
      if (forAgent()) return textResult(`이 페이지를 읽지 못했습니다(${tried.join(" / ")}).${gone}${tried.some(x => /HTTP 403/.test(x)) ? refusedHint(u) : ""} 같은 게시물의 다른 첨부·문서뷰어, 정책브리핑 같은 다른 공식 게시처도 찾으세요. ${AGENT_OTHER_SOURCE}`, { url: u.href, tried }, true);
      return textResult(`이 페이지를 읽지 못했습니다(${tried.join(" / ")}).${gone}${tried.some(x => /HTTP 403/.test(x)) ? refusedHint(u) : ""} ${gone ? "" : "브라우저 도구(내장 브라우저·Chrome 확장)가 있으면 허락을 구하지 말고 바로 그 브라우저로 이 주소를 열어 읽으세요. "}${gone ? "맞는 주소가 없으면" : "브라우저 도구가 없으면"} 같은 내용을 다룬 다른 공식 게시처를 찾고, 그래도 못 읽으면 '원문 미확인'으로 밝혀 주소를 사용자에게 안내하세요.`, { url: u.href, tried }, true);
    }
  }
  // 스크립트가 채우는 표 자리가 빈 페이지(직접 접속 글에는 메뉴·비고만) — 렌더된 화면에서 그 표를 꺼내 붙인다. 못 꺼내면 '표가 비어 있음'을 알린다
  if (page && page.via === "direct" && page.keptMin === undefined && start === 0 && d.ok && !d.binary && typeof d.body === "string" && page.text.length < 5000 && !/^\|.*\|$/m.test(page.text)) {
    let ids = []; try { ids = await html.emptyGrids(d.body); } catch (e) { /* 판정 못 하면 그대로 */ }
    if (ids.length) {
      let got = [], why = a.direct_only ? "direct_only라 화면을 그려 읽지 않음" : "";
      if (!a.direct_only && !process.env.NIMBLE_API_KEY) why = "렌더 경로 없음";
      else if (!a.direct_only && deadline - Date.now() < 30000) why = "시간 한도";
      else if (!a.direct_only && !(await take(dayKey("paidfetch", caller), dailyLimit("paidFetch", caller), 2 * 86400))) why = "오늘 대체 경로 한도 소진";
      else if (!a.direct_only) {
        try { const nb = await nimbleExtract(page.url || u.href, deadline - 8000, "6s"); got = await html.gridTables(nb.html, ids); if (!got.length) why = "렌더 화면에서도 표를 꺼내지 못함"; }
        catch (e) { why = `렌더 실패: ${String(e.message || e).slice(0, 80)}`; await giveBack(dayKey("paidfetch", caller)); }
      }
      if (got.length) {
        page.text += got.map(g => `\n\n[스크립트로 그리는 표 — 화면을 그려 읽음(${g.id})]\n${g.text}`).join("");
        page.notes = (page.notes || []).concat(["이 페이지의 표는 스크립트가 채워, 화면을 그려 읽은 표를 본문 끝에 붙였습니다 — 처음 화면의 기본 조회 조건으로 보이는 행만이라 기간·항목이 더 있을 수 있습니다."]);
        await paidCacheSet(u.href, page);
      } else page.notes = (page.notes || []).concat([`★ 이 페이지에는 스크립트가 채우는 표 자리 ${ids.length}개가 비어 있습니다(${why}) — 이 글에 표의 값이 없으니 '자료 없음'으로 쓰지 말고 ${a.direct_only ? "direct_only 없이 다시 읽거나 " : ""}브라우저 도구로 열거나 같은 통계의 다른 공식 게시처를 찾으세요.`]);
    }
  }
  if (!a._jsr && page && looksLikeJsStub(page.text)) {
    const target = jsRedirectTarget(page.text, page.url || u.href);
    if (target && target !== (page.url || u.href)) {
      const r = await fetchPage({ ...a, url: target, _jsr: true }, caller);
      if (r && !r.isError) {
        r.content[0].text = `자바스크립트로 넘기는 주소를 따라 읽었습니다: ${u.href} → ${target}\n` + r.content[0].text;
        if (r.structuredContent) r.structuredContent.redirected_from = u.href;
        return r;
      }
    }
  }
  // ★ 본문이 첨부 파일·문서 뷰어(iframe)뿐인 게시물(2026-12-19 해관총서 통계표 — 본문 301자, 표는 WPS 뷰어, 下载 링크만 있음):
  //   글이 짧고 같은 사이트의 문서 첨부 링크가 있으면 첫 첨부를 이어서 읽어 붙인다. 업무 에이전트가 첨부를 못 찾고 '원문 미확인'으로
  //   끝내던 문제. 첨부 읽기 실패는 본문 결과를 해치지 않는다.
  // 글 길이 기준만으로는 메뉴·바닥글이 긴 사이트에서 놓친다(해관총서 1,586자) — 문서 뷰어 iframe이 있으면 5,000자까지 본다
  const isKrxGuide = krxguide.isGuide(page.url || u.href); // 첨부(두꺼운 안내서 PDF)를 본문으로 이어 읽지 않는다
  if (isKrxGuide && page.mode !== "guide" && page.text.length > 10000) page.notes = (page.notes || []).concat(["★ 거래소 해설 전용 읽기에 실패해 전체 메뉴(약 13,700자)가 앞에 붙은 글입니다 — 본문은 뒤쪽입니다. 잠시 뒤 다시 부르거나 start로 이어 읽으세요. 본문을 못 봤으면 '내용 없음'으로 쓰지 마세요."]);
  const emptyBody = !isKrxGuide && !a._att && start === 0 && !docs.KIND_LABEL[page.via] && emptyBodyAfterHeading(page.text);
  if (!isKrxGuide && !a._att && start === 0 && !docs.KIND_LABEL[page.via] && (cleanMd(page.text).length < 1500 || ((page.viewer || emptyBody) && cleanMd(page.text).length < 5000))) {
    page.links = page.links || [];
    let host = ""; try { host = new URL(page.url || u.href).hostname.replace(/^www\./, ""); } catch (e) {}
    const atts = page.links.concat((page.attach || []).filter(x => !page.links.some(l => l.url === x.url))).filter(l => isAttachLink(l) && (() => { try { return new URL(l.url).hostname.replace(/^www\./, "") === host; } catch (e) { return false; } })());
    const knownOnly = d && typeof d.body === "string" && !d.binary && html.knownAttach(d.body, page.url || u.href).length > 0; // 첨부 주소를 단추에서 찾아 이미 알려 준 게시물 — 다른 링크를 본문 첨부로 이어 읽지 않는다
    let pick = knownOnly ? null : atts.find(l => /下载|下載|附件|다운로드|내려받기|첨부|download|attach/i.test(l.text || "")) || (atts.length === 1 ? atts[0] : null);
    // 직접 접속 html에 첨부 링크·뷰어가 없는데 본문이 비어 보이면(자바스크립트가 나중에 붙이는 사이트 — 해관총서 customs/ 실측 2026-12-19)
    // 렌더된 화면을 한 번 받아 첨부 링크를 찾는다(대체 경로 하루 한도 안에서)
    if (!pick && emptyBody && page.via === "direct" && !a._alt && !a.direct_only && process.env.NIMBLE_API_KEY && deadline - Date.now() > 50000 && (await take(dayKey("paidfetch", caller), dailyLimit("paidFetch", caller), 2 * 86400))) {
      try {
        const nb = await nimbleExtract(page.url || u.href, deadline - 30000);
        const ra = attachLinksIn(nb.html, nb.url || page.url || u.href).filter(l => { try { return new URL(l.url).hostname.replace(/^www\./, "") === host; } catch (e) { return false; } });
        pick = ra.find(l => /下载|下載|附件|다운로드|내려받기|첨부|download|attach/i.test(l.text || "")) || (ra.length === 1 ? ra[0] : null);
        if (VIEWER_RE.test(nb.html || "")) page.viewer = true;
        tried.push(`본문이 비어 보여 렌더 화면으로 첨부 찾기: ${pick ? "찾음" : "없음"}`);
      } catch (e) { tried.push(`본문이 비어 보여 렌더 화면으로 첨부 찾기 실패: ${String(e.message || e).slice(0, 60)}`); }
    }
    if (!pick && (page.viewer || emptyBody) && !a._alt && hardEnd - Date.now() > 12000) {
      // 첨부 링크 없이 문서 뷰어(WPS 등)에만 표가 있는 게시물 — 뷰어는 서명된 요청으로 화면을 그려 서버에서 표를 꺼낼 수 없다.
      // 같은 기관이 같은 제목으로 다른 게시처에도 올리는 일이 많아(해관총서 tjs ↔ customs, 2026-12-19) 같은 사이트에서 같은 제목을 찾아 그 게시물의 첨부를 읽는다.
      const hd = (String(page.text).match(/^#{1,3}\s+(.+)$/m) || [])[1] || page.title || "";
      const ttl = hd.replace(/\s+/g, " ").trim();
      const norm = t => String(t || "").replace(/[\s\u3000]+/g, "").replace(/[（(]/g, "(").replace(/[）)]/g, ")");
      if (ttl.length >= 6 && host) {
        try {
          const sr = await webSearch({ query: ttl.slice(0, 200), include_domains: [host], max_results: 8 }, caller);
          const res = (sr && sr.structuredContent && sr.structuredContent.results) || [];
          const me = String(page.url || u.href).split("#")[0];
          const alt = res.find(r => r.url && r.url.split("#")[0] !== me && norm(r.title) === norm(ttl) && (() => { try { return new URL(r.url).hostname.replace(/^www\./, "") === host; } catch (e) { return false; } })());
          if (alt && hardEnd - Date.now() < 45000) {
            // 다시 읽을 시간이 없으면 주소만 알려 준다(모델이 이어서 읽음)
            page.notes = (page.notes || []).concat([`이 게시물은 문서 뷰어뿐이라 서버에서 표를 꺼내지 못했습니다 — 같은 사이트의 같은 제목 게시물 ${alt.url} 에 첨부가 있을 수 있으니 그 주소를 fetch_page로 읽으세요.`]);
            page.text = page.text + `\n\n[같은 제목의 다른 게시물: ${alt.url} — 시간이 모자라 이어 읽지 못함, 이 주소를 읽으세요]`;
          } else if (alt) {
            const r2 = await fetchPage({ ...a, url: alt.url, start: 0, links: false, _alt: true, _deadline: hardEnd - 3000, max_chars: Math.max(4000, maxChars - 1000) }, caller);
            const t2 = r2 && !r2.isError && r2.content && r2.content[0] && r2.content[0].text;
            if (t2 && /\[본문이 첨부 파일·문서 뷰어뿐인 게시물이라 첨부/.test(t2)) {
              page.text = page.text + `\n\n[이 게시물은 문서 뷰어로만 표를 보여 주고 내려받기 링크가 없어, 같은 사이트의 같은 제목 게시물(${alt.url})에서 첨부를 읽었습니다]\n` + t2;
              page.notes = (page.notes || []).concat([`이 게시물은 문서 뷰어뿐이라 같은 제목의 다른 게시물(${alt.url})의 첨부 파일을 붙였습니다 — 출처는 그 게시물과 첨부 파일로 적으세요.`]);
            }
          }
          if (!/같은 제목 게시물|같은 제목의 다른 게시물/.test(page.text)) page.notes = (page.notes || []).concat(["이 게시물의 본문은 문서 뷰어(화면)뿐이라 서버에서 표를 꺼내지 못했습니다 — 같은 기관의 다른 게시처(같은 제목)를 찾아 첨부를 읽거나, 브라우저 도구로 열어 뷰어 화면을 읽으세요. 이 결과만 보고 '자료 없음'으로 쓰지 마세요."]);
        } catch (e) { page.notes = (page.notes || []).concat([`문서 뷰어 게시물의 같은 제목 게시물 찾기 실패: ${String(e.message || e).slice(0, 80)}`]); }
      }
    }
    if (pick && hardEnd - Date.now() > 6000) {
      try {
        // 남은 시간이 짧으면 첨부는 직접 받기만(대체 경로 없이)
        const r = await fetchPage({ ...a, url: pick.url, referer: page.url || u.href, links: false, _att: true, _deadline: hardEnd - 1000, direct_only: a.direct_only || hardEnd - Date.now() < 40000, max_chars: Math.max(4000, maxChars - 1000) }, caller);
        const at = r && !r.isError && r.content && r.content[0] && r.content[0].text;
        if (at) {
          page.text = page.text + `\n\n[본문이 첨부 파일·문서 뷰어뿐인 게시물이라 첨부 '${pick.text}'를 이어서 읽었습니다 — ${pick.url}]\n` + at;
          page.notes = (page.notes || []).concat([`이 게시물의 본문은 첨부 파일(${pick.url})이라 그 내용을 아래에 붙였습니다 — 답의 출처는 이 첨부 파일로 적으세요.`]);
        }
      } catch (e) { page.notes = (page.notes || []).concat([`첨부(${pick.url})를 이어서 읽지 못함: ${String(e.message || e).slice(0, 80)} — fetch_page(첨부 주소, referer=이 페이지)로 다시 읽으세요.`]); }
    }
  }
  // 유튜브·동영상 서비스 페이지는 제목·설명만 글로 온다 — 말한 내용은 받아쓰기 도구로(2026-12-19)
  // SEC 공시 원문(EDGAR)은 읽히더라도 전용 도구가 먼저다(2026-12-22 사용자 지적) — 이 도구는 전용 도구가 다루지 않는 sec.gov 페이지(보도자료·규칙 등)용
  try { const eu = new URL(page.url || u.href); if (start === 0 && /(^|\.)sec\.gov$/i.test(eu.hostname) && /^\/(?:Archives\/edgar|cgi-bin\/browse-edgar|ix)\b/i.test(eu.pathname)) page.notes = (page.notes || []).concat(["SEC 공시는 전용 도구가 먼저입니다 — 재무 수치는 get_company_facts, 공시 목록은 get_company_filings, 문서 목록은 list_filing_documents, 본문은 get_filing_section, 기관 보유 종목은 get_institutional_holdings. 이 글은 그 도구로 안 되는 부분을 볼 때만 근거로 쓰세요."]); } catch (e) { /* 무시 */ }
  try { const hh = new URL(page.url || u.href).hostname.replace(/^(www|m)\./, ""); if (start === 0 && /^(youtube\.com|youtu\.be|vimeo\.com|tv\.naver\.com|tv\.kakao\.com)$/i.test(hh)) page.notes = (page.notes || []).concat([`동영상 페이지라 이 글은 제목·설명뿐입니다 — 영상에서 말한 내용이 필요하면 받아쓰기 도구 media_transcribe(source_url=${page.url || u.href})로 받아쓰세요(없으면 영상 내용은 확인 못 함으로 쓰세요).`]); } catch (e) { /* 무시 */ }
  if (entryText) {
    // 문서 안 그림 안내의 번호를 '파일 이름#번호'로 — 번호만 넣으면 묶음의 그림 파일로 읽힌다
    const nm = (entryPath || zipKey).replace(/\$/g, "$$$$");
    page.notes = [`압축 묶음 안의 파일 하나만 읽었습니다(다른 파일은 이 글에 없음). 이어 읽기(start)·쪽 그림(pdf_pages)에도 같은 zip_entry를 함께 넣으세요.`]
      .concat((page.notes || []).map(n => n.replace(/zip_entry=N\b/g, `zip_entry='${nm}#N'`).replace(/#entry=N\b/g, `#entry=${nm}#N`)));
  }
  const s = sliceText(page.text, start, maxChars);
  const docLabel = docs.KIND_LABEL[page.via];
  const head = [`${docLabel ? `[${docLabel}]` : "[웹페이지]"} ${page.title || shownUrl(page.url)}`, `주소: ${shownUrl(page.url)}`];
  if (page.via === "hwp" || page.via === "hwpx" || page.via === "docx" || page.via === "xlsx" || page.via === "pptx") head.push("표는 칸 단위 마크다운 표로, 칸 안 줄바꿈은 ' / '로 바꿨습니다(병합 칸은 왼쪽 위 칸에만 글).");
  if (page.via === "pdf") {
    head.push("PDF를 서버에서 글로 바꿨습니다. 쪽은 [쪽 N]으로 나눴습니다. 테두리선이 있는 표는 칸을 복원해 마크다운 표로 냈습니다.");
    const tc = page.tableCheck;
    const unsure = tc ? [...new Set(tc.failed.map(f => f.page).concat(tc.borderless.map(b => b.page)))].sort((x, y) => x - y) : [];
    if (unsure.length) head.push(`★ 표 확인 필요 — ${unsure.join("·")}쪽의 표 ${tc.failed.length + tc.borderless.length}개는 칸을 확실히 복원하지 못해 본문에 [표 확인 필요]로 표시했습니다. 그 표의 수치·항목이 답에 필요하면 이 글로 답하지 말고 다음 순서로 확인하세요: ① 같은 게시물에 HWP·HWPX·엑셀 첨부가 있으면 그것을 fetch_page로 읽기 ② fetch_page(url, pdf_pages=[쪽 번호])로 그 쪽 그림을 받아 눈으로 읽기(최대 3쪽씩 — 도구에 pdf_pages 인자가 보이지 않으면 주소 끝에 #page=쪽번호, 여러 쪽은 #page=3,4) ③ 정부 사이트 문서뷰어(바로보기)·회사 보도자료 HTML·회사 IR 자료실의 재무 엑셀·공시 원문(DART·SEC) 같은 다른 형식의 원문 ④ 그래도 확인 못 하면 그 수치는 '원문 표 미확인'으로 밝히기.`);
    if (tc && tc.headerShift && tc.headerShift.length) head.push(`★ 머리 칸 밀림 의심 — ${tc.headerShift.join("·")}쪽의 다시 읽은 표는 열 이름과 숫자가 한 칸씩 어긋났을 수 있습니다(본문에 [머리 칸 밀림 의심] 표시). 그 표의 값을 열 이름으로 고르기 전에 fetch_page(url, pdf_pages=[${tc.headerShift[0]}])로 쪽 그림과 대조하세요.`);
  }
  if (page.via === "hwp" || page.via === "hwpx") head.push("쪽 모양(표·그림·도형 배치)이 필요하면 fetch_page(url, pdf_pages=[쪽 번호])로 한글 문서를 PDF로 바꿔 그린 쪽 그림을 받을 수 있습니다(한 번에 3쪽, 일부 글꼴은 비슷한 글꼴로 바뀜).");
  if (!entryText && (page.via === "docx" || page.via === "pptx" || page.via === "xlsx")) head.push(`쪽 모양(도형 배치·연결선·SmartArt·차트 그림)이 필요하면 fetch_page(url, pdf_pages=[${page.via === "pptx" ? "슬라이드" : "쪽"} 번호])로 마이크로소프트 Office가 그린 쪽 그림을 받을 수 있습니다(한 번에 3쪽).`);
  if (page.via === "pdf" && page.noTextPages) head.push(`★ 글자 없는 쪽 — ${page.noTextPages.join("·")}쪽은 스캔 그림으로 보여 내용이 이 글에 없습니다(본문에 [글자 없는 쪽]으로 표시). 별지·첨부 표·서명 쪽일 수 있으니, 이 문서로 답하기 전에 fetch_page(url, pdf_pages=[${page.noTextPages.slice(0, 3).join(", ")}])로 쪽 그림을 받아 읽으세요(도구에 pdf_pages 인자가 보이지 않으면 주소 끝에 #page=쪽번호). 붙인 그림이 보이지 않는 환경이면 그 쪽은 '원문 미확인(스캔 쪽)'으로 밝히세요.`);
  if (page.via === "ocr") head.push(OCR_WARN);
  if (page.mode === "article") head.push("기사 본문만 골라 읽었습니다(메뉴·추천 기사 목록 제외).");
  if (forAgent() && page.notes) page.notes = page.notes.map(agentNote);
  (page.notes || []).forEach(n => head.push(n));
  if (page.keptMin !== undefined) head.push(page.via === "ocr" ? `서버 보관본(${page.keptMin}분 전 글자 인식 결과, 1시간 보관 — 다시 인식하지 않음)` : `서버 보관본(${page.keptMin}분 전 ${page.via === "nimble" ? "브라우저 렌더" : "대체 경로"}로 읽음, 1시간 보관 — 다시 읽지 않아 유료 횟수를 쓰지 않았습니다)`);
  if (page.published) head.push(`게시: ${page.published}`);
  if (page.description && start === 0) head.push(`설명: ${page.description}`);
  head.push(`글자 ${s.start}~${s.end} / 전체 ${s.total}${s.next !== null ? ` — 이어 읽으려면 start=${s.next}` : ""}`);
  let text = head.join("\n") + "\n\n" + s.part;
  if (a.links && page.links && page.links.length) text += "\n\n[링크]\n" + page.links.map(l => `- ${l.button ? "[첨부 단추] " : ""}${l.text} — ${l.url}`).join("\n");
  return textResult(text, { url: page.url, title: page.title, published: page.published || "", description: start === 0 ? (page.description || "") : "", text: s.part, via: page.via, mode: page.mode || undefined, table_check: page.tableCheck ? { ok: page.tableCheck.ok, uncertain_pages: [...new Set(page.tableCheck.failed.map(f => f.page).concat(page.tableCheck.borderless.map(b => b.page)))].sort((x, y) => x - y) } : undefined, no_text_pages: page.noTextPages || undefined, zip_images: page.zipImages ? page.zipImages.length : undefined, doc_images: page.docImages ? page.docImages.length : undefined, figure_pages: page.figurePages || undefined, notes: page.notes && page.notes.length ? page.notes : undefined, start: s.start, end: s.end, total_chars: s.total, next_start: s.next, links: a.links ? page.links : undefined, tried: tried.length ? tried : undefined });
}

async function call(name, args, caller, channel) {
  const a = args || {};
  // 글자 인식 기본 = prefer_google(2026-12-04 사용자 결정 — 무료 인식은 실제 스캔에서 신뢰도 85~90을 내며 한글 8%·번호를 틀려 auto로는 구글로 거의 넘어가지 않음)
  const eng = OCR_ENGINES.includes(a.ocr_engine) ? a.ocr_engine : OCR_DEFAULT;
  const cx = { caller, channel: channel === "agent" ? "agent" : "account", ocrEngine: eng, tableReparse: ["auto", "off", "cost_effective", "agentic"].includes(a.table_reparse) ? a.table_reparse : "auto" };
  return CTX.run(cx, async () => {
    let ok = false;
    try {
      let r;
      if (name === "web_search") r = await webSearch(a, caller);
      else if (name === "fetch_page") r = await fmts.runWith({ password: a.password, find: a.find }, () => fetchPage(a, caller));
      else throw new Error(`알 수 없는 웹 도구: ${name}`);
      ok = !(r && r.isError);
      return r;
    } finally { usage.recordPath(caller, cx.channel, `tool.${name}`, ok); }
  });
}

// 브라우저가 받아 넘긴 첨부 파일을 글로 바꾼다(api/convert.js) — robots로 이 서버가 직접 읽지 않는 사이트의 첨부를
// 계정 채팅의 내장 브라우저가 받아 보낼 때 쓴다(2026-11-16). 사이트에 접속하지 않고 받은 바이트만 변환한다.
async function convertBuffer(buf, o) {
  o = o || {};
  // 브라우저가 보낸 첨부 변환 — 글자 인식은 fetch_page 기본과 같게(prefer_google), 구글 사용량 호출자 'convert'
  if (!CTX.getStore()) return CTX.run({ caller: "convert", channel: "account", ocrEngine: OCR_DEFAULT }, () => convertBuffer(buf, o));
  if (!buf || !buf.length) return { ok: false, error: "빈 파일" };
  if (buf.length > MAX_FILE_BYTES) return { ok: false, error: `파일이 너무 큼(${Math.round(MAX_FILE_BYTES / 1048576)}MB 초과)` };
  const pdf = docs.isPdf(buf);
  const d = { ok: true, binary: true, pdf, url: o.url || "(브라우저에서 받은 파일)", contentType: o.contentType || "", filename: o.filename || "", buf };
  const f = await fileFromBuf(d);
  // 글이 있는 쪽과 글자 없는 쪽이 섞인 PDF — 부른 쪽이 원하면 글자 없는 첫 쪽부터 글자 인식(한 번에 읽는 쪽 수까지)해 뒤에 붙인다.
  // 2026-12-26: 거래소 개정 예고안 PDF 가운데 앞 13쪽(개정문·부칙)은 글자가 없고 뒤 별표만 글자가 있는 것이 있었다.
  if (f.page && o.ocrMissing && pdf && (f.page.noTextPages || []).length) {
    const key = `convert:${require("crypto").createHash("sha256").update(buf).digest("hex")}`;
    let o2 = await paidCacheGet(key);
    if (!o2) {
      const first = f.page.noTextPages[0];
      // 표 다시 읽기(LlamaParse)는 끈다 — 본문만 필요하고, 켜면 10쪽에 23초가 걸린다(2026-12-26)
      const r = await CTX.run({ ...CTX.getStore(), tableReparse: "off" }, () => ocrScan(d, new URL("https://browser.local/file.pdf"), first, Number.MAX_SAFE_INTEGER));
      o2 = r.page || null;
      if (o2) { o2.text = o2.text.replace(/\n\n\[(?:이 응답은 전체|전체 \d+쪽을)[\s\S]*$/, ""); await paidCacheSet(key, o2); }
    }
    if (o2) return { ok: true, kind: "pdf+ocr", filename: d.filename, text: `${o2.text}\n\n${f.page.text}`, notes: (f.page.notes || []).concat(o2.notes || [], [OCR_WARN]), no_text_pages: f.page.noTextPages };
  }
  if (f.page) return { ok: true, kind: f.page.via, filename: d.filename, text: f.page.text, notes: f.page.notes || [], no_text_pages: f.page.noTextPages || undefined, table_check: f.page.tableCheck ? { ok: f.page.tableCheck.ok, uncertain_pages: [...new Set(f.page.tableCheck.failed.map(x => x.page).concat(f.page.tableCheck.borderless.map(b => b.page)))].sort((x, y) => x - y) } : undefined };
  if (f.scanPages) {
    let u; try { u = new URL(o.url || "https://browser.local/file.pdf"); } catch (e) { u = new URL("https://browser.local/file.pdf"); }
    const r = await ocrScan(d, u, Math.max(1, Number(o.ocrFirst) || 1), f.scanPages);
    if (r.page) return { ok: true, kind: "ocr", filename: d.filename, text: r.page.text, notes: r.page.notes.concat([OCR_WARN]) };
    return { ok: false, error: r.why, scan_pages: f.scanPages };
  }
  return { ok: false, error: String(f.fatal || f.why || "글로 바꾸지 못함").replace(/^직접 접속: /, "") };
}

module.exports = { TOOLS, NAMES, call, convertBuffer, nimblePdf, _test: { binaryGarbage, markHeaderShift, emptyBodyAfterHeading, freshAttachUrl, bestCoverage, unDocUrl, uaFor, relevance, queryTerms, hangulDominant, parseRobots, ruleMatch, privateIp, decodeBody, cleanMd } };
