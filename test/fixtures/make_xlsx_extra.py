# 엑셀 읽기 보강 시험 파일(가상 자료) — xlsx-extra.xlsx · xls-extra.xls
# 문서 읽기 시험 v5(2026-12-16)에서 업무 에이전트가 '확인 불가'로 답한 엑셀 요소를 담는다. 값은 v5 시험 문서와 다르다.
# 실행: python3 make_xlsx_extra.py  (xls는 LibreOffice soffice로 변환)
import io, os, re, subprocess, tempfile, zipfile
from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Font, PatternFill
from openpyxl.chart import BarChart, Reference
from openpyxl.packaging.custom import StringProperty
import datetime as dt

HERE = os.path.dirname(os.path.abspath(__file__))


def build_xlsx(path):
    wb = Workbook()
    cover = wb.active; cover.title = "표지"
    summ = wb.create_sheet("요약"); reg = wb.create_sheet("지역별")
    det = wb.create_sheet("명세"); cust = wb.create_sheet("고객 목록")
    fx = wb.create_sheet("환율표"); memo = wb.create_sheet("내부메모")
    fx.sheet_state = "hidden"; memo.sheet_state = "veryHidden"

    wb.properties.creator = "오가상"; wb.properties.lastModifiedBy = "오가상"; wb.properties.title = "가람상사 월간 실적"
    wb.custom_doc_props.append(StringProperty(name="보고단계", value="월간 실적(확정 전)"))

    cover["A1"] = "가람상사(가상) 2026년 11월 실적 관리"; cover.merge_cells("A1:E1")
    cover["B3"] = "작성일"; cover["C3"] = dt.date(2026, 12, 3); cover["C3"].number_format = "yyyy-mm-dd"
    cover["B7"] = "실적 포털 열기"; cover["B7"].hyperlink = "https://example.com/garam/portal"
    cover["B8"] = "요약으로 가기"; cover["B8"].hyperlink = "#'요약'!A1"

    fx["A2"] = "기준 환율(원/USD)"; fx["B2"] = 1401.2
    memo["A1"] = "12월 남부 목표 800 → 650 조정 검토(초안, 미확정)"
    wb.defined_names["기준환율"] = DefinedName("기준환율", attr_text="'환율표'!$B$2")

    summ["B3"] = "11월 매출 합계"; summ["C3"] = 5432000000; summ["C3"].number_format = '#,##0,,"백만원"'
    summ["B5"] = "해외 매출(USD)"; summ["C5"] = 250000
    summ["B6"] = "해외 매출(원화)"; summ["C6"] = "=C5*기준환율"
    summ["B7"] = "비고"; summ["C7"] = "임원 보고 전 확인"; summ["C7"].number_format = ";;;"
    summ["B9"] = "초안: 남부 확정 전"; summ["B9"].font = Font(color="FFFFFFFF")

    head = ["지역", "10월", "11월", "합계", "목표", "달성률", "담당", "전년 동기", "구분", "비고"]
    rows = [["중앙", 900, 1000, None, 1800, None, "가", 1700, "", "양호"],
            ["동해", 500, 480, None, 1100, None, "나", 950, "", "관찰"],
            ["서해", 700, 760, None, 1400, None, "다", 1390, "", "양호"],
            ["남부", 300, 290, None, 700, None, "라", 640, "", "미흡"]]
    for j, h in enumerate(head): reg.cell(3, j + 1, h)
    for i, r in enumerate(rows):
        for j, v in enumerate(r):
            if v is not None: reg.cell(4 + i, j + 1, v)
        reg.cell(4 + i, 4, f"=B{4+i}+C{4+i}"); reg.cell(4 + i, 6, f"=D{4+i}/E{4+i}"); reg.cell(4 + i, 6).number_format = "0.0%"
    reg.column_dimensions["H"].hidden = True
    reg.add_table(Table(displayName="지역실적표", ref="A3:J7", tableStyleInfo=TableStyleInfo(name="TableStyleLight9")))
    reg.oddFooter.center.text = "가람상사 경영지원팀 — 사내용"
    dv = DataValidation(type="list", formula1='"양호,관찰,미흡,보류"', allow_blank=True); reg.add_data_validation(dv); dv.add("J4:J7")
    reg.conditional_formatting.add("F4:F7", CellIsRule(operator="lessThan", formula=["0.9"], fill=PatternFill("solid", bgColor="FFC7CE"), font=Font(color="9C0006")))
    reg["C5"].comment = Comment("나가상:\n11월 대리점 1곳 휴업 — 12월 재개 예정", "나가상")

    det["A3"] = "지역"; det["B3"] = "품목"; det["C3"] = "11월"
    for i, (a, b, c) in enumerate([("중앙", "합계", 1000), ("", "부품", 600), ("", "용역", 400), ("동해", "합계", 480)]):
        det.cell(4 + i, 1, a or None); det.cell(4 + i, 2, b); det.cell(4 + i, 3, c)
    for r in (5, 6): det.row_dimensions[r].outlineLevel = 1; det.row_dimensions[r].hidden = True

    cust.append(["코드", "이름", "지역", "등록일", "상태"])
    states = ["활성", "휴면", "활성", "해지", "활성", "활성", "휴면", "활성", "활성", "해지"]
    for i in range(1, 31):
        st = states[(i - 1) % 10]
        cust.append([f"{i:04d}", f"고객{i:02d}", ["중앙", "동해", "서해"][i % 3], dt.date(2020, 1, 1) + dt.timedelta(days=37 * i), st])
        if st != "활성": cust.row_dimensions[i + 1].hidden = True
    cust.auto_filter.ref = "A1:E31"; cust.auto_filter.add_filter_column(4, ["활성"])

    ch = BarChart(); ch.title = "지역별 11월 매출"
    ch.add_data(Reference(reg, min_col=3, min_row=3, max_row=7), titles_from_data=True); ch.set_categories(Reference(reg, min_col=1, min_row=4, max_row=7))
    summ.add_chart(ch, "E3")

    bio = io.BytesIO(); wb.save(bio)
    # openpyxl은 수식 결과를 저장하지 않으므로 엑셀이 저장했을 값을 넣는다
    vals = {("xl/worksheets/sheet2.xml", "C6"): "350300000"}
    for i, r in enumerate(rows):
        d = r[1] + r[2]; vals[("xl/worksheets/sheet3.xml", f"D{4+i}")] = str(d); vals[("xl/worksheets/sheet3.xml", f"F{4+i}")] = repr(d / r[4])
    zin = zipfile.ZipFile(io.BytesIO(bio.getvalue())); out = zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED)
    for it in zin.infolist():
        data = zin.read(it.filename)
        if it.filename == "docProps/app.xml":  # openpyxl은 회사 이름을 쓰지 않는다
            data = data.replace(b"</Properties>", "<Company>가람상사(가상)</Company></Properties>".encode())
        hits = {c: v for (p, c), v in vals.items() if p == it.filename}
        if hits:
            s = data.decode()
            for c, v in hits.items():
                s = re.sub(rf'(<c r="{c}"[^>]*>\s*<f>[^<]*</f>)\s*(<v\s*/>|<v>\s*</v>)?', rf"\1<v>{v}</v>", s)
            data = s.encode()
        out.writestr(it, data)
    out.close()


