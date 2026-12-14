// EMF·WMF 그림 속 글자 꺼내기 (2026-12-14)
// 엑셀 표·차트를 복사해 붙인 파워포인트·워드·한글 그림은 대부분 EMF(벡터 그림)이고, 그 안에 표의 숫자·글자가 글자 기록으로 저장돼 있다.
// 전에는 "그림으로 보여 줄 수 없는 형식"으로만 알려 쪽 그림을 받아 눈으로 읽어야 했다(2026-12-14 성과보고 PPT — 핵심 수치 표 9개가 전부 EMF).
// 글자 기록의 위치(장치 좌표 경계 상자)로 줄을 묶고, 줄 안에서 떨어진 글은 ' | '로 나눠 표처럼 돌려준다.
// 표 칸 경계선은 읽지 않으므로 빈 칸은 사라진다 — 칸이 밀렸는지는 머리 줄의 열 이름 위치와 쪽 그림으로 대조한다.
"use strict";

const MAX_LINES = 160, MAX_CHARS = 9000;

// ---------- EMF ----------
// EMR_EXTTEXTOUTW(84)·EMR_EXTTEXTOUTA(83): rclBounds(장치 좌표 경계, 오프셋 8) · EMRTEXT(오프셋 36: 기준점·글자 수·글 위치)
// 경계가 비어 있으면(0,0,-1,-1) 기준점을 쓴다. 글자 높이는 선택한 글꼴(EMR_EXTCREATEFONTINDIRECTW 82 → EMR_SELECTOBJECT 37)에서.
// GDI 글자 기록이 하나도 없으면 EMF+ DrawString(EMR_COMMENT 안 0x401C)을 읽는다(EMF+ 전용 그림).
function emfItems(buf) {
  const out = [], fonts = new Map(), plus = [];
  let cur = 12, i = 0;
  if (buf.length < 88 || buf.readUInt32LE(0) !== 1 || buf.slice(40, 44).toString("latin1") !== " EMF") return out;
  while (i + 8 <= buf.length) {
    const t = buf.readUInt32LE(i), sz = buf.readUInt32LE(i + 4);
    if (sz < 8 || i + sz > buf.length) break;
    if (t === 82 && sz >= 16) fonts.set(buf.readUInt32LE(i + 8), Math.abs(buf.readInt32LE(i + 12)) || 12);
    else if (t === 37 && sz >= 12) { const h = buf.readUInt32LE(i + 8); if (fonts.has(h)) cur = fonts.get(h); }
    else if ((t === 84 || t === 83) && sz >= 76) {
      const l = buf.readInt32LE(i + 8), tp = buf.readInt32LE(i + 12), r = buf.readInt32LE(i + 16), b = buf.readInt32LE(i + 20);
      const x = buf.readInt32LE(i + 36), y = buf.readInt32LE(i + 40), n = buf.readUInt32LE(i + 44), off = buf.readUInt32LE(i + 48);
      const len = t === 84 ? n * 2 : n;
      if (n && off + len <= sz) {
        const raw = buf.slice(i + off, i + off + len);
        const s = t === 84 ? raw.toString("utf16le") : decodeAnsi(raw);
        const ok = r >= l && b >= tp && !(l === 0 && tp === 0 && r === -1 && b === -1);
        out.push(ok ? { l, t: tp, r, b, s, h: Math.max(4, b - tp) } : { l: x, t: y, r: x + s.length * cur * 0.6, b: y + cur, s, h: cur });
      }
    } else if (t === 70 && sz >= 16 && buf.slice(i + 12, i + 16).toString("latin1") === "EMF+") {
      // EMF+ 기록 묶음: Type(2) Flags(2) Size(4) DataSize(4) …
      let j = i + 16; const end = i + 8 + 4 + buf.readUInt32LE(i + 8);
      while (j + 12 <= Math.min(end, i + sz)) {
        const pt = buf.readUInt16LE(j), psz = buf.readUInt32LE(j + 4);
        if (psz < 12 || j + psz > i + sz) break;
        if (pt === 0x401C && psz >= 40) { // DrawString: BrushId·FormatId·Length·LayoutRect(RectF)·글
          const n = buf.readUInt32LE(j + 20), x = buf.readFloatLE(j + 24), y = buf.readFloatLE(j + 28), w = buf.readFloatLE(j + 32), hh = buf.readFloatLE(j + 36);
          if (n && j + 40 + n * 2 <= j + psz) plus.push({ l: x, t: y, r: x + w, b: y + hh, s: buf.slice(j + 40, j + 40 + n * 2).toString("utf16le"), h: Math.max(4, hh) });
        }
        j += psz;
      }
    }
    i += sz;
  }
  return out.length ? out : plus;
}

