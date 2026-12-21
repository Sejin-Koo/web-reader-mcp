// 본문이 첨부 뷰어뿐인 게시물(해관총서 통계표, 2026-12-19 실측 html 일부) — 첨부 링크 찾기
const assert = require("assert");
const src = require("fs").readFileSync(require("path").join(__dirname, "../lib/web.js"), "utf8");
const m = src.match(/const ATTACH_EXT = [^\n]+\nfunction attachLinksIn[\s\S]*?\n}\n/);
// attachLinksIn은 업로드 부품 첨부에 lib/html.js의 kuploadFiles를 쓴다(2026-12-21)
const fn = new Function("html", m[0] + "return attachLinksIn;")(require("../lib/html"));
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
assert.ok(/if \(!pick && \(page\.viewer \|\| emptyBody\) && !a\._alt/.test(src), "같은 제목 게시물 찾기 분기");
console.log("viewer ok");
// 대체 경로 글(뷰어 흔적 없음)의 '본문 비어 보임' 판정 — 해관총서 tjs 실측 글 일부
const { _test } = require("../lib/web.js");
const tjs = "* 首页\n* 数据公布\n\n# （3）2026年1至11月进出口商品贸易方式总值表（美元值）\n\n发布时间：2026-12-08 10:30 文章来源：统计分析司 【字体：小 中 大】 分享：https://service.weibo.com/share/share.php?url=x\n\n#### 微信扫一扫：分享\n\n微信里点“发现”，扫一下\n\n二维码便可将本文分享至朋友圈。\n\n浏览次数：\n\n打印本页 关闭\n\n海关电邮微博微信全国海关12360统一服务热线 \n\n智能问答\n\n相关链接：\n\n中国政府网";
assert.strictEqual(_test.emptyBodyAfterHeading(tjs), true);
const news = "# 제목\n\n" + "정부는 오늘 새 통계를 발표했다. 수출이 늘었고 수입도 늘었다. ".repeat(10) + "\n\n관련 링크\n";
assert.strictEqual(_test.emptyBodyAfterHeading(news), false);
assert.strictEqual(_test.emptyBodyAfterHeading("# 제목\n\n짧은 글"), false, "바닥글 표시 없으면 판정 안 함");
console.log("empty-body ok");
