# hwp-render (Cloud Run)

한글(HWP·HWPX) 첨부를 PDF로 바꾸는 작은 서버. 웹 읽기 서버의 `fetch_page(pdf_pages)`가 한글 첨부의 쪽 그림을 만들 때 부른다.

- 구성: Debian trixie + LibreOffice(Writer) + H2Orestart 0.9.0(한글 문서를 여는 LibreOffice 확장, GPL-3.0) + Noto CJK·나눔 글꼴
- 글꼴: 함초롬·바탕·굴림·돋움·맑은 고딕은 설치할 수 없어 Noto Serif/Sans CJK KR로 바꿔 그린다(`fonts-ko.conf`). 줄바꿈 위치가 한글 프로그램과 조금 다를 수 있다.
- 배포: Cloud Run '저장소 연결'(Cloud Build 트리거). 소스 위치 `/cloudrun-hwp/Dockerfile`, 포함 파일 필터 `cloudrun-hwp/**`. 이 폴더가 바뀔 때만 빌드한다.
- 설정: 지역 us-central1, 메모리 2GiB, CPU 1, 인스턴스당 동시 요청 1, 최대 인스턴스 3, 요청 제한 120초, 환경변수 `HWP_RENDER_KEYS`(게이트키, 쉼표 구분).

## 호출

- `POST /convert?k=<게이트키>&name=<파일명>` — 본문에 파일 그대로(최대 30MB). 성공하면 `application/pdf`(머리글 `X-Convert-Seconds`), 실패하면 JSON `{error}` 422(암호·배포용·여는 데 실패), 415(한글 아님), 413(너무 큼).
- `GET /?k=<게이트키>` — 상태(판, 변환 성공·실패 수).
- 키 없거나 틀리면 401. 로그에 `[gate] caller=<키 식별자>`가 남는다(키 전문은 남기지 않음).

## 시험(2026-12-13)

pyhwp 공개 시료 HWP 34건 중 32건 변환(실패: 암호 문서 1건, 구형 5.0.1.7 시료 1건), HWPX 시료 모두 변환. 1건당 1~3초.

Cloud Run 실서버(us-central1): HWP 2건·HWPX 2건 변환 2.6~8.0초(첫 건이 8초 — LibreOffice·Java 첫 기동), 암호 문서 422, 키 없음 401.
