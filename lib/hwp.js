// 한글 문서(HWP·HWPX)를 글로 바꾼다 — 본문 문단과 표(마크다운 표)를 순서대로.
//
// 왜: 공공기관 보도자료·법령 별표·서식은 첨부가 HWP인 경우가 대부분인데, 웹 읽기 도구(Tavily·Nimble)는
// HWP를 글로 바꾸지 못한다. 표가 본체(명단·금액·부과기준)인 문서가 많아 표를 셀 단위로 살려 낸다.
//
// HWP 5.x(OLE 복합문서): BodyText/Section* 스트림(압축이면 raw deflate)을 레코드로 읽는다.
//   레코드 머리 4바이트 = tagId(10비트)·level(10비트)·size(12비트, 0xFFF면 다음 4바이트가 크기).
//   문단 글자는 PARA_TEXT(UTF-16LE). 표는 CTRL_HEADER('tbl ') 아래 TABLE + 셀마다 LIST_HEADER(셀 주소·병합) + 문단들.
// HWPX(zip): Contents/section*.xml의 hp:p·hp:t·hp:tbl·hp:tc(hp:cellAddr·hp:cellSpan).
// 배포용(읽기 전용) HWP·HWPX는 파일·한컴 공개 코드에 든 열쇠로 풀어 읽고, 사용자가 정한 암호 문서는 읽지 않는다(사유와 대신 읽을 곳을 돌려준다).

const zlib = require("zlib");
const { eqLine } = require("./hwpeq.js");
const CFB = require("cfb");
const JSZip = require("jszip");

// 잠긴 한글 문서 안내(2026-12-18) — 배포용 HWPX는 META-INF/manifest.xml에 파트마다 encryption-data(AES-256-CBC)가 붙고
// content.hpf에 hpf:distribution="1"이 있다. 전에는 이를 알아보지 못해 암호문을 글로 풀어 깨진 글자를 본문처럼 돌려줬다
// (정책브리핑 「2025년 기준 소비자물가지수 개편결과」 첨부 HWPX). 복호하지 않고 사유와 대신 읽을 곳을 알린다.
const LOCK_NEXT = " — 같은 게시물의 PDF 첨부나 문서뷰어(바로보기)로 읽으세요(게시글을 links=true로 열면 첨부 목록이 나옵니다)";
const LOCK_MSG = {
  hwpPw: "암호가 걸린 한글 문서(.hwp)라 읽을 수 없음" + LOCK_NEXT,
  hwpDist: "배포용 한글 문서(.hwp — 본문이 암호화돼 있음)라 읽을 수 없음" + LOCK_NEXT,
  hwpxPw: "암호가 걸린 한글 문서(.hwpx — 본문이 암호화돼 있음)라 읽을 수 없음" + LOCK_NEXT,
  hwpxDist: "배포용 한글 문서(.hwpx — 본문·그림이 암호화돼 있음)라 읽을 수 없음" + LOCK_NEXT,
};
// HWPX가 잠겨 있으면 사유, 아니면 null — 본문(Contents/section*.xml)에 encryption-data가 붙었는지로 본다
async function hwpxLock(zip) {
  const mf = zip.file("META-INF/manifest.xml");
  if (!mf) return null;
  const m = await mf.async("string");
  const enc = [...m.matchAll(/<(?:\w+:)?file-entry\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?file-entry>/g)]
    .filter(e => /encryption-data/.test(e[2])).map(e => attr(e[1], "full-path") || "");
  if (!enc.some(n => /^Contents\/section\d+\.xml$/i.test(n))) return null;
  const hpf = Object.keys(zip.files).find(n => /^Contents\/content\.hpf$/i.test(n));
  const dist = hpf ? /\bdistribution="1"/.test(await zip.file(hpf).async("string")) : false;
  return dist ? LOCK_MSG.hwpxDist : LOCK_MSG.hwpxPw;
}
// 한글 파일(버퍼)이 잠겨 있으면 사유, 아니면 null — 쪽 그림 변환 전에 쓴다(변환기도 암호문을 그리지 못함)
async function hwpLockReason(buf) {
  buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  try {
    if (isOle(buf)) {
      const c = CFB.read(buf, { type: "buffer" }); const h = CFB.find(c, "FileHeader"); if (!h) return null;
      const props = Buffer.from(h.content).readUInt32LE(36);
      return props & 2 ? LOCK_MSG.hwpPw : props & 4 ? LOCK_MSG.hwpDist : null;
    }
    if (isZip(buf)) { const z = await JSZip.loadAsync(buf); return await hwpxLock(z); }
  } catch (e) { return null; }
  return null;
}

