// 문서 읽기 시험 v5(2026-12-16)에서 업무 에이전트가 '확인 불가'로 답한 엑셀 요소 — 자체 시험 파일(가상 자료, v5와 다른 값)로 확인
// xlsx: 문서 속성·사용자 지정 속성, 탭 순서·숨긴/아주 숨긴 시트 내용, 이름 정의(값), 표 개체 이름, 메모, 링크(외부·문서 안 위치),
//       데이터 유효성 목록, 조건부 서식(걸린 칸), 자동 필터 조건·필터로 숨긴 행 수, 숨긴 열·접힌 그룹 행, 바닥글, 수식, ;;; 칸·흰 글씨, 단위 줄인 표시 형식
// xls: 숨긴 시트 내용, 숨긴 행, 메모, 링크, SUBTOTAL 수식
// 시험 파일 만드는 법: test/fixtures/make_xlsx_extra.py
const fs = require("fs"), path = require("path");
const { fileToText } = require("../lib/docs");
(async () => {
  let ok = 0, bad = 0;
  const check = (label, text, wants, nots = []) => {
    for (const s of wants) { if (text.includes(s)) ok++; else { bad++; console.log(`  실패(${label}) 없음 — ${s}`); } }
    for (const s of nots) { if (!text.includes(s)) ok++; else { bad++; console.log(`  실패(${label}) 있으면 안 됨 — ${s}`); } }
  };
  const x = await fileToText(fs.readFileSync(path.join(__dirname, "fixtures", "xlsx-extra.xlsx")), "xlsx-extra.xlsx");
  check("xlsx", x.text, [
    "- 작성자: 오가상", "- 회사: 가람상사(가상)", "- 보고단계: 월간 실적(확정 전)",
    "2. 요약", "6. 환율표 — 숨긴 시트", "7. 내부메모 — 아주 숨긴 시트(veryHidden",
    "- 기준환율 = '환율표'!$B$2 → 값 1401.2", "- 지역실적표 — 시트 '지역별' A3:J7",
    "## 시트: 내부메모 (아주 숨긴 시트", "12월 남부 목표 800 → 650 조정 검토(초안, 미확정)", "| 기준 환율(원/USD) | 1401.2 |",
    "- 숨긴 열: H열('전년 동기')", "- 인쇄 바닥글: 가운데 '가람상사 경영지원팀 — 사내용'",
    "고를 수 있는 값: 양호 · 관찰 · 미흡 · 보류", "값이 0.9 미만이면 채우기 #FFC7CE", "지금 걸리는 칸: F5('동해' 행) 89.1%, F7('남부' 행) 84.3%",
    "- 메모 C5('동해' 행) — 작성자 나가상: 11월 대리점 1곳 휴업 — 12월 재개 예정",
    "- 하이퍼링크 B7 '실적 포털 열기' → https://example.com/garam/portal", "→ 문서 안 위치 '요약'!A1",
    "- 자동 필터: 범위 A1:E31 — 조건: E열('상태') = '활성'만 표시", "- 필터 때문에 숨겨진 행: 12개",
    "- 접힌 그룹(개요)으로 숨겨진 행: 2개 — 행 5~6", "C6 =C5*기준환율 → 350300000", "F5 =D5/E5 → 89.1%",
    "C7 '임원 보고 전 확인'", "흰 글씨 칸(흰 바탕이면 화면에 안 보임): B9 '초안: 남부 확정 전'",
    "| 11월 매출 합계 | 5,432백만원 |", "C3 화면 '5,432백만원' / 저장값 5432000000",
  ]);
  const o = await fileToText(fs.readFileSync(path.join(__dirname, "fixtures", "xls-extra.xls")), "xls-extra.xls");
  check("xls", o.text, [
    "2. 전제 — 숨긴 시트", "## 시트: 전제 (숨긴 시트", "| 연간 성장률 가정 | 6.2% |",
    "- 숨긴 행: 1개 — 행 8 (8행 '신규 직판(검토)')", "- 하이퍼링크 A11 '목표 설명 자료' → https://example.com/garam/target-2027",
    "작성자 Unknown Author: 상반기 목표는 동해 물류센터 가동 전제", "B9 =SUBTOTAL(109,B6:B8) → 5700", "SUBTOTAL(101~111, …)은 손으로 숨긴 행의 값을 빼고",
  ], ["\u0000"]);
  // 공유 수식(복사한 수식) 옮기기 — 상대 참조만, $·따옴표 글·함수 이름은 그대로
  const { shiftFormula } = require("../lib/xlsxplus");
  check("공유 수식", [shiftFormula("SUM(C4:E4)", 5, 0), shiftFormula("F4/G4", 5, 0), shiftFormula("$A$1+B2*LOG10(C3)", 1, 1), shiftFormula('"A1"&B1', 2, 0)].join(" ; "),
    ["SUM(C9:E9) ; F9/G9 ; $A$1+C3*LOG10(D4) ; \"A1\"&B3"]);
  console.log(`통과 ${ok} / 실패 ${bad}`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
