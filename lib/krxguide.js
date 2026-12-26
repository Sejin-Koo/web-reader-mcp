// 거래소 제도 해설(regulation.krx.co.kr)·상장요건(listing.krx.co.kr) 쪽을 읽기 좋게 줄인다(2026-12-26).
// 이 사이트는 쪽마다 본문 앞에 전체 메뉴 글이 약 13,700자 붙어, 업무 에이전트(결과 약 14KB에서 잘림)는 본문을 못 받았다.
// - 해설 쪽: 본문(article.body-content)만. 탭으로 나뉜 쪽은 탭 내용까지 이어 붙인다(원래 쪽에는 탭 이름만 있다)
// - 사이트맵(/contents/COM/Sitemap.jsp): 전체 목차를 '분류 > 시장 > 묶음: 제목 번호'로 짧게 — 검색 대신 여기서 쪽을 고른다
// 서버 직접 접속은 HTTP 403이라 Nimble(정적 드라이버 vx6)로 받는다. 직접 접속이 풀리면 직접 받는다.
const html = require("./html");
const HOST = /^(regulation|listing)\.krx\.co\.kr$/i, SITEMAP = "/contents/COM/Sitemap.jsp", MAX_TABS = 10;
const isGuide = u => { try { const x = new URL(u); return HOST.test(x.hostname) && /^\/contents\/(?:RGL|LST)\/.+\.jsp$|^\/contents\/COM\/Sitemap\.jsp$/i.test(x.pathname); } catch (e) { return false; } };
const clean = s => String(s || "").replace(/\s+/g, " ").trim();
const FILE = /\.(?:pdf|hwpx?|docx?|xlsx?|pptx?|zip)(?:$|[?#])/i;
const codeUrl = (site, code) => `/contents/${site}/${code.slice(0, 2)}/${code.slice(0, 8)}/${site}${code}.jsp`;

function sitemapText(doc, base) {
  const root = doc.querySelector("article.body-content .ms-list") || doc.querySelector("article.body-content");
  if (!root) return null;
  const site = /listing/i.test(new URL(base).hostname) ? "LST" : "RGL", groups = new Map(); let n = 0;
  const kids = (el, tag) => [...el.children].filter(c => c.tagName.toLowerCase() === tag);
  const walk = (ul, trail) => {
    for (const li of kids(ul, "li")) {
      const a = li.querySelector("a"); if (!a) continue;
      [...a.querySelectorAll("span")].forEach(s => s.remove()); // '접힘' 표시
      const name = clean(a.textContent).replace(/^-\s*/, ""), sub = kids(li, "ul");
      if (sub.length) { sub.forEach(s => walk(s, trail.concat(name))); continue; }
      const p = a.getAttribute("href") || "", m = p.match(/(?:RGL|LST)(\d{8}(?:T\d+)?)\.jsp$/);
      const id = m && codeUrl(site, m[1]) === p ? m[1] : p, key = trail.join(" > ") || name;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(`${name} ${id}`); n++;
    }
  };
  kids(root, "ul").forEach(ul => walk(ul, []));
  if (n < 10) return null;
  const ex = groups.values().next().value.find(x => /\d{8}$/.test(x)) || "03010302", code = ex.match(/\d{8}$/)[0], host = `https://${new URL(base).hostname}`;
  return `★ 제목 뒤 번호로 쪽 주소를 바로 만들어 fetch_page로 읽으세요(검색 불필요): 번호 ${code} → ${host}${codeUrl(site, code)}\n(규칙: /contents/${site}/<번호 앞 2자리>/<번호 앞 8자리>/${site}<번호 전체>.jsp)\n` +
    `전체 ${n}쪽. '분류 > 시장 > 묶음: 제목 번호' 순서입니다. 코스피는 '유가증권'입니다. 시장이 맞는 쪽을 골라 그 주소를 읽으세요.\n\n` +
    [...groups].map(([k, v]) => `${k}: ${v.join(" · ")}`).join("\n");
}
async function parse(raw, base) {
  const L = await html.libs();
  const doc = html._test.parseDoc(L, raw);
  return { doc, el: doc.querySelector("article.body-content") || doc.body, title: clean((doc.querySelector("title") || {}).textContent).replace(/\s*\|\s*$/, "") };
}
// 쪽 하나 → { title, text, links, notes, tabs }. 본문이 없으면 null
async function pageOf(raw, base) {
  const { doc, el, title } = await parse(raw, base);
  if (new URL(base).pathname === SITEMAP) { const t = sitemapText(doc, base); return t && { title: "사이트맵(전체 목차)", text: t, links: [], notes: [], tabs: [] }; }
  if (!el) return null;
  const abs = h => { try { return new URL(h, base).href; } catch (e) { return ""; } };
  const tabs = [...el.querySelectorAll(".design-tabs > ul a, .design-tabs ul a")].map(a => ({ text: clean(a.textContent), url: abs(a.getAttribute("href")) })).filter(t => /T\d+\.jsp$/i.test(t.url) && isGuide(t.url));
  const links = [...el.querySelectorAll("a[href]")].map(a => ({ text: clean(a.textContent) || "첨부", url: abs(a.getAttribute("href")) })).filter(l => /^https?:/.test(l.url) && !tabs.some(t => t.url === l.url));
  if (tabs.length) [...el.querySelectorAll(".design-tabs > ul")].forEach(u => u.remove());
  const text = html._test.nodeText(el).trim();
  if (!text && !tabs.length) return null;
  const files = [...new Map(links.filter(l => FILE.test(l.url)).map(l => [l.url, l])).values()];
  return { title, text, links, tabs, files };
}
// getHtml(url) → { html, via }
async function read(url, getHtml) {
  const main = await getHtml(url), p = await pageOf(main.html, url);
  if (!p) throw new Error("본문을 찾지 못함(쪽 구조가 바뀌었을 수 있음)");
  const notes = ["거래소 해설 쪽에서 메뉴를 빼고 본문만 읽었습니다."];
  if (p.tabs.length) {
    const use = p.tabs.slice(0, MAX_TABS);
    const got = await Promise.all(use.map(async t => { try { const h = await getHtml(t.url), q = await pageOf(h.html, t.url); return q && q.text ? { ...t, body: q.text, files: q.files } : { ...t, why: "본문 없음" }; } catch (e) { return { ...t, why: String(e.message || e).slice(0, 80) }; } }));
    p.text = [p.text].concat(got.map(t => `## [탭] ${t.text}\n${t.body || `(읽지 못함: ${t.why}) — ${t.url}`}`)).filter(Boolean).join("\n\n");
    got.forEach(t => (t.files || []).forEach(f => p.files.push(f)));
    const bad = got.filter(t => !t.body).length;
    notes.push(`탭 ${p.tabs.length}개로 나뉜 쪽이라 탭 내용을 이어 붙였습니다${bad ? ` — ★ ${bad}개는 읽지 못했으니 '내용 없음'으로 쓰지 말 것` : ""}${p.tabs.length > use.length ? ` — 나머지 ${p.tabs.length - use.length}개는 링크(links=true)에서 주소를 보고 따로 읽을 것` : ""}.`);
    p.links = p.tabs.concat(p.links);
  }
  if (p.files && p.files.length) notes.push(`이 쪽의 첨부: ${p.files.slice(0, 8).map(f => `${f.text} ${f.url}`).join(" , ")}`);
  if (/[가-힣]/.test(p.text) && new URL(url).pathname !== SITEMAP) notes.push("해설은 요약이므로 요건·수치의 근거는 거래소 규정 원문으로 확인하세요.");
  return { via: main.via, mode: "guide", url, title: p.title, text: p.text, links: p.links, attach: [], notes };
}
module.exports = { isGuide, read, _test: { pageOf, sitemapText } };
