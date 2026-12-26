// 변환 입구 스모크 — ① 게이트키 머리글로 서버끼리 부르기 ② 글자 없는 쪽이 섞인 PDF의 글자 인식(ocr_missing). 실행: node test/convert-server.smoke.js [섞인.pdf]
process.env.CONVERT_KEYS = "conv"; process.env.MCP_GATE_KEYS = "plk_a_1,plk_b_2";
const fs = require("fs"); const { Readable } = require("stream");
const h = require("../api/convert");
let fail = 0; const ok = (c, m) => { if (!c) fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const call = (url, body, headers = {}) => new Promise(resolve => {
  const req = Object.assign(Readable.from([body]), { method: "POST", url, headers });
  const res = { statusCode: 200, setHeader() {}, end(t) { resolve({ status: this.statusCode, json: t ? JSON.parse(t) : null }); } };
  h(req, res);
});
(async () => {
  const txt = Buffer.from("x");
  ok((await call("/api/convert", txt)).status === 401, "키 없음 401");
  ok((await call("/api/convert?k=plk_a_1", txt)).status === 401, "게이트키를 주소에 실으면 401");
  ok((await call("/api/convert", txt, { "x-gate-key": "plk_x_9" })).status === 401, "모르는 게이트키 401");
  ok((await call("/api/convert", txt, { "x-gate-key": "plk_b_2" })).status === 200, "등록된 게이트키 머리글 통과");
  ok((await call("/api/convert?k=conv", txt)).status === 200, "변환 전용 키는 그대로 통과");
  if (process.argv[2]) {
    const buf = fs.readFileSync(process.argv[2]);
    const a = await call("/api/convert?k=conv&name=a.pdf", buf);
    ok(a.json.kind === "pdf" && /글자 없는 쪽/.test(a.json.text) && !/독립이사/.test(a.json.text), "기본은 예전과 같음");
    const b = await call("/api/convert?k=conv&name=a.pdf&ocr_missing=1", buf);
    ok(b.json.kind === "pdf+ocr" && /글자 인식/.test(b.json.text) && /제7조제1항/.test(b.json.text) && /Annex/.test(b.json.text), "글자 없는 쪽을 인식해 붙임");
  }
  console.log(fail ? `실패 ${fail}` : "모두 통과"); process.exit(fail ? 1 : 0);
})();
