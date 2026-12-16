# 한글(HWPX) 화면 밖 정보 시험 파일 — 문서 정보, 머리말·꼬리말, 취소선, 흰 글씨, 각주·미주, 변경 추적,
# 덧말, 메모(작성자), 하이퍼링크, 숨은 설명, 병합 표. 모든 이름·주소·숫자는 가상(example.org).
# 만들기: python3 test/fixtures/make_hwpx_extra.py  (python-hwpx 7.x)
import os, re, zipfile, shutil
from hwpx.document import HwpxDocument

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hwpx-extra.hwpx")
d = HwpxDocument.new()
st = d.styles
STRIKE = st.ensure_run(strike=True)
WHITE = st.ensure_run(color="#FFFFFF")
BOLD = st.ensure_run(bold=True)

def para(text="", cp="0"):
    return d.add_paragraph(text, char_pr_id_ref=cp)

def run(p, text, cp):
    return p.add_run(text, char_pr_id_ref=cp)

d.page.set_header(text="새솔구청 문화체육과")
d.page.set_footer(text="읽기 시험용 가상 자료")
para("새솔도서관 리모델링 사업계획", BOLD)
p = para("사업비: 15억원 — 당초 "); run(p, "13억원", STRIKE)
p = para("열람 좌석: 420석"); run(p, "(초안 380석)", WHITE)
d.notes.add_footnote("좌석 수는 노트북 좌석 60석을 포함한다.", paragraph=p)
p = para("운영 시간: 09시~22시")
d.notes.add_endnote("22시 이후는 무인 반납기만 운영한다.", paragraph=p)
p = para("개관 예정: 2027. 9.")
d.tracking.replace(p, "2027. 9.", "2027. 10.", author="하도윤(가상)", date="2026-11-03T09:00:00Z")
p = para("도서 관리: ")
d.shapes.add_ruby("RFID", "무선 인식", paragraph=p)
run(p, " 태그를 모든 장서에 붙인다.", "0")
p = para("야간 운영: 평일 3일 연장한다.")
d.notes.add_memo("야간 운영 인력은 3명으로 확정", paragraph=p, author="서윤재(가상)", created="2026-11-05T14:30:00")
p = para("참고: ")
d.refs.add_hyperlink("https://example.org/saesol/library", "새솔도서관 안내", paragraph=p)
para("예산 배분", BOLD)
t = d.add_table(3, 2)
for r, (a, b) in enumerate([("항목", "금액"), ("공사", "11억원"), ("장비", "4억원")]):
    t.cell(r, 0).text = a; t.cell(r, 1).text = b
para("숨은 설명 문단")
d.package.set_document_metadata(title="새솔도서관 리모델링 사업계획", creator="하도윤(가상)", subject="읽기 시험",
                                keyword="도서관, 리모델링", lastsaveby="서윤재(가상)")
d.save(OUT)

# 숨은 설명(hp:hiddenComment)은 python-hwpx에 만드는 기능이 없어 OWPML 구조대로 넣는다.
tmp = OUT + ".tmp"
with zipfile.ZipFile(OUT) as zin, zipfile.ZipFile(tmp, "w") as zout:
    for it in zin.infolist():
        b = zin.read(it.filename)
        if it.filename == "Contents/section0.xml":
            s = b.decode("utf-8")
            hc = ('<hp:run charPrIDRef="0"><hp:ctrl><hp:hiddenComment><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" '
                  'vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">'
                  '<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0">'
                  '<hp:t>예비비 1억원은 공사비에 들어 있음</hp:t></hp:run></hp:p></hp:subList></hp:hiddenComment></hp:ctrl></hp:run>')
            s = re.sub(r"(<hp:t>숨은 설명 문단</hp:t></hp:run>)", r"\1" + hc, s, count=1)
            # 표 머리 행: 짙은 남색 칸(borderFill 99)에 흰 글씨 — 보이는 글이라 [흰 글씨]로 표시하면 안 됨
            for head in ("항목", "금액"):
                s = re.sub(r'(<hp:tc\b[^>]*?)borderFillIDRef="\d+"([^>]*>(?:(?!</hp:tc>).)*?)<hp:run charPrIDRef="\d+"><hp:t>' + head + '</hp:t>',
                           lambda m: m.group(1) + 'borderFillIDRef="99"' + m.group(2) + '<hp:run charPrIDRef="' + WHITE + '"><hp:t>' + head + '</hp:t>', s, count=1, flags=re.S)
            b = s.encode("utf-8")
        elif it.filename == "Contents/header.xml":
            s = b.decode("utf-8")
            bf = ('<hh:borderFill id="99" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/>'
                  '<hh:backSlash type="NONE" Crooked="0" isCounter="0"/><hh:leftBorder type="SOLID" width="0.12 mm" color="#000000"/>'
                  '<hh:rightBorder type="SOLID" width="0.12 mm" color="#000000"/><hh:topBorder type="SOLID" width="0.12 mm" color="#000000"/>'
                  '<hh:bottomBorder type="SOLID" width="0.12 mm" color="#000000"/><hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>'
                  '<hc:fillBrush><hc:winBrush faceColor="#1F3864" hatchColor="#999999" alpha="0"/></hc:fillBrush></hh:borderFill>')
            s = s.replace("</hh:borderFills>", bf + "</hh:borderFills>", 1)
            s = re.sub(r'<hh:borderFills itemCnt="(\d+)"', lambda m: '<hh:borderFills itemCnt="%d"' % (int(m.group(1)) + 1), s, count=1)
            b = s.encode("utf-8")
        zout.writestr(it, b, compress_type=zipfile.ZIP_STORED if it.filename == "mimetype" else zipfile.ZIP_DEFLATED)
shutil.move(tmp, OUT)
print("saved", OUT)
