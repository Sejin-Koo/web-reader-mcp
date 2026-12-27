// 더 많은 파일 형식(2026-12-18, 문서 읽기 시험 set8 형식 점검에서 못 읽던 것)
// · 암호 걸린 오피스 문서(OOXML 암호 = OLE 틀 안 EncryptionInfo·EncryptedPackage) — 암호를 받으면 풀어 원래 읽기로
// · 7z·RAR 묶음 — 7-Zip(WebAssembly)으로 풀어 zip 묶음처럼 읽기
// · 메일(.eml) — 머리(보낸 사람·받는 사람·날짜·제목)·본문·첨부(첨부 메일은 그 안까지)
// · CAD 도면(.dxf, 글자 형식) — 글자 개체(TEXT·MTEXT·속성·치수 글)를 위치·레이어와 함께
// · 여러 쪽 TIFF(팩스) — 쪽마다 PNG로 바꿔 글자 인식(web.js)
const { AsyncLocalStorage } = require("async_hooks");

// fetch_page 인자 중 파일 읽기에 쓰는 것(password·find) — 요청마다 따로 둔다
const OPTS = new AsyncLocalStorage();
function opts() { return OPTS.getStore() || {}; }
function runWith(o, fn) { return OPTS.run(o || {}, fn); }

function isOle(buf) { return buf.length > 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0; }
// ---------- 암호 오피스 ----------
function isEncryptedOoxml(buf) {
  if (!isOle(buf)) return false;
  const has = n => buf.indexOf(Buffer.from(n, "utf16le")) >= 0;
  return has("EncryptionInfo") && has("EncryptedPackage");
}
const PW_HINT = "fetch_page의 password 인자에 열기 암호를 넣으면 풀어 읽습니다";
const MAIL_PART_MAX = 500000;
async function decryptOoxml(buf) {
  const pw = opts().password;
  if (!pw) throw new Error(`암호가 걸린 오피스 문서(워드·엑셀·파워포인트)라 읽을 수 없음 — ${PW_HINT}`);
  const oc = require("officecrypto-tool");
  try { return Buffer.from(await oc.decrypt(buf, { password: String(pw) })); }
  catch (e) { throw new Error(/password/i.test(e.message || "") ? "오피스 문서 열기 암호가 맞지 않음 — password 인자를 확인하세요" : `암호 걸린 오피스 문서를 풀지 못함(${String(e.message || e).slice(0, 80)})`); }
}

// ---------- 7z·RAR ----------
function is7z(buf) { return buf.length > 6 && buf[0] === 0x37 && buf[1] === 0x7a && buf[2] === 0xbc && buf[3] === 0xaf && buf[4] === 0x27 && buf[5] === 0x1c; }
function isRar(buf) { return buf.length > 7 && buf.subarray(0, 6).toString("latin1") === "Rar!\x1a\x07"; }
let szP = null;
async function sevenZip() { if (!szP) szP = require("7z-wasm")({ print: () => {}, printErr: () => {} }); return szP; }
// 묶음 → [{ name, buf }] (폴더 빼고). 암호 묶음은 password 인자
async function unpack7z(buf, ext) {
  const sz = await sevenZip();
  const tag = Math.random().toString(36).slice(2);
  const inP = `/in_${tag}.${ext}`, outP = `/out_${tag}`;
  sz.FS.writeFile(inP, buf); sz.FS.mkdir(outP);
  let errs = [];
  const pw = opts().password;
  try {
    // 7-Zip은 암호가 필요한데 없으면 묻기 대신 실패한다(-p 빈 값)
    const code = sz.callMain(["x", inP, `-o${outP}`, "-y", `-p${pw ? String(pw) : ""}`]);
    if (code && code !== 0) errs.push(`7-Zip 종료 코드 ${code}`);
    const out = [];
    const walk = (dir, rel) => {
      for (const n of sz.FS.readdir(dir)) {
        if (n === "." || n === "..") continue;
        const p = `${dir}/${n}`, r = rel ? `${rel}/${n}` : n;
        const st = sz.FS.stat(p);
        if (sz.FS.isDir(st.mode)) walk(p, r); else out.push({ name: r, buf: Buffer.from(sz.FS.readFile(p)) });
      }
    };
    walk(outP, "");
    if (!out.length) throw new Error(errs.length ? `${errs.join(", ")} — 암호가 걸린 묶음이면 ${PW_HINT}` : "묶음 안에 파일이 없음");
    return out;
  } finally {
    try { const rm = d => { for (const n of sz.FS.readdir(d)) { if (n === "." || n === "..") continue; const p = `${d}/${n}`; if (sz.FS.isDir(sz.FS.stat(p).mode)) rm(p); else sz.FS.unlink(p); } sz.FS.rmdir(d); }; rm(outP); sz.FS.unlink(inP); } catch (e) { /* 무시 */ }
  }
}