// 배포용 문서 풀기(2026-12-18 사용자 허용) — 배포용은 '읽기 전용' 표시이고, 여는 열쇠가 파일이나 한컴 공개 코드에 들어 있다.
// · HWPX: ODF식 파트 암호화(manifest encryption-data). 비밀번호는 한컴 공개 라이브러리(hancom-io/hwpx-owpml-model, Apache-2.0)
//   OWPMLSerialize.cpp에 고정된 값 → SHA-256 → PBKDF2-HMAC-SHA1(salt, 반복) → AES-256-CBC → raw DEFLATE, 앞 1KB SHA-256 체크섬 확인.
//   참고 구현 OctopusET/hwpx-decrypt. 체크섬이 맞지 않으면(사용자가 정한 암호 문서) 풀지 않고 사유를 돌려준다.
// · HWP 5.x: ViewText/Section*이 HWPTAG_DISTRIBUTE_DOC_DATA(256바이트, MSVC rand로 가린 AES-128 열쇠) + AES-128-ECB 본문(pyhwp distdoc).
const crypto = require("crypto");
const HWPX_DIST_PW = [Buffer.from('"Yang WangSunv!!"', "latin1"), Buffer.from('"', "latin1")]; // 둘째는 옛 판의 잘린 값
function hwpxPartKey(pw, e) { return crypto.pbkdf2Sync(crypto.createHash("sha256").update(pw).digest(), e.salt, e.iter, e.size, "sha1"); }
function hwpxPartOpen(data, key, e) {
  const body = data.subarray(0, data.length - (data.length % 16));
  const d = crypto.createDecipheriv(key.length === 16 ? "aes-128-cbc" : "aes-256-cbc", key, e.iv); d.setAutoPadding(false);
  const plain = Buffer.concat([d.update(body), d.final()]);
  let out;
  try { out = zlib.inflateRawSync(plain, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch (err) { out = plain.subarray(0, e.orig || plain.length); }
  return out;
}
function hwpxCheck(plain, e) { return !e.checksum.length || crypto.createHash("sha256").update(plain.subarray(0, 1024)).digest().equals(e.checksum); }
// 배포용 HWPX를 풀어 평문 zip(JSZip)으로 돌려준다. 잠겨 있지 않으면 { zip }, 풀지 못하면 { lock: 사유 }
async function hwpxUnlockZip(zip) {
  const lock = await hwpxLock(zip);
  if (!lock) return { zip };
  if (lock !== LOCK_MSG.hwpxDist) return { lock };
  const m = await zip.file("META-INF/manifest.xml").async("string");
  const ents = [];
  for (const fe of m.matchAll(/<(?:\w+:)?file-entry\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?file-entry>/g)) {
    if (!/encryption-data/.test(fe[2])) continue;
    const ed = (fe[2].match(/<(?:\w+:)?encryption-data\b[^>]*>/) || [""])[0], al = (fe[2].match(/<(?:\w+:)?algorithm\b[^>]*>/) || [""])[0], kd = (fe[2].match(/<(?:\w+:)?key-derivation\b[^>]*>/) || [""])[0];
    const b64 = v => Buffer.from(v || "", "base64");
    ents.push({ path: attr(fe[1], "full-path"), orig: Number(attr(fe[1], "size") || 0), checksum: b64(attr(ed, "checksum")), iv: b64(attr(al, "initialisation-vector")), salt: b64(attr(kd, "salt")), iter: Number(attr(kd, "iteration-count") || 1024), size: Number(attr(kd, "key-size") || 32) });
  }
  const test = ents.filter(e => zip.file(e.path)).sort((a, b) => a.orig - b.orig)[0];
  if (!test) return { lock };
  const tdata = await zip.file(test.path).async("nodebuffer");
  const pw = HWPX_DIST_PW.find(p => { try { return hwpxCheck(hwpxPartOpen(tdata, hwpxPartKey(p, test), test), test); } catch (e) { return false; } });
  if (!pw) return { lock };
  const out = new JSZip();
  const enc = new Map(ents.map(e => [e.path, e]));
  for (const n of Object.keys(zip.files)) {
    const f = zip.files[n]; if (f.dir) continue;
    const raw = await f.async("nodebuffer");
    const e = enc.get(n);
    if (!e) { out.file(n, n === "META-INF/manifest.xml" ? '<?xml version="1.0" encoding="UTF-8"?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>' : raw, { compression: n === "mimetype" ? "STORE" : "DEFLATE" }); continue; }
    const plain = hwpxPartOpen(raw, hwpxPartKey(pw, e), e);
    if (!hwpxCheck(plain, e)) return { lock: "배포용 한글 문서(.hwpx)를 풀다가 일부 파트(" + n + ")가 맞지 않음" + LOCK_NEXT };
    out.file(n, plain);
  }
  return { zip: out, unlocked: true };
}
// 배포용 HWPX 버퍼 → 평문 HWPX 버퍼(쪽 그림 변환·그림 꺼내기용). 잠겨 있지 않으면 그대로, 못 풀면 null
async function hwpxUnlockBuffer(buf) {
  if (!isZip(buf)) return buf;
  const z = await JSZip.loadAsync(buf).catch(() => null);
  if (!z) return buf;
  const r = await hwpxUnlockZip(z);
  if (r.lock) return null;
  return r.unlocked ? await r.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) : buf;
}
// HWP 5.x 배포용 구역(ViewText/SectionN) → 평문 레코드 바이트(압축이면 호출한 쪽이 푼다)
const DIST_TAG = 28;
const DIST_NOTE = "★ 배포용(읽기 전용) 한글 문서 — 파일에 든 열쇠로 본문을 풀어 읽었습니다. 내용은 원본과 같으며, 편집·복사 제한은 작성자가 건 것이니 인용할 때 출처를 밝히세요.";
function hwp5DistSection(raw) {
  if (raw.length < 260) throw new Error("배포용 구역이 너무 짧음");
  const h = raw.readUInt32LE(0);
  if ((h & 0x3ff) !== DIST_TAG || ((h >>> 20) & 0xfff) !== 256) throw new Error("배포용 구역 머리(DISTRIBUTE_DOC_DATA)를 찾지 못함");
  const rec = Buffer.from(raw.subarray(4, 260));
  const seed = rec.readUInt32LE(0);
  let n = seed >>> 0; const mask = [];
  while (mask.length < 256) {
    n = (Math.imul(214013, n) + 2531011) >>> 0; const v = (n >>> 16) & 0xff;
    n = (Math.imul(214013, n) + 2531011) >>> 0; const run = ((n >>> 16) & 0x0f) + 1;
    for (let k = 0; k < run; k++) mask.push(v);
  }
  for (let i = 4; i < 256; i++) rec[i] ^= mask[i];
  const off = 4 + (seed & 0x0f);
  const key = rec.subarray(off, off + 16);
  const body = raw.subarray(260, 260 + Math.floor((raw.length - 260) / 16) * 16);
  const d = crypto.createDecipheriv("aes-128-ecb", key, null); d.setAutoPadding(false);
  return Buffer.concat([d.update(body), d.final()]);
}

// 배포용 HWP 5.x 버퍼 → 일반 HWP 버퍼(쪽 그림 변환용, 2026-12-19). ViewText/SectionN을 풀어 BodyText/SectionN에 넣고
// 파일 머리의 배포용 표시(속성 비트 2)를 끈다. 배포용이 아니면 그대로, 암호 문서·풀지 못하면 null
function hwp5DistUnlockBuffer(buf) {
  buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (!isOle(buf)) return buf;
  let c; try { c = CFB.read(buf, { type: "buffer" }); } catch (e) { return null; }
  const fh = CFB.find(c, "FileHeader"); if (!fh) return buf;
  const head = Buffer.from(fh.content);
  const props = head.readUInt32LE(36);
  if (props & 2) return null; // 사용자 암호 문서는 풀지 않는다
  if (!(props & 4)) return buf;
  const secs = c.FullPaths.map((p, i) => ({ p, e: c.FileIndex[i] })).filter(x => /ViewText\/Section\d+$/i.test(x.p));
  if (!secs.length) return null;
  try {
    // 배포용 파일에도 BodyText/SectionN 자리(안내용 짧은 본문)가 있다 — 그 내용을 푼 본문으로 바꾼다.
    // cfb_add·cfb_del은 디렉터리를 다시 엮다 경로가 어긋나(FileHeader가 다른 저장소 밑으로 감) 쓰지 않는다. ViewText는 그대로 두며, 배포용 표시를 끄면 읽지 않는다.
    for (const x of secs) {
      const n = x.p.match(/Section(\d+)$/i)[1];
      const plain = hwp5DistSection(Buffer.from(x.e.content));
      const bi = c.FullPaths.findIndex(p => new RegExp(`(^|/)BodyText/Section${n}$`, "i").test(p));
      if (bi < 0) return null;
      c.FileIndex[bi].content = plain; c.FileIndex[bi].size = plain.length;
    }
    head.writeUInt32LE(props & ~4, 36);
    fh.content = head; fh.size = head.length;
    return Buffer.from(CFB.write(c, { type: "buffer" }));
  } catch (e) { return null; }
}

const TAG = { PARA_HEADER: 66, PARA_TEXT: 67, CTRL_HEADER: 71, LIST_HEADER: 72, TABLE: 77, SHAPE_PICTURE: 85, BIN_DATA: 18, EQEDIT: 88 };
const docimg = require("./docimg");
function parseChart(x) { return require("./docs")._chart.parseChart(x); } // docs.js가 이 파일을 먼저 불러 순환 — 쓸 때 불러온다

function isOle(buf) { return buf.length > 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0; }
function isZip(buf) { return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; }

function cleanCell(s) { return String(s || "").trim().replace(/\s*\n\s*/g, " / ").replace(/\|/g, "\\|").replace(/[ \t]+/g, " ").trim(); }

// grid: [{row, col, rowSpan, colSpan, text}], 병합된 칸은 왼쪽 위 칸에만 글을 두고 나머지는 비운다
function gridToMarkdown(cells, nRows, nCols) {
  if (!cells.length) return "";
  const R = Math.max(nRows || 0, ...cells.map(c => c.row + Math.max(1, c.rowSpan || 1)));
  let C = Math.max(nCols || 0, ...cells.map(c => c.col + Math.max(1, c.colSpan || 1)));
  if (R > 2000 || C > 100) return cells.map(c => cleanCell(c.text)).filter(Boolean).join("\n");
  const g = Array.from({ length: R }, () => Array(C).fill(""));
  for (const c of cells) if (c.row < R && c.col < C) g[c.row][c.col] = cleanCell(c.text);
  // 병합 때문에 생긴 빈 열은 뺀다(모든 행이 빈 열)
  const keep = []; for (let j = 0; j < C; j++) if (g.some(r => r[j])) keep.push(j);
  if (keep.length && keep.length < C) { for (let i = 0; i < R; i++) g[i] = keep.map(j => g[i][j]); C = keep.length; }
  if (C === 1) return g.map(r => r[0]).filter(Boolean).join("\n"); // 1열 표는 글상자처럼 쓰인 경우가 많다
  const lines = g.map(r => "| " + r.join(" | ") + " |");
  lines.splice(1, 0, "|" + Array(C).fill(" --- ").join("|") + "|");
  return lines.join("\n");
}

// ---------------- HWP 5.x ----------------
function readRecords(buf) {
  const recs = []; let p = 0;
  while (p + 4 <= buf.length) {
    const h = buf.readUInt32LE(p); p += 4;
    const tag = h & 0x3ff, level = (h >>> 10) & 0x3ff; let size = (h >>> 20) & 0xfff;
    if (size === 0xfff) { if (p + 4 > buf.length) break; size = buf.readUInt32LE(p); p += 4; }
    if (p + size > buf.length) break;
    recs.push({ tag, level, data: buf.subarray(p, p + size) });
    p += size;
  }
  return recs;
}

// PARA_TEXT → 글. 제어문자: 확장·인라인 제어는 8 WCHAR, 문자 제어는 1 WCHAR
const EXT_INLINE = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
const EQED = 0x65716564, EQ_MARK = "\u0002"; // 'eqed'
function paraText(data) {
  let out = ""; let i = 0; const n = Math.floor(data.length / 2);
  while (i < n) {
    const ch = data.readUInt16LE(i * 2);
    if (ch < 32) {
      if (EXT_INLINE.has(ch)) {
        if (ch === 9) out += "\t";
        // 수식 개체의 자리 — 글 속 제자리에 넣기 위해 표시만 남긴다(2026-12-26, 전에는 문단 끝에 몰아 붙어 'F : 선물이론가격'이 ': 선물이론가격 F'로 나왔다)
        else if (ch === 11 && i + 2 < n && data.readUInt32LE((i + 1) * 2) === EQED) out += EQ_MARK;
        i += 8; continue;
      }
      if (ch === 10) out += "\n";
      else if (ch === 24) out += "-";
      else if (ch === 30 || ch === 31) out += " ";
      i += 1; continue;
    }
    out += String.fromCharCode(ch); i += 1;
  }
  return out;
}

function ctrlId(data) {
  if (data.length < 4) return "";
  const v = data.readUInt32LE(0);
  return String.fromCharCode((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
}

// 레코드 배열을 문단 단위로 걷는다. 표는 그 표가 들어 있는 문단 글 뒤에 둔다.
function walkParas(recs, start, end, baseLevel, ctx) {
  const out = [];
  let i = start;
  while (i < end) {
    const r = recs[i];
    if (r.tag === TAG.PARA_HEADER && r.level === baseLevel) {
      // 이 문단의 범위: 다음 같은 수준 PARA_HEADER(또는 더 얕은 레코드) 전까지
      let j = i + 1;
      while (j < end && !(recs[j].level <= baseLevel)) j++;
      let text = "", pics = ""; const tables = [], eqs = [];
      for (let k = i + 1; k < j; k++) {
        const c = recs[k];
        if (c.tag === TAG.PARA_TEXT && c.level === baseLevel + 1) text += paraText(c.data);
        else if (c.tag === TAG.CTRL_HEADER && c.level === baseLevel + 1 && ctrlId(c.data) === "tbl ") {
          let m = k + 1; while (m < j && recs[m].level > c.level) m++;
          tables.push(readTable(recs, k + 1, m, c.level + 1, ctx));
          k = m - 1;
        } else if (ctx && c.tag === TAG.CTRL_HEADER && c.level === baseLevel + 1 && ctrlId(c.data) === "gso ") {
          // 그리기 개체 안의 그림(SHAPE_COMPONENT_PICTURE — 71바이트 위치에 BinData 번호, pyhwp 시료로 확인) → [이미지 N] (2026-12-13)
          let m = k + 1; while (m < j && recs[m].level > c.level) m++;
          for (let q = k + 1; q < m; q++) if (recs[q].tag === TAG.SHAPE_PICTURE && recs[q].data.length >= 73) pics += ctx.img(recs[q].data.readUInt16LE(71));
          // 글상자·도형 안 글과 캡션(2026-12-13 — 전에는 말없이 빠짐, pyhwp 시료 textbox·shaperect로 확인): 개체 안 LIST_HEADER마다 그 아래 문단을 읽는다.
          // 개체 바로 아래(레벨 +1) 목록은 캡션, 더 깊은 목록은 도형 안 글
          for (let q = k + 1; q < m; q++) {
            const L = recs[q]; if (L.tag !== TAG.LIST_HEADER) continue;
            let e = q + 1; while (e < m && !(recs[e].level < L.level) && !(recs[e].tag === TAG.LIST_HEADER && recs[e].level <= L.level)) e++;
            const t = walkParas(recs, q + 1, e, L.level, ctx).join(" / ").trim();
            if (t) pics += ` [${L.level === c.level + 1 ? "캡션" : "도형 글"}: ${t}] `;
          }
        } else if (c.tag === TAG.CTRL_HEADER && c.level === baseLevel + 1 && ctrlId(c.data) === "eqed") {
          // 수식(EQEDIT: 속성 4바이트 · 스크립트 길이 2바이트 · 스크립트 UTF-16) → [수식: 스크립트] — 시료가 없어 글이 정상일 때만 쓴다
          let m = k + 1; while (m < j && recs[m].level > c.level) m++;
          let eq = "";
          for (let q = k + 1; q < m; q++) if (recs[q].tag === TAG.EQEDIT && recs[q].data.length >= 6) {
            const n = recs[q].data.readUInt16LE(4);
            if (n > 0 && 6 + n * 2 <= recs[q].data.length) eq = recs[q].data.subarray(6, 6 + n * 2).toString("utf16le");
          }
          const et = eq && !/[\u0000-\u0008\uFFFD]/.test(eq) ? ` [수식: ${eqLine(eq)}] ` : " [수식] ";
          eqs.push(et);
          if (ctx.eq) ctx.eq();
        }
      }
      // 자리 표시 수와 수식 수가 같을 때만 제자리에, 다르면 예전처럼 문단 끝에
      if (eqs.length && text.split(EQ_MARK).length - 1 === eqs.length) { let q = 0; text = text.replace(/ *\u0002 */g, () => eqs[q++]).replace(/^ +/, ""); }
      else { text = text.replaceAll(EQ_MARK, ""); pics += eqs.join(""); }
      const t = (text.replace(/\r/g, "").trim() + (pics ? " " + pics.replace(/\s+/g, " ").trim() : "")).trim();
      if (t) out.push(t);
      for (const tb of tables) if (tb) out.push(tb);
      i = j;
    } else i++;
  }
  return out;
}

function readTable(recs, start, end, lvl, ctx) {
  let nRows = 0, nCols = 0, seenTable = false; const cells = [], caps = [];
  for (let k = start; k < end; k++) {
    const r = recs[k];
    if (r.tag === TAG.TABLE && r.level === lvl && r.data.length >= 8) { nRows = r.data.readUInt16LE(4); nCols = r.data.readUInt16LE(6); seenTable = true; }
    // 표 캡션: TABLE 레코드 앞의 목록(2026-12-13 — 전에는 칸으로 잘못 섞임, pyhwp 시료 table-caption으로 확인)
    if (r.tag === TAG.LIST_HEADER && r.level === lvl && !seenTable) {
      let m = k + 1; while (m < end && !(recs[m].tag === TAG.LIST_HEADER && recs[m].level === lvl) && !(recs[m].tag === TAG.TABLE && recs[m].level === lvl) && recs[m].level >= lvl) m++;
      const t = walkParas(recs, k + 1, m, lvl, ctx).join(" / ").trim(); if (t) caps.push(t);
      k = m - 1; continue;
    }
    if (r.tag === TAG.LIST_HEADER && r.level === lvl) {
      // LIST_HEADER: 문단 수(2) · 여분(2) · 속성(4) · [셀] 열 주소(2) · 행 주소(2) · 열 병합(2) · 행 병합(2) · …
      // (실측 2026-10-23 법제처 별표 HWP 3건: 셀 주소는 8바이트 위치. pyhwp의 ListHeader 정의와 같다)
      const d = r.data;
      let addr = d.length >= 16 ? { col: d.readUInt16LE(8), row: d.readUInt16LE(10), colSpan: d.readUInt16LE(12), rowSpan: d.readUInt16LE(14) } : null;
      if (!addr || addr.colSpan < 1 || addr.rowSpan < 1 || addr.colSpan > 200 || addr.rowSpan > 2000) addr = { col: 0, row: cells.length, colSpan: 1, rowSpan: 1 };
      let m = k + 1; while (m < end && !(recs[m].tag === TAG.LIST_HEADER && recs[m].level === lvl) && recs[m].level >= lvl) m++;
      const text = walkParas(recs, k + 1, m, lvl, ctx).join("\n");
      cells.push({ ...addr, text });
      k = m - 1;
    }
  }
  const md = gridToMarkdown(cells, nRows, nCols);
  return caps.length ? `[캡션: ${caps.join(" / ")}]\n${md}` : md;
}

function parseHwp5(buf) {
  const cfb = CFB.read(buf, { type: "buffer" });
  const header = CFB.find(cfb, "FileHeader");
  if (!header) throw new Error("HWP 파일 머리를 찾지 못함");
  const hb = Buffer.from(header.content);
  if (!hb.subarray(0, 17).toString("latin1").startsWith("HWP Document File")) throw new Error("HWP 형식이 아님");
  const props = hb.readUInt32LE(36);
  if (props & 2) throw new Error(LOCK_MSG.hwpPw);
  const dist = !!(props & 4);
  const compressed = !!(props & 1);
  // DocInfo의 BIN_DATA 목록(1부터) → BinData 스트림 이름·압축 여부
  const bins = [];
  const di = CFB.find(cfb, "DocInfo");
  if (di) {
    let dd = Buffer.from(di.content);
    try { if (compressed) dd = zlib.inflateRawSync(dd); } catch (e) { dd = null; }
    if (dd) for (const r of readRecords(dd)) {
      if (r.tag !== TAG.BIN_DATA || r.data.length < 2) continue;
      const fl = r.data.readUInt16LE(0), type = fl & 0xf, zmode = (fl >> 4) & 3;
      if (type === 1 && r.data.length >= 6) {
        const id = r.data.readUInt16LE(2), n = r.data.readUInt16LE(4);
        const ext = r.data.subarray(6, 6 + n * 2).toString("utf16le");
        bins.push({ path: `BinData/BIN${id.toString(16).toUpperCase().padStart(4, "0")}.${ext}`, z: zmode === 1 || (zmode === 0 && compressed) });
      } else bins.push(null); // 연결(LINK)·저장소(STORAGE) 그림은 문서 안에 없다
    }
  }
  const ctr = docimg.counter(), byPath = new Map();
  const ctx = { img: id => { const b = bins[id - 1]; if (!b) return " [이미지] "; if (!byPath.has(b.path)) byPath.set(b.path, b); return ctr.mark(b.path); } };
  const sections = cfb.FullPaths
    .map((p, i) => ({ p, e: cfb.FileIndex[i] }))
    .filter(x => (dist ? /ViewText\/Section\d+$/i : /BodyText\/Section\d+$/i).test(x.p))
    .sort((a, b) => Number(a.p.match(/(\d+)$/)[1]) - Number(b.p.match(/(\d+)$/)[1]));
  if (!sections.length) throw new Error("본문 구역을 찾지 못함");
  const parts = [];
  for (const s of sections) {
    let data = Buffer.from(s.e.content);
    if (dist) { try { data = hwp5DistSection(data); } catch (e) { throw new Error(`${LOCK_MSG.hwpDist} (${e.message})`); } }
    if (compressed) data = zlib.inflateRawSync(data);
    const recs = readRecords(data);
    parts.push(walkParas(recs, 0, recs.length, 0, ctx).join("\n\n"));
  }
  return { text: parts.join("\n\n").replace(/\n{3,}/g, "\n\n").trim(), images: ctr.order.map(p => byPath.get(p)), dist };
}

// ---------------- HWPX ----------------
function xmlUnescape(s) { return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"); }
function attr(tag, name) { const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`)); return m ? m[1] : null; }

// HWPX 화면 밖 정보(2026-12-16 — 문서 읽기 시험에서 업무 에이전트가 한글의 문서 정보·덧말·링크 주소·메모 작성자·변경 추적 작성자를
// '확인 불가'로 답함. 원인은 이 함수가 hp:t 글만 모아 덧말 바탕 글까지 빠지고, 필드·변경 추적·글자 모양을 보지 않은 것).
// 구조는 python-hwpx 7.x가 쓰는 OWPML 요소로 확인: hp:dutmal(mainText·subText), hp:fieldBegin type=HYPERLINK·MEMO(+parameters·subList)
// ~ hp:fieldEnd beginIDRef, hp:deleteBegin·insertBegin(TcId → header.xml hh:trackChange·hh:trackChangeAuthor),
// hp:footNote·endNote·header·footer·hiddenComment(subList), header.xml hh:charPr(textColor·hh:strikeout).
const PAGE_TYPE = { BOTH: "양쪽", EVEN: "짝수 쪽", ODD: "홀수 쪽" };
function hwpxFields(xml) {
  const f = new Map();
  for (const m of xml.matchAll(/<hp:fieldBegin\b([^>]*?)(?:\/>|>([\s\S]*?)<\/hp:fieldBegin>)/g)) {
    const a = m[1], body = m[2] || "", id = attr(a, "id");
    if (!id) continue;
    const prm = {};
    for (const q of body.matchAll(/<hp:(?:stringParam|integerParam)\b[^>]*\bname="([^"]*)"[^>]*>([\s\S]*?)<\/hp:(?:stringParam|integerParam)>/g)) prm[q[1]] = xmlUnescape(q[2]);
    let url = prm.Path || "";
    if (!url && prm.Command) url = prm.Command.split(";")[0].replace(/\\:/g, ":").replace(/\\(.)/g, "$1");
    if (!url && attr(a, "name")) url = xmlUnescape(attr(a, "name"));
    let author = prm.Author || "";
    if (!author && /^MEMO\//.test(prm.Command || "")) author = (prm.Command.split("/")[5] || "").replace(/\\.*$/, "");
    f.set(id, { type: attr(a, "type") || "", url, author, date: prm.CreateDateTime || "", name: xmlUnescape(attr(a, "name") || "") });
  }
  return f;
}
function hwpxHeaderInfo(hx) {
  const cp = new Map(), tc = new Map(), au = new Map(), bf = new Set();
  if (!hx) return { cp, tc, bf };
  for (const m of hx.matchAll(/<hh:charPr\b([^>]*)>([\s\S]*?)<\/hh:charPr>/g)) {
    const col = (attr(m[1], "textColor") || "").toUpperCase(), shade = (attr(m[1], "shadeColor") || "none").toUpperCase();
    // 한컴 저장본은 취소선이 없는 글자 모양에도 shape="3D"를 쓴다(공공 HWPX 4건·hwpxlib 시료 mot.hwpx 66곳 전부 — 취소선 모양에 3D 선은 없음).
    // 그래서 NONE·3D·빈 값은 취소선 없음으로 본다(2026-12-19, 본문 전체가 ~~ ~~로 나오던 문제).
    const so = (m[2].match(/<hh:strikeout\b[^>]*>/) || [""])[0], shape = (attr(so, "shape") || "NONE").toUpperCase();
    cp.set(attr(m[1], "id"), { strike: shape !== "NONE" && shape !== "3D", white: col === "#FFFFFF" && (shade === "NONE" || shade === "#FFFFFF") });
  }
  // 칸 배경(hh:borderFill의 면 색) — 짙은 배경 칸의 흰 글씨는 숨은 글이 아니라 보이는 글(표 머리 칸 등)
  for (const m of hx.matchAll(/<hh:borderFill\b([^>]*)>([\s\S]*?)<\/hh:borderFill>/g)) {
    const wb = (m[2].match(/<hc:winBrush\b[^>]*>/) || [""])[0], face = (attr(wb, "faceColor") || "none").toUpperCase();
    if (face !== "NONE" && face !== "#FFFFFF" && face !== "#FFFFFFFF") bf.add(attr(m[1], "id"));
  }
  for (const m of hx.matchAll(/<hh:trackChangeAuthor\b([^>]*)\/?>/g)) au.set(attr(m[1], "id"), xmlUnescape(attr(m[1], "name") || ""));
  for (const m of hx.matchAll(/<hh:trackChange\b([^>]*)\/?>/g)) tc.set(attr(m[1], "id"), { type: attr(m[1], "type") || "", date: attr(m[1], "date") || "", authorID: attr(m[1], "authorID") });
  // 한글 저장본은 authorID가 작성자 id보다 1 큰 경우가 있다(hwpxlib 시료 ChangeTrack: authorID 1 ↔ 작성자 id 0) — 같은 id, 하나 작은 id, 작성자가 한 명이면 그 사람 순
  for (const v of tc.values()) v.author = au.get(v.authorID) || au.get(String(Number(v.authorID) - 1)) || (au.size === 1 ? [...au.values()][0] : "");
  return { cp, tc, bf };
}
function newHwpxCtx(info) {
  return { cp: info ? info.cp : new Map(), tc: info ? info.tc : new Map(), bf: info ? info.bf : new Set(), fn: [], en: [], memo: [], hdr: [], hidden: 0, strike: 0, white: 0, track: 0, ruby: 0, links: 0 };
}

function parseHwpxSection(xml, pic, ctx) {
  ctx = ctx || newHwpxCtx(null);
  const fields = hwpxFields(xml);
  const tok = /<(\/?)([\w:]+)([^>]*?)(\/?)>|([^<]+)/g;
  const stack = [{ kind: "root", text: "" }];
  const top = () => stack[stack.length - 1];
  const buf = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "cell" || stack[i].kind === "root" || stack[i].kind === "cap") return stack[i]; return stack[0]; };
  const runs = [], open = new Map();
  let inT = 0, inScript = 0, scriptBuf = "", ruby = null, onColor = 0, m;
  const clean = s => String(s || "").replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
  const day = s => String(s || "").slice(0, 10);
  while ((m = tok.exec(xml))) {
    if (m[5] !== undefined) {
      if (ruby && ruby.part) { ruby[ruby.part] += xmlUnescape(m[5]); continue; }
      if (inScript) scriptBuf += m[5];
      else if (inT) {
        let t = xmlUnescape(m[5]);
        const st = ctx.cp.get(runs[runs.length - 1]);
        if (st && t.trim()) { if (st.white && !onColor) { t = `[흰 글씨: ${t}]`; ctx.white++; } else if (st.strike) { t = `~~${t}~~`; ctx.strike++; } }
        buf().text += t;
      }
      continue;
    }
    const close = m[1] === "/", name = m[2].replace(/^\w+:/, ""), attrs = m[3], selfClose = m[4] === "/";
    if (name === "run") { if (!close && !selfClose) runs.push(attr(attrs, "charPrIDRef")); else if (close) runs.pop(); continue; }
    if (name === "t") { if (!selfClose) inT += close ? -1 : 1; continue; }
    // 덧말 — 바탕 글(mainText)과 덧말(subText)이 hp:t 밖에 있다
    if (name === "dutmal") {
      if (!close && !selfClose) ruby = { main: "", sub: "", part: null, pos: attr(attrs, "posType") };
      else if (close && ruby) { buf().text += `${ruby.main.trim()}[덧말${ruby.pos === "BOTTOM" ? "(아래)" : ""}: ${ruby.sub.trim()}]`; ctx.ruby++; ruby = null; }
      continue;
    }
    if (ruby && (name === "mainText" || name === "subText")) { ruby.part = close ? null : (name === "mainText" ? "main" : "sub"); continue; }
    // 변경 추적 — hp:t 안의 표시(TcId → 머리 정보의 작성자·날짜)
    if (/^(delete|insert)(Begin|End)$/.test(name)) {
      const del = name.startsWith("delete");
      if (/Begin$/.test(name)) { const c = ctx.tc.get(attr(attrs, "TcId") || attr(attrs, "Id")) || {}; const who = [c.author, day(c.date)].filter(Boolean).join(", "); buf().text += `[${del ? "삭제됨" : "추가됨"}${who ? `(${who})` : ""}: `; ctx.track++; }
      else buf().text += "]";
      continue;
    }
    // 각주·미주·머리말·꼬리말·숨은 설명 — 따로 모아 본문 사이에 섞이지 않게
    if (/^(footNote|endNote|header|footer|hiddenComment)$/.test(name) && !selfClose) {
      if (!close) { stack.push({ kind: "cap", text: "", what: name, pageType: attr(attrs, "applyPageType") }); continue; }
      const c = stack.pop(); const t = clean(c.text);
      if (name === "footNote") { ctx.fn.push(t); buf().text += `[각주 ${ctx.fn.length}]`; }
      else if (name === "endNote") { ctx.en.push(t); buf().text += `[미주 ${ctx.en.length}]`; }
      else if (name === "hiddenComment") { buf().text += ` [숨은 설명: ${t.replace(/\n/g, " / ")}] `; ctx.hidden++; }
      else if (t) ctx.hdr.push(`${name === "header" ? "머리말" : "꼬리말"}(${PAGE_TYPE[c.pageType] || c.pageType || "양쪽"}): ${t.replace(/\n/g, " / ")}`);
      continue;
    }
    // 필드 — 하이퍼링크는 [글](주소), 메모는 [메모 N](내용은 글 끝)
    if (name === "fieldBegin" && !close) {
      const f = fields.get(attr(attrs, "id")) || { type: attr(attrs, "type") };
      if (f.type === "MEMO") {
        if (!selfClose) stack.push({ kind: "cap", text: "", what: "memo", id: attr(attrs, "id"), f });
        else { ctx.memo.push({ who: f.author, date: f.date, text: "" }); const b = buf(); b.text += `[메모 ${ctx.memo.length}]`; open.set(attr(attrs, "id"), { b, i: b.text.length, memo: ctx.memo.length }); }
      } else if (f.type === "HYPERLINK" && f.url) { const b = buf(); open.set(attr(attrs, "id"), { b, i: b.text.length, url: f.url }); }
      continue;
    }
    if (name === "fieldBegin" && close) {
      if (top().kind === "cap" && top().what === "memo") {
        const c = stack.pop(); ctx.memo.push({ who: c.f.author, date: c.f.date, text: clean(c.text).replace(/\n/g, " / ") });
        const b = buf(); b.text += `[메모 ${ctx.memo.length}]`; open.set(c.id, { b, i: b.text.length, memo: ctx.memo.length });
      }
      continue;
    }
    if (name === "fieldEnd") {
      const o = open.get(attr(attrs, "beginIDRef")); if (!o) continue; open.delete(attr(attrs, "beginIDRef"));
      const seg = o.b.text.slice(o.i);
      if (o.url) { o.b.text = o.b.text.slice(0, o.i) + (seg.trim() ? `[${seg}](${o.url})` : `(링크: ${o.url})`); ctx.links++; }
      else if (o.memo) ctx.memo[o.memo - 1].anchor = seg.replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
      continue;
    }
    // 그림(hp:pic 안 hc:img binaryItemIDRef) → [이미지 N] (2026-12-13)
    if (pic && name === "img" && !close) { const id = attr(attrs, "binaryItemIDRef"); if (id) buf().text += pic.img(id); continue; }
    // 차트(hp:chart chartIDRef → 꾸러미 안 OOXML 차트 파일) → [차트 N] + 저장된 값 (2026-12-13 — 실물 HWPX 차트로는 아직 확인 못 함)
    if (pic && pic.chart && name === "chart" && !close) { buf().text += pic.chart(attr(attrs, "chartIDRef")); continue; }
    // 수식(hp:equation 안 hp:script) → [수식: 스크립트] (2026-12-13, python-hwpx 시료로 확인)
    if (name === "script") { if (!close && !selfClose) { inScript = 1; scriptBuf = ""; } else if (close && inScript) { inScript = 0; buf().text += ` [수식: ${eqLine(xmlUnescape(scriptBuf))}] `; } continue; }
    if (name === "tab" && !close) { buf().text += "\t"; continue; }
    if (name === "lineBreak" && !close) { buf().text += "\n"; continue; }
    if (name === "tbl") {
      if (!close) stack.push({ kind: "tbl", cells: [], rows: Number(attr(attrs, "rowCnt")) || 0, cols: Number(attr(attrs, "colCnt")) || 0 });
      else { const t = stack.pop(); if (t.kind === "tbl") { const md = gridToMarkdown(t.cells, t.rows, t.cols); const b = buf(); b.text += (b.text && !b.text.endsWith("\n") ? "\n" : "") + md + "\n"; } }
      continue;
    }
    // 글상자(도형 안 글)는 도형 채움 색을 따로 보지 않으므로 흰 글씨를 숨은 글로 보지 않는다
    if (name === "drawText" && !selfClose) { onColor += close ? -1 : 1; continue; }
    if (name === "tc") {
      if (!close) { const dark = ctx.bf.has(attr(attrs, "borderFillIDRef")); if (dark) onColor++; stack.push({ kind: "cell", text: "", row: 0, col: 0, rowSpan: 1, colSpan: 1, dark }); }
      else { const c = stack.pop(); if (c.dark) onColor--; for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "tbl") { stack[i].cells.push(c); break; } }
      continue;
    }
    if (name === "cellAddr" && top().kind === "cell") { top().col = Number(attr(attrs, "colAddr")) || 0; top().row = Number(attr(attrs, "rowAddr")) || 0; continue; }
    if (name === "cellSpan" && top().kind === "cell") { top().colSpan = Number(attr(attrs, "colSpan")) || 1; top().rowSpan = Number(attr(attrs, "rowSpan")) || 1; continue; }
    if (name === "p" && close) { const b = buf(); if (!b.text.endsWith("\n")) b.text += "\n"; }
  }
  return stack[0].text.replace(/~~~~/g, "").replace(/\]\[흰 글씨: /g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// content.hpf의 문서 정보(opf:title·opf:meta) — 한글 '파일 > 문서 정보'의 지은이·키워드 등
const META_LABEL = { title: "제목", creator: "지은이", subject: "주제", description: "설명", keyword: "키워드", lastsaveby: "마지막 저장한 사람", CreatedDate: "만든 날짜", ModifiedDate: "고친 날짜", date: "날짜" };
function hwpxMeta(hpf) {
  const out = [];
  const md = (hpf.match(/<opf:metadata\b[^>]*>([\s\S]*?)<\/opf:metadata>/) || [])[1];
  if (!md) return out;
  const t = md.match(/<opf:title\b[^>]*>([\s\S]*?)<\/opf:title>/);
  if (t && xmlUnescape(t[1]).trim()) out.push(`- 제목: ${xmlUnescape(t[1]).trim()}`);
  for (const m of md.matchAll(/<opf:meta\b([^>]*?)(?:\/>|>([\s\S]*?)<\/opf:meta>)/g)) {
    const k = attr(m[1], "name"), v = xmlUnescape(m[2] || "").trim();
    if (k && v && META_LABEL[k]) out.push(`- ${META_LABEL[k]}: ${v}`);
  }
  return out;
}

async function parseHwpx(buf) {
  const ul = await hwpxUnlockZip(await JSZip.loadAsync(buf));
  if (ul.lock) throw new Error(ul.lock);
  const zip = ul.zip;
  const mt = zip.file("mimetype");
  const mime = mt ? (await mt.async("string")).trim() : "";
  const names = Object.keys(zip.files).filter(n => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)[1]) - Number(b.match(/(\d+)\.xml$/i)[1]));
  if (!names.length) throw new Error(mime ? `한글 문서 본문을 찾지 못함(${mime})` : "HWPX 형식이 아님");
  // 꾸러미 목록(content.hpf)의 그림 id → BinData 경로
  const items = {};
  const hpfName = Object.keys(zip.files).find(n => /^Contents\/content\.hpf$/i.test(n));
  if (hpfName) for (const m of (await zip.file(hpfName).async("string")).matchAll(/<(?:\w+:)?item\b([^>]*?)\/?>/g)) { const id = attr(m[1], "id"), href = attr(m[1], "href"); if (id && href) items[id] = href.replace(/^\//, ""); }
  const ctr = docimg.counter();
  // 차트 파일(Chart/*.xml 등 chartSpace) 미리 읽기 — 경로·끝 이름 둘 다로 찾는다
  const chartXml = {};
  for (const n of Object.keys(zip.files)) if (/\.xml$/i.test(n) && /chart/i.test(n) && !/^Contents\/section/i.test(n)) { const x = await zip.file(n).async("string"); if (/chartSpace/.test(x)) { chartXml[n] = x; chartXml[n.replace(/^.*\//, "")] = x; } }
  const pic = { chart: ref => { const x = ref && (chartXml[ref] || chartXml[ref.replace(/^\//, "")] || chartXml[ref.replace(/^.*\//, "")] || chartXml[`${ref}.xml`]); return ctr.chart(x ? parseChart(x) : null); }, img: id => ctr.mark(items[id] || (zip.file(`BinData/${id}`) ? `BinData/${id}` : Object.keys(zip.files).find(n => n.startsWith(`BinData/${id}.`)) || null)) };
  const hdrName = Object.keys(zip.files).find(n => /^Contents\/header\.xml$/i.test(n));
  const ctx = newHwpxCtx(hwpxHeaderInfo(hdrName ? await zip.file(hdrName).async("string") : ""));
  const meta = hpfName ? hwpxMeta(await zip.file(hpfName).async("string")) : [];
  const parts = [];
  for (const n of names) {
    const sx = await zip.file(n).async("string");
    let t = parseHwpxSection(sx, pic, ctx);
    const lk = hwpxLinks(sx);
    if (lk.length) t += `\n[도형 연결 — 연결선으로 이어진 도형(→는 화살표 방향)]\n${lk.map(l => `- ${l}`).join("\n")}`;
    parts.push(t);
  }
  let text = parts.join("\n\n").trim();
  const head = [];
  if (meta.length) head.push(`[문서 정보 — 파일 정보(본문 아님)]\n${meta.join("\n")}`);
  if (ctx.hdr.length) head.push(`[머리말·꼬리말 — 쪽마다 되풀이되는 글]\n${[...new Set(ctx.hdr)].join("\n")}`);
  if (head.length) text = head.join("\n\n") + "\n\n" + text;
  const tail = [];
  if (ctx.fn.length) tail.push("[각주]\n" + ctx.fn.map((t, i) => `${i + 1}. ${t || "(내용 없음)"}`).join("\n"));
  if (ctx.en.length) tail.push("[미주]\n" + ctx.en.map((t, i) => `${i + 1}. ${t || "(내용 없음)"}`).join("\n"));
  if (ctx.memo.length) tail.push("[메모 — 문서에 달린 의견(본문 아님)]\n" + ctx.memo.map((c, i) => {
    const who = [c.who, String(c.date || "").slice(0, 10)].filter(Boolean).join(", ");
    return `${i + 1}. ${who ? `${who} — ` : ""}${c.anchor ? `대상 글 '${c.anchor}': ` : ""}${c.text || "(내용 없음)"}`;
  }).join("\n"));
  if (tail.length) text += "\n\n" + tail.join("\n\n");
  const notes = [];
  if (meta.length || ctx.hdr.length) notes.push("글 맨 앞 [문서 정보]는 한글 '문서 정보'(지은이·키워드 등 — 본문 아님), [머리말·꼬리말]은 쪽마다 되풀이되는 글입니다.");
  if (ctx.track) notes.push(`★ 변경 추적 ${ctx.track}건이 남아 있습니다 — [추가됨: …]은 넣은 글, [삭제됨: …]은 지운 글(괄호 안은 고친 사람·날짜). 최종본 기준 값은 [추가됨]을 넣고 [삭제됨]을 뺀 글입니다.`);
  if (ctx.strike) notes.push(`취소선 글 ${ctx.strike}곳은 ~~ ~~로 표시했습니다(지운 값으로 보고, 옆의 새 값을 쓰는 것이 보통입니다).`);
  if (ctx.white) notes.push(`★ 흰 글씨 ${ctx.white}곳은 [흰 글씨: …]로 표시했습니다 — 흰 바탕이면 화면·인쇄에 보이지 않는 글입니다(본문 값 아님).`);
  if (ctx.ruby) notes.push(`덧말 ${ctx.ruby}곳은 '바탕 글[덧말: 덧말 글]'로 표시했습니다 — 덧말은 바탕 글 위(아래)에 작게 붙는 글입니다.`);
  if (ctx.hidden) notes.push(`숨은 설명 ${ctx.hidden}곳은 [숨은 설명: …]으로 표시했습니다 — 화면·인쇄에 나오지 않는 글입니다.`);
  if (ctx.fn.length || ctx.en.length) notes.push("각주·미주는 본문에 [각주 N]·[미주 N]으로 자리를 표시하고 내용은 글 끝 [각주]·[미주]에 있습니다.");
  if (ctx.memo.length) notes.push(`메모 ${ctx.memo.length}개 — 본문에 [메모 N], 내용·작성자는 글 끝 [메모]에 있습니다.`);
  if (ctx.links) notes.push("하이퍼링크는 [보이는 글](주소)로 표시했습니다.");
  if (ul.unlocked) notes.unshift(DIST_NOTE);
  return { text, images: ctr.order, charts: ctr.charts, noValue: ctr.noValue, notes };
}

// HWPX 연결선(hp:connectLine — startPt·endPt의 subjectIDRef가 이은 도형의 instid) → '도형 A → 도형 B' (2026-12-13, python-hwpx 시료로 구조 확인)
function hwpxLinks(xml) {
  if (!/<hp:connectLine\b/.test(xml)) return [];
  const name = new Map(), KO = { rect: "사각형", ellipse: "타원", polygon: "다각형", arc: "호", curve: "곡선", pic: "그림", container: "묶음 도형" }, seq = {};
  for (const m of xml.matchAll(/<hp:(rect|ellipse|polygon|arc|curve|pic|container)\b([^>]*)>([\s\S]*?)<\/hp:\1>/g)) {
    const iid = attr(m[2], "instid"), id = attr(m[2], "id");
    const t = [...m[3].matchAll(/<hp:t>([\s\S]*?)<\/hp:t>/g)].map(x => xmlUnescape(x[1])).join("").replace(/\s+/g, " ").trim();
    seq[m[1]] = (seq[m[1]] || 0) + 1;
    const label = t || `${KO[m[1]]} ${seq[m[1]]}(글 없음)`;
    if (iid) name.set(iid, label); if (id) name.set(id, label);
  }
  const out = [];
  for (const m of xml.matchAll(/<hp:connectLine\b([^>]*)>([\s\S]*?)<\/hp:connectLine>/g)) {
    const st = attr((m[2].match(/<hp:startPt\b[^>]*>/) || [""])[0], "subjectIDRef"), en = attr((m[2].match(/<hp:endPt\b[^>]*>/) || [""])[0], "subjectIDRef");
    if (!st || !en || st === "0" || en === "0") continue;
    const ls = (m[2].match(/<hp:lineShape\b[^>]*>/) || [""])[0];
    const head = (attr(ls, "headStyle") || "NORMAL") !== "NORMAL", tail = (attr(ls, "tailStyle") || "NORMAL") !== "NORMAL";
    const sym = head && tail ? "↔" : tail ? "→" : head ? "←" : "—";
    out.push(`${name.get(st) || `도형 ${st}`} ${sym} ${name.get(en) || `도형 ${en}`}`);
  }
  return out;
}

// buf → { kind: "hwp" | "hwpx", text } / 한글 문서가 아니면 null
async function hwpToText(buf) {
  buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (isOle(buf)) {
    let cfbOk = false;
    try { const c = CFB.read(buf, { type: "buffer" }); cfbOk = !!CFB.find(c, "FileHeader"); } catch (e) { cfbOk = false; }
    if (!cfbOk) return null; // 한글이 아닌 OLE 문서(구형 doc·xls 등)
    const r = parseHwp5(buf);
    return { kind: "hwp", text: r.text, images: r.images, notes: r.dist ? [DIST_NOTE] : undefined };
  }
  if (isZip(buf)) {
    const zip = await JSZip.loadAsync(buf).catch(() => null);
    if (!zip) return null;
    const mt = zip.file("mimetype");
    const mime = mt ? (await mt.async("string")).trim() : "";
    if (!/hwp/i.test(mime) && !Object.keys(zip.files).some(n => /^Contents\/section\d+\.xml$/i.test(n))) return null;
    const r = await parseHwpx(buf);
    return { kind: "hwpx", text: r.text, images: r.images, charts: r.charts, noValue: r.noValue, notes: r.notes };
  }
  return null;
}

// HWP 5.x 문서 안 그림 하나(parseHwp5의 images 항목 {path, z}) → 그림 바이트
function hwpImage(buf, it) {
  const cfb = CFB.read(buf, { type: "buffer" });
  const e = CFB.find(cfb, it.path) || CFB.find(cfb, it.path.replace(/^BinData\//, ""));
  if (!e) throw new Error(`문서 안에서 그림 '${it.path}'을 찾지 못함`);
  let b = Buffer.from(e.content);
  if (it.z) { try { b = zlib.inflateRawSync(b); } catch (err) { /* 압축 표시와 달리 압축되지 않은 그림 */ } }
  return b;
}

module.exports = { hwpToText, hwpImage, hwpLockReason, hwpxUnlockBuffer, hwp5DistUnlockBuffer, _test: { hwp5DistSection, hwpxUnlockZip, parseHwp5, parseHwpx, parseHwpxSection, gridToMarkdown, paraText, hwpxMeta, hwpxHeaderInfo } };
