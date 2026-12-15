# 시험용 PDF: 스티키 메모·형광펜 의견·취소선·덧쓴 글상자·링크·숨김 레이어·첨부 파일·양식(라디오·글 칸·목록·체크) (전부 가상 자료)
# 사용: python3 make_pdf_annots.py pdf-annots.pdf  (pikepdf·reportlab)
import sys, pikepdf
from pikepdf import Name, Dictionary, Array, String
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
out = sys.argv[1]; tmp = out + ".base.pdf"
pdfmetrics.registerFont(UnicodeCIDFont("HYGothic-Medium")); F = "HYGothic-Medium"
c = canvas.Canvas(tmp, pagesize=(595, 842))
pos = {}
def put(key, x, y, t, size=11):
    c.setFont(F, size); c.drawString(x, y, t); pos[key] = (x, y, pdfmetrics.stringWidth(t, F, size), size)
put("title", 60, 780, "별첨 1. 증설 후보지 검토", 15)
put("link", 60, 750, "단체 이용 온라인 신청 바로가기")
put("crit", 60, 720, "기준 1) 보도 폭 1.5m 이상")
put("cost", 60, 690, "설치 비용: 1곳당 4,800만원")
put("body", 60, 660, "후보지 7곳의 수요 추정은 첨부 파일을 참고한다.")
put("hidden", 60, 600, "[검토 메모] 후보 5번 부지는 소유주 미동의로 제외 확정(11/28)")  # 마지막 글 — 숨김 레이어로 감쌈
c.showPage()
put("ftitle", 60, 780, "별첨 2. 단체 이용 신청서", 15)
put("r0", 90, 740, "정기 단체 이용"); put("r1", 230, 740, "1회 행사 이용"); put("r2", 370, 740, "기업 제휴")
put("contact", 60, 700, "담당자 연락처:")
put("station", 60, 670, "희망 대여소:")
put("helmet", 90, 640, "헬멧 대여 포함")
c.showPage(); c.save()

pdf = pikepdf.open(tmp)
p1, p2 = pdf.pages[0], pdf.pages[1]
# 숨김 레이어(기본 꺼짐)
ocg = pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String("검토 메모")))
ocg2 = pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String("배경")))
pdf.Root.OCProperties = Dictionary(OCGs=Array([ocg, ocg2]), D=Dictionary(Order=Array([ocg, ocg2]), OFF=Array([ocg]), ON=Array([ocg2])))
res = p1.obj.Resources
res.Properties = Dictionary(MC0=ocg)
ins = pikepdf.parse_content_stream(p1)
bt = [i for i, x in enumerate(ins) if str(x.operator) == "BT"][-1]
et = [i for i, x in enumerate(ins) if str(x.operator) == "ET"][-1]
new = list(ins[:bt]) + [pikepdf.ContentStreamInstruction([Name.OC, Name.MC0], pikepdf.Operator("BDC"))] + list(ins[bt:et + 1]) + [pikepdf.ContentStreamInstruction([], pikepdf.Operator("EMC"))] + list(ins[et + 1:])
p1.obj.Contents = pdf.make_stream(pikepdf.unparse_content_stream(new))
def rect(k, pad=2):
    x, y, w, s = pos[k]; return Array([x - pad, y - pad - s * 0.2, x + w + pad, y + s + pad])
def quad(k, frm=None, to=None):
    x, y, w, s = pos[k]
    if frm is not None:
        t = {"crit": "기준 1) 보도 폭 1.5m 이상", "cost": "설치 비용: 1곳당 4,800만원"}[k]
        x0 = x + pdfmetrics.stringWidth(t[:frm], F, s); x1 = x + pdfmetrics.stringWidth(t[:to], F, s)
    else: x0, x1 = x, x + w
    y0, y1 = y - s * 0.2, y + s
    return Array([x0, y1, x1, y1, x0, y0, x1, y0]), Array([x0, y0, x1, y1])
