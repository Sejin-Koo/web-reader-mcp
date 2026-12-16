# 파워포인트 화면 밖 정보 시험 파일(가상 자료 '가람상사' — 문서 읽기 시험 v3와 다른 값) 만들기
#   python3 test/fixtures/make_pptx_extra.py  → test/fixtures/pptx-extra.pptx
# 넣는 것: 문서 속성·사용자 지정 속성, 슬라이드 마스터 고정 글, 구역 2개, 숨긴 슬라이드, 발표 순서 ≠ 파일 순서,
#          발표자 노트, 옛 메모, 스레드 메모(해결됨 + 답글), 글자 링크·메일 링크, 슬라이드 이동 단추, 그림 대체 텍스트,
#          밖에 연결만 된 동영상, 슬라이드 밖 글상자, 배경과 같은 색 글, 불투명 도형에 덮인 글, 빈 본문 자리표시자
import io, os, re, zipfile
from pptx import Presentation
from pptx.util import Emu, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "pptx-extra.pptx")

prs = Presentation()
prs.core_properties.author = "오가상"
prs.core_properties.title = "가람상사 물류 개선 보고"
import datetime
prs.core_properties.last_modified_by = "나가상"; prs.core_properties.comments = ""
prs.core_properties.created = datetime.datetime(2027, 3, 30, 9, 0); prs.core_properties.modified = datetime.datetime(2027, 4, 1, 18, 0)

# 슬라이드 마스터 고정 글
# (XML 손보기에서 넣음)

def title_only(text):
    s = prs.slides.add_slide(prs.slide_layouts[5])
    s.shapes.title.text = text
    return s

# 파일 slide1: 표지
s1 = prs.slides.add_slide(prs.slide_layouts[0]); s1.shapes.title.text = "가람상사 물류 개선 보고"; s1.placeholders[1].text = "2027. 4. 2."
# 파일 slide2: 링크·슬라이드 밖 글·배경과 같은 색 글·노트·옛 메모
s2 = title_only("창고 운영 현황")
bg = s2.background.fill; bg.solid(); bg.fore_color.rgb = RGBColor(0x22, 0x33, 0x44)
t = s2.shapes.add_textbox(Emu(457200), Emu(1600000), Emu(7000000), Emu(1200000)).text_frame
t.text = "출고 정확도 98.7%"
r = t.paragraphs[0].runs[0]; r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
p = t.add_paragraph(); rr = p.add_run(); rr.text = "(초안: 97.8%)"; rr.font.color.rgb = RGBColor(0x22, 0x33, 0x44)
p = t.add_paragraph(); rr = p.add_run(); rr.text = "운영 포털 열기"; rr.hyperlink.address = "https://example.com/garam/wms"
p = t.add_paragraph(); rr = p.add_run(); rr.text = "wms@example.com"; rr.hyperlink.address = "mailto:wms@example.com"
off = s2.shapes.add_textbox(Emu(9400000), Emu(1000000), Emu(2000000), Emu(800000)); off.text_frame.text = "(메모) 동해센터 수치는 4월에 다시 확인"
s2.has_notes_slide; s2.notes_slide.notes_text_frame.text = "발표 메모: 반품 처리비 0.8억원은 2분기로 넘깁니다."
# 파일 slide3: 덮인 글·대체 텍스트·외부 동영상·스레드 메모
s3 = title_only("2027년 목표")
a = s3.shapes.add_textbox(Emu(914400), Emu(1828800), Emu(6000000), Emu(800000)); a.text_frame.text = "목표 처리량: 1,150건/일"
c = s3.shapes.add_shape(MSO_SHAPE.RECTANGLE, Emu(822960), Emu(1737360), Emu(6300000), Emu(1000000))
c.fill.solid(); c.fill.fore_color.rgb = RGBColor(0xFF, 0xFF, 0xFF); c.line.fill.background(); c.text_frame.text = "목표 처리량: 1,240건/일"
buf = io.BytesIO(); Image.new("RGB", (40, 30), (90, 140, 90)).save(buf, "PNG"); buf.seek(0)
pic = s3.shapes.add_picture(buf, Emu(914400), Emu(3200000), Emu(1600000), Emu(1200000))
pic._element.nvPicPr.cNvPr.set("descr", "동해센터 상차장, 2027년 2월 3일 촬영, 도크 6개")
pic._element.nvPicPr.cNvPr.set("name", "센터 사진")
# 파일 slide4: 숨긴 슬라이드
s4 = title_only("(내부) 비용 시나리오")
s4.shapes.add_textbox(Emu(457200), Emu(1600000), Emu(6000000), Emu(600000)).text_frame.text = "추가 비용 2.3억원"
# 파일 slide5: 빈 본문 자리표시자 + 이동 단추 → 파일 slide2
s5 = prs.slides.add_slide(prs.slide_layouts[1]); s5.shapes.title.text = "남은 과제"
btn = s5.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Emu(6500000), Emu(200000), Emu(2000000), Emu(500000)); btn.text_frame.text = "현황 보기 ▶"
btn.click_action.target_slide = s2