// ---------- 메일(.eml) ----------
function isEml(buf) {
  if (buf.length < 40 || buf[0] === 0x25 || buf[0] === 0x50 || buf[0] === 0xd0) return false;
  const head = buf.subarray(0, 4096).toString("latin1");
  const end = head.search(/\r?\n\r?\n/);
  if (end < 0) return false;
  const h = head.slice(0, end);
  const names = (h.match(/^[A-Za-z][\w-]*:/gm) || []).map(s => s.toLowerCase());
  const key = ["from:", "to:", "subject:", "date:", "mime-version:", "message-id:", "received:", "content-type:"];
  return names.length >= 3 && names.filter(n => key.includes(n)).length >= 3 && /^(from|received|return-path|mime-version|date|subject|to|message-id|delivered-to|x-[\w-]+):/im.test(h.split(/\r?\n/)[0]);
}
function fmtAddr(a) { return a ? (a.text || "").trim() : ""; }
function htmlToText(h) { return String(h || "").replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>|<\/li>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim(); }
// fileToText(buf, depth)로 첨부를 읽는다. 첨부 메일은 그 안까지(깊이 3)
async function emlToText(buf, fileToText, depth) {
  const { simpleParser } = require("mailparser");
  const m = await simpleParser(buf, { skipHtmlToText: false });
  const lines = [];
  const notes = [];
  // 2026-12-27: 본문 2만 자·첨부 4만 자에서 안내 없이 자르던 것을 없앰(응답은 어차피 start로 이어 읽는다). 아주 큰 글만 막고 알린다
  const clip = (t, what) => {
    const s = String(t || "");
    if (s.length <= MAIL_PART_MAX) return s;
    notes.push(`★ ${what.trim()}: 전체 ${s.length.toLocaleString()}자 중 앞 ${MAIL_PART_MAX.toLocaleString()}자만 실었습니다`);
    return s.slice(0, MAIL_PART_MAX) + `\n…(앞 ${MAIL_PART_MAX.toLocaleString()}자만 — 전체 ${s.length.toLocaleString()}자)`;
  };
  async function render(msg, level, label) {
    const pre = label ? `${label} ` : "";
    lines.push(`${"#".repeat(Math.min(level + 2, 5))} ${pre}메일: ${msg.subject || "(제목 없음)"}`);
    const hd = [["보낸 사람", fmtAddr(msg.from)], ["받는 사람", fmtAddr(msg.to)], ["참조", fmtAddr(msg.cc)], ["날짜", msg.date ? new Date(new Date(msg.date).getTime() + 9 * 3600000).toISOString().replace("T", " ").slice(0, 16) + " (한국 시각)" : ""]].filter(x => x[1]);
    lines.push(hd.map(([k, v]) => `- ${k}: ${v}`).join("\n"));
    const body = (msg.text && msg.text.trim()) || htmlToText(msg.html);
    if (body) lines.push(`\n[본문]\n${clip(body, `${pre}본문`)}`);
    const atts = msg.attachments || [];
    if (atts.length) lines.push(`\n[첨부 ${atts.length}개] ${atts.map((a, i) => `${i + 1}) ${a.filename || (a.contentType === "message/rfc822" ? "(첨부 메일)" : "(이름 없음)")}`).join(" / ")}`);
    let i = 0;
    for (const a of atts) {
      i++;
      const nm = a.filename || (a.contentType === "message/rfc822" ? "첨부 메일" : `첨부 ${i}`);
      if (a.contentType === "message/rfc822" && level < 3) {
        try { const inner = await simpleParser(a.content); await render(inner, level + 1, `[첨부 ${i} — 전달된 메일]`); } catch (e) { lines.push(`\n[첨부 ${i}: ${nm} — 첨부 메일을 열지 못함(${String(e.message || e).slice(0, 60)})]`); }
        continue;
      }
      if (/^image\//.test(a.contentType || "")) { lines.push(`\n[첨부 ${i}: ${nm} — 그림(${a.contentType}, ${a.size}바이트) — 글로 읽지 않음]`); continue; }
      let r = null;
      try { r = await fileToText(a.content, (depth || 0) + 1); } catch (e) { lines.push(`\n[첨부 ${i}: ${nm} — 읽지 못함(${String(e.message || e).slice(0, 100)})]`); continue; }
      if (r && r.text) lines.push(`\n[첨부 ${i}: ${nm} — ${r.kind || "문서"}]\n${clip(r.text, `첨부 ${i} ${nm}`)}\n[첨부 ${i} 끝]`);
      else if (/^text\//.test(a.contentType || "")) lines.push(`\n[첨부 ${i}: ${nm}]\n${clip(a.content.toString("utf8"), `첨부 ${i} ${nm}`)}\n[첨부 ${i} 끝]`);
      else lines.push(`\n[첨부 ${i}: ${nm} — 이 도구가 읽지 못하는 형식(${a.contentType})]`);
    }
  }
  await render(m, 0, "");
  notes.push("메일(.eml) — 머리(보낸 사람·받는 사람·날짜·제목)·본문·첨부를 차례로 넣었습니다. 전달된 메일(첨부 메일)은 그 안의 본문·첨부까지 읽었습니다. 날짜는 한국 시각으로 바꿔 적었습니다.");
  return { kind: "eml", text: lines.join("\n"), notes };
}

// ---------- CAD 도면(.dxf) ----------
function isDxf(buf) {
  if (buf.length < 20) return false;
  if (buf.subarray(0, 22).toString("latin1") === "AutoCAD Binary DXF\r\n\x1a\0") return "binary";
  const h = buf.subarray(0, 2048).toString("latin1");
  return /^\s*0\s*\r?\n\s*SECTION\s*\r?\n\s*2\s*\r?\n\s*(HEADER|CLASSES|TABLES|BLOCKS|ENTITIES)/.test(h) ? "ascii" : false;
}
function dxfDecode(buf) {
  const u = buf.toString("utf8");
  const bad = (u.match(/\uFFFD/g) || []).length;
  let s = u;
  if (bad > 3) { try { s = new TextDecoder("euc-kr").decode(buf); } catch (e) { s = buf.toString("latin1"); } }
  return s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function mtextPlain(t) {
  return t.replace(/\\P/g, "\n").replace(/\\[ACcFfHhQqTtWw][^;]*;/g, "").replace(/\\[LlOoKk]/g, "").replace(/\\S([^;^]*)[\^#/]([^;]*);/g, "$1/$2").replace(/[{}]/g, "").replace(/%%[cC]/g, "⌀").replace(/%%[dD]/g, "°").replace(/%%[pP]/g, "±").trim();
}
function dxfToText(buf) {
  const kind = isDxf(buf);
  if (kind === "binary") throw new Error("이진 DXF는 읽지 못함 — 글자(ASCII) DXF나 PDF로 내보낸 도면을 쓰세요");
  const lines = dxfDecode(buf).split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1]]);
  const out = [];
  let sec = "", ent = null, block = "";
  const flush = () => {
    if (!ent) return;
    const t = ent.type;
    if (["TEXT", "MTEXT", "ATTRIB", "ATTDEF", "DIMENSION"].includes(t)) {
      let s = t === "MTEXT" ? mtextPlain((ent.c3 || "") + (ent.c1 || "")) : (ent.c1 || "").replace(/%%[cC]/g, "⌀").replace(/%%[dD]/g, "°").replace(/%%[pP]/g, "±");
      if (t === "DIMENSION" && (!s || s === "<>")) s = "";
      if (s && s.trim()) out.push({ t, s: s.trim(), layer: ent.c8 || "0", x: Number(ent.c10) || 0, y: Number(ent.c20) || 0, tag: ent.c2 || "", block });
    }
    ent = null;
  };
  for (const [code, val] of pairs) {
    if (code === "0") {
      flush();
      if (val === "SECTION") { sec = ""; continue; }
      if (val === "ENDSEC") { sec = ""; continue; }
      if (val === "BLOCK") { block = "?"; }
      if (val === "ENDBLK") { block = ""; }
      ent = { type: val };
      continue;
    }
    if (code === "2" && ent && ent.type === "SECTION") { sec = val.trim(); continue; }
    if (!sec && ent && ent.type === "SECTION") continue;
    if (ent && ent.type === "BLOCK" && code === "2") block = val.trim();
    if (!ent) continue;
    if (code === "1") ent.c1 = val;
    else if (code === "3") ent.c3 = (ent.c3 || "") + val;
    else if (code === "8") ent.c8 = val.trim();
    else if (code === "2") ent.c2 = val.trim();
    else if (code === "10" && ent.c10 == null) ent.c10 = val;
    else if (code === "20" && ent.c20 == null) ent.c20 = val;
  }
  flush();
  if (!out.length) throw new Error("DXF 도면에 글자 개체가 없음 — 선·도형만 있는 도면은 그림(PDF)으로 내보내 확인하세요");
  const main = out.filter(o => !o.block), inBlk = out.filter(o => o.block);
  main.sort((a, b) => b.y - a.y || a.x - b.x);
  const fmt = o => `- ${o.tag ? `${o.tag}=` : ""}${o.s.replace(/\n/g, " / ")}  (레이어 ${o.layer}, x ${Math.round(o.x * 100) / 100}, y ${Math.round(o.y * 100) / 100}${o.t !== "TEXT" ? `, ${o.t}` : ""})`;
  let text = `[도면 글자 ${main.length}개 — 위에서 아래(y 큰 것부터), 왼쪽에서 오른쪽 순]\n${main.map(fmt).join("\n")}`;
  if (inBlk.length) text += `\n\n[블록(반복 부품) 정의 안 글자 ${inBlk.length}개${inBlk.length > 300 ? " — 앞 300개만" : ""}]\n${inBlk.slice(0, 300).map(o => `${fmt(o)} [블록 ${o.block}]`).join("\n")}`;
  return { kind: "dxf", text, notes: ["CAD 도면(.dxf)의 글자 개체(TEXT·MTEXT·속성·치수 글)를 위치·레이어와 함께 넣었습니다. 선·도형 모양은 이 글에 없습니다 — 같은 글자 줄의 위치(x·y)가 가까운 것끼리 한 방·한 부품의 이름표입니다."] };
}

// ---------- TIFF ----------
function isTiff(buf) { const h = buf.subarray(0, 4).toString("latin1"); return h === "II*\0" || h === "MM\0*"; }
// 여러 쪽 TIFF → 쪽마다 PNG(최대 n쪽)
function tiffPages(buf, max) {
  const UTIF = require("utif2");
  const ifds = UTIF.decode(buf);
  const { createCanvas } = require("@napi-rs/canvas");
  const pages = [];
  for (let i = 0; i < ifds.length && pages.length < (max || 10); i++) {
    const ifd = ifds[i];
    if (!ifd.t256 || !ifd.t257) continue; // 미리보기·빈 항목
    UTIF.decodeImage(buf, ifd, ifds);
    const rgba = UTIF.toRGBA8(ifd);
    const w = ifd.width, h = ifd.height;
    const c = createCanvas(w, h), ctx = c.getContext("2d");
    const img = ctx.createImageData(w, h); img.data.set(rgba); ctx.putImageData(img, 0, 0);
    pages.push({ page: pages.length + 1, png: c.toBuffer("image/png"), w, h });
  }
  return { pages, total: ifds.filter(f => f.t256 && f.t257).length };
}

// ---------- 그림 열기(안전) ----------
// @napi-rs/canvas의 loadImage는 TIFF·JPEG 2000을 받으면 오류를 던지지 않고 프로세스를 통째로 죽인다(SIGSEGV — 2026-12-18 실측,
// 0.1.80: 팩스 TIFF에 pdf_pages를 주자 함수가 죽어 같은 함수에서 돌던 다른 호출까지 끊김). 그림 파일을 열 때는 늘 이 함수로 연다 —
// 열 수 있다고 확인한 형식만 넘기고, TIFF는 utif2로 첫 쪽을 PNG로 바꿔 넘기며, 그 밖은 오류로 돌려준다.
function canvasImageKind(buf) {
  const b = Buffer.from(buf);
  if (b.length < 4) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  if (b.toString("latin1", 0, 3) === "GIF") return "gif";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (b.toString("latin1", 0, 2) === "BM") return "bmp";
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return "ico";
  if (b.toString("latin1", 4, 8) === "ftyp" && /^(avif|avis)$/.test(b.toString("latin1", 8, 12))) return "avif";
  const head = b.toString("utf8", 0, Math.min(b.length, 512)).replace(/^\uFEFF/, "").trimStart();
  if (/^<svg[\s>]/i.test(head) || (/^<\?xml/i.test(head) && /<svg[\s>]/i.test(head))) return "svg";
  return null;
}
async function loadImageSafe(buf) {
  const { loadImage } = require("@napi-rs/canvas");
  const b = Buffer.from(buf);
  if (isTiff(b)) {
    const tp = tiffPages(b, 1);
    if (!tp.pages.length) throw new Error("TIFF 그림에 쪽이 없음");
    return loadImage(tp.pages[0].png);
  }
  if (!canvasImageKind(b)) throw new Error("이 서버가 열 수 없는 그림 형식(PNG·JPEG·GIF·WEBP·BMP·TIFF·AVIF·SVG가 아님)");
  return loadImage(b);
}

// ---------- 음성 ----------
function isAudio(buf) {
  if (buf.length < 12) return false;
  const h4 = buf.subarray(0, 4).toString("latin1"), h12 = buf.subarray(0, 12).toString("latin1");
  if (h4 === "ID3\x03" || h4 === "ID3\x04" || h4.startsWith("ID3")) return "mp3";
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return "mp3";
  if (h4 === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WAVE") return "wav";
  if (h4 === "OggS") return "ogg";
  if (h4 === "fLaC") return "flac";
  if (h12.slice(4, 8) === "ftyp" && /^(M4A |M4B |mp42|isom|qt  )/.test(buf.subarray(8, 12).toString("latin1")) && /m4a|M4A/.test(buf.subarray(0, 40).toString("latin1"))) return "m4a";
  return false;
}

module.exports = { opts, runWith, isEncryptedOoxml, decryptOoxml, is7z, isRar, unpack7z, isEml, emlToText, isDxf, dxfToText, isTiff, tiffPages, canvasImageKind, loadImageSafe, isAudio, PW_HINT };
