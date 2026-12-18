// 문서 읽기 시험 v2(2026-12-15)에서 업무 에이전트가 '확인 불가'로 답한 요소 — 자체 시험 파일(가상 자료)로 확인
// Word: 문서 속성·사용자 지정 속성·편집 제한·첫 쪽/홀짝 머리글·그림 대체 텍스트·외부 연결 그림·메모 해결됨/답글·옛 드롭다운
// PDF: 스티키 메모·형광펜 의견·취소선·덧쓴 글상자(작성자)·링크 주소·양식 칸(라디오·빈 글 칸·목록·체크)·숨김 레이어·첨부 CSV·문서 정보
// 시험 파일 만드는 법: test/fixtures/make_docx_props.py, test/fixtures/make_pdf_annots.py
const fs = require("fs"), path = require("path");
const { fileToText } = require("../lib/docs");
(async () => {
  let ok = 0, bad = 0;
  const check = (label, text, wants, nots = []) => {
    for (const s of wants) { if (text.includes(s)) ok++; else { bad++; console.log(`  실패(${label}) 없음 — ${s}`); } }
    for (const s of nots) { if (!text.includes(s)) ok++; else { bad++; console.log(`  실패(${label}) 있으면 안 됨 — ${s}`); } }
  };
  const d = await fileToText(fs.readFileSync(path.join(__dirname, "fixtures", "docx-props.docx")), "docx-props.docx");
  check("docx", d.text, [
    "[문서 속성 — 파일 정보(본문 아님)]", "- 작성자: 김가상", "- 마지막 수정자: 이가상", "- 결재번호: 가상-2026-0001", "- 보존연한: 5",
    "- 편집 제한: 양식 칸 입력(양식 채우기)만 허용",
    "- 홀수 쪽: 홀수쪽 머리글 ABC-77", "- 짝수 쪽: 짝수쪽 머리글 내부 검토", "- 첫 쪽: (머리글 없음)",
    "[이미지 1]  [대체 텍스트: 촬영일 2026년 1월 2일, 거치대 12면]",
    "[연결된 그림 — 문서 밖 파일에 연결만 되어 있고 문서 안에 저장되지 않음",
    "[드롭다운 선택: 기업 제휴 (보기: 개인 / 단체 / 기업 제휴)]",
    "(해결됨) ↳ 메모 2에 단 답글 — 최가상", "(해결됨) 박가상", "3. 정가상",
  ], ["3. (해결됨)"]);
  const p = await fileToText(fs.readFileSync(path.join(__dirname, "fixtures", "pdf-annots.pdf")), "pdf-annots.pdf");
  const body1 = (p.text.split("[쪽 1]")[1] || "").split("[주석")[0];
  check("pdf", p.text, [
    "- 작성자: 정가상", "- '검토 메모': 기본 꺼짐",
    "형광펜(한가상) — 표시된 글 '보도 폭 1.5m' — 의견 '기준을 2.0m 이상으로 올릴 예정(도로과 협의 중)'",
    "취소선(오가상) — 지운 글 '4,800만원'", "덧쓴 글상자(오가상) — 옆 글 '설치 비용: 1곳당 4,800만원' — 덧쓴 글 '→ 5,150만원 (11/25 견적 반영)'",
    "메모(스티키 노트)(한가상, 2026-11-26 09:30(한국시간)) — 의견 '후보 3번은",
    "'단체 이용 온라인 신청 바로가기' → https://example.com/test/group-apply",
    "[숨김 레이어 '검토 메모'의 글", "후보 5번 부지는 소유주 미동의로 제외 확정(11/28)",
    "- 신청구분(단일 선택): '기업 제휴' 선택", "담당자연락처[옆 글 '담당자 연락처:'](글 칸): (빈칸 — 입력된 값 없음)",
    "'NR-1150 한울체육공원'", "- 헬멧(체크박스): [x] 체크됨",
    "[첨부 파일 1 — 수요추정.csv", "C,140",
  ]);
  check("pdf 본문", body1, ["설치 비용: 1곳당 4,800만원"], ["후보 5번 부지"]); // 꺼진 레이어 글은 본문에서 빠져야 함
  console.log(`통과 ${ok} / 실패 ${bad}`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
// 2026-12-19: UTC(Z) 날짜는 한국시간으로 바뀌어야 한다(답변 비교 시험 41 — 'UTC 10:30'을 '10:30'으로 보여 줌)
{
  const w = require("../lib/when");
  const cases = [["2026-12-10T10:30:00Z", "2026-12-10 19:30(한국시간)"], ["2026-12-10T16:00:00Z", "2026-12-11 01:00(한국시간)"],
    ["2026-12-10T10:30:00", "2026-12-10 10:30(시간대 표시 없음)"], ["D:20261210103000Z", "2026-12-10 19:30(한국시간)"]];
  for (const [v, want] of cases) { const got = w.when(v); if (got !== want) { console.log("실패(when)", v, got); process.exitCode = 1; } }
  if (w.whenDay("2026-12-10T16:00:00Z") !== "2026-12-11") { console.log("실패(whenDay)"); process.exitCode = 1; }
}
