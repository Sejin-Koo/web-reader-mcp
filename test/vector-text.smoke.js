// EMF·WMF 그림 속 글자 꺼내기(2026-12-14) — 엑셀에서 붙인 표 그림의 숫자를 [이미지 N] 아래에, 빈 칸은 열 자리에
const assert = require("assert");
const JSZip = require("jszip");
const docs = require("../lib/docs");
const vt = require("../lib/vectortext");

// 글자 기록만 있는 EMF를 만든다 — cells: [글, 왼, 위, 오른, 아래]
function emf(cells) {
  const recs = [];
  const head = Buffer.alloc(108); head.writeUInt32LE(1, 0); head.writeUInt32LE(108, 4); head.write(" EMF", 40, "latin1"); recs.push(head);
  for (const [s, l, t, r, b] of cells) {
    const str = Buffer.from(s, "utf16le"), pad = (4 - (str.length % 4)) % 4, n = s.length;
    const size = 76 + str.length + pad + n * 4, x = Buffer.alloc(size);
    x.writeUInt32LE(84, 0); x.writeUInt32LE(size, 4);
    x.writeInt32LE(l, 8); x.writeInt32LE(t, 12); x.writeInt32LE(r, 16); x.writeInt32LE(b, 20);
    x.writeUInt32LE(1, 24); x.writeInt32LE(l, 36); x.writeInt32LE(t, 40); x.writeUInt32LE(n, 44); x.writeUInt32LE(76, 48); x.writeUInt32LE(76 + str.length + pad, 72);
    str.copy(x, 76); recs.push(x);
  }
  const eof = Buffer.alloc(20); eof.writeUInt32LE(14, 0); eof.writeUInt32LE(20, 4); recs.push(eof);
  return Buffer.concat(recs);
}
(async () => {
  // 머리 줄 4칸 + 빈 칸 있는 줄 + 붙여 쓴 '1'+'월' + 오른쪽 맞춤 숫자(앞 공백 포함 경계) + 붙은 숫자 둘
  const E = emf([
    ["구분", 0, 0, 40, 20], ["A팀", 100, 0, 140, 20], ["B팀", 200, 0, 240, 20], ["합계", 300, 0, 340, 20],
    ["1", 0, 25, 8, 45], ["월", 9, 25, 23, 45], ["   10.0", 90, 25, 160, 45], ["   10.0", 290, 25, 360, 45],
    ["계획", 0, 50, 40, 70], ["   20", 100, 52, 160, 70], ["   30", 200, 50, 260, 70], ["50", 320, 50, 345, 70],
    ["2,007", 0, 100, 40, 115], ["2,050", 41, 100, 81, 115],
  ]);
  const r = vt.vectorText(E, "x.emf");
  assert.deepStrictEqual(r.lines.slice(0, 3), ["구분 | A팀 | B팀 | 합계", "1월 | 10.0 |  | 10.0", "계획 | 20 | 30 | 50"], r.lines.join("\n"));
  assert.ok(r.lines.includes("2,007 | 2,050"), r.lines.join("\n"));
  assert.strictEqual(vt.vectorText(Buffer.from("not an emf at all"), "x.emf"), null);

  // 파워포인트 안 EMF 그림 → [이미지 1] 아래 그림 속 글, '보여 줄 수 없는 형식' 안내 대신 그림 속 글 안내
  const z = new JSZip();
  z.file("[Content_Types].xml", "<Types/>");
  z.file("ppt/slides/slide1.xml", `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>제목</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill></p:pic></p:spTree></p:cSld></p:sld>`);
  z.file("ppt/slides/_rels/slide1.xml.rels", `<Relationships><Relationship Id="rId2" Target="../media/image1.emf"/></Relationships>`);
  z.file("ppt/media/image1.emf", E);
  const buf = await z.generateAsync({ type: "nodebuffer" });
  const p = await docs.fileToText(buf);
  assert.ok(/\[이미지 1\]\n\[이미지 1 — 그림 속 글\(EMF/.test(p.text), p.text);
  assert.ok(p.text.includes("1월 | 10.0 |  | 10.0") && p.text.includes("[그림 속 글 끝]"), p.text);
  assert.ok(!p.notes.some(n => /보여 줄 수 없는 형식/.test(n)), p.notes.join("\n"));
  assert.ok(p.notes.some(n => /EMF·WMF 그림 1개\(이미지 1\)/.test(n)));
  assert.deepStrictEqual(p.vectorImages, [1]);
  // 글자 없는 EMF는 전처럼 '보여 줄 수 없는 형식'
  z.file("ppt/media/image1.emf", emf([]));
  const q = await docs.fileToText(await z.generateAsync({ type: "nodebuffer" }));
  assert.ok(q.notes.some(n => /이미지 1\(EMF\)은 그림으로 보여 줄 수 없는 형식/.test(n)), q.notes.join("\n"));
  console.log("vector-text ok");
})().catch(e => { console.error(e); process.exit(1); });
