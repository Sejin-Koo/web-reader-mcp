// 묶음에서 문서 하나만 골라 글로 읽기(zip_entry=파일 이름) — 문서 30개를 넘는 묶음의 나머지(2026-12-22). 실행: node test/archive-entry.smoke.js
process.env.NIMBLE_API_KEY = "x"; process.env.TAVILY_API_KEY = "x";
const JSZip = require("jszip");
const usage = require("../lib/usage");
usage.configured = () => false;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let paid = 0, body = null;
global.fetch = async u => {
  u = String(u);
  if (u.endsWith("/robots.txt")) return new Response("", { status: 404 });
  if (/nimbleway|tavily/.test(u)) { paid++; return new Response("{}", { status: 500 }); }
  if (u.includes("/bundle")) return new Response(body, { status: 200, headers: { "content-type": "application/zip", "content-disposition": "attachment; filename=\"b.zip\"" } });
  return new Response("<html><body>안내</body></html>", { status: 200, headers: { "content-type": "text/html" } });
};
const web = require("../lib/web");
let pass = 0, fail = 0; const ok = (c, m, x) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m + (c ? "" : "\n" + x)); };
const gen = z => z.generateAsync({ type: "nodebuffer" });
async function docx(t, img) {
  const z = new JSZip(); z.file("[Content_Types].xml", "<Types/>");
  z.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>${t}</w:t></w:r>${img ? '<w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r>' : ""}</w:p></w:body></w:document>`);
  if (img) { z.file("word/_rels/document.xml.rels", '<Relationships><Relationship Id="rId1" Target="media/image1.png"/></Relationships>'); z.file("word/media/image1.png", PNG); }
  return gen(z);
}
const get = async (a, url) => { const r = await web.call("fetch_page", { url: url || "https://www.ftc.go.kr/bundle?no=1", direct_only: true, ...a }, "koo"); return { err: !!r.isError, t: r.content[0].text, img: r.content.some(c => c.type === "image") }; };
(async () => {
  const inner = new JSZip();
  for (let i = 1; i <= 43; i++) inner.file(`업종${String(i).padStart(2, "0")}(안전 등 추가).docx`, await docx(`본문값${i}`, i > 25));
  const other = new JSZip(); other.file("도금업 (제정).docx", await docx("도금 본문")); other.file("같은이름.docx", await docx("둘째"));
  const z = new JSZip();
  z.file("43종.zip", await gen(inner)); z.file("제개정.zip", await gen(other)); z.file("폴더/같은이름.docx", await docx("첫째")); z.file("폴더/메모.txt", "메모 글"); z.file("사진.png", PNG);
  body = await gen(z);
  const all = await get({ max_chars: 60000 });
  ok(/내용이 없는 문서 13개/.test(all.t) && /업종31\(/.test(all.t) && /업종43\(/.test(all.t), "읽지 않은 13개의 이름을 모두 알림", all.t.slice(0, 1500));
  ok(!/본문값31\b/.test(all.t) && /본문값30\b/.test(all.t), "전체 읽기는 전과 같이 30개까지", "");
  ok((all.t.match(/그림이 답의 근거가 되면/g) || []).length <= 2, "그림 안내는 묶음마다 한 줄로", all.t.slice(0, 2500));
  { const f = await require("../lib/docs").fileToText(body); const m = [...f.text.matchAll(/^- (파일 \d+: .*?) — start=(\d+)$/gm)];
    const bad = m.filter(x => !f.text.slice(Number(x[2])).startsWith("### " + x[1]));
    ok(m.length === 36 && !bad.length, "안의 묶음 목차까지 시작 위치가 전체 글 기준으로 맞음", `${m.length}개 중 ${bad.length}개 어긋남: ${bad.slice(0, 3).map(x => x[0]).join(" / ")}`); }
  let r = await get({ zip_entry: "업종43(안전 등 추가).docx" });
  ok(!r.err && /본문값43/.test(r.t) && !/본문값42/.test(r.t), "안의 묶음에 있는 문서를 이름으로 읽음", r.t);
  ok(/zip_entry='43종\.zip › 업종43\(안전 등 추가\)\.docx#N'/.test(r.t), "그림 안내가 '파일 이름#번호'로 바뀜", r.t);
  r = await get({ zip_entry: "43종.zip › 업종43(안전 등 추가).docx#1" }); ok(!r.err && r.img, "그 안내대로 부르면 그림이 옴", r.t);
  r = await get({ zip_entry: "업종35" }); ok(/본문값35/.test(r.t), "이름 일부로도 하나로 좁혀지면 읽음", r.t);
  r = await get({ zip_entry: "도금업(제정).DOCX" }); ok(/도금 본문/.test(r.t), "띄어쓰기·대소문자 차이 허용", r.t);
  r = await get({ zip_entry: "업종" }); ok(r.err && /맞는 파일이 43개/.test(r.t), "여럿이면 고르지 않고 후보를 알림", r.t);
  r = await get({ zip_entry: "없는파일.hwp" }); ok(r.err && /찾지 못함/.test(r.t) && /전체 50개/.test(r.t) && paid === 0, "없으면 목록과 함께 실패(유료 경로 0회)", r.t);
  r = await get({ zip_entry: "메모.txt" }); ok(!r.err && /메모 글/.test(r.t), "txt도 읽음", r.t);
  r = await get({}, "https://www.ftc.go.kr/bundle?no=1#entry=" + encodeURIComponent("업종40(안전 등 추가).docx")); ok(/본문값40/.test(r.t), "주소 끝 #entry=이름", r.t);
  r = await get({ zip_entry: "1" }); ok(!r.err && r.img, "번호는 전과 같이 그림", r.t);
  r = await get({ zip_entry: "사진.png" }); ok(!r.err && r.img, "그림 이름은 그림", r.t);
  r = await get({ zip_entry: "업종43", start: 0, max_chars: 1000, pdf_pages: undefined }); ok(/같은 zip_entry/.test(r.t), "이어 읽기 안내", r.t);
  body = await docx("단독", true);
  r = await get({ zip_entry: "아무.docx" }); ok(r.err && /묶음.*아님/.test(r.t), "묶음이 아닌 문서면 사유", r.t);
  r = await get({ zip_entry: "업종43" }, "https://www.ftc.go.kr/page"); ok(r.err && /파일이 아님/.test(r.t), "파일이 아닌 주소면 사유", r.t);
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
