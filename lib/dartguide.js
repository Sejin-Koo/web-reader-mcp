// DART 공시 화면(dart.fss.or.kr/dsaf001/main.do?rcpNo=…, report/viewer.do?rcpNo=… 등)은 robots.txt로 수집을 막아 두었고
// 본문을 자바스크립트 틀 안에서 불러와 robots 예외 읽기로도 본문이 오지 않는다. 2026-12-02 실측: 에이전트가 이 주소 3건을 읽으려다
// 예외 읽기·대체 기사 찾기로 35~100초씩 쓰고 모두 실패(12-03 자정에도 1건). 접수번호가 있으면 외부 접속 없이 원문 도구
// (dart_get_document_text)로 바로 안내한다. 문구에 'robots.txt로 수집을 막'을 넣어 중계 서버가 정책상 거부로 보고 오류 목록에
// 올리지 않게 한다(agent-relay-mcp lib/usage.js POLICY_REFUSAL_RE).
const DART_HOST_RE = /(^|\.)dart\.fss\.or\.kr$/i;

function dartViewerGuide(url, channel) {
  let u;
  try { u = new URL(String(url || "")); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol) || !DART_HOST_RE.test(u.hostname)) return null;
  const p = u.searchParams;
  const rcp = String(p.get("rcpNo") || p.get("rcpno") || p.get("rcp_no") || p.get("rcept_no") || "").trim();
  if (!/^\d{14}$/.test(rcp)) return null;
  const how = `dart_get_document_text(rcept_no="${rcp}")로 읽으세요 — mode="outline"(기본)으로 목차를 보고 mode="extract"에 keyword(s)로 필요한 곳을 뽑습니다. 목차 없는 짧은 공시(주요사항보고서·공정공시 등)는 mode="extract"에 keyword를 비우면 본문 처음부터 읽습니다.`;
  const head = `DART 공시 화면(${u.hostname})은 robots.txt로 수집을 막아 두었고 본문을 자바스크립트 틀 안에서 불러와 이 도구로는 읽지 못합니다. 접수번호 ${rcp}의 원문은 공시 원문 도구 ${how}`;
  const text = channel === "agent"
    ? `${head} 그 도구가 목록에 없으면 find_tools로 찾아 use_tool로 부르세요. 이 주소를 다른 경로로 다시 읽지는 마세요.`
    : `${head} Nimble·Tavily·셸로 이 화면을 다시 읽지 마세요(공시 화면 모양 자체를 봐야 할 때만 브라우저로 여세요).`;
  return { content: [{ type: "text", text }], structuredContent: { url: u.href, blocked: "robots", rcept_no: rcp, use_tool: "dart_get_document_text" }, isError: true };
}

module.exports = { dartViewerGuide };
