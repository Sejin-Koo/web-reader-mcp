// 문서 읽기 시험 v3(2026-12-16)에서 업무 에이전트가 '확인 불가'로 답한 파워포인트 요소 — 자체 시험 파일(가상 자료, v3와 다른 값)로 확인
// 문서 속성·사용자 지정 속성, 슬라이드 마스터 고정 글, 발표 순서(파일 순서와 다름)·숨긴 슬라이드·구역, 발표자 노트, 옛 메모,
// 스레드 메모(해결됨·답글), 글자 링크·메일 링크, 슬라이드 이동 단추, 그림 대체 텍스트, 밖에 연결된 동영상, 슬라이드 밖 글,
// 배경과 같은 색 글, 덮인 글, 빈 본문 자리표시자
// 시험 파일 만드는 법: python3 test/fixtures/make_pptx_extra.py
const fs = require("fs"), path = require("path");
const { fileToText } = require("../lib/docs");
(async () => {
  let ok = 0, bad = 0;
  const check = (label, text, wants, nots = []) => {
    for (const s of wants) { if (text.includes(s)) ok++; else { bad++; console.log(`  실패(${label}) 없음 — ${s}`); } }
    for (const s of nots) { if (!text.includes(s)) ok++; else { bad++; console.log(`  실패(${label}) 있으면 안 됨 — ${s}`); } }
  };
  const r = await fileToText(fs.readFileSync(path.join(__dirname, "fixtures", "pptx-extra.pptx")), "pptx-extra.pptx");
  check("pptx", r.text, [
    "- 작성자: 오가상", "- 마지막 수정자: 나가상", "- 문서번호: GR-LOG-0331",
    "- 슬라이드 수: 5장(숨긴 슬라이드 1장 포함) — 숨긴 슬라이드: 5번 '(내부) 비용 시나리오'",
    "발표 2번 = 파일 slide5.xml", "  - '개요': 2장 — 슬라이드 1~2, 첫 슬라이드 '가람상사 물류 개선 보고'", "  - '참고': 3장 — 슬라이드 3~5, 첫 슬라이드 '창고 운영 현황'",
    "- 기준일 2027. 3. 31. · 가람상사(가상) (슬라이드 마스터",
    "[슬라이드 2 · 구역 '개요']\n남은 과제", "[슬라이드 5 — 숨긴 슬라이드(발표할 때 나오지 않음) · 구역 '참고']",
    "- 단추·도형 '현황 보기 ▶' → 누르면 슬라이드 3 '창고 운영 현황'(으)로 이동",
    "- 본문 자리표시자(내용 칸)가 비어 있음",
    "- 발표자 노트: 발표 메모: 반품 처리비 0.8억원은 2분기로 넘깁니다.",
    "- 메모(옛 메모) — 작성자 나가상, 2027-03-28 10:00(시간대 표시 없음): 동해센터 3월 값은 4/5 재집계 후 반영",
    "- 링크 '운영 포털 열기' → https://example.com/garam/wms", "- 링크 'wms@example.com' → mailto:wms@example.com",
    "- 슬라이드 영역 밖(발표 화면에 안 보임)에 놓인 글: (메모) 동해센터 수치는 4월에 다시 확인",
    "- 배경과 같은 색(#223344)이라 화면에 안 보이는 글: '(초안: 97.8%)'",
    "- 메모(댓글, 해결됨) — 작성자 다가상, 2027-03-29 09:00(시간대 표시 없음): 목표 처리량 최신값으로 바꿔 주세요.", "  ↳ 답글 — 작성자 오가상, 2027-03-29 11:00(시간대 표시 없음): 1,240건으로 고쳤습니다.",
    "- 동영상: 파일 안에 들어 있지 않고 밖의 파일에 연결만 되어 있음(연결 주소: file:///\\\\garam-nas\\log\\dock_0203.mp4)",
    "- '센터 사진'의 대체 텍스트: 동해센터 상차장, 2027년 2월 3일 촬영, 도크 6개",
    "- 위에 놓인 불투명 도형에 덮여 화면에 안 보이는 글: '목표 처리량: 1,150건/일' (덮은 도형의 글: '목표 처리량: 1,240건/일'",
  ], ["\u0000", "사용자 지정 속성: 없음", "덮여 화면에 안 보이는 글: '목표 처리량: 1,240"]);
  check("안내", r.notes.join("\n"), ["슬라이드 번호는 발표 순서(숨긴 슬라이드 포함)"]);
  // Wingdings 기호(사설 영역 글자) → 보이는 기호
  const { pptxSlide } = require("../lib/docs")._test;
  const w = (c) => `<a:r><a:rPr lang="ko-KR"><a:sym typeface="Wingdings"/></a:rPr><a:t>${c}</a:t></a:r>`;
  check("Wingdings", pptxSlide(`<p:sld><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>펌프</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p>${w("\uf0fc")}</a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>발전기</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p>${w("\uf0fb")}</a:p></a:txBody></a:tc></a:tr></a:tbl></p:sld>`),
    ["| 펌프 | ✓ |", "| 발전기 | ✗ |"]);
  console.log(`통과 ${ok} / 실패 ${bad}`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
