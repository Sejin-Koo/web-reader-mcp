// 본문 그림 주소·유엔 문서번호 주소·SEC 연락처 스모크테스트(2026-12-22)
//  ① 표가 그림으로만 실린 의결서: '<표 71>' 아래 그림의 주소가 남는가, 아이콘·공유·로고에는 주소를 붙이지 않는가
//  ② 그림만 올린 공고: 짧아도 읽은 것으로 보고 주소를 주는가 / 자바스크립트 화면은 전처럼 '본문 없음'인가
//  ③ undocs.org·docs.un.org 문서번호 → 유엔 문서 시스템 PDF 주소  ④ SEC 연락처는 환경변수가 있을 때만
// 실행: node test/body-images.smoke.js
const html = require("../lib/html"); const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
(async () => {
  const para = "피심인들의 관련매출액은 다음 표 기재와 같다. ".repeat(20);
  const ftc = await html.htmlToPage(`<html><body><div class="sns"><img src="/images/btn_kakao.png" alt="카카오톡"></div><div id="contentBody"><p>${para}</p><p>&lt;표 71&gt; 피심인별 관련매출액</p><p><img src="/LSW/flDownload.do?flSeq=123" alt="이유 69번째 이미지"></p><p><img src="/images/icon/ico_new.gif" alt="새 글 이미지"></p><img src="/img/logo.png" alt="기관 로고" width="300"></div></body></html>`, "https://www.law.go.kr/LSW/ftcInfoP.do?ftcSeq=1");
  ok(ftc.text.includes("[그림: 이유 69번째 이미지 — https://www.law.go.kr/LSW/flDownload.do?flSeq=123]"), "의결서 그림 표의 주소가 남음");
  ok(!/ico_new|logo\.png|btn_kakao/.test(ftc.text), "아이콘·로고·공유 단추에는 주소를 붙이지 않음");
  ok(ftc.notes.some(n => /본문 그림 1장/.test(n)), "본문 그림 안내 1장");
  const noalt = await html.htmlToPage(`<html><body><div id="contents"><h2>채용 공고</h2><p>2026년 하반기 직원 채용 공고입니다.</p><img src="/upload/editor/2026/12/notice.jpg"></div></body></html>`, "https://x.go.kr/v");
  ok(!noalt.thin && noalt.text.includes("https://x.go.kr/upload/editor/2026/12/notice.jpg"), "그림만 올린 공고: 대체 글 없는 그림도 주소를 줌");
  const js = await html.htmlToPage(`<html><body><div id="app"></div><img src="/main/hero.jpg" width="1200"><noscript>Please enable JavaScript</noscript><p>메뉴</p></body></html>`, "https://x.com/");
  ok(js.thin, "자바스크립트 화면은 전처럼 본문 없음");
  const cell = await html.htmlToPage(`<html><body><div id="contents"><p>${para}</p><table><tr><th>구분</th><th>도면</th></tr><tr><td>A</td><td><img src="/upload/a|b.png" alt="배치 도면"></td></tr><tr><td>B</td><td>없음</td></tr></table></div></body></html>`, "https://x.go.kr/v");
  ok(/\| A \| \[그림: 배치 도면 — https:\/\/x\.go\.kr\/upload\/a%7Cb\.png\] \|/.test(cell.text), "표 칸 안 그림도 칸을 깨지 않고 주소를 줌");
  const { unDocUrl, uaFor } = web._test;
  ok(unDocUrl("https://undocs.org/ECE/TRANS/WP.29/2026/137") === "https://documents.un.org/api/symbol/access?s=ECE/TRANS/WP.29/2026/137&l=en&t=pdf", "undocs.org 문서번호");
  ok(unDocUrl("https://docs.un.org/fr/A/RES/78/265#page=2").endsWith("s=A/RES/78/265&l=fr&t=pdf#page=2"), "docs.un.org 언어·쪽 지정 유지");
  ok(unDocUrl("https://docs.un.org/") === "https://docs.un.org/" && unDocUrl("https://example.org/A/B") === "https://example.org/A/B", "다른 주소는 그대로");
  delete process.env.SEC_USER_AGENT; ok(/web-reader/.test(uaFor("www.sec.gov")), "연락처가 없으면 전과 같음");
  process.env.SEC_USER_AGENT = "Test Co test@example.com"; ok(uaFor("www.sec.gov") === "Test Co test@example.com" && /web-reader/.test(uaFor("notsec.gov")), "연락처는 sec.gov에만");
  console.log(`통과 ${pass}, 실패 ${fail}`); process.exit(fail ? 1 : 0);
})();
