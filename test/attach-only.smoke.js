// 본문이 첨부 뷰어뿐인 게시물(해관총서 통계표, 2026-12-19 실측 html 일부) — 첨부 링크 찾기
const assert = require("assert");
const src = require("fs").readFileSync(require("path").join(__dirname, "../lib/web.js"), "utf8");
const m = src.match(/const ATTACH_EXT = [^\n]+\nfunction attachLinksIn[\s\S]*?\n}\n/);
const fn = new Function(m[0] + "return attachLinksIn;")();
const html = `<div class="func"><span>发布时间：2026-12-08 10:30</span> <a href="/customs/attachDir/2026/12/2026120810181595119.xls" target="_blank" id="files_display">下载<span class="customs customs-xiazai"></span></a> <a href="/customs/syx/index.html">首页</a></div><div class="news_detail_con"><p><iframe src="/wps/weboffice/office/s/bca2?x=1&amp;readonly"></iframe></p></div>`;
const r = fn(html, "http://www.customs.gov.cn/customs/2026-12/08/article_2026120810181574368.html");
assert.strictEqual(r.length, 1);
assert.strictEqual(r[0].url, "http://www.customs.gov.cn/customs/attachDir/2026/12/2026120810181595119.xls");
assert.strictEqual(r[0].text, "下载");
assert.strictEqual(fn("", "http://x").length, 0);
console.log("attach-only ok");
// 문서 뷰어만 있는 게시물(해관총서 tjs, 2026-12-19 실측) — 뷰어 판정
const vm = src.match(/const VIEWER_RE = [^\n]+/);
const VIEWER_RE = new Function(vm[0] + "; return VIEWER_RE;")();
assert.ok(VIEWER_RE.test(`<div class="news_detail_con">\n   <p><iframe width="100%" height="560" frameborder="0" scrolling="yes" src="/wps/weboffice/office/s/46dfa0abc45f46dfbd2345c8b43d6416?_w_appid=Y&amp;readonly"></iframe></p>`));
assert.ok(!VIEWER_RE.test(`<iframe src="https://www.youtube.com/embed/x"></iframe>`));
assert.ok(/if \(!pick && page\.viewer && !a\._alt\)/.test(src), "같은 제목 게시물 찾기 분기");
console.log("viewer ok");
