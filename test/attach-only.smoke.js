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
