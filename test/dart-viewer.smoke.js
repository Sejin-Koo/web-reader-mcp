// DART 공시 화면 주소는 읽으려 하지 않고 바로 원문 도구(dart_get_document_text)로 안내하는지. 실행: node test/dart-viewer.smoke.js
const { dartViewerGuide } = require("../lib/dartguide");
const POLICY_REFUSAL_RE = /robots\.txt로 (자동 )?수집을 막|robots\.txt로 막혀|\[SOURCE_DOWN\]/; // agent-relay-mcp lib/usage.js와 같게
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const r = dartViewerGuide("https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20260928800667", "agent");
const t = r && r.content[0].text;
ok(r && r.isError && /dart_get_document_text\(rcept_no="20260928800667"\)/.test(t) && /find_tools/.test(t) && !/브라우저/.test(t), "에이전트: 원문 도구 안내, 브라우저 언급 없음");
ok(POLICY_REFUSAL_RE.test(t), "중계 서버가 정책상 거부로 보는 문구(오류 목록에 안 올라감)");
ok(r.structuredContent.rcept_no === "20260928800667", "구조화 결과에 접수번호");
const r2 = dartViewerGuide("https://dart.fss.or.kr/report/viewer.do?rcpNo=20260403001795&dcmNo=11111&eleId=0", "account");
ok(r2 && /dart_get_document_text\(rcept_no="20260403001795"\)/.test(r2.content[0].text) && !/find_tools/.test(r2.content[0].text), "계정: viewer.do 주소도 원문 도구 안내");
ok(dartViewerGuide("https://dart.fss.or.kr/dsab007/main.do", "agent") === null, "접수번호 없는 DART 주소는 기존 처리");
ok(dartViewerGuide("https://example.org/a?rcpNo=20260403001795", "agent") === null, "다른 사이트는 기존 처리");
ok(dartViewerGuide("not a url", "agent") === null, "잘못된 주소는 기존 처리(오류 문구는 원래 도구가)");
console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
