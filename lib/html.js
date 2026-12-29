// HTML → 글. 2026-11-07 정규식 변환을 실제 HTML 파서(linkedom)로 바꿨다.
//
// 왜: 정규식 변환은 ① 속성 값 안의 '>'에서 태그를 잘못 끊어 위키백과에서 속성 JSON이 본문에 섞였고
//   ② 닫히지 않은 태그·중첩에서 본문을 통째로 놓쳤으며(연준 보도자료 목록: 본문 대신 머리말만 1,394자)
//   ③ 표를 칸 단위로 다루지 못해 원본 줄바꿈이 그대로 남았다(한국은행 기준금리 표가 칸마다 줄이 갈림).
//
// 본문 고르기
//   - 기사 표시가 있는 페이지(og:type=article, JSON-LD Article류, article:published_time)는 Readability(파이어폭스
//     읽기 모드와 같은 라이브러리)로 본문만 고른다. 메뉴·많이 본 기사·추천 기사 목록이 빠진다.
//   - 그 밖의 페이지(게시판 목록·통계표·기관 안내)는 종전처럼 <article>(하나일 때)·<main>·본문 영역 →
//     머리말·꼬리말·메뉴를 뺀 본문 전체 순으로 고른다. 목록 페이지에서 목록이 빠지지 않게 하려는 것.
//   - 본문이 거의 없으면(자바스크립트로 그리는 페이지) 페이지에 들어 있는 데이터(JSON-LD articleBody,
//     Next.js __NEXT_DATA__, Arc XP Fusion.globalContent 등)에서 글을 꺼낸다.
// 표
//   - 칸 병합(colspan·rowspan)을 살려 마크다운 표로(한글 문서 변환과 같은 gridToMarkdown).
//   - 1열 표·표 안의 표·아주 긴 칸이 있는 표는 배치용 표로 보고 문단으로 푼다.

// linkedom·parse5와 그 의존 패키지는 ES 모듈이라 Vercel 함수에서 require()로 불러오면 ERR_REQUIRE_ESM으로 죽는다
// (2026-11-07 미리보기 배포 실측). 그래서 처음 쓸 때 import()로 한 번 불러 둔다.
let LIBS = null;
async function libs() {
  if (!LIBS) {
    const [ld, p5] = await Promise.all([import("linkedom"), import("parse5")]);
    LIBS = { parseHTML: ld.parseHTML || (ld.default && ld.default.parseHTML), parse5: p5.parse ? p5 : p5.default };
  }
  return LIBS;
}
// linkedom은 표준 HTML 트리 구성을 하지 않아, DOCTYPE 앞 공백·조건부 주석이 있는 페이지에서 body가 비었다(2026-11-07 실측: 한국장학재단).
// 그래서 표준 파서(parse5)로 한 번 정리한 HTML을 linkedom에 넣는다.
function parseDoc(L, html) {
  let norm = html;
  try { norm = L.parse5.serialize(L.parse5.parse(html)); } catch (e) { /* 원본 그대로 */ }
  return L.parseHTML(norm).document;
}
const { Readability, isProbablyReaderable } = require("@mozilla/readability");
const { renderTable } = require("./docs");
const charset = require("./charset");

const SKIP = new Set(["script", "style", "noscript", "svg", "template", "canvas", "select", "button", "iframe", "frame", "frameset", "object", "embed", "audio", "video", "input", "textarea", "head", "link", "meta", "map", "dialog"]);
const BLOCK = new Set(["p", "div", "section", "article", "header", "footer", "ul", "ol", "dl", "dd", "dt", "blockquote", "table", "thead", "tbody", "tfoot", "tr", "figure", "figcaption", "main", "aside", "nav", "form", "fieldset", "address", "details", "summary", "center", "hr", "caption", "legend"]);
const CHROME_SEL = "nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary], #gnb, #lnb, #snb, .gnb, .lnb, .snb, #header, #footer, #skipNav, #skipnav, .skip, .skipnav, #skip-link, .breadcrumb, .location, #quick, .quick";
const JS_WALL = /(enable javascript|javascript (is )?(required|disabled)|자바스크립트를 (사용|활성|지원)|JavaScript를 (사용|활성)|브라우저에서 javascript)/i;

function isHidden(el) {
  if (el.hasAttribute("hidden")) return true;
  if (el.getAttribute("aria-hidden") === "true") return true;
  const st = (el.getAttribute("style") || "").replace(/\s+/g, "").toLowerCase();
  return st.includes("display:none") || st.includes("visibility:hidden");
}

