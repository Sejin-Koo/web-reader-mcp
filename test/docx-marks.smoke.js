// 워드 읽기 보강(2026-12-14) — 문서 읽기 시험 샘플(가상 자료)로 확인
const fs = require("fs"), path = require("path");
const { fileToText } = require("../lib/docs");
(async () => {
  const r = await fileToText(fs.readFileSync(path.join(__dirname, "fixtures", "docx-marks.docx")), "docx-marks.docx");
  const t = r.text, n = (r.notes || []).join("\n");
  const want = [
    ["머리글", "문서번호 HG-LOG-2026-0917"], ["워터마크", "[워터마크: 대외비]"], ["바닥글 쪽 필드", "{쪽 번호} / {전체 쪽 수}"],
    ["변경 추적 삭제", "[삭제됨(물류정책과(가상), 2026-10-20): 2026.12.31]"], ["변경 추적 추가", "[추가됨(물류정책과(가상), 2026-10-20): 2027.02.26]"],
    ["링크 주소", "(https://example.com/hangyeol/manual-v3.pdf)"], ["메일 링크", "mailto:logistics-ops@example.com"],
    ["번호 목록", "2. 시스템 기록 대조"], ["원문자 번호", "④ 바코드 인식 실패"], ["취소선", "~~1,200,000원~~ 1,150,000원"], ["위첨자", "12,400m²"],
    ["숨김 글자", "[숨김 글: 내부 검토용"], ["각주 표시", "[각주 1]"], ["각주 내용", "1. 부가가치세 별도 금액이며"], ["미주", "1. 오분류율 = 오분류 상자 수"],
    ["메모", "한도윤(가상), 2026-10-16 — 대상 글 '247,000'"], ["체크 안 됨", "[ ]   AGV 충전 커넥터 교체"], ["체크됨", "[x]   컨베이어 소음 측정"],
    ["수식 분수", "[수식: 가동률(%)=(계획 가동시간−비계획 정지시간)/(계획 가동시간)×100]"], ["수식 합", "∑_{i=1}^n Q_i)/H"],
    ["도형 연결 이름표", "바코드 인식? → 수작업 재분류 (아니오)"], ["되돌아가는 선", "수작업 재분류 → 자동 분류"],
    ["구역 가로", "[구역 4 — 가로 쪽, 1단]"], ["2단", "[구역 2 — 세로 쪽, 2단]"], ["단 나눔", "[단 나눔]"],
    ["삽입 개체", "[삽입 개체 1 — 엑셀 통합문서(Excel.Sheet.12)의 내용"], ["삽입 개체 합계", "| 합계(ΣQᵢ) | 140400 |"],
  ];
  let ok = 0, bad = 0;
  for (const [k, s] of want) { if (t.includes(s)) ok++; else { bad++; console.log("  실패", k, "—", s); } }
  for (const s of ["변경 추적 2건", "숨김 글자 1곳", "체크박스 5개", "수식 2개", "메모 1개", "워터마크(대외비)"]) { if (n.includes(s)) ok++; else { bad++; console.log("  안내 없음", s); } }
  // 제목 스타일에 걸린 자동 번호(styles.xml numPr + 번호 수준의 pStyle)
  const r2 = await fileToText(fs.readFileSync(path.join(__dirname, "fixtures", "docx-stylenum.docx")), "docx-stylenum.docx");
  const exp = "1. 개요\n본문 1\n1.1 배경\n본문 2\n1.2 현황\n2. 분석\n1. 첫째 항목\n2. 둘째 항목\n3. 결론";
  const body2 = r2.text.replace(/^\[문서 속성[^\]]*\][\s\S]*?\n\n/, "").trim(); // 문서 속성 머리 블록(2026-12-15)은 빼고 비교
  if (body2 === exp) ok++; else { bad++; console.log("  실패 제목 스타일 번호 —", JSON.stringify(r2.text)); }
  console.log(`통과 ${ok} / 실패 ${bad}`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