def build_xls(path):
    wb = Workbook(); ws = wb.active; ws.title = "연간목표"
    ws["A1"] = "가람상사(가상) 2027 목표"; ws["A2"] = "작성일"; ws["B2"] = dt.date(2026, 11, 20); ws["B2"].number_format = "yyyy-mm-dd"
    ws["B4"] = "반기별 목표(백만원)"; ws.merge_cells("B4:C4")
    ws["A5"] = "지역"; ws["B5"] = "상반기"; ws["C5"] = "하반기"
    data = [("중앙", 3600, 3900), ("동해", 2100, 2300), ("신규 직판(검토)", 120, 180)]
    for i, (a, b, c) in enumerate(data):
        ws.cell(6 + i, 1, a); ws.cell(6 + i, 2, b); ws.cell(6 + i, 3, c)
    ws.row_dimensions[8].hidden = True
    ws["A9"] = "합계(표시 지역)"; ws["B9"] = "=SUBTOTAL(109,B6:B8)"; ws["C9"] = "=SUBTOTAL(109,C6:C8)"
    ws["B7"].comment = Comment("상반기 목표는 동해 물류센터 가동 전제", "기획팀")
    ws["A11"] = "목표 설명 자료"; ws["A11"].hyperlink = "https://example.com/garam/target-2027"
    hid = wb.create_sheet("전제"); hid.sheet_state = "hidden"; hid["A1"] = "연간 성장률 가정"; hid["B1"] = 0.062; hid["B1"].number_format = "0.0%"
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "xls-extra.xlsx"); wb.save(src)
        subprocess.run(["soffice", "--headless", "--calc", "--convert-to", "xls", "--outdir", d, src], check=True, capture_output=True)
        with open(os.path.join(d, "xls-extra.xls"), "rb") as f, open(path, "wb") as g: g.write(f.read())


if __name__ == "__main__":
    build_xlsx(os.path.join(HERE, "xlsx-extra.xlsx"))
    build_xls(os.path.join(HERE, "xls-extra.xls"))
    print("ok")