// ---------- 본문 그림 ----------
// 표·공고문을 그림으로만 실은 페이지: 전에는 '[그림: 이유 69번째 이미지]'처럼 자리만 남기고 주소를 버려(대체 글이 없으면 자리도 안 남김)
// 그림 속 표가 있는 줄은 알아도 읽을 길이 없었다(2026-12-22 실측: 법제처 공정위 의결서의 관련매출액 표). 본문 그림으로 보이면 주소를 함께 남긴다.
// 아이콘·로고·공유 단추·링크 안의 작은 그림은 전처럼 대체 글만 남기거나 뺀다.
const DOC_BASE = new WeakMap(); // document → 주소
const NOT_BODY_ALT = /아이콘|로고|공유|배너|버튼|바로가기|공공누리|심벌|마크$|닫기|인쇄|카카오|페이스북|트위터|주소복사|\b(?:icon|logo|banner|button)\b/i;
const NOT_BODY_FILE = /(?:^|[_\-.])(?:ico|icon|icons|logo|btn|button|bullet|blt|arrow|blank|spacer|sns|share|banner|kogl|loading|sprite|emoji|avatar|profile|pixel|bg|quick)(?:[_\-.\d]|$)|\.svg$/i;
const NOT_BODY_DIR = /\/(?:ico|icons?|logos?|btns?|buttons?|sns|banners?|sprites?|emoji)\//i;
const BODY_IMG_ALT = /이미지|그림|사진|도표|차트|그래프|별표|별첨|서식|현황|추이|포스터|카드뉴스|\bfig(?:ure)?\b|\btable\b|\bchart\b/i;
const BODY_IMG_SRC = /upload|editor|attach|atch|flDownload|filedown|getimage|imageview|image\.do|imgview|board|bbs|namo|smarteditor|ckeditor/i;
const imgSize = (el, k) => { const v = parseInt(el.getAttribute(k), 10); if (v > 0) return v; const m = (el.getAttribute("style") || "").match(new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*(\\d+)`)); return m ? Number(m[1]) : 0; };
function bodyImage(el) {
  const base = DOC_BASE.get(el.ownerDocument); if (!base) return "";
  const lazy = el.getAttribute("data-src") || el.getAttribute("data-original") || el.getAttribute("data-lazy-src");
  const src = (lazy || el.getAttribute("src") || "").trim();
  if (!src || /^(?:data|blob|javascript):/i.test(src)) return "";
  // 법제처 결정문에 남은 내부 파일 이름(table_image_79(1).png)은 원문 화면에서도 열리지 않는다(2026-12-22)
  if (/^https?:\/\/(?:www\.)?law\.go\.kr\//i.test(String(base)) && !src.includes("/")) return "";
  let url; try { url = new URL(src, base); } catch (e) { return ""; }
  if (!/^https?:$/.test(url.protocol) || url.href.length > 400) return "";
  const alt = (el.getAttribute("alt") || "").trim();
  const w = imgSize(el, "width"), h = imgSize(el, "height");
  if ((w && w < 80) || (h && h < 40)) return "";
  if (NOT_BODY_ALT.test(alt) || NOT_BODY_DIR.test(url.pathname) || NOT_BODY_FILE.test(url.pathname.split("/").pop())) return "";
  if (el.closest && el.closest("a[href]") && !(w >= 300) && !BODY_IMG_SRC.test(url.href)) return "";
  if (!(w >= 200 || h >= 200 || BODY_IMG_ALT.test(alt) || BODY_IMG_SRC.test(url.href))) return "";
  return url.href.replace(/\|/g, "%7C").replace(/ /g, "%20");
}

// ---------- DOM → 글 ----------
function nodeText(root, opts) {
  opts = opts || {};
  const out = [];
  const walk = (n) => {
    if (n.nodeType === 3) { out.push(n.nodeValue.replace(/[\s ]+/g, " ")); return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toLowerCase();
    if (SKIP.has(tag) || isHidden(n)) return;
    if (tag === "br") { out.push("\n"); return; }
    if (tag === "img") {
      const alt = (n.getAttribute("alt") || "").replace(/\s+/g, " ").trim(), addr = bodyImage(n);
      if (addr) out.push(` [그림: ${alt.length >= 2 ? alt.slice(0, 300) + " — " : ""}${addr}] `);
      else if (alt.length >= 2 && alt.length <= 80 && !opts.inCell) out.push(` [그림: ${alt}] `);
      return;
    }
    if (tag === "table") { const t = tableText(n, opts); if (t) out.push(opts.inCell ? ` ${t} ` : `\n${t}\n`); return; }
    if (tag === "pre") { out.push("\n" + n.textContent + "\n"); return; }
    if (/^h[1-6]$/.test(tag)) { out.push(opts.inCell ? " " : "\n\n## "); n.childNodes.forEach(walk); out.push("\n"); return; }
    if (tag === "li") { out.push(opts.inCell ? " · " : "\n- "); n.childNodes.forEach(walk); out.push("\n"); return; }
    const block = BLOCK.has(tag);
    if (block) out.push("\n");
    n.childNodes.forEach(walk);
    if (block) out.push("\n");
  };
  walk(root);
  return out.join("").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/^(?:[-·]\s*)+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

function tableText(table, opts) {
  const rows = [];
  // 이 표에 바로 딸린 행만(안쪽 표의 행 제외)
  const collect = (el) => {
    for (const c of el.children) {
      const t = c.tagName.toLowerCase();
      if (t === "tr") rows.push(c);
      else if (t === "thead" || t === "tbody" || t === "tfoot") collect(c);
    }
  };
  collect(table);
  if (!rows.length) return nodeText(table.ownerDocument.createElement("div"));
  const nested = !!table.querySelector("table");
  if (opts && opts.inCell) {
    // 칸 안의 표는 행마다 한 줄로
    return rows.map(r => [...r.children].filter(c => /^t[dh]$/i.test(c.tagName)).map(c => nodeText(c, { inCell: true }).replace(/\s+/g, " ").trim()).filter(Boolean).join(" ")).filter(Boolean).join(" ; ");
  }
  const cells = []; const taken = new Set();
  rows.forEach((tr, r) => {
    let col = 0;
    for (const td of tr.children) {
      if (!/^t[dh]$/i.test(td.tagName) || isHidden(td)) continue;
      while (taken.has(`${r},${col}`)) col++;
      const cs = Math.min(50, Math.max(1, parseInt(td.getAttribute("colspan"), 10) || 1));
      const rs = Math.min(500, Math.max(1, parseInt(td.getAttribute("rowspan"), 10) || 1));
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) taken.add(`${r + i},${col + j}`);
      const text = nested ? nodeText(td) : nodeText(td, { inCell: true });
      cells.push({ row: r, col, rowSpan: rs, colSpan: cs, text });
      col += cs;
    }
  });
  const capEl = table.querySelector("caption");
  const cap = capEl ? nodeText(capEl, { inCell: true }).replace(/\s+/g, " ").trim() : "";
  const nonEmpty = cells.filter(c => c.text.trim());
  if (!nonEmpty.length) return "";
  // 1행짜리 표는 한 줄로
  if (new Set(nonEmpty.map(c => c.row)).size === 1 && !nested) return (cap ? `표: ${cap}\n` : "") + nonEmpty.map(c => c.text.replace(/\s+/g, " ").trim()).join(" | ");
  const body = renderTable(cells, rows.length, 0, nested);
  return (cap && !nested ? `표: ${cap}\n` : "") + body;
}

// ---------- 메타·내장 데이터 ----------
function meta(document, sel) { const el = document.querySelector(sel); return el ? (el.getAttribute("content") || "").trim() : ""; }
function jsonLdObjects(document) {
  const out = [];
  const add = o => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { o.forEach(add); return; }
    out.push(o);
    if (Array.isArray(o["@graph"])) o["@graph"].forEach(add);
    if (o.mainEntity && typeof o.mainEntity === "object") add(o.mainEntity);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { add(JSON.parse(s.textContent.trim())); } catch (e) { /* 깨진 JSON-LD는 건너뜀 */ }
  }
  return out;
}
const isArticleType = t => [].concat(t || []).some(x => /Article|BlogPosting|Report|NewsArticle|PressRelease/i.test(String(x)));

// 문자열 안에서 marker 뒤 첫 '{'부터 짝이 맞는 '}'까지 잘라 JSON으로
function jsonAfter(src, marker) {
  const i = src.indexOf(marker); if (i < 0) return null;
  const s = src.indexOf("{", i + marker.length); if (s < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let k = s; k < src.length && k < s + 8e6; k++) {
    const ch = src[k];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true; else if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) { try { return JSON.parse(src.slice(s, k + 1)); } catch (e) { return null; } } }
  }
  return null;
}
const SKIP_KEYS = /^(url|src|href|link|id|_id|uuid|canonical.*|image.*|thumbnail.*|photo.*|video.*|css|class(name)?|style|script|token|hash|key|slug|path|type|subtype|mime.*|width|height|alt|caption_?credit|credits?|tags?|keywords?|seo.*|meta.*|og.*|twitter.*|tracking.*|ads?|advert.*|related.*|recommend.*|popular.*|ranking.*|footer.*|header.*|nav.*|menu.*)$/i;
function stripTags(s) { return String(s).replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, " ").trim(); }
// 데이터 묶음에서 문장처럼 보이는 글만 순서대로 모은다
function proseFrom(obj) {
  // Arc XP: content_elements [{type:"text", content}]
  const arc = [];
  const findArc = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 12 || arc.length) return;
    if (Array.isArray(o.content_elements) && o.content_elements.some(e => e && e.type === "text")) {
      o.content_elements.forEach(e => { if (e && (e.type === "text" || e.type === "header") && e.content) arc.push((e.type === "header" ? "## " : "") + stripTags(e.content)); });
      return;
    }
    for (const v of Array.isArray(o) ? o : Object.values(o)) findArc(v, depth + 1);
  };
  findArc(obj, 0);
  if (arc.join("").length >= 200) return arc;
  const out = []; const seen = new Set();
  const walk = (o, key, depth) => {
    if (depth > 30 || out.length > 400) return;
    if (typeof o === "string") {
      if (key && SKIP_KEYS.test(key)) return;
      if (o.length < 40 || /^(https?:|\/\/|data:|\{|\[)/.test(o)) return;
      const t = stripTags(o);
      if (t.length < 40 || (t.match(/\s/g) || []).length < 4) return;
      if (/[{};]\s*[a-z-]+\s*:/.test(t) && !/[가-힣]/.test(t)) return; // CSS·코드
      if (seen.has(t)) return; seen.add(t); out.push(t); return;
    }
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) o.forEach(v => walk(v, key, depth + 1));
    else for (const [k, v] of Object.entries(o)) { if (SKIP_KEYS.test(k)) continue; walk(v, k, depth + 1); }
  };
  walk(obj, "", 0);
  return out;
}
function embeddedText(document, ld) {
  // 1) JSON-LD articleBody
  for (const o of ld) if (typeof o.articleBody === "string" && o.articleBody.trim().length >= 200) return { text: stripTags(o.articleBody), from: "JSON-LD articleBody" };
  // 2) 페이지 상태 데이터
  const tries = [];
  const nd = document.querySelector("script#__NEXT_DATA__");
  if (nd) { try { tries.push(["Next.js 데이터", JSON.parse(nd.textContent)]); } catch (e) {} }
  const nuxt = document.querySelector("script#__NUXT_DATA__");
  if (nuxt) { try { tries.push(["Nuxt 데이터", JSON.parse(nuxt.textContent)]); } catch (e) {} }
  for (const s of document.querySelectorAll("script:not([src])")) {
    const src = s.textContent;
    if (src.length < 200) continue;
    for (const mk of ["Fusion.globalContent", "__INITIAL_STATE__", "__PRELOADED_STATE__", "__APOLLO_STATE__", "__NEXT_DATA__"]) {
      if (src.includes(mk)) { const j = jsonAfter(src, mk); if (j) tries.push([mk === "Fusion.globalContent" ? "Arc 데이터" : mk.replace(/_/g, "") + " 데이터", j]); }
    }
  }
  for (const [label, obj] of tries) {
    const parts = proseFrom(obj);
    const text = parts.join("\n\n");
    if (text.length >= 300) return { text, from: label };
  }
  return null;
}

// ---------- 링크 ----------
// 첨부·내려받기로 보이는 주소·함수 이름
const FILE_HREF = /(?:down|file|attach|atch)|\.(?:pdf|hwpx?|docx?|xlsx?|pptx?|zip)(?:[?#&]|$)/i;
const FILE_NAME = /[^\/\\'"=&?]+\.(?:pdf|hwpx?|docx?|xlsx?|pptx?|zip|txt|csv)\b/i;
const DOWN_FN = /down|file|attach|atch/i;
const NOT_DOWN_FN = /upload|delete|del_|remove|print|share|search|paging|page_|sort|toggle|menu/i;
// 함수 호출 — 따옴표 안의 괄호는 인자로 본다(파일 이름 '주간국내유가동향_12월_3주(1).pdf', 2026-12-23 오피넷 실측: 괄호 든 파일 이름의 단추를 모두 놓침)
const JS_CALL = /([A-Za-z_$][\w$.]*)\s*\(((?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[^'"()])*)\)/g;
function jsArgs(s) {
  const out = []; const re = /\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|(-?\d+(?:\.\d+)?)|([A-Za-z_$][\w$.]*))\s*(?:,|$)/y;
  let m; re.lastIndex = 0;
  while (re.lastIndex < s.length && (m = re.exec(s))) { if (m[4] !== undefined) return null; out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]); if (m[0] === "") break; }
  return re.lastIndex >= s.trimEnd().length ? out : null;
}
// 내려받기 함수 정의(페이지 안 script)에서 주소 틀을 찾아 인자를 끼운다: '/path?id=' + id + '&sn=' + encodeURIComponent(sn)
function fnTemplate(scripts, name, args) {
  const short = name.split(".").pop().replace(/[$]/g, "\\$");
  const defs = [new RegExp(`function\\s+${short}\\s*\\(([^)]*)\\)\\s*\\{`, "g"), new RegExp(`${short}\\s*[=:]\\s*function\\s*\\(([^)]*)\\)\\s*\\{`, "g")];
  for (const re of defs) {
    let m;
    while ((m = re.exec(scripts))) {
      const params = m[1].split(",").map(p => p.trim()).filter(Boolean);
      const body = scripts.slice(m.index + m[0].length, m.index + m[0].length + 2000);
      const val = {}; params.forEach((p, i) => { val[p] = args[i] !== undefined ? args[i] : ""; });
      // 주소처럼 보이는 문자열로 시작하는 '+' 연결식
      const chain = /(['"])((?:\/|https?:\/\/|\.\.?\/)[^'"]*?(?:\.do|\.php|\.jsp|\.aspx?|\.cm|down|file)[^'"]*)\1((?:\s*\+\s*(?:(?:encodeURIComponent|encodeURI|escape)\s*\(\s*[A-Za-z_$][\w$]*\s*\)|[A-Za-z_$][\w$]*|'[^']*'|"[^"]*"))*)/gi;
      let c;
      while ((c = chain.exec(body))) {
        let url = c[2]; let ok = true;
        const parts = c[3].match(/(?:encodeURIComponent|encodeURI|escape)\s*\(\s*[A-Za-z_$][\w$]*\s*\)|[A-Za-z_$][\w$]*|'[^']*'|"[^"]*"/g) || [];
        for (const p of parts) {
          if (/^['"]/.test(p)) { url += p.slice(1, -1); continue; }
          const enc = /^(?:encodeURIComponent|encodeURI|escape)/.test(p); const id = enc ? p.replace(/^[^(]*\(\s*|\s*\)$/g, "") : p;
          if (!(id in val)) { ok = false; break; }
          url += enc ? encodeURIComponent(val[id]) : val[id];
        }
        if (ok && (parts.length || /[?&=]/.test(url))) return url;
      }
    }
  }
  return "";
}
// 숨은 칸에 값을 넣고 양식을 보내는(submit) 함수 — 주소 틀이 '+' 연결식이 아니라 양식(form)의 action과 칸 이름에 있다:
//   function do_download(filePath, fileName){ $("#downPath").val(filePath); $("#downName").val(fileName); $("#DownloadVo").attr({"action":"/download.do"}).submit(); }
// 양식 칸(기본값 포함)에 인자를 넣어 action?칸=값 주소를 만든다. 양식이 POST면 주소 끝에 #post를 붙인다 — fetch_page가 그 주소를
// 같은 칸으로 POST해 받는다(GET으로는 '파일 없음' 화면만 오는 사이트). 함수가 양식을 보내지 않거나 칸을 못 찾으면 만들지 않는다.
// (2026-12-22 결함 탐색: 오피넷 유가 동향 게시판 — 글 열기 go_detail·첨부 do_download가 모두 POST 양식이라 글·첨부 주소를 못 찾고,
//  첫 인자 '/opifile/doptd/'를 첨부 주소로 잘못 실었다. 2026-12-23 실측: POST /download.do filePath·fileName → PDF 6쪽, 같은 칸 GET은 '파일 없음')
function formTemplate(scripts, name, args, document) {
  if (!document) return "";
  const short = name.split(".").pop().replace(/[$]/g, "\\$");
  const defs = [new RegExp(`function\\s+${short}\\s*\\(([^)]*)\\)\\s*\\{`, "g"), new RegExp(`${short}\\s*[=:]\\s*function\\s*\\(([^)]*)\\)\\s*\\{`, "g")];
  for (const re of defs) {
    let m;
    while ((m = re.exec(scripts))) {
      const params = m[1].split(",").map(p => p.trim()).filter(Boolean);
      let body = scripts.slice(m.index + m[0].length, m.index + m[0].length + 2000);
      const nx = body.search(/\bfunction\s+[A-Za-z_$][\w$]*\s*\(/); if (nx >= 0) body = body.slice(0, nx);
      const val = {}; params.forEach((p, i) => { val[p] = args[i] !== undefined ? String(args[i]) : ""; });
      const url = formUrl(body, val, document);
      if (url) return url;
    }
  }
  return "";
}
// 함수 몸(body)에서 숨은 칸 넣기·양식 보내기를 찾아 주소를 만든다. val = 변수 이름 → 값
function formUrl(body, val, document) {
  if (!document || !/\.submit\s*\(\s*\)/.test(body)) return "";
  const lit = v => (v.startsWith("'") || v.startsWith('"')) ? v.slice(1, -1) : (v in val ? val[v] : null);
  const VAL = `('(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*"|[A-Za-z_$][\\w$]*)`;
  const sets = []; // [{id|name, form?}, 값]
  for (const x of body.matchAll(new RegExp(`\\$\\(\\s*['"]#([\\w-]+)['"]\\s*\\)\\s*\\.\\s*val\\(\\s*${VAL}\\s*\\)`, "g"))) { const v = lit(x[2]); if (v !== null) sets.push([{ id: x[1] }, v]); }
  for (const x of body.matchAll(new RegExp(`getElementById\\(\\s*['"]([\\w-]+)['"]\\s*\\)\\s*\\.\\s*value\\s*=\\s*${VAL}`, "g"))) { const v = lit(x[2]); if (v !== null) sets.push([{ id: x[1] }, v]); }
  for (const x of body.matchAll(new RegExp(`(?:document\\.)?([A-Za-z_$][\\w$]*)\\.([A-Za-z_$][\\w$]*)\\.value\\s*=\\s*${VAL}`, "g"))) { if (x[1] === "this") continue; const v = lit(x[3]); if (v !== null) sets.push([{ form: x[1], name: x[2] }, v]); }
  if (!sets.length) return "";
  // 보내는 양식과 action: $("#F").attr({"action":"/x"}) · $("#F").attr("action","/x") · document.F.action = "/x" · F.submit()
  let formEl = null, action = null;
  let a = new RegExp(`\\$\\(\\s*['"]#([\\w-]+)['"]\\s*\\)\\s*\\.\\s*attr\\(\\s*(?:\\{\\s*['"]?action['"]?\\s*:\\s*|['"]action['"]\\s*,\\s*)(['"])([^'"]*)\\2`).exec(body);
  if (a) { formEl = document.getElementById(a[1]); action = a[3]; }
  if (!a) { a = /(?:document\.)?([A-Za-z_$][\w$]*)\.action\s*=\s*(['"])([^'"]*)\2/.exec(body); if (a) { formEl = document.querySelector(`form[name="${a[1]}"]`) || document.getElementById(a[1]); action = a[3]; } }
  if (!formEl) { const f = /\$\(\s*['"]#([\w-]+)['"]\s*\)\s*\.\s*submit\(|(?:document\.)?([A-Za-z_$][\w$]*)\.submit\(/.exec(body); if (f) formEl = document.getElementById(f[1] || f[2]) || document.querySelector(`form[name="${f[1] || f[2]}"]`); }
  if (!formEl || String(formEl.tagName).toLowerCase() !== "form") return "";
  if (action === null) action = formEl.getAttribute("action") || "";
  if (!action || /^javascript:/i.test(action)) return "";
  const fields = new Map();
  for (const inp of formEl.querySelectorAll("input[name], select[name], textarea[name]")) {
    const t = (inp.getAttribute("type") || "").toLowerCase();
    if (["submit", "button", "image", "file", "reset"].includes(t) || ((t === "checkbox" || t === "radio") && !inp.hasAttribute("checked"))) continue;
    fields.set(inp.getAttribute("name"), inp.getAttribute("value") || "");
  }
  for (const [k, v] of sets) {
    let nm = null;
    if (k.id) { const el = document.getElementById(k.id); nm = el && el.getAttribute("name"); if (el && !formEl.contains(el)) nm = null; }
    else { const f = document.querySelector(`form[name="${k.form}"]`) || document.getElementById(k.form); if (f === formEl) nm = k.name; }
    if (!nm) return "";
    fields.set(nm, v);
  }
  // 한글 등은 그대로 두어 페이지 글자 코드(EUC-KR 사이트)에 맞춰 encodeQueryLegacy가 바꾸게 하고, 주소를 깨는 기호만 바꾼다
  const enc = x => String(x).replace(/[\x00-\x7f]/g, c => /[A-Za-z0-9\-_.~!*'()\/:@,;]/.test(c) ? c : encodeURIComponent(c));
  const q = [...fields.entries()].map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
  const post = (formEl.getAttribute("method") || "get").toLowerCase() === "post";
  return action + (q ? (action.includes("?") ? "&" : "?") + q : "") + (post ? "#post" : "");
}
// 전자정부 표준 프레임워크의 첨부 함수(주소 틀이 공통 스크립트 파일에 있어 페이지에서 안 보임)
const KNOWN_FN = {
  fn_egov_downfile: a => a[0] ? `/cmm/fms/FileDown.do?atchFileId=${encodeURIComponent(a[0])}&fileSn=${encodeURIComponent(a[1] || "0")}` : "",
  // 건강보험심사평가원 게시판 downLoadBbs(순번, 글, 게시판 종류, 게시판) — 함수 정의가 페이지·공통 스크립트에서 보이지 않는다.
  // 2026-12-21 실측: 약제급여목록표 글 1712의 인자('1','1712','1','59')로 만든 주소에서 xlsx를 받음. 셋째 인자를 글 주소의 brdScnBltNo로 짐작해 넣으면 HTTP 410
  downloadbbs: (a, base) => (a.length >= 4 && /^https?:\/\/(?:www\.)?hira\.or\.kr\//i.test(String(base || "")) ? `/bbs/bbsCDownLoad.do?apndNo=${encodeURIComponent(a[0])}&apndBrdBltNo=${encodeURIComponent(a[1])}&apndBrdTyNo=${encodeURIComponent(a[2])}&apndBltNo=${encodeURIComponent(a[3])}` : ""),
  // 한국인터넷진흥원 게시판 fnPostAttachDownload(게시판, 글, 첨부 순번, 언어) — 정의가 공통 스크립트(common.js)에 있어 페이지에서 안 보인다.
  // 2026-12-22 실측: 입찰공고 글 10977의 인자(403,'10977',2,'KO')로 만든 주소에서 제안요청서 hwpx를 받음. 모든 쪽 바닥글의 기관 소개 자료(게시판 99999999)는 게시물 첨부가 아니라 뺀다
  fnpostattachdownload: (a, base) => (a.length >= 3 && String(a[0]) !== "99999999" && /^https?:\/\/(?:www\.)?kisa\.or\.kr\//i.test(String(base || "")) ? `/post/fileDownload?menuSeq=${encodeURIComponent(a[0])}&postSeq=${encodeURIComponent(a[1])}&attachSeq=${encodeURIComponent(a[2])}` : ""),
  // 온비드 물건·공고 화면 devUtil.fn_chkPdfRead(파일목록번호, 순번, '', 저장 이름, 해시) — 정의가 공통 스크립트에 있어 페이지에서 안 보인다.
  // 공고 API의 첨부 목록에는 '공고문' 칸의 파일이 빠지고 '첨부파일' 칸만 오므로, 공매공고문은 이 화면에서만 주소를 얻는다.
  // 2026-12-29 실측: 공고 917960의 공고문 인자('17142087','5','','…_1.pdf',해시)로 만든 주소에서 공매공고문 PDF를 받음
  fn_chkpdfread: (a, base) => (a.length >= 5 && /^\d+$/.test(String(a[0])) && /^https?:\/\/(?:www\.)?onbid\.co\.kr\//i.test(String(base || "")) ? `/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do?atchFileLstNo=${encodeURIComponent(a[0])}&atchSn=${encodeURIComponent(a[1])}&hashCrpsNo=${encodeURIComponent(a[4])}` : "")
};
const knownFn = name => KNOWN_FN[String(name).split(".").pop().toLowerCase()];
// 원문 html에서 위 함수로 여는 첨부 주소만 찾는다(링크 목록을 요청하지 않은 읽기에서도 첨부 주소를 알려 주려고)
function knownAttach(htm, base) {
  const out = [];
  for (const m of String(htm || "").matchAll(/(?:onclick\s*=\s*|javascript:\s*)["']?\s*([A-Za-z_$][\w$.]*)\s*\(([^()]*)\)/gi)) {
    const k = knownFn(m[1]); if (!k) continue;
    const args = jsArgs(m[2].replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"')); if (!args) continue;
    try { const u = k(args.map(String), base); if (!u) continue; const f = new URL(u, base).href; if (!out.includes(f)) out.push(f); } catch (e) { /* 다음 단추 */ }
  }
  return out.slice(0, 5);
}

// ---------- 스크립트로 그리는 표(격자) ----------
// 표 자리(빈 div)만 있고 값은 그리드 부품이 나중에 채우는 페이지 — 메뉴·비고 글이 있어 '본문 있음'으로 통과하면 표가 빠진 줄 모른다
// (2026-12-21 결함 탐색: 전력통계정보시스템 가중평균 SMP — rMateGridH5). 부품을 만드는 호출에서 자리 id를 찾아 그 자리가 비었는지 본다.
const GRID_CREATE = [
  /rMate(?:Data)?GridH5\.create\(\s*["'][^"']*["']\s*,\s*["']([\w-]+)["']/g,
  /AUIGrid\.create\(\s*["']#?([\w-]+)["']/g,
  /new\s+(?:RealGridJS|RealGrid)\.(?:GridView|TreeView)\(\s*["']#?([\w-]+)["']/g,
  /new\s+Tabulator\(\s*["']#([\w-]+)["']/g,
  /\$\(\s*["']#([\w-]+)["']\s*\)\.(?:jqGrid|jsGrid|pqGrid|dxDataGrid|kendoGrid)\(/g
];
async function emptyGrids(htm) {
  const ids = new Set(); const src = String(htm || "").slice(0, 1500000);
  for (const re of GRID_CREATE) for (const m of src.matchAll(re)) ids.add(m[1]);
  if (!ids.size) return [];
  const document = parseDoc(await libs(), src);
  return [...ids].filter(id => { const el = document.getElementById(id); return el && !nodeText(el, { inCell: true }).trim(); }).slice(0, 5);
}
const stylePx = (el, k) => { const m = (el.getAttribute("style") || "").match(new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*(-?[\\d.]+)px`)); return m ? Number(m[1]) : null; };
const styleHidden = el => /(?:visibility\s*:\s*hidden|display\s*:\s*none)/i.test(el.getAttribute("style") || "");
// 렌더된 화면에서 그 자리의 표를 꺼낸다: 진짜 표(table)면 그대로, 좌표로 놓은 칸(rMateGridH5)이면 left·top으로 행·열을 맞춘다
function gridText(el) {
  const items = [...el.querySelectorAll("[class*='DataGridItemRenderer']")].filter(c => !styleHidden(c)).map(c => ({ x: stylePx(c, "left"), y: stylePx(c, "top"), t: nodeText(c, { inCell: true }).replace(/\s+/g, " ").trim() })).filter(c => c.x !== null && c.y !== null);
  if (items.length) {
    const xs = [...new Set(items.map(c => c.x))].sort((a, b) => a - b), ys = [...new Set(items.map(c => c.y))].sort((a, b) => a - b);
    const heads = [...el.querySelectorAll("[class*='DataGridHeaderRenderer']")].filter(c => !styleHidden(c)).map(c => ({ x: stylePx(c, "left"), w: stylePx(c, "width"), y: stylePx(c, "top"), t: nodeText(c, { inCell: true }).replace(/\s+/g, " ").trim() })).filter(c => c.x !== null && c.w !== null && c.t).sort((a, b) => (a.y || 0) - (b.y || 0));
    const cell = t => String(t || "").replace(/\|/g, "\\|");
    const head = xs.map(x => cell(heads.filter(h => h.x <= x && x < h.x + h.w).map(h => h.t).join(" / ")));
    // 이름표가 붙지 않는 열이 있거나 칸이 겹치면 행·열을 믿을 수 없다 — 표로 내지 않는다
    const at = new Map(); for (const c of items) { const k = `${c.x},${c.y}`; if (at.has(k) && at.get(k) !== c.t) return ""; at.set(k, c.t); }
    if (head.some(h => !h)) return "";
    return [`| ${head.join(" | ")} |`, `|${xs.map(() => " --- ").join("|")}|`].concat(ys.map(y => `| ${xs.map(x => cell(at.get(`${x},${y}`))).join(" | ")} |`)).join("\n");
  }
  if (el.querySelector("table") || el.tagName.toLowerCase() === "table") return nodeText(el).trim();
  return "";
}
async function gridTables(htm, ids) {
  const document = parseDoc(await libs(), String(htm || ""));
  return ids.map(id => { const el = document.getElementById(id); return { id, text: el ? gridText(el) : "" }; }).filter(g => /\d/.test(g.text));
}
// 업로드 부품(RAON K-Upload)이 그리는 첨부 — 파일 이름·키가 스크립트 AddUploadedFile(순번, 이름, 경로, 크기, 키, 부품)에만 있다.
// 경로 칸이 주소면 그 주소, 비어 있으면 사이트별 내려받기 틀(목록 페이지 스크립트에서 확인한 것)로 만든다. 틀을 모르면 이름만 돌려준다.
// (2026-12-21 실측: 한국부동산원 보도자료 — 글 보기 화면은 문서 뷰어와 이 부품뿐, 첨부 주소는 목록 화면 팝오버 스크립트의 /reb/common/nttFileDownload.do?fileKey=키)
const KUPLOAD_SITE = { "reb.or.kr": k => `/reb/common/nttFileDownload.do?fileKey=${encodeURIComponent(k)}` };
function kuploadFiles(src, base) {
  const files = [], names = [];
  let host = ""; try { host = new URL(base).hostname.replace(/^www\./, ""); } catch (e) { /* 무시 */ }
  for (const m of String(src || "").matchAll(/AddUploadedFile\s*\(((?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[^'"()])*)\)/g)) {
    const q = [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map(x => x[1] !== undefined ? x[1] : x[2]);
    if (q.length < 2 || !FILE_NAME.test(q[1])) continue;
    const name = q[1], path = q[2] || "", key = q[4] || "";
    let url = /^(?:https?:\/\/|\/)\S+$/.test(path) && !/^\/\//.test(path) ? path : (key && KUPLOAD_SITE[host] ? KUPLOAD_SITE[host](key) : "");
    if (url) { try { url = new URL(url, base).href; } catch (e) { url = ""; } }
    if (url) files.push({ text: `첨부 파일 ${name}`.slice(0, 100), url, button: true }); else names.push(name);
  }
  return { files, names };
}
// jQuery 등으로 클래스에 붙인 클릭 처리 — <a href="javascript:" class="X" data-id="N">은 스크립트 $(".X").click(function(){ var v = $(this).attr('data-id'); … '/view.do?sn=' + v … })가
// 주소를 만든다. 그 처리에서 data 값을 받는 변수와 그 변수를 이어 붙인 주소 글자를 찾아 글 주소를 만든다(못 찾으면 만들지 않음).
// (2026-12-21 실측: 한국부동산원 보도자료 목록 nttInfoBtn — 글 주소가 링크 목록에 하나도 없어 게시판 글을 찾지 못함)
function classHandlerTemplate(scripts, cls) {
  const esc = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const res = [new RegExp(`\\$\\(\\s*['"][\\w-]*\\.${esc}['"]\\s*\\)\\s*\\.\\s*(?:click|on\\s*\\(\\s*['"]click['"]\\s*,)\\s*\\(?`, "g"),
    new RegExp(`\\.on\\s*\\(\\s*['"]click['"]\\s*,\\s*['"][\\w-]*\\.${esc}['"]`, "g")];
  for (const re of res) {
    let m;
    while ((m = re.exec(scripts))) {
      let seg = scripts.slice(m.index, m.index + 1500);
      const nx = seg.slice(12).search(/\$\(\s*['"][\w-]*\.[\w-]+['"]\s*\)\s*\.\s*(?:click|on)\b/);
      if (nx >= 0) seg = seg.slice(0, nx + 12);
      const v = /(?:var|let|const)?\s*([A-Za-z_$][\w$]*)\s*=\s*\$\(\s*this\s*\)\s*\.\s*(?:attr\(\s*['"]data-([\w-]+)['"]\s*\)|data\(\s*['"]([\w-]+)['"]\s*\))/.exec(seg);
      if (!v) continue;
      const attr = v[2] || String(v[3]).replace(/[A-Z]/g, c => "-" + c.toLowerCase());
      const u = new RegExp(`(['"])((?:https?:\\/\\/|\\/)[^'"\\s]*)\\1\\s*\\+\\s*${v[1].replace(/\$/g, "\\$")}\\b(?:\\s*\\+\\s*(['"])([^'"]*)\\3)?`).exec(seg.slice(v.index));
      if (u) return { attr, pre: u[2], post: u[4] || "" };
      // 주소 연결식이 없고 data 값을 숨은 칸에 넣어 양식을 보내면(관세청 보도자료 — $("#nttSn").val(nttSn); $("#srchForm").attr('action', "/…/selectNttInfo.do").submit())
      // data 값 변수 전부를 모아 두고 요소마다 그 값으로 양식 주소를 만든다(2026-12-23 결함 탐색)
      const vars = {};
      for (const x of seg.matchAll(/(?:var|let|const)?\s*([A-Za-z_$][\w$]*)\s*=\s*\$\(\s*this\s*\)\s*\.\s*(?:attr\(\s*['"]data-([\w-]+)['"]\s*\)|data\(\s*['"]([\w-]+)['"]\s*\))/g)) vars[x[1]] = x[2] || String(x[3]).replace(/[A-Z]/g, c => "-" + c.toLowerCase());
      if (/\.submit\s*\(\s*\)/.test(seg)) return { attr, form: seg, vars };
    }
  }
  return null;
}
function linkList(document, base, cs) {
  const links = []; const seen = new Set(); let unresolved = 0;
  const neighborText = a => { const p = a.parentElement; if (!p) return ""; for (const s of p.querySelectorAll("a, span, em, strong")) { if (s === a) continue; const t = nodeText(s, { inCell: true }).replace(/\s+/g, " ").trim(); if (t && FILE_NAME.test(t)) return t; } return ""; };
  const push = (href, text, extra) => { if (links.length >= 80 || !/^https?:/.test(href) || seen.has(href)) return; seen.add(href); links.push(Object.assign({ text: text.slice(0, 100), url: href }, extra || {})); };
  const add = (a) => {
    if (links.length >= 80) return;
    const raw = a.getAttribute("href") || ""; if (!raw || raw.startsWith("#") || /^javascript:/i.test(raw)) return;
    let href; try { href = new URL(charset.encodeQueryLegacy(raw, cs), base).href; } catch (e) { return; }
    if (!/^https?:/.test(href) || seen.has(href)) return;
    let text = nodeText(a, { inCell: true }).replace(/\s+/g, " ").trim();
    if (!text) { const img = a.querySelector("img[alt]"); text = img ? img.getAttribute("alt").trim() : ""; }
    if (!text) text = (a.getAttribute("title") || "").trim();
    // 글자 없는 첨부 링크(아이콘·'바로보기' 단추 등): 옆 파일 이름이나 주소의 파일 이름을 붙인다
    // (2026-11-16 실측: 대한건설협회 자료실 — 내려받기 주소는 글자 없는 링크에만, 파일 이름은 옆 버튼에만 있었다)
    if (!text && FILE_HREF.test(raw)) { text = (a.getAttribute("download") || "").trim() || neighborText(a); if (!text) { const m = decodeURIComponent(raw.replace(/\+/g, " ")).match(FILE_NAME); text = m ? m[0] : "첨부 파일"; } }
    if (!text) return;
    push(href, text);
  };
  const body = document.body; if (!body) return links;
  // 주소 없이 누르면 내려받는 단추(onclick·javascript:) — 인자에 주소가 있거나 페이지 안 함수 정의에서 주소 틀을 찾을 때만 싣는다
  const scripts = [...document.querySelectorAll("script:not([src])")].map(s => s.textContent || "").join("\n").slice(0, 400000);
  const fromButton = (el) => {
    if (links.length >= 80) return;
    const code = `${el.getAttribute("onclick") || ""};${/^javascript:/i.test(el.getAttribute("href") || "") ? (el.getAttribute("href") || "").replace(/^javascript:/i, "") : ""}`;
    const calls = [...code.matchAll(JS_CALL)].filter(m => knownFn(m[1]) || (DOWN_FN.test(m[1]) && !NOT_DOWN_FN.test(m[1])));
    if (!calls.length) return;
    let label = nodeText(el, { inCell: true }).replace(/\s+/g, " ").trim() || (el.getAttribute("title") || "").trim();
    let fileish = FILE_NAME.test(label) || /첨부/.test(label);
    for (const m of calls) {
      const args = jsArgs(m[2]); if (!args) continue;
      if (args.some(x => FILE_NAME.test(String(x)))) fileish = true;
      if (!label || !FILE_NAME.test(label)) { const fn = args.map(String).find(x => FILE_NAME.test(x)); if (fn && !label) label = fn.match(FILE_NAME)[0]; }
      // 양식을 보내는 함수면 그 양식으로(인자 중 경로 조각 '/opifile/doptd/'를 첨부 주소로 잘못 싣지 않게 먼저 본다)
      let url = formTemplate(scripts, m[1], args, document);
      if (!url) url = args.map(String).find(x => /^(?:https?:\/\/|\/)[^\s]+$/.test(x) && /[?.\/]/.test(x.slice(1)) && !/^\/\//.test(x)) || "";
      if (!url) { const k = knownFn(m[1]); if (k) url = k(args, base); }
      if (!url) url = fnTemplate(scripts, m[1], args);
      if (url) { try { push(new URL(charset.encodeQueryLegacy(url, cs), base).href, label || "첨부 파일", { button: true }); return; } catch (e) { /* 다음 호출 */ } }
    }
    // 파일 이름·'첨부'가 보이지 않는 단추(예: 'MD 다운로드' 변환 단추)는 첨부를 놓친 것으로 세지 않는다
    if (!fileish) return;
    // 같은 칸에 주소 있는 첨부 링크가 따로 있으면(대한건설협회처럼) 놓친 것이 아니다
    const box = el.parentElement;
    if (box && [...box.querySelectorAll("a[href]")].some(x => x !== el && !/^javascript:/i.test(x.getAttribute("href") || "") && FILE_HREF.test(x.getAttribute("href") || ""))) return;
    unresolved++;
  };
  const all = [...body.querySelectorAll("a[href]")];
  // 본문(메뉴·머리말·꼬리말 밖)의 링크를 먼저, 남는 자리에 나머지
  const chrome = new Set(body.querySelectorAll(CHROME_SEL));
  const inChrome = el => { for (let p = el; p; p = p.parentElement) if (chrome.has(p)) return true; return false; };
  for (const el of body.querySelectorAll("[onclick], a[href^='javascript:'], a[href^='JavaScript:']")) if (!inChrome(el)) fromButton(el);
  // 업로드 부품 첨부(주소를 찾은 것만 싣고, 못 찾은 것은 '못 찾음'으로 센다)
  const ku = kuploadFiles(scripts, base);
  ku.files.forEach(f => push(f.url, f.text, { button: true }));
  unresolved += ku.names.length;
  // 클래스 클릭 처리로 여는 글 링크(href="javascript:" + data-*)
  const tpl = new Map(); let scripted = 0;
  for (const el of body.querySelectorAll("a[href^='javascript:'], a[href^='JavaScript:'], a[href='#'], a:not([href])[class]")) {
    if (links.length >= 80 || inChrome(el) || el.getAttribute("onclick")) continue;
    const text = nodeText(el, { inCell: true }).replace(/\s+/g, " ").trim(); if (!text) continue;
    for (const cls of (el.getAttribute("class") || "").split(/\s+/).filter(Boolean)) {
      if (!tpl.has(cls)) tpl.set(cls, classHandlerTemplate(scripts, cls));
      const t = tpl.get(cls); if (!t) continue;
      const val = el.getAttribute(`data-${t.attr}`); if (val == null || val === "") continue;
      let href = "";
      if (t.form) { const vv = {}; for (const [k, at] of Object.entries(t.vars)) vv[k] = el.getAttribute(`data-${at}`) || ""; href = formUrl(t.form, vv, document); if (!href) continue; }
      else href = t.pre + encodeURIComponent(val) + t.post;
      try { const n = links.length; push(new URL(charset.encodeQueryLegacy(href, cs), base).href, text); if (links.length > n) scripted++; } catch (e) { /* 다음 클래스 */ }
      break;
    }
  }
  // 양식을 보내 글을 여는 함수(onclick="go_detail('2058')" · href="javascript:go_detail(2056)") — 내려받기 함수가 아닌 것
  const fcache = new Map();
  for (const el of body.querySelectorAll("[onclick], a[href^='javascript:'], a[href^='JavaScript:']")) {
    if (links.length >= 80 || inChrome(el)) continue;
    const code = `${el.getAttribute("onclick") || ""};${/^javascript:/i.test(el.getAttribute("href") || "") ? (el.getAttribute("href") || "").replace(/^javascript:/i, "") : ""}`;
    const text = (nodeText(el, { inCell: true }).replace(/\s+/g, " ").trim() || (el.getAttribute("title") || "").trim()); if (!text) continue;
    for (const m of code.matchAll(JS_CALL)) {
      if (DOWN_FN.test(m[1]) || /^(?:return|void|alert|confirm|window\.open|location)/.test(m[1])) continue;
      const args = jsArgs(m[2]); if (!args) continue;
      const key = `${m[1]}(${args.join(",")})`;
      if (!fcache.has(key)) fcache.set(key, formTemplate(scripts, m[1], args, document));
      const url = fcache.get(key); if (!url) continue;
      try { const n = links.length; push(new URL(charset.encodeQueryLegacy(url, cs), base).href, text); if (links.length > n) scripted++; } catch (e) { /* 다음 호출 */ }
      break;
    }
  }
  all.filter(a => !inChrome(a)).forEach(add);
  all.forEach(add);
  links.unresolved = unresolved; links.scripted = scripted; links.kuNames = ku.names;
  return links;
}

// ---------- iframe ----------
function siteKey(host) { const p = host.toLowerCase().split("."); const two = /^(co|go|or|ac|ne|re|pe|ms|hs|es|sc|kg|mil|com|net|org|gov|edu)$/; return p.length >= 3 && two.test(p[p.length - 2]) ? p.slice(-3).join(".") : p.slice(-2).join("."); }
function frameList(document, base, cs) {
  const out = [];
  let baseHost = ""; try { baseHost = new URL(base).hostname; } catch (e) {}
  for (const f of document.querySelectorAll("iframe[src], frame[src]")) {
    let u; try { u = new URL(charset.encodeQueryLegacy(f.getAttribute("src"), cs), base); } catch (e) { continue; }
    if (!/^https?:$/.test(u.protocol) || siteKey(u.hostname) !== siteKey(baseHost)) continue;
    if (/ads|banner|analytics|tracking|googletag|player|video|map/i.test(u.href)) continue;
    const label = `${f.getAttribute("id") || ""} ${f.getAttribute("name") || ""} ${f.getAttribute("title") || ""}`.trim();
    out.push({ url: u.href, label, content: /content|main|body|본문|view|frm|service|board|bbs|doc/i.test(label + " " + u.pathname) });
  }
  return out.slice(0, 5);
}

// ---------- 본문 고르기 ----------
function pickCore(document) {
  const body = document.body;
  if (!body) return "";
  const len = el => nodeText(el).length;
  const mains = [...document.querySelectorAll("main, [role=main]")];
  const arts = [...document.querySelectorAll("article")].filter(a => !a.parentElement || !a.parentElement.closest("article"));
  if (arts.length === 1 && len(arts[0]) > 400) return nodeText(arts[0]);
  for (const m of mains) if (len(m) > 400) return nodeText(m);
  // 머리말·꼬리말·메뉴를 뺀 본문
  const clone = body.cloneNode(true);
  clone.querySelectorAll(CHROME_SEL).forEach(e => e.remove());
  const rest = nodeText(clone);
  for (const sel of ["#mw-content-text", "#contents", "#content", "#container_content", ".contents", ".content", "#body_content"]) {
    const el = clone.querySelector(sel);
    if (el) { const t = nodeText(el); if (t.length > 400 && t.length >= rest.length * 0.3) return t; }
  }
  if (rest.length >= 200) return rest;
  return nodeText(body);
}

// 본문 쪽(메뉴·사이드바 밖) 자료 표: 안에 표가 없고 5행 이상
const SIDE_RE = /\b(sidebar|side|aside|rank|ranking|popular|most|related|widget|banner|navbox|infobox|menu|gnb|lnb|snb)\b/i;
function dataTables(root) {
  if (!root) return [];
  const chrome = new Set(root.querySelectorAll(CHROME_SEL));
  return [...root.querySelectorAll("table")].filter(t => {
    if (t.querySelector("table") || t.querySelectorAll("tr").length < 5) return false;
    if (/\b(navbox|infobox)\b/i.test(t.getAttribute("class") || "")) return false;
    for (let p = t.parentElement; p && p !== root; p = p.parentElement) {
      if (chrome.has(p)) return false;
      if (SIDE_RE.test(`${p.getAttribute("class") || ""} ${p.getAttribute("id") || ""}`)) return false;
    }
    return true;
  });
}

// html → { title, description, published, text, links, mode, frames, thin, notes }
// cs: 페이지 문자 인코딩(EUC-KR 페이지의 링크 질의 부분을 브라우저처럼 그 인코딩으로 — lib/charset.js)
async function htmlToPage(html, base, wantLinks, cs) {
  const L = await libs();
  const document = parseDoc(L, html);
  DOC_BASE.set(document, base);
  const title = meta(document, 'meta[property="og:title"]') || ((document.querySelector("title") || {}).textContent || "").trim();
  const description = meta(document, 'meta[name="description"]') || meta(document, 'meta[property="og:description"]');
  const ld = jsonLdObjects(document);
  const ldArt = ld.find(o => isArticleType(o["@type"]));
  const published = meta(document, 'meta[property="article:published_time"]') || meta(document, 'meta[name="article:published_time"]') || meta(document, 'meta[property="og:article:published_time"]') || meta(document, 'meta[name="pubdate"]') || meta(document, 'meta[name="publishdate"]') || meta(document, 'meta[name="date"]') || (ldArt && typeof ldArt.datePublished === "string" ? ldArt.datePublished : "");
  const ogType = meta(document, 'meta[property="og:type"]').toLowerCase();
  const articleLike = ogType.includes("article") || !!ldArt || !!meta(document, 'meta[property="article:published_time"]');
  const frames = frameList(document, base, cs);
  const links = wantLinks ? linkList(document, base, cs) : [];
  const notes = [];
  if (wantLinks && links.some(l => l.button)) notes.push(`누르면 내려받는 단추에서 첨부 주소 ${links.filter(l => l.button).length}개를 찾아 링크 목록에 [첨부 단추]로 실음 — 그 주소를 fetch_page로 읽을 때 referer에 이 페이지 주소를 넣으면 세션이 필요한 첨부도 받을 수 있음`);
  if (!wantLinks) { const ka = knownAttach(html, base); if (ka.length) notes.push(`이 게시물의 첨부 내려받기 주소: ${ka.join(" , ")} — 첨부가 필요하면 이 주소를 그대로(인자를 바꾸지 말고) fetch_page로 읽고 referer에 이 페이지 주소를 넣을 것`); }
  if (wantLinks && links.some(l => /#post$/.test(l.url))) notes.push("주소 끝이 #post인 링크는 양식(POST)으로 여는 글·첨부입니다 — 그 주소를 #post까지 그대로 fetch_page에 넣으면 서버가 같은 칸으로 보내 받습니다(#post를 빼면 '파일 없음' 화면만 올 수 있음)");
  if (wantLinks && links.scripted) notes.push(`스크립트(클릭 처리)로 여는 글 링크 ${links.scripted}개의 주소를 페이지 스크립트에서 찾아 링크 목록에 실음`);
  if (wantLinks && links.unresolved) notes.push(`내려받기 단추 ${links.unresolved}개는 주소를 스크립트가 만들어 페이지에서 첨부 주소를 찾지 못함 — 그 첨부가 필요하면 브라우저 도구로 이 페이지를 열어 내려받기`);
  let text = "", mode = "page";

  if (articleLike) {
    try {
      const d2 = parseDoc(L, html);
      if (isProbablyReaderable(d2, { minContentLength: 100, minScore: 10 })) {
        const r = new Readability(d2, { charThreshold: 300, keepClasses: false }).parse();
        if (r && r.content) {
          const d3 = L.parseHTML(`<html><body>${r.content}</body></html>`).document;
          DOC_BASE.set(d3, base);
          const t = nodeText(d3.body);
          // Readability는 링크가 많은 자료 표(국가 목록 등)를 본문이 아니라고 지운다(2026-11-07 실측: 위키백과 GDP 표 223행 누락).
          // 본문 쪽 자료 표가 기사 본문에서 빠졌으면 기사 본문 고르기를 쓰지 않는다.
          const lost = dataTables(document.body).length > dataTables(d3.body).length;
          if (lost) notes.push("자료 표가 많은 페이지라 기사 본문 고르기 대신 페이지 본문 전체를 읽음");
          else if (t.length >= 300) { text = t; mode = "article"; }
        }
      }
    } catch (e) { notes.push(`기사 본문 고르기 실패(${e.message.slice(0, 60)}) — 페이지 전체에서 고름`); }
    // 기사 본문이 JSON-LD articleBody보다 훨씬 짧으면 articleBody를 쓴다
    const ab = ldArt && typeof ldArt.articleBody === "string" ? stripTags(ldArt.articleBody) : "";
    if (ab.length >= 300 && ab.length > text.length * 1.5) { text = ab; mode = "article"; notes.push("기사 본문은 페이지의 기사 데이터(JSON-LD articleBody)에서 가져옴"); }
  }
  if (!text) text = pickCore(document);

  // 본문이 거의 없음: ① 200자 미만 ② 1,500자 미만인데 "자바스크립트 필요" 문구(noscript 포함)
  // ③ 800자 미만인데 줄 대부분이 짧은 메뉴 항목(25자 미만) — 화면 틀만 오고 본문은 자바스크립트로 그리는 페이지
  const noscriptWall = [...document.querySelectorAll("noscript")].some(n => JS_WALL.test(n.textContent || ""));
  // 그림 주소는 글자 수에 넣지 않는다 — 주소만으로 '본문 있음'이 되면 자바스크립트 페이지를 대체 경로로 넘기지 못한다
  const picAddrs = text.match(/\[그림: [^\]\n]*https?:\/\/[^\]\s]+\]/g) || [];
  const bare = picAddrs.length ? text.replace(/\[그림: [^\]\n]*https?:\/\/[^\]\s]+\]/g, " ").replace(/\n{3,}/g, "\n\n").trim() : text;
  const lines = bare.split("\n").map(l => l.replace(/^(?:[-#·]+\s*)+/, "").trim()).filter(Boolean);
  const shortRatio = lines.length ? lines.filter(l => l.length < 25).length / lines.length : 1;
  const jsWall = (bare.length < 1500 && JS_WALL.test(bare)) || (mode !== "article" && bare.length < 500 && noscriptWall);
  let thin = bare.length < 200 || jsWall || (mode !== "article" && bare.length < 800 && shortRatio >= 0.8);
  // 공고문·카드뉴스를 그림으로만 올린 게시물: 편집기·첨부로 올린 그림이 본문이면 글이 짧아도 읽은 것으로 본다(그림 주소를 알려 준다)
  if (thin && !jsWall && bare.length >= 20 && picAddrs.some(x => BODY_IMG_SRC.test(x))) thin = false;
  // softThin: 자바스크립트 안내 문구 없이 글이 짧기만 한 경우(짧은 목록·공지일 수도 있음) — 사이트별 학습으로 교정할 수 있다
  const softThin = thin && !jsWall && bare.length >= 80;
  if (thin) {
    const emb = embeddedText(document, ld);
    if (emb && emb.text.length > text.length) {
      text = emb.text; mode = "data"; thin = false;
      notes.push(`화면에 그려지기 전의 페이지 데이터(${emb.from})에서 글을 꺼냄 — 표·배치는 없을 수 있고 관련 기사 문구가 섞일 수 있음`);
    }
  }
  const pics = mode === "data" ? 0 : picAddrs.length;
  if (pics) notes.push(`★ 본문 그림 ${pics}장은 자리에 [그림: 이름 — 주소]로 표시됨 — 그림 속 글·표는 이 글에 없음. '<표 N>' 제목 아래가 그림이면 그 표는 그림으로만 실린 것이니, 답의 근거면 그 그림 주소를 fetch_page로 읽거나(글자 인식) 주소 끝에 #page=1을 붙여 그림으로 받아 볼 것`);
  return { title: title.replace(/\s+/g, " ").slice(0, 300), description: description.slice(0, 500), published, text, links, mode, frames, thin, softThin: thin && softThin, notes };
}

module.exports = { htmlToPage, libs, JS_WALL, kuploadFiles, knownAttach, emptyGrids, gridTables, _test: { parseDoc, nodeText, tableText, embeddedText, proseFrom, jsonAfter, pickCore, siteKey, frameList } };
