# hwp-render (Cloud Run)

한글(HWP·HWPX) 첨부를 PDF로 바꾸는 작은 서버. 웹 읽기 서버의 `fetch_page(pdf_pages)`가 한글 첨부의 쪽 그림을 만들 때 부른다. 1.2.0(2026-12-13)부터 워드·엑셀·PPT(DOCX·XLSX·PPTX·DOC·XLS·PPT)도 받는다 — Office 화면 확인 서버(office-render-mcp)가 마이크로소프트 변환에 실패했을 때 LibreOffice로 대신 그리는 경로(PowerPoint 변환이 마이크로소프트 쪽 시간 초과로 계속 실패해 도입).

- 구성: Debian trixie + LibreOffice(Writer·Calc·Impress·Math) + H2Orestart 0.9.0(한글 문서를 여는 LibreOffice 확장, GPL-3.0) + Noto CJK·나눔 글꼴
- 글꼴(1.1.0, 2026-12-13): 서버가 켜질 때 사용자 구글 드라이브 '글꼴' 폴더(`HWP_FONT_FOLDER`)의 .ttf·.ttc·.otf를 받아 `/usr/share/fonts/drive`에 설치한다(이름에 `_sub`가 든 차트용 일부 글자 글꼴은 제외, MD5 확인, 4개씩 동시). 폴더는 Cloud Run 서비스 계정(`<프로젝트 번호>-compute@developer.gserviceaccount.com`)에 '뷰어'로 공유하고, 프로젝트에서 Google Drive API를 켜 둔다. 토큰은 메타데이터 서버에서 받으므로 키가 없다. 글꼴 파일은 저장소·이미지에 넣지 않는다(윈도우·한컴 글꼴). 켜진 직후 첫 변환은 글꼴을 다 받을 때까지(최대 60초) 기다린다. 폴더에 없는 글꼴은 `fonts-ko.conf`가 정한 다음 순위(예: 휴먼고딕 → Noto Sans CJK KR)로 그린다. 한컴오피스가 설치한 `HANBATANG.TTF`·`HANDOTUM.TTF`(굵게 포함)도 글꼴 이름은 함초롬바탕·함초롬돋움이다(1.1.2 `fonts.families` 실측 — 한컴 누리집의 `HCRBatang.ttf` 등과 같은 글꼴, 판만 다름) — 별칭은 `accept`(원본이 있으면 원본이 먼저)로 둔다(`prefer`는 원본이 있어도 대체 글꼴이 먼저 잡힘 — 2026-12-13 fc-match 실측). 상태는 `GET /?k=`의 `fonts`(쓰는 서비스 계정은 `fonts.account`). 폴더에 글꼴을 더 넣었으면 `GET /?k=…&reload_fonts=1`로 다시 받는다(그 인스턴스만 — 다른 인스턴스는 다음에 켜질 때). 2026-12-13 실측: 이 서비스는 기본 Compute 계정이 아니라 `media-billing-reader@gen-lang-client-0592901760.iam.gserviceaccount.com`으로 돈다 — 폴더는 이 계정에 공유함.
- 배포: Cloud Run '저장소 연결'(Cloud Build 트리거). 소스 위치 `/cloudrun-hwp/Dockerfile`, 포함 파일 필터 `cloudrun-hwp/**`. 이 폴더가 바뀔 때만 빌드한다.
- 설정: 지역 us-central1, 메모리 2GiB, CPU 1, 인스턴스당 동시 요청 1, 최대 인스턴스 3, 요청 제한 120초, 환경변수 `HWP_RENDER_KEYS`(게이트키, 쉼표 구분).

## 호출

- `POST /convert?k=<게이트키>&name=<파일명>` — 본문에 파일 그대로(최대 30MB). 성공하면 `application/pdf`(머리글 `X-Convert-Seconds`), 실패하면 JSON `{error}` 422(암호·배포용·여는 데 실패), 415(한글 아님), 413(너무 큼).
- `GET /?k=<게이트키>` — 상태(판, 변환 성공·실패 수).
- 키 없거나 틀리면 401. 로그에 `[gate] caller=<키 식별자>`가 남는다(키 전문은 남기지 않음).

## 시험(2026-12-13)

pyhwp 공개 시료 HWP 34건 중 32건 변환(실패: 암호 문서 1건, 구형 5.0.1.7 시료 1건), HWPX 시료 모두 변환. 1건당 1~3초.

Cloud Run 실서버(us-central1): HWP 2건·HWPX 2건 변환 2.6~8.0초(첫 건이 8초 — LibreOffice·Java 첫 기동), 암호 문서 422, 키 없음 401.

## 1.3.0(2026-12-15) — 수식이 든 한글 문서

수식 개체(hp:equation)가 하나라도 든 한글 문서는 LibreOffice Math가 없으면 H2Orestart가 문서 전체를 열지 못한다("source file could not be loaded"). 문서 읽기 시험 v4 기본계획 HWPX로 작업 공간에서 재현(Math 설치 전 실패, 설치 후 성공 — 수식 스크립트를 a+b로 바꿔도 실패해 스크립트 문제가 아님). `libreoffice-math-nogui`를 넣고, 빌드 때 수식이 든 `warmup-eq.hwpx`를 변환해 PDF가 안 나오면 빌드가 실패하게 했다.

## 1.4.0(2026-12-16) — 구형 Office를 새 형식으로

`POST /convert?…&to=pptx|docx|xlsx` — 구형 이진 형식(.ppt·.doc·.xls)을 새 형식(.pptx·.docx·.xlsx)으로 바꿔 돌려준다(`to` 없으면 전처럼 PDF). 웹 읽기 서버가 `fetch_page`로 구형 .ppt·.doc 첨부를 읽을 때 이 결과를 기존 PPTX·DOCX 읽기로 처리한다(업무 에이전트에 .ppt 첨부가 안 되던 문제). 짝이 맞지 않는 요청(`.doc`에 `to=pptx` 등)은 400. 로컬 시험: 표·발표자 메모가 든 .ppt, 표가 든 .doc 변환 0.3초.