prs.save(OUT)

# ---- XML 손보기: 사용자 지정 속성, 구역, 숨김, 발표 순서, 메모, 외부 동영상 ----
zin = zipfile.ZipFile(OUT); files = {n: zin.read(n) for n in zin.namelist()}; zin.close()
def S(n): return files[n].decode("utf-8")
def W(n, s): files[n] = s.encode("utf-8")

W("docProps/custom.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="문서번호"><vt:lpwstr>GR-LOG-0331</vt:lpwstr></property></Properties>')
ct = S("[Content_Types].xml")
ct = ct.replace("</Types>", '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>'
                '<Override PartName="/ppt/comments/comment1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.comments+xml"/>'
                '<Override PartName="/ppt/commentAuthors.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml"/>'
                '<Override PartName="/ppt/comments/modernComment_1.xml" ContentType="application/vnd.ms-powerpoint.comments+xml"/>'
                '<Override PartName="/ppt/authors.xml" ContentType="application/vnd.ms-powerpoint.authors+xml"/></Types>')
W("[Content_Types].xml", ct)
W("_rels/.rels", S("_rels/.rels").replace("</Relationships>", '<Relationship Id="rIdCu" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>'))

pres = S("ppt/presentation.xml")
ids = re.findall(r'<p:sldId id="(\d+)" r:id="(rId\d+)"/>', pres)  # 파일 slide1..5 순서
# 발표 순서: 1, 5, 2, 3, 4  (파일 slide5가 발표 2번째)
order = [ids[0], ids[4], ids[1], ids[2], ids[3]]
pres = re.sub(r"<p:sldIdLst>.*?</p:sldIdLst>", "<p:sldIdLst>" + "".join(f'<p:sldId id="{i}" r:id="{r}"/>' for i, r in order) + "</p:sldIdLst>", pres)
sec = ('<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">'
       f'<p14:section name="개요" id="{{11111111-0000-0000-0000-000000000001}}"><p14:sldIdLst><p14:sldId id="{order[0][0]}"/><p14:sldId id="{order[1][0]}"/></p14:sldIdLst></p14:section>'
       f'<p14:section name="참고" id="{{11111111-0000-0000-0000-000000000002}}"><p14:sldIdLst><p14:sldId id="{order[2][0]}"/><p14:sldId id="{order[3][0]}"/><p14:sldId id="{order[4][0]}"/></p14:sldIdLst></p14:section>'
       '</p14:sectionLst></p:ext></p:extLst>')
ext_only = sec[len("<p:extLst>"):-len("</p:extLst>")]
if "<p:extLst>" in pres: pres = pres.replace("<p:extLst>", "<p:extLst>" + ext_only, 1)
else: pres = pres.replace("</p:presentation>", sec + "</p:presentation>")
W("ppt/presentation.xml", pres)
# 슬라이드 마스터 고정 글(자리표시자 아님)
W("ppt/slideMasters/slideMaster1.xml", S("ppt/slideMasters/slideMaster1.xml").replace("</p:spTree>",
  '<p:sp><p:nvSpPr><p:cNvPr id="99" name="기준일"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="6400800"/><a:ext cx="6000000" cy="300000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
  '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR"/><a:t>기준일 2027. 3. 31. · 가람상사(가상)</a:t></a:r></a:p></p:txBody></p:sp></p:spTree>', 1))
# 숨김: 파일 slide4
W("ppt/slides/slide4.xml", S("ppt/slides/slide4.xml").replace("<p:sld ", '<p:sld show="0" ', 1))
# 옛 메모: 파일 slide2
W("ppt/commentAuthors.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:cmAuthorLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cmAuthor id="0" name="나가상" initials="나" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>')
W("ppt/comments/comment1.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:cmLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cm authorId="0" dt="2027-03-28T10:00:00" idx="1"><p:pos x="10" y="10"/><p:text>동해센터 3월 값은 4/5 재집계 후 반영</p:text></p:cm></p:cmLst>')
W("ppt/slides/_rels/slide2.xml.rels", S("ppt/slides/_rels/slide2.xml.rels").replace("</Relationships>", '<Relationship Id="rIdCm" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments/comment1.xml"/></Relationships>'))
W("ppt/_rels/presentation.xml.rels", S("ppt/_rels/presentation.xml.rels").replace("</Relationships>",
  '<Relationship Id="rIdCa" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/commentAuthors" Target="commentAuthors.xml"/>'
  '<Relationship Id="rIdAu" Type="http://schemas.microsoft.com/office/2018/10/relationships/authors" Target="authors.xml"/></Relationships>'))
# 스레드 메모(해결됨 + 답글): 파일 slide3
W("ppt/authors.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p188:authorLst xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"><p188:author id="{A1}" name="다가상" initials="다" userId="다가상" providerId="None"/><p188:author id="{A2}" name="오가상" initials="오" userId="오가상" providerId="None"/></p188:authorLst>')
W("ppt/comments/modernComment_1.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p188:cmLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"><p188:cm id="{C1}" authorId="{A1}" status="resolved" created="2027-03-29T09:00:00"><p188:replyLst><p188:reply id="{R1}" authorId="{A2}" created="2027-03-29T11:00:00"><p188:txBody><a:bodyPr/><a:p><a:r><a:t>1,240건으로 고쳤습니다.</a:t></a:r></a:p></p188:txBody></p188:reply></p188:replyLst><p188:txBody><a:bodyPr/><a:p><a:r><a:t>목표 처리량 최신값으로 바꿔 주세요.</a:t></a:r></a:p></p188:txBody></p188:cm></p188:cmLst>')
rel3 = S("ppt/slides/_rels/slide3.xml.rels").replace("</Relationships>",
  '<Relationship Id="rIdMc" Type="http://schemas.microsoft.com/office/2018/10/relationships/comments" Target="../comments/modernComment_1.xml"/>'
  '<Relationship Id="rIdVid" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="file:///\\\\garam-nas\\log\\dock_0203.mp4" TargetMode="External"/></Relationships>')
W("ppt/slides/_rels/slide3.xml.rels", rel3)
# 외부 연결 동영상: 그림 개체에 videoFile r:link
s3x = S("ppt/slides/slide3.xml")
s3x = s3x.replace('<p:nvPr/></p:nvPicPr>', '<p:nvPr><a:videoFile r:link="rIdVid"/></p:nvPr></p:nvPicPr>', 1)
W("ppt/slides/slide3.xml", s3x)

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for n, b in files.items(): z.writestr(n, b)
print("만듦", OUT)
