# 시험용 Word: 문서 속성·편집 제한·첫 쪽/홀짝 머리글·대체 텍스트·외부 연결 그림·메모 해결됨/답글·옛 드롭다운 (전부 가상 자료)
# 사용: python3 make_docx_props.py docx-props.docx docx-props-pic.png
import sys, zipfile, re, datetime
from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE as RT
out = sys.argv[1]; pic = sys.argv[2]
d = Document()
cp = d.core_properties; cp.title = "가상 점검 보고서"; cp.author = "김가상"; cp.last_modified_by = "이가상"; cp.subject = "읽기 시험"
d.settings.odd_and_even_pages_header_footer = True
s = d.sections[0]; s.different_first_page_header_footer = True
s.header.paragraphs[0].text = "홀수쪽 머리글 ABC-77"
s.even_page_header.paragraphs[0].text = "짝수쪽 머리글 내부 검토"
d.add_paragraph("표지 제목")
p = d.add_paragraph("회원 수는 "); r = p.add_run("3,210명"); p.add_run("이다.")
c1 = d.add_comment([r], text="기준일 확인 필요", author="박가상", initials="박")
c2 = d.add_comment([r], text="12월 말 기준으로 고쳤음", author="최가상", initials="최")
p2 = d.add_paragraph("운영 시간 문단"); r2 = p2.runs[0]
c3 = d.add_comment([r2], text="문구 추가 바람", author="정가상", initials="정")
d.add_paragraph("사진:")
d.add_picture(pic)
d.add_paragraph("DROPDOWN_HERE")
d.add_paragraph("LINKPIC_HERE")
rid_link = d.part.relate_to("file:///\\\\share\\map\\위치도.png", RT.IMAGE, is_external=True)
d.save(out)
# --- XML 보강 ---
z = zipfile.ZipFile(out); files = {n: z.read(n) for n in z.namelist()}; z.close()
doc = files["word/document.xml"].decode()
doc = doc.replace('<wp:docPr id="', '<wp:docPr descr="촬영일 2026년 1월 2일, 거치대 12면" id="', 1)
dd = ('<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:name w:val="유형"/><w:enabled/><w:calcOnExit w:val="0"/>'
      '<w:ddList><w:result w:val="2"/><w:listEntry w:val="개인"/><w:listEntry w:val="단체"/><w:listEntry w:val="기업 제휴"/></w:ddList></w:ffData></w:fldChar></w:r>'
      '<w:r><w:instrText xml:space="preserve"> FORMDROPDOWN </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>')
doc = re.sub(r'<w:r>(?:(?!<w:r>).)*?DROPDOWN_HERE</w:t></w:r>', '<w:r><w:t xml:space="preserve">신청 유형: </w:t></w:r>' + dd, doc, flags=re.S)
lp = ('<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="914400" cy="548640"/>'
      '<wp:docPr id="99" name="위치도"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
      '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
      '<pic:nvPicPr><pic:cNvPr id="99" name="위치도"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link="%s"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="548640"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>') % rid_link
doc = re.sub(r'<w:r>(?:(?!<w:r>).)*?LINKPIC_HERE</w:t></w:r>', '<w:r><w:t xml:space="preserve">그림 3-3 위치도: </w:t></w:r>' + lp, doc, flags=re.S)
files["word/document.xml"] = doc.encode()
# 편집 제한(양식 채우기만)
st = files["word/settings.xml"].decode()
st = re.sub(r'(<w:settings\b[^>]*>)', r'\1<w:documentProtection w:edit="forms" w:enforcement="1"/>', st, 1)
files["word/settings.xml"] = st.encode()
# 사용자 지정 속성
files["docProps/custom.xml"] = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" '
  'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="결재번호"><vt:lpwstr>가상-2026-0001</vt:lpwstr></property>'
  '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="보존연한"><vt:i4>5</vt:i4></property></Properties>').encode()
rels = files["_rels/.rels"].decode().replace("</Relationships>", '<Relationship Id="rIdCustom" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>')
files["_rels/.rels"] = rels.encode()
ct = files["[Content_Types].xml"].decode().replace("</Types>", '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>'
  '<Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml"/></Types>')
files["[Content_Types].xml"] = ct.encode()
# 메모 문단 paraId + commentsExtended(1번 해결됨, 2번은 1번의 답글)
cm = files["word/comments.xml"].decode()
if 'xmlns:w14=' not in cm: cm = cm.replace('<w:comments ', '<w:comments xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ', 1)
ids = ["1A000001", "1A000002", "1A000003"]; k = [0]
def addpid(m):
    body = m.group(0); i = k[0]; k[0] += 1
    return re.sub(r'<w:p(?=[ >])', f'<w:p w14:paraId="{ids[i]}"', body, 1)
cm = re.sub(r'<w:comment\b.*?</w:comment>', addpid, cm, flags=re.S)
files["word/comments.xml"] = cm.encode()
files["word/commentsExtended.xml"] = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">'
  '<w15:commentEx w15:paraId="1A000001" w15:done="1"/><w15:commentEx w15:paraId="1A000002" w15:paraIdParent="1A000001" w15:done="1"/><w15:commentEx w15:paraId="1A000003" w15:done="0"/></w15:commentsEx>').encode()
dr = files["word/_rels/document.xml.rels"].decode().replace("</Relationships>", '<Relationship Id="rIdCx" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/></Relationships>')
files["word/_rels/document.xml.rels"] = dr.encode()
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zo:
    for n, b in files.items(): zo.writestr(n, b)
print("ok", rid_link)