// ---------- WMF ----------
// META_EXTTEXTOUT(0x0A32)·META_TEXTOUT(0x0521). 글은 ANSI(한국어 문서는 CP949)라 EUC-KR로 푼다. 좌표는 논리 좌표.
function wmfItems(buf) {
  const out = []; let i = 0, cur = 12;
  if (buf.length < 18) return out;
  if (buf.readUInt32LE(0) === 0x9AC6CDD7) i = 22; // placeable 머리
  if (i + 18 > buf.length) return out;
  i += buf.readUInt16LE(i + 2) * 2; // META 머리(보통 9워드)
  while (i + 6 <= buf.length) {
    const words = buf.readUInt32LE(i), fn = buf.readUInt16LE(i + 4), sz = words * 2;
    if (words < 3 || i + sz > buf.length) break;
    const p = i + 6;
    if (fn === 0x02FB && sz >= 8) cur = Math.abs(buf.readInt16LE(p)) || 12;
    else if (fn === 0x0A32 && sz >= 14) {
      const y = buf.readInt16LE(p), x = buf.readInt16LE(p + 2), n = buf.readInt16LE(p + 4), opt = buf.readUInt16LE(p + 6);
      const s0 = p + 8 + ((opt & 0x0006) ? 8 : 0);
      if (n > 0 && s0 + n <= i + sz) { const s = decodeAnsi(buf.slice(s0, s0 + n)); out.push({ l: x, t: y, r: x + s.length * cur * 0.6, b: y + cur, s, h: cur }); }
    } else if (fn === 0x0521 && sz >= 10) {
      const n = buf.readInt16LE(p), s0 = p + 2, pad = n + (n % 2);
      if (n > 0 && s0 + pad + 4 <= i + sz) { const s = decodeAnsi(buf.slice(s0, s0 + n)); const y = buf.readInt16LE(s0 + pad), x = buf.readInt16LE(s0 + pad + 2); out.push({ l: x, t: y, r: x + s.length * cur * 0.6, b: y + cur, s, h: cur }); }
    }
    i += sz;
  }
  return out;
}

let euckr = null;
function decodeAnsi(b) {
  try { euckr = euckr || new TextDecoder("euc-kr"); return euckr.decode(b); } catch (e) { return b.toString("latin1"); }
}