ann = []
q, r = quad("crit", 6, 16)
ann.append(Dictionary(Type=Name.Annot, Subtype=Name.Highlight, Rect=r, QuadPoints=q, T=String("한가상"), Contents=String("기준을 2.0m 이상으로 올릴 예정(도로과 협의 중)"), C=Array([1, 1, 0])))
q, r = quad("cost", 11, 18)
ann.append(Dictionary(Type=Name.Annot, Subtype=Name.StrikeOut, Rect=r, QuadPoints=q, T=String("오가상"), Contents=String(""), C=Array([1, 0, 0])))
x, y, w, s = pos["cost"]
ann.append(Dictionary(Type=Name.Annot, Subtype=Name.FreeText, Rect=Array([x + w + 8, y - 4, x + w + 200, y + 14]), T=String("오가상"), Contents=String("→ 5,150만원 (11/25 견적 반영)"), DA=String("/Helv 10 Tf 1 0 0 rg")))
ann.append(Dictionary(Type=Name.Annot, Subtype=Name.Text, Rect=Array([520, 770, 540, 790]), T=String("한가상"), Contents=String("후보 3번은 보도 폭 1.8m라 2.0m 기준이면 미달 — 제외 검토"), Name=Name.Comment, M=String("D:20261126093000+09'00'")))
ann.append(Dictionary(Type=Name.Annot, Subtype=Name.Link, Rect=rect("link"), Border=Array([0, 0, 0]), A=Dictionary(S=Name.URI, URI=String("https://example.com/test/group-apply"))))
p1.obj.Annots = pdf.make_indirect(Array([pdf.make_indirect(a) for a in ann]))
# 첨부 파일
pdf.attachments["수요추정.csv"] = pikepdf.AttachedFileSpec(pdf, "후보,하루 예상 대여\nA,120\nB,95\nC,140\n".encode("utf-8"), description="후보지 수요 추정", filename="수요추정.csv")
# 양식 칸
ap = lambda: pdf.make_stream(b"q Q")
radio = pdf.make_indirect(Dictionary(FT=Name.Btn, Ff=49152, T=String("신청구분"), V=Name("/opt2"), Kids=Array([]), Opt=Array([String("정기 단체 이용"), String("1회 행사 이용"), String("기업 제휴")])))
for i, k in enumerate(["r0", "r1", "r2"]):
    x, y, w, s = pos[k]
    st = Name(f"/opt{i}")
    wdg = pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Widget, Parent=radio, Rect=Array([x - 18, y - 2, x - 6, y + 10]), AS=st if i == 2 else Name.Off,
        AP=Dictionary(N=Dictionary({f"/opt{i}": ap(), "/Off": ap()})), MK=Dictionary()))
    radio.Kids.append(wdg)
x, y, w, s = pos["contact"]
tf = pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Widget, FT=Name.Tx, T=String("담당자연락처"), Rect=Array([x + w + 6, y - 3, x + w + 200, y + 13]), DA=String("/Helv 10 Tf 0 g")))
x, y, w, s = pos["station"]
ch = pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Widget, FT=Name.Ch, Ff=131072, T=String("희망대여소"), V=String("NR-1150 한울체육공원"), Opt=Array([String("NR-1088 누리천 산책로"), String("NR-1150 한울체육공원")]), Rect=Array([x + w + 6, y - 3, x + w + 200, y + 13]), DA=String("/Helv 10 Tf 0 g")))
x, y, w, s = pos["helmet"]
cb = pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Widget, FT=Name.Btn, T=String("헬멧"), V=Name.Yes, AS=Name.Yes, Rect=Array([x - 18, y - 2, x - 6, y + 10]), AP=Dictionary(N=Dictionary(Yes=ap(), Off=ap()))))
p2.obj.Annots = pdf.make_indirect(Array(list(radio.Kids) + [tf, ch, cb]))
pdf.Root.AcroForm = Dictionary(Fields=Array([radio, tf, ch, cb]), DA=String("/Helv 10 Tf 0 g"))
pdf.docinfo["/Title"] = String("가상 별첨 자료집"); pdf.docinfo["/Author"] = String("정가상")
pdf.save(out)
import os; os.remove(tmp); print("ok")
