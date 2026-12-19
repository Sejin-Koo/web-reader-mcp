// 한글(HWPX) 화면 밖 정보 — 문서 정보, 머리말·꼬리말, 취소선, 흰 글씨(짙은 칸 배경은 제외), 각주·미주, 변경 추적 작성자,
// 덧말, 메모 작성자·대상 글, 하이퍼링크 주소, 숨은 설명 (2026-12-16)
// 시험 파일: test/fixtures/hwpx-extra.hwpx (make_hwpx_extra.py — 가상 자료)
const fs = require("fs");
const path = require("path");
const docs = require("../lib/docs");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL", m); } };

(async () => {
  const buf = fs.readFileSync(path.join(__dirname, "fixtures/hwpx-extra.hwpx"));
  const r = await docs.fileToText(buf);
  const t = r.text;
  ok(r.kind === "hwpx", `kind: ${r.kind}`);
  ok(/\[문서 정보 — 파일 정보\(본문 아님\)\]/.test(t), "문서 정보 머리");
  ok(t.includes("- 지은이: 하도윤(가상)"), "지은이");
  ok(t.includes("- 키워드: 도서관, 리모델링"), "키워드");
  ok(t.includes("- 마지막 저장한 사람: 서윤재(가상)"), "마지막 저장");
  ok(t.includes("머리말(양쪽): 새솔구청 문화체육과") && t.includes("꼬리말(양쪽): 읽기 시험용 가상 자료"), "머리말·꼬리말");
  ok(!/^새솔구청 문화체육과$/m.test(t), "머리말이 본문 줄로 섞이지 않음");
  ok(t.includes("당초 ~~13억원~~"), "취소선");
  ok(t.includes("420석[흰 글씨: (초안 380석)]"), "흰 글씨");
  ok(!t.includes("[흰 글씨: 항목]") && t.includes("| 항목 | 금액 |"), "짙은 칸 배경의 흰 글씨는 표시하지 않음");
  ok(t.includes("[각주 1]") && /\[각주\]\n1\. 좌석 수는 노트북 좌석 60석을 포함한다\./.test(t), "각주");
  ok(t.includes("[미주 1]") && /\[미주\]\n1\. 22시 이후는 무인 반납기만 운영한다\./.test(t), "미주");
  ok(t.includes("[삭제됨(하도윤(가상), 2026-11-03): 2027. 9.][추가됨(하도윤(가상), 2026-11-03): 2027. 10.]"), "변경 추적 작성자·날짜");
  ok(t.includes("RFID[덧말: 무선 인식] 태그를"), "덧말 — 바탕 글 포함");
  ok(t.includes("[메모 1]") && t.includes("1. 서윤재(가상), 2026-11-05 — 대상 글 '야간 운영: 평일 3일 연장한다.': 야간 운영 인력은 3명으로 확정"), "메모 작성자·대상 글");
  ok(!/^야간 운영 인력은 3명으로 확정$/m.test(t), "메모 글이 본문 줄로 섞이지 않음");
  ok(t.includes("[새솔도서관 안내](https://example.org/saesol/library)"), "하이퍼링크 주소");
  ok(t.includes("[숨은 설명: 예비비 1억원은 공사비에 들어 있음]"), "숨은 설명");
  ok((r.notes || []).some(n => /변경 추적 2건/.test(n)) && (r.notes || []).some(n => /덧말 1곳/.test(n)), "안내 문구");
  // 한컴 저장본은 취소선 없는 글자 모양에 shape="3D"를 쓴다 — 취소선으로 읽으면 본문 전체가 ~~ ~~가 된다(2026-12-19)
  const JSZip = require("jszip");
  const z = await JSZip.loadAsync(buf);
  const hx = (await z.file("Contents/header.xml").async("string")).replace(/<hh:strikeout shape="NONE"/g, '<hh:strikeout shape="3D"');
  z.file("Contents/header.xml", hx);
  const r3 = await docs.fileToText(await z.generateAsync({ type: "nodebuffer" }));
  ok(r3.text.includes("당초 ~~13억원~~"), "3D 섞인 파일에서도 진짜 취소선은 표시");
  ok((r3.text.match(/~~/g) || []).length === 2, `3D는 취소선 아님 — ~~ ${(r3.text.match(/~~/g) || []).length}개`);
  ok(!(r3.notes || []).some(n => /취소선 글 [2-9]|취소선 글 \d{2,}/.test(n)), "취소선 안내는 1곳만");
  console.log(`hwpx-extra ${pass}/${pass + fail}`);
  if (fail) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