// 글자 기록 → 줄. 세로 가운데가 글자 높이의 절반 안이면 같은 줄, 줄 안에서 앞 글 끝과의 간격이 글자 높이의 0.35배를 넘으면 다른 칸.
function toLines(items) {
  const xs = items.map(it => ({ ...it, s: String(it.s).replace(/[\u0000-\u001f]/g, " ") })).filter(it => it.s.trim());
  if (!xs.length) return [];
  xs.forEach(it => { it.c = (it.t + it.b) / 2; });
  xs.sort((a, b) => a.c - b.c || a.l - b.l);
  const rows = [];
  for (const it of xs) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(it.c - row.c) <= Math.max(2, Math.min(row.h, it.h) * 0.5)) { row.items.push(it); row.c = (row.c * (row.items.length - 1) + it.c) / row.items.length; }
    else rows.push({ c: it.c, h: it.h, items: [it] });
  }
  // 줄마다 칸(글·좌우 끝) 만들기
  const built = rows.map(row => {
    const its = row.items.sort((a, b) => a.l - b.l), cells = [];
    let prev = null;
    for (const it of its) {
      const s = it.s.trim();
      // 숫자끼리는 붙어 있어도 다른 칸(차트 값 표시가 겹쳐 그려짐)
      // 오른쪽 맞춤 숫자 앞의 공백은 경계 상자에 들어 있으므로 간격은 공백을 뺀 글 시작 기준으로 잰다
      const lead = it.s.length ? (it.s.length - it.s.trimStart().length) / it.s.length : 0, start = it.l + (it.r - it.l) * lead;
      if (prev && start - prev.r <= Math.max(1, Math.min(prev.h, it.h) * 0.35) && !(/[\d%)]$/.test(cells[cells.length - 1].s) && /^[-+(]?\d/.test(s))) { const c = cells[cells.length - 1]; c.s += (start - prev.r > Math.min(prev.h, it.h) * 0.15 ? " " : "") + s; c.r = it.r; }
      else cells.push({ s, l: start, r: it.r });
      prev = it;
    }
    return { cells, h: row.h, c: row.c };
  });
  // 표 칸 맞추기: 칸이 가장 많은 줄(4칸 이상)을 열 기준으로 삼아, 그 범위 안에 있는 칸이 적은 줄은 열 자리에 놓고 빈 칸을 남긴다
  // (빈 칸이 사라지면 '200.0'이 어느 팀 열인지 알 수 없다 — 2026-12-14 파이프라인 표)
  let grid = null;
  built.forEach(b => { if (b.cells.length >= 4 && (!grid || b.cells.length > grid.cells.length)) grid = b; });
  if (grid) {
    const cs = grid.cells.map(c => (c.l + c.r) / 2), tol = grid.h;
    // 같은 표 덩어리만 — 열 기준 줄에서 위아래로 줄 간격이 글자 높이의 2.5배 안으로 이어진 줄(차트 눈금·범례는 빼려고)
    const gi = built.indexOf(grid); let a = gi, z = gi;
    while (a > 0 && built[a].c - built[a - 1].c <= grid.h * 2.5) a--;
    while (z + 1 < built.length && built[z + 1].c - built[z].c <= grid.h * 2.5) z++;
    // 표의 좌우 범위: 덩어리 안에서 열이 다 찬 줄들의 양끝(오른쪽 맞춤 숫자가 머리 글보다 오른쪽으로 나가므로)
    const full = built.slice(a, z + 1).filter(b => b.cells.length === cs.length);
    const lo = Math.min(...full.map(b => b.cells[0].l)) - tol, hi = Math.max(...full.map(b => b.cells[b.cells.length - 1].r)) + tol;
    built.forEach((b, bi) => {
      if (bi < a || bi > z) return;
      if (b === grid || b.cells.length >= cs.length || b.cells.length < 2) return;
      if (b.cells.some(c => c.l < lo || c.r > hi)) return;
      // 칸 순서를 지키면서 열 가운데와의 거리 합이 가장 작게 놓는다(오른쪽 맞춤 숫자는 머리 글 가운데보다 오른쪽에 있어 가장 가까운 열만 고르면 겹친다)
      const at = assign(b.cells.map(c => (c.l + c.r) / 2), cs);
      const slots = new Array(cs.length).fill(null); at.forEach((k, n) => { slots[k] = b.cells[n]; });
      b.cells = slots.map(c => c || { s: "" });
    });
  }
  return built.map(b => { const cs = b.cells.map(c => c.s); while (cs.length && !cs[cs.length - 1]) cs.pop(); return cs.join(" | "); }).filter(x => x.replace(/[|\s]/g, ""));
}

// 순서를 지키는 배정(동적 계획법) — xs[n]을 열 cs[k]에, k가 n과 함께 늘어나게
function assign(xs, cs) {
  const n = xs.length, m = cs.length, INF = 1e18;
  const d = Array.from({ length: n }, () => new Array(m).fill(INF)), from = Array.from({ length: n }, () => new Array(m).fill(-1));
  for (let k = 0; k < m; k++) d[0][k] = Math.abs(xs[0] - cs[k]);
  for (let i = 1; i < n; i++) { let best = INF, arg = -1; for (let k = 1; k < m; k++) { if (d[i - 1][k - 1] < best) { best = d[i - 1][k - 1]; arg = k - 1; } if (best < INF) { d[i][k] = best + Math.abs(xs[i] - cs[k]); from[i][k] = arg; } } }
  let k = 0; for (let j = 1; j < m; j++) if (d[n - 1][j] < d[n - 1][k]) k = j;
  const out = new Array(n); for (let i = n - 1; i >= 0; i--) { out[i] = k; k = from[i][k]; }
  return out;
}

// buf(EMF·WMF) → 줄 목록과 잘림 여부. 형식이 아니거나 글이 없으면 null.
function vectorText(buf, name) {
  if (!buf || buf.length < 18) return null;
  let items = [];
  try {
    const isEmf = buf.length >= 44 && buf.readUInt32LE(0) === 1 && buf.slice(40, 44).toString("latin1") === " EMF";
    items = isEmf ? emfItems(buf) : (/\.wmf$/i.test(name || "") || buf.readUInt32LE(0) === 0x9AC6CDD7 || buf.readUInt16LE(0) === 1 || buf.readUInt16LE(0) === 2) ? wmfItems(buf) : [];
  } catch (e) { return null; }
  const lines = toLines(items);
  if (!lines.length) return null;
  let cut = false, chars = 0; const keep = [];
  for (const l of lines) { if (keep.length >= MAX_LINES || chars + l.length > MAX_CHARS) { cut = true; break; } keep.push(l); chars += l.length + 1; }
  return { lines: keep, cut, records: items.length };
}

module.exports = { vectorText, _test: { emfItems, wmfItems, toLines } };
