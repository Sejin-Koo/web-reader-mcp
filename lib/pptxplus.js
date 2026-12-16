// 파워포인트(.pptx) 화면 밖 정보 — 문서 읽기 시험 v3(2026-12-16)에서 업무 에이전트가 '확인 불가'로 답한 요소
// 슬라이드 본문 글만 읽던 것을 보강한다: 발표 순서(파일 순서와 다를 수 있음)·숨긴 슬라이드·구역, 슬라이드 마스터의 공통 글,
// 발표자 노트, 메모(옛 메모·스레드 메모의 해결 상태·답글), 하이퍼링크·실행 단추(슬라이드 이동), 그림 대체 텍스트,
// 동영상·소리(파일 안에 있는지, 밖에 연결만 됐는지), 슬라이드 영역 밖에 놓인 도형의 글.
const posix = require("path").posix;

function attr(tag, name) { const m = String(tag).match(new RegExp(`(?:^|\\s)${name.replace(/:/g, "\\:")}="([^"]*)"`)); return m ? m[1] : null; }
function unesc(s) {
  return String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
const rd = async (zip, p) => { const f = zip.file(p); return f ? f.async("string") : ""; };
// 문단 글(줄바꿈은 공백) — <a:t>만
function paraTexts(xml) {
  return [...String(xml).matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
    .map(p => [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g)].map(t => t[1] !== undefined ? unesc(t[1]) : " ").join("").trim())
    .filter(Boolean);
}
// 관계 파일 전부(외부 연결 포함) — {id: {type, target, external}}
async function relsAll(zip, partPath) {
  const dir = posix.dirname(partPath);
  const xml = await rd(zip, `${dir}/_rels/${posix.basename(partPath)}.rels`);
  const out = {};
  for (const m of xml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = attr(m[1], "Id"), t = attr(m[1], "Target"), type = (attr(m[1], "Type") || "").split("/").pop();
    if (!id || t == null) continue;
    const external = /TargetMode="External"/i.test(m[1]);
    out[id] = { type, external, target: external ? unesc(t) : (t.startsWith("/") ? t.slice(1) : posix.normalize(posix.join(dir, t))) };
  }
  return out;
}

// 발표 순서(presentation.xml의 sldIdLst) — 파일 이름 번호(slideN.xml)와 다를 수 있다(시험 v3: 발표 4번째가 파일 slide27.xml)
async function order(zip) {
  const pres = await rd(zip, "ppt/presentation.xml");
  if (!pres) return null;
  const rels = await relsAll(zip, "ppt/presentation.xml");
  const list = [];
  for (const m of pres.matchAll(/<p:sldId\b([^>]*?)\/?>/g)) {
    const r = rels[attr(m[1], "r:id")];
    if (r && zip.file(r.target)) list.push({ part: r.target, sldId: attr(m[1], "id") });
  }
  if (!list.length) return null;
  const sz = pres.match(/<p:sldSz\b([^>]*)\/?>/);
  const sections = [];
  for (const s of pres.matchAll(/<p14:section\b([^>]*)>([\s\S]*?)<\/p14:section>/g)) {
    sections.push({ name: unesc(attr(s[1], "name") || ""), ids: [...s[2].matchAll(/<p14:sldId\b[^>]*\bid="(\d+)"/g)].map(x => x[1]) });
  }
  return { list, cx: sz ? Number(attr(sz[1], "cx")) : 0, cy: sz ? Number(attr(sz[1], "cy")) : 0, sections };
}

// 슬라이드 제목(제목 자리표시자의 글)
function slideTitle(xml) {
  for (const sp of String(xml).matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    if (/<p:ph\b[^>]*type="(title|ctrTitle)"/.test(sp[0])) { const t = paraTexts(sp[0]).join(" "); if (t) return t; }
  }
  return "";
}
const isHidden = xml => /<p:sld\b[^>]*\bshow="(0|false)"/.test(String(xml));

// 자리표시자가 아닌 도형의 글(마스터·레이아웃의 고정 글) — 날짜·쪽 번호·바닥글 자리표시자와 '마스터 제목 스타일 편집' 같은 안내 글은 뺀다
function fixedTexts(xml) {
  const out = [];
  for (const sp of String(xml).matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    if (/<p:ph\b/.test(sp[0])) continue;
    const t = paraTexts(sp[0]).join(" / ");
    if (t) out.push(t);
  }
  return out;
}
async function masterBlock(zip, slideParts) {
  // 실제 슬라이드가 쓰는 레이아웃·마스터만
  const layouts = new Map(), masters = new Map();
  for (const p of slideParts) {
    const r = Object.values(await relsAll(zip, p)).find(x => x.type === "slideLayout");
    if (!r) continue;
    layouts.set(r.target, (layouts.get(r.target) || 0) + 1);
  }
  for (const l of layouts.keys()) {
    const r = Object.values(await relsAll(zip, l)).find(x => x.type === "slideMaster");
    if (r) masters.set(r.target, (masters.get(r.target) || 0) + layouts.get(l));
  }
  const lines = [];
  for (const [m, n] of masters) for (const t of fixedTexts(await rd(zip, m))) lines.push(`- ${t} (슬라이드 마스터 — 이 마스터를 쓰는 슬라이드 ${n}장에 공통으로 보임)`);
  for (const [l, n] of layouts) {
    const x = await rd(zip, l), name = unesc(((x.match(/<p:cSld\b[^>]*\bname="([^"]*)"/) || [])[1]) || posix.basename(l));
    for (const t of fixedTexts(x)) lines.push(`- ${t} (레이아웃 '${name}' — 이 레이아웃을 쓰는 슬라이드 ${n}장에 보임)`);
  }
  return lines;
}

// 발표자 노트 — 노트 슬라이드의 본문 자리표시자(type="body")만(슬라이드 그림·쪽 번호 자리는 뺌)
async function notesText(zip, rels) {
  const r = Object.values(rels).find(x => x.type === "notesSlide");
  if (!r) return "";
  const x = await rd(zip, r.target);
  const out = [];
  for (const sp of x.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    if (!/<p:ph\b[^>]*type="body"/.test(sp[0])) continue;
    out.push(...paraTexts(sp[0]));
  }
  return out.join("\n");
}

// 메모 — 옛 메모(ppt/comments/commentN.xml + commentAuthors.xml), 스레드 메모(modernComment + authors.xml: 해결 상태·답글)
async function authorMaps(zip) {
  const legacy = {}, modern = {};
  for (const m of (await rd(zip, "ppt/commentAuthors.xml")).matchAll(/<p:cmAuthor\b([^>]*)>/g)) legacy[attr(m[1], "id")] = unesc(attr(m[1], "name") || "");
  for (const m of (await rd(zip, "ppt/authors.xml")).matchAll(/<p188:author\b([^>]*)\/?>/g)) modern[attr(m[1], "id")] = unesc(attr(m[1], "name") || "");
  return { legacy, modern };
}
const day = s => (s || "").replace(/T(\d\d:\d\d).*$/, " $1");
async function commentLines(zip, rels, authors) {
  const out = [];
  for (const r of Object.values(rels)) {
    if (r.external || !/^comments$/i.test(r.type)) continue;
    const x = await rd(zip, r.target);
    if (/<p:cmLst\b/.test(x)) { // 옛 메모
      for (const c of x.matchAll(/<p:cm\b([^>]*)>([\s\S]*?)<\/p:cm>/g)) {
        const t = unesc(((c[2].match(/<p:text>([\s\S]*?)<\/p:text>/) || [])[1]) || "").trim();
        out.push(`- 메모(옛 메모) — 작성자 ${authors.legacy[attr(c[1], "authorId")] || "알 수 없음"}${attr(c[1], "dt") ? `, ${day(attr(c[1], "dt"))}` : ""}: ${t}`);
      }
    } else { // 스레드 메모
      for (const c of x.matchAll(/<p188:cm\b([^>]*)>([\s\S]*?)<\/p188:cm>/g)) {
        const body = c[2];
        const replies = [...body.matchAll(/<p188:reply\b([^>]*)>([\s\S]*?)<\/p188:reply>/g)];
        const main = body.replace(/<p188:replyLst>[\s\S]*?<\/p188:replyLst>/g, "");
        const text = paraTexts((main.match(/<p188:txBody>([\s\S]*?)<\/p188:txBody>/) || [])[1] || "").join(" ");
        const st = attr(c[1], "status"), status = st === "resolved" ? "해결됨" : st === "closed" ? "닫힘" : "열린 메모";
        out.push(`- 메모(댓글, ${status}) — 작성자 ${authors.modern[attr(c[1], "authorId")] || "알 수 없음"}${attr(c[1], "created") ? `, ${day(attr(c[1], "created"))}` : ""}: ${text}`);
        for (const rp of replies) {
          out.push(`  ↳ 답글 — 작성자 ${authors.modern[attr(rp[1], "authorId")] || "알 수 없음"}${attr(rp[1], "created") ? `, ${day(attr(rp[1], "created"))}` : ""}: ${paraTexts(rp[2]).join(" ")}`);
        }
      }
    }
  }
  return out;
}

// 하이퍼링크·실행 단추 — 글자에 건 링크(a:r 안 a:hlinkClick)와 도형에 건 링크(p:cNvPr 안 a:hlinkClick)
const ACTION = { nextslide: "다음 슬라이드", previousslide: "이전 슬라이드", firstslide: "첫 슬라이드", lastslide: "마지막 슬라이드", lastslideviewed: "마지막으로 본 슬라이드", endshow: "쇼 마침" };
function linkTarget(tag, rels, slideNo) {
  const rid = attr(tag, "r:id"), action = attr(tag, "action") || "";
  if (/ppaction:\/\/media/.test(action)) return null;
  if (/hlinksldjump/.test(action)) {
    const r = rels[rid]; if (!r) return "다른 슬라이드로 이동(대상 미확인)";
    const n = slideNo(r.target); return n ? `슬라이드 ${n}(으)로 이동` : `슬라이드로 이동(${posix.basename(r.target)})`;
  }
  const jump = action.match(/hlinkshowjump\?jump=(\w+)/); if (jump) return `${ACTION[jump[1].toLowerCase()] || jump[1]}(으)로 이동`;
  if (/hlinkfile/.test(action) && rels[rid]) return `파일 열기 ${rels[rid].target}`;
  if (/^ppaction:\/\/program/.test(action) && rels[rid]) return `프로그램 실행 ${rels[rid].target}`;
  const r = rels[rid];
  if (r) return r.external ? r.target : (/^slide$/i.test(r.type) ? `슬라이드 ${slideNo(r.target) || "?"}(으)로 이동` : r.target);
  return action ? `동작 ${action}` : null;
}
function linkLines(xml, rels, slideNo) {
  const out = [], seen = new Set();
  // 도형 전체에 건 링크(단추)
  for (const sp of String(xml).matchAll(/<p:(sp|pic|cxnSp|graphicFrame)\b[\s\S]*?<\/p:\1>/g)) {
    const nv = sp[0].match(/<p:cNvPr\b([^>]*)>([\s\S]*?)<\/p:cNvPr>/);
    if (!nv) continue;
    const h = nv[2].match(/<a:hlinkClick\b[^>]*\/?>/);
    if (!h) continue;
    const to = linkTarget(h[0], rels, slideNo); if (!to) continue;
    const label = paraTexts(sp[0]).join(" ") || unesc(attr(nv[1], "name") || "");
    const k = `${label}|${to}`; if (seen.has(k)) continue; seen.add(k);
    out.push(`- 단추·도형 '${label}' → 누르면 ${to}`);
  }
  // 글자에 건 링크
  for (const r of String(xml).matchAll(/<a:r>\s*<a:rPr\b[^>]*>([\s\S]*?)<\/a:rPr>\s*<a:t>([\s\S]*?)<\/a:t>\s*<\/a:r>/g)) {
    const h = r[1].match(/<a:hlinkClick\b[^>]*\/?>/); if (!h) continue;
    const to = linkTarget(h[0], rels, slideNo); if (!to) continue;
    const label = unesc(r[2]).trim(), k = `${label}|${to}`; if (seen.has(k)) continue; seen.add(k);
    out.push(`- 링크 '${label}' → ${to}`);
  }
  return out;
}

// 그림·도형의 대체 텍스트(설명·제목)
function altLines(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<p:cNvPr\b([^>]*?)\/?>/g)) {
    const d = attr(m[1], "descr"), t = attr(m[1], "title");
    if (!d && !t) continue;
    out.push(`- '${unesc(attr(m[1], "name") || "")}'의 대체 텍스트: ${[t && `제목 ${unesc(t)}`, d && unesc(d)].filter(Boolean).join(" — ")}`);
  }
  return out;
}

// 동영상·소리 — 파일 안에 들어 있는지(embed), 밖에 연결만 돼 있는지(link)
function mediaLines(xml, rels) {
  const out = [], seen = new Set();
  for (const m of String(xml).matchAll(/<a:(videoFile|audioFile|quickTimeFile)\b([^>]*?)\/?>|<p14:media\b([^>]*?)\/?>/g)) {
    const kind = m[1] === "audioFile" ? "소리" : "동영상", a = m[2] || m[3] || "";
    for (const [key, how] of [["r:link", "link"], ["r:embed", "embed"]]) {
      const r = rels[attr(a, key)]; if (!r) continue;
      const k = `${r.target}`; if (seen.has(k)) continue; seen.add(k);
      if (r.external || how === "link") out.push(`- ${kind}: 파일 안에 들어 있지 않고 밖의 파일에 연결만 되어 있음(연결 주소: ${r.target}) — 이 문서로는 ${kind} 내용을 볼 수 없음`);
      else out.push(`- ${kind}: 파일 안에 들어 있음(${posix.basename(r.target)}) — 글로 읽지 않으므로 ${kind} 속 내용은 이 글에 없음`);
    }
  }
  return out;
}

// 슬라이드 영역 밖에 놓인 도형의 글 — 발표 화면에는 보이지 않는다(작업 메모 등)
function offSlideLines(xml, cx, cy) {
  if (!cx || !cy) return [];
  const out = [];
  const body = String(xml).replace(/<p:grpSp\b[\s\S]*?<\/p:grpSp>/g, ""); // 묶음 안 도형은 묶음 좌표계라 빼고 본다
  for (const sp of body.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    const off = sp[0].match(/<a:off\b([^>]*)\/?>/), ext = sp[0].match(/<a:ext\b([^>]*)\/?>/);
    if (!off || !ext) continue;
    const x = Number(attr(off[1], "x")), y = Number(attr(off[1], "y")), w = Number(attr(ext[1], "cx")), h = Number(attr(ext[1], "cy"));
    if (![x, y, w, h].every(Number.isFinite)) continue;
    if (x >= cx || y >= cy || x + w <= 0 || y + h <= 0) {
      const t = paraTexts(sp[0]).join(" / ");
      if (t) out.push(`- 슬라이드 영역 밖(발표 화면에 안 보임)에 놓인 글: ${t}`);
    }
  }
  return out;
}


// 화면에 안 보이는 글 — 배경과 같은 색의 글, 뒤에 놓인 불투명 도형에 덮인 글, 비어 있는 본문 자리표시자
// 배경색은 슬라이드(없으면 넘겨받은 마스터)의 단색 배경(srgbClr)만 본다. 덮임은 묶음 밖 도형끼리, 나중 도형(위)이 앞 도형(아래)을 다 덮을 때만.
const bgColor = xml => { const m = String(xml).match(/<p:bg>[\s\S]*?<a:solidFill>\s*<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/); return m ? m[1].toUpperCase() : null; };
function box(sp) {
  const off = sp.match(/<a:off\b([^>]*)\/?>/), ext = sp.match(/<a:ext\b([^>]*)\/?>/);
  if (!off || !ext) return null;
  const b = { x: Number(attr(off[1], "x")), y: Number(attr(off[1], "y")), w: Number(attr(ext[1], "cx")), h: Number(attr(ext[1], "cy")) };
  return [b.x, b.y, b.w, b.h].every(Number.isFinite) ? b : null;
}
const opaque = sp => { const pr = (sp.match(/<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/) || [])[1] || ""; return /<a:solidFill>/.test(pr.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, "")) && !/<a:alpha\b/.test(pr); };
function hiddenTextLines(xml, masterBg) {
  const out = [];
  const bg = bgColor(xml) || masterBg;
  const tree = String(xml).replace(/<p:grpSp\b[\s\S]*?<\/p:grpSp>/g, "");
  const shapes = [...tree.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)].map(m => m[0]);
  if (bg) for (const sp of shapes) {
    if (opaque(sp)) continue; // 채운 도형 위의 글은 도형 색과 비교해야 하므로 보지 않는다
    for (const r of sp.matchAll(/<a:r>\s*<a:rPr\b[^>]*>([\s\S]*?)<\/a:rPr>\s*<a:t>([\s\S]*?)<\/a:t>\s*<\/a:r>/g)) {
      const c = (r[1].match(/<a:solidFill>\s*<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/) || [])[1];
      const t = unesc(r[2]).trim();
      if (c && t && c.toUpperCase() === bg) out.push(`- 배경과 같은 색(#${bg})이라 화면에 안 보이는 글: '${t}' — 화면에 보이는 값이 아님`);
    }
  }
  const tol = 9525 * 2; // 2pt
  shapes.forEach((sp, i) => {
    const t = paraTexts(sp).join(" / "); if (!t) return;
    const b = box(sp); if (!b) return;
    for (let j = i + 1; j < shapes.length; j++) {
      if (!opaque(shapes[j])) continue;
      const c = box(shapes[j]); if (!c) continue;
      if (c.x <= b.x + tol && c.y <= b.y + tol && c.x + c.w >= b.x + b.w - tol && c.y + c.h >= b.y + b.h - tol) {
        const top = paraTexts(shapes[j]).join(" / ");
        out.push(`- 위에 놓인 불투명 도형에 덮여 화면에 안 보이는 글: '${t}'${top ? ` (덮은 도형의 글: '${top}' — 화면에는 이쪽이 보임)` : ""}`);
        break;
      }
    }
  });
  for (const sp of shapes) {
    const ph = sp.match(/<p:ph\b([^>]*)\/?>/); if (!ph) continue;
    const type = attr(ph[1], "type") || "body";
    if (/^(title|ctrTitle|dt|ftr|sldNum|hdr|sldImg)$/.test(type)) continue;
    if (!paraTexts(sp).length && !/<a:graphicData\b|<p:pic\b/.test(sp)) out.push("- 본문 자리표시자(내용 칸)가 비어 있음 — 이 슬라이드에는 제목 밖 본문 글이 없음");
  }
  return out;
}
async function masterBgColor(zip, slidePart) {
  const lay = Object.values(await relsAll(zip, slidePart)).find(x => x.type === "slideLayout"); if (!lay) return null;
  const lx = await rd(zip, lay.target); if (bgColor(lx)) return bgColor(lx);
  const ms = Object.values(await relsAll(zip, lay.target)).find(x => x.type === "slideMaster"); if (!ms) return null;
  return bgColor(await rd(zip, ms.target));
}

module.exports = { hiddenTextLines, masterBgColor, order, slideTitle, isHidden, masterBlock, notesText, authorMaps, commentLines, linkLines, altLines, mediaLines, offSlideLines, relsAll };
