# web-reader-mcp

웹 검색(`web_search`)과 웹페이지 본문 읽기(`fetch_page`) MCP 서버.

- `fetch_page`: 직접 접속 → Nimble → Tavily 순으로 읽는다. **Nimble·Tavily(유료 경로)로 읽은 본문은 한도 카운터와 같은 Redis에 1시간 보관**해, 같은 주소를 이어 읽을 때(`start`) 다시 렌더링·과금하지 않는다(2026-10-31 — 실측 Nimble 첫 조회 16.1초, 이어 읽기 6.8초. 키 `w:pc:<주소 해시>`, 100만 자 넘는 본문은 보관 안 함, `WEB_PAID_CACHE_SEC`로 시간 조정, `WEB_PAID_CACHE_DISABLED=1`로 끔). 직접 접속·한글 문서는 1초 안팎이라 보관하지 않는다. 검증: `node test/paid-cache.smoke.js`. HWP·HWPX 첨부는 직접 받아 본문과 표(셀·병합을 살린 마크다운 표)로 바꾼다(`lib/hwp.js`). robots.txt가 막은 주소는 이 서버가 어떤 경로로도 읽지 않는다(Nimble·Tavily 우회 없음). 거부 응답은 호출한 쪽에 "브라우저 도구가 있으면 허락을 구하지 말고 먼저 열어 보라, 없으면 다른 공식 게시처 → 원문 미확인 표기 → 주소 안내" 순서를 알려 준다(계정 man-web-access 경로 B와 같은 순서, 2026-10-29).
- `web_search`: Tavily → Nimble(lite). 결과 제목·요약에 질의 단어가 있는 비율이 0.4 미만이면 이상 결과로 보고 한 번씩 다시 검색한다(한글 질의·country 미지정이면 country=south korea, 그래도 낮으면 Nimble). country 기본값은 바꾸지 않는다(한글로 묻는 해외 주제의 현지 출처가 밀릴 수 있음). 응답의 `relevance`·`notes`에 판정과 재검색 내역이 남는다(2026-10-31). 결과마다 Tavily 관련도 `score`를 싣고, 최고 점수가 0.4 미만이면(잠정값) Nimble 검색 결과를 주소 중복 없이 함께 싣고 `max_score`를 붙이며, 합친 Nimble 결과 중 어느 하나도 질의 단어의 70% 이상을 담지 못할 때만 경고 문장을 붙인다(맞아 보이면 경고 없이 그대로 답하게 한다. 단어가 여러 결과에 흩어진 경우는 인정하지 않는다) — 호출한 쪽은 핵심어·표기를 바꿔 추가 검색(최대 2회)하고, 그래도 낮으면 묻지 않고 '찾지 못함'과 시도한 검색어를 답에 적는다.
- `web_search`의 `engine`·`depth`(2026-11-04): `engine="nimble"`이면 Nimble 검색부터 부른다(실패·0건이면 Tavily로 대체) — 기관 보도자료·회사 뉴스룸 같은 공식 원문 찾기용. 실측 주제 11개에서 Nimble lite는 모든 주제에서 공식 원문을 잡았고 Tavily basic은 4개였다. `depth="advanced"`는 Tavily 심화 검색(기본 basic) — 결과 묶음이 basic과 달라 공식 원문이 안 잡힐 때 한 번 더 부르는 용도. Nimble 검색은 한글 질의·`region=kr`이면 `country=KR`·`locale=ko`, `country`(영문 국가명)를 주면 두 글자 코드로 바꿔 보낸다(기본 접속 국가가 미국이라 국가를 주지 않으면 미국·지난해 자료가 1위로 오는 일이 있었다).
- `fetch_page`의 `direct_only`(2026-11-04): `true`면 무료 직접 접속만 하고, 직접 읽지 못하면 대체 경로(Nimble·Tavily — 유료·사람별/월 한도 차감) 없이 실패를 돌려준다. 계정 채팅이 기관 보도자료·결정문·공시 원문을 `WebFetch`(요약)보다 먼저 본문 전체로 읽을 때 쓴다 — 에이전트 사용자와 함께 쓰는 유료 한도를 줄이지 않게.
- `fetch_page` 2차 개선(2026-11-07) — 무료 직접 접속에서 읽는 범위를 넓혔다.
  - 첨부 파일: PDF(`unpdf`, 글자 조각 좌표로 줄을 다시 세우고 넓은 간격은 ` | `, 여러 쪽에 되풀이되는 머리말·꼬리말 제거)·DOCX·XLSX(시트별 표, 날짜 서식, 병합 칸, 앞 2,000행·60열)·PPTX를 서버에서 글로(`lib/docs.js`). 종전에는 PDF는 유료 경로로만, DOCX·XLSX는 못 읽었다. 글자가 없는 스캔 PDF는 서버에서 글자 인식(OCR, `lib/ocr.js` — tesseract.js 7 WASM, `assets/tessdata`의 kor·eng·jpn best_int)으로 읽는다: 쪽 그림을 약 180dpi로 그려 10쪽씩(50초 한도) 인식하고, 쪽마다 신뢰도를 붙이며, 이어 읽기는 주소 끝 `#ocr=N`. 언어는 .jp 주소 jpn+eng, .kr 주소 kor+eng, 그 밖 eng+kor. 숫자·이름이 틀릴 수 있어 결과 머리에 원문 대조 안내를 붙이고, 결과는 1시간 보관한다. 인식이 실패하면 종전처럼 대체 경로(Tavily)와 쪽 그림 안내로 넘긴다. 구형 xls는 SheetJS로, 구형 doc·ppt는 변환 서버(cloudrun-hwp `to=docx|pptx`)로 새 형식으로 바꿔 읽는다(2026-12-16).
  - PDF 표 칸 복원(`lib/pdftable.js`, 2026-11-07): 쪽의 그리기 명령에서 테두리선을 읽어 칸 격자를 다시 만들고, 글자를 칸에 넣어 마크다운 표로 낸다. 가로 테두리 없이 여러 행이 한 칸에 든 경우는 같은 모양 줄(시각·숫자)로 하위 행을 나눈다. 칸을 확실히 복원하지 못한 표(테두리가 일부 열에만 있음·세로 테두리 없는 열이 섞임·병합 칸 모양 이상·행 분리 불확실·글자가 경계에 걸침)와 테두리 없는 숫자 표는 `[표 확인 필요 — …]`로 감싸 내고 머리말에 다음 경로(같은 게시물 HWP·HWPX·엑셀 → `pdf_pages` 쪽 그림 → 문서뷰어·보도자료 HTML·공시 원문 → '원문 표 미확인')를 적는다. 결과의 `table_check`에 복원 표 수와 확인 필요 쪽이 있다. 일본어·중국어 PDF는 CMap(`assets/cmaps`, pdf.js 배포본)으로 글자 누락을 막는다.
  - 칸 복원 보강(2026-11-07 2차): 점선·파선 칸 구분(점 조각 수백 개)을 선으로 잇는다. 항목 열에만 세로선이 없는 표(가로선이 더 넓음)는 가로선 끝에 보이지 않는 경계를 더해 복원하고, 표 위 윗선과 사이의 머리글 줄(글자가 모두 한 열 안에 드는 줄)을 머리글 행으로 붙인다. 항목 열이 세로 병합 칸이고 그 안 줄들이 옆 값 줄과 높이가 맞으면 줄마다 한 행으로 다시 짠다(자본변동표). 띠보다 위의 숫자 없는 제목 줄은 따로 한 행. 한 칸에 값만 있는 줄이 둘 이상 쌓였거나 글자 조각 하나에 값 둘이 붙어 있으면 '확인 필요'로 돌린다.
  - `pdf_pages`(쪽 번호 최대 3개): PDF 해당 쪽을 그림(PNG, `@napi-rs/canvas`)으로 함께 돌려준다. 그림을 볼 수 있는 계정 채팅용이며, 글만 읽는 업무 에이전트에는 쓸모가 없다. 커넥터가 옛 도구 정보를 들고 있어 `pdf_pages` 인자를 지우고 보내는 경우가 있어(2026-11-07 실측), 주소 끝 `#page=N`(쉼표로 3쪽까지)도 같은 요청으로 받는다. 쪽 그림을 그릴 때 문서에 글꼴이 들어 있지 않으면 `assets/fonts`의 Noto Sans KR·JP(OFL)로 대신 그려 일본어·한국어가 네모(□)로 깨지지 않게 한다.
  - 검증(2026-11-07): 국내 보도자료 PDF·HWP 45짝에서 숫자 행 95개 중 92개가 HWP 정답과 일치(나머지 3개는 HWP의 보이지 않는 칸 경계 차이), 해외 IR(도요타 영·일, 지멘스, BMW 2종, 삼성, 현대차 인도)은 복원 못 한 표가 모두 확인 필요로 표시됨. 2차 보강 후 국내 숫자 행 106개 중 104개 일치, 지멘스 실적 보도자료 표 23개 모두 복원(쪽 그림과 대조). 시험: `node --no-experimental-require-module test/pdf-table.smoke.js`.
  - HTML: 정규식 변환을 표준 파서(`parse5`로 정리 → `linkedom`)로 바꿨다(`lib/html.js`). 속성 값 안의 `>`가 본문에 새던 문제, DOCTYPE 앞 공백·조건부 주석 페이지에서 본문이 비던 문제, 표 칸이 원본 줄바꿈대로 갈리던 문제를 고쳤다. 표는 colspan·rowspan을 살린 마크다운 표(1열·중첩·아주 긴 칸이면 배치용 표로 보고 문단으로).
  - 기사 표시(og:type=article·JSON-LD Article류)가 있으면 Readability로 본문만 고른다(메뉴·많이 본 기사 제외, 응답 `mode: "article"`). 단 본문 쪽 자료 표(5행 이상)가 빠지면 쓰지 않는다(위키백과 국가 목록 표가 지워진 실측).
  - 본문이 거의 없으면 페이지 내장 데이터(JSON-LD articleBody·Next.js·Arc `Fusion.globalContent` 등)에서 글을 꺼내고(`mode: "data"`), 그래도 없으면 같은 사이트 iframe을 최대 2개 따라간다(`mode: "iframe"`, robots·주소 안전 확인 동일).
  - '본문 없음' 판정 추가: 800자 미만인데 줄의 80% 이상이 25자 미만(메뉴만 온 화면), 500자 미만인데 noscript에 "자바스크립트 필요" 문구. 종전에는 머리말만 1,394자 온 페이지를 성공으로 돌려줬다.
  - 검증: `node test/fetch-v2.smoke.js`(합성 사례 14개). 실제 주소 비교는 프로젝트 기록 「웹읽기-fetch_page-2차개선-…」.
- 계정 커넥터가 직접 부르고, 업무 에이전트 중계 서버(`agent-relay-mcp`)도 백엔드로 부른다. 중계 서버를 내려도 이 서버는 독립적으로 동작한다.

## 환경변수
| 이름 | 용도 |
|---|---|
| `MCP_GATE_KEYS`, `MCP_GATE_MODE` | 접근 게이트(sys-mcp-gatekey) |
| `TRUSTED_RELAY_LABELS` | `X-Relay-Caller` 헤더를 믿는 게이트키 식별자(기본 `relay`) |
| `TAVILY_API_KEY`, `NIMBLE_API_KEY` | 대체 읽기·검색 |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | 사람별 하루 한도·Nimble 월 한도 카운터(Upstash Redis) |
| `WEB_SEARCH_DAILY`, `WEB_PAID_FETCH_DAILY`, `NIMBLE_MONTHLY_MAX` | 돈이 드는 경로의 한도(기본 사람별 하루 검색 60·대체 읽기 40, 서버 전체 월 Nimble 5000) |
| `WEB_REPEAT_MAX`, `WEB_REPEAT_WINDOW_SEC` | 같은 주소·같은 위치 반복 허용(기본 10분에 5회) — 직접 읽기·HWP 읽기는 횟수로 세지 않고 이것만 본다 |
| `WEB_BURST_PER_MIN`, `WEB_BURST_EXEMPT` | 사람별 1분 호출 상한(기본 60)과 제외 키 식별자(기본 `koo`) |
| `WEB_ADMIN_LABELS` | 관리자 전용 도구 `web_vendor_usage`를 보고 부를 수 있는 키 식별자(기본 `koo,relay`) |
| `NIMBLE_KEY_ID`, `NIMBLE_PERSONAL_KEY_ID` | Nimble 사용량의 키 id(32자리 소문자 16진수 — 키 자체가 아님). 이 서버 전용 키와 사용자 본인 키를 구분해 표시. 없으면 전용 키는 서버 월 카운터로 추정 |
| `WEB_DAILY_EXEMPT` | 사람별 하루 한도(검색·대체 읽기)를 적용하지 않는 키 식별자(기본 `koo`). 횟수는 그대로 세고, 서버 전체 월 Nimble 한도는 똑같이 적용된다 |

## 글자 인식 보강 (2026-12-04 — 구글 Cloud Vision·위치 상자·그림)

- `lib/gvision.js`: 구글 Cloud Vision `DOCUMENT_TEXT_DETECTION`. 키는 환경변수 `GOOGLE_VISION_API_KEY`(값은 코드·문서에 적지 않음).
  요금은 1,000쪽당 1.5달러, 매월 처음 1,000쪽 무료. 이 서버가 쪽 수를 센다 — `gv:<YYYY-MM>`(월 합계), `gv:<YYYY-MM>:callers`(호출자별), 보관 400일.
- 엔진 선택: `auto`(기본) — 무료 tesseract로 읽고 신뢰도가 `OCR_LOW_CONF`(기본 70) 미만인 쪽만 구글로 다시 읽는다. 단 이번 달 합계가 `GV_AUTO_LIMIT`(기본 = `GV_HARD_LIMIT` 5000쪽 — 2026-12-04 사용자 결정, 그 전에는 무료분 1000쪽) 미만일 때만. `prefer_google`(번역 서버 기본) — 그 한도 안이면 처음부터 구글.
  `google` — 처음부터 구글(호출자가 고른 경우, `GV_HARD_LIMIT` 기본 5000쪽에서 멈춤). `tesseract` — 무료만.
- `fetch_page`: 인자 `ocr_engine`(auto·tesseract·google). 스캔 PDF 쪽 표시에 엔진(구글)을 붙인다. 그림 주소(PNG·JPEG·WEBP·BMP·TIFF·GIF)도 글자 인식해 읽는다.
- 새 도구 `ocr_layout`: 그림 한 장(base64)의 줄·낱말 글과 위치 상자(픽셀)·신뢰도. `sparse=true`는 도식·차트처럼 글이 흩어진 그림. 번역 레이아웃 MCP가 스캔 쪽·그림 속 글자를 제자리에 바꿔 넣을 때 부른다.
- 사용량: `web_vendor_usage`(current)의 요약 표에 'Google Vision 글자 인식' 행(이번 달 쪽 수·무료분 대비·월말 추정·예상 금액) — 운영 현황 대시보드가 같은 요약 표를 보여 준다.

## PDF 표 다시 읽기 — LlamaParse (2026-12-05 사용자 결정)

- `fetch_page`·변환 입구가 PDF 표 칸을 확실히 복원하지 못한 쪽(`[표 확인 필요]`)만 LlamaParse로 다시 읽어, 그 쪽 전체를 `[표 다시 읽음 — 쪽 N …] … [다시 읽음 끝]`으로 바꾼다(`lib/llamaparse.js` `reparse`, `lib/web.js` `reparseTables`). 새 도구는 없다 — 인자 `table_reparse`(auto 기본 · off · cost_effective · agentic).
- 스캔 PDF의 표(2026-12-05): 글자 인식 글은 표의 칸을 복원하지 못한다. 인식한 쪽 가운데 숫자가 많은 쪽(숫자 토큰 12개 이상·전체 토큰의 25% 이상)만 LlamaParse(상위)로 다시 읽어 `[표 다시 읽음 — 쪽 N: 스캔 쪽의 표…]`로 앞에 싣고, 글자 인식 글은 `[글자 인식 글(대조용)]`으로 뒤에 남긴다. 표 머리에 '글자 인식에는 있고 이 표에는 없는 숫자'를 적어 빠진 숫자를 바로 볼 수 있게 한다. `table_reparse=off`·크레딧 부족이면 글자 인식 글만. 숫자가 적은 글 위주 표(논문 표 등)는 대상이 아니다. 시험: 공개 실적 자료 2쪽(BMW 분기 손익계산서·삼성전자 요약재무상태)을 스캔처럼 만든 것 — 원문 글자 층의 세 자리 이상 숫자 65·52개가 다시 읽은 표에 모두 있음(로컬, 무료 인식 + LlamaParse).
- 지어낸 표 빼기(2026-12-05): LlamaParse가 다시 읽은 결과의 표 가운데 숫자(두 자리 이상)가 4개 이상이고 그 절반 넘게 원문 글(글자 층·글자 인식 글)에 없는 표는 빼고 `[표 1개 뺌 — …차트를 눈대중으로 읽은 값으로 보임]`을 남긴다(`dropInventedTables`, 글자 있는 PDF·스캔 PDF 공통). 원인: 스캔 검사 결과지(공개 표본 camelot `image.pdf`)에서 상위 단계가 나이별 기준 곡선 차트를 'Age | Lower | Upper' 표로 지어냄 — 같은 쪽의 실제 표 12행은 그림과 같았다. 2026-12-09: 값 칸만 견주도록 고침 — 머리 행(열 이름)과 첫 열(행 이름 '25 Q3 같은 분기·연도)은 차트 축 이름이라 원문 글에도 있어, 이것까지 세면 눈대중 값 표가 남았다(SK하이닉스 3Q26 IR 17쪽 낸드 응용처 표: 값 7개 중 4개가 원문 글에 없는데 행 이름 숫자 덕분에 통과 → 계정·에이전트 답변 모두 SSD 비중 62→74→77%를 공시 숫자처럼 씀). 같은 PDF의 실제 표(7·15·16쪽, 17쪽 제품별 비중)는 그대로 남음.
- 단계: 대상 쪽의 글이 적으면(쪽당 700자 미만 — 슬라이드·차트형) 상위(agentic, 쪽당 약 10크레딧), 아니면 표준(cost_effective, 약 3크레딧).
- 무료 안에서만: 계정 잔액이 `LP_RESERVE`(기본 1,000크레딧) 아래로 내려가게 되면 부르지 않고 `[표 확인 필요]` 그대로. 한 번에 `LP_MAX_PAGES`(기본 12쪽), 기다림 `LP_WAIT_MS`(기본 60초), 끄기 `LP_TABLES=off`. 결과는 파일 해시로 24시간 보관(`lp:` 키).
- 키: Vercel 환경변수 `LLAMA_CLOUD_API_KEY`. 잔액은 `web_vendor_usage` 요약의 'LlamaParse 문서 읽기' 행.
- 실측: BMW 1분기 실적 슬라이드 4쪽(상위)·삼성전자 3분기 실적 자료 8쪽(표준, 한글) — 쪽 그림과 대조한 표(BMW 7쪽, 삼성 6·13쪽)의 값 일치. 상위 단계가 차트의 증감률을 빠뜨린 사례가 있어 '근거 숫자는 원문 대조' 문구를 붙인다.
- 스캔 표의 칸 위치(granular_bboxes)는 일부 칸만 온다(한글 표 56칸 중 27칸, 긴 글 열은 빠짐) — 번역 서버 스캔 표 배치에는 쓰지 않는다.

## 글자 인식 기본 = prefer_google (2026-12-04 사용자 결정)

- `fetch_page`(스캔 PDF·그림 주소)와 브라우저 변환 입구(`/api/convert`, 구글 사용량 호출자 `convert`)의 글자 인식 기본 엔진을 `auto` → `prefer_google`로 바꿈 — 번역 서버와 같다. 이번 달 구글 사용이 `GV_AUTO_LIMIT`(기본 = `GV_HARD_LIMIT` 5,000쪽, 처음 1,000쪽 무료) 안이면 쪽마다 구글로 먼저 읽고, 넘거나 구글이 실패하면 무료 인식(tesseract).
- 근거(실측): 실제 스캔은 무료 인식 신뢰도가 85~90으로 나와 `auto`(신뢰도 70 미만·한글 낱자 띄어 읽기일 때만 구글)로는 구글로 거의 넘어가지 않았다. 미국 국립기록원 스캔 — 무료 인식이 전문 번호 'IN 944357'을 'DEON UL'로, '1950'을 '1550'으로 읽음(구글 정확). 한글 스캔 1쪽 — 틀린 글자 무료 8.3%, 구글 0.9%.
- `ocrPdf`는 구글로 먼저 읽는 쪽에서 무료 인식 엔진을 띄우지 않는다(필요할 때만 준비). 보관본 열쇠에 엔진을 붙여 예전 `auto` 결과를 다시 쓰지 않는다.
- `ocr_layout`의 기본 엔진도 `prefer_google`(번역 서버는 원래 명시해 부름).
- 무료 인식 쪽 수는 세지 않는다(구글만 `gv:<YYYY-MM>`).

## 경로별 사용 기록 (2026-11-07)

호출마다 누가(게이트키 식별자, 중계 서버 경유면 X-Relay-Caller) 어느 쪽에서(account = 계정 커넥터, agent = 업무 에이전트 중계 서버) 불렀는지와, 그중 유료 경로(Tavily search·extract, Nimble search·extract) 요청 수를 하루 단위로 센다. 질문·주소·본문은 남기지 않는다.

- 키: `wu:<날짜>:callers`(집합), `wu:<날짜>:<caller>`(해시 — 필드 `<channel>|tool.<도구>`, `<channel>|tavily.search` 등, 실패는 `#err`)
- 보관: `WEB_USAGE_RETENTION_DAYS`(기본 90일)
- 조회: 업무 에이전트 중계 서버의 관리자 도구 `relay_usage`(group_by `web_paths`) — 같은 저장소를 읽는다
- Nimble 브라우저 렌더 재시도(본문이 얇아 한 번 더)는 외부 요청 2건으로 센다(Nimble 과금 단위와 같음). 유료 본문 캐시로 답한 호출은 외부 요청으로 세지 않는다

## 회사 측 사용량 (2026-11-09, 관리자 전용 도구 `web_vendor_usage`)

이 서버 기록에는 계정 채팅에서 Tavily·Nimble 커넥터를 직접 부른 사용량이 없다(각 회사 서버로 바로 가므로). 그래서 회사가 집계한 이번 달 사용량을 불러와 나눠 보인다.

- Tavily `GET /usage`(전용 키): 계정 전체(플랜+종량제) 크레딧, 전용 키 크레딧, 그 차이(커넥터 직접 호출 등). 단위는 크레딧
- Nimble `GET /v2/usage?group_by=api_key`(이번 달 UTC): 계정 전체 요청을 전용 키·본인 키·키 없는 요청(커넥터·대시보드)·그 밖으로. 무료 제공 5,000은 계정 전체 기준이고 **매월 초기화가 아니라 처음 한 번 주는 체험분(누적)으로 본다**(2026-11-10 — Nimble 문서 Pricing은 "Get started with 5,000 free web pages", 마케팅 가격 페이지만 "per month"로 적어 엇갈려 보수적으로). 요약의 '누적 사용'은 `/v2/usage?group_by=time&granularity=month`로 받은 최근 12개월 합이고 사용률·과금 사용·'월말 누적 추정'(누적 − 이번 달 + 이번 달 월말 추정)을 이것으로 낸다. `NIMBLE_FREE_MODE=monthly`면 이번 달 기준. Tavily 무료 1,000크레딧은 매월 새로 주어진다(Tavily 문서 Credits & Pricing "1,000 free API Credits every month"). 이 서버의 `NIMBLE_MONTHLY_MAX`는 전용 키 몫만 센다. **결제 상태(2026-11-10)**: `GET https://api.nimbleway.com/api/v1/account/remaining-credits`(같은 키 Bearer로 됨, 실측)로 선불 충전 잔액(`remaining_credits`, 달러)·이번 결제 주기 사용액(`spent_credits`)·충전액(`used_top_up`)·주기(`billing_period_start/end` — 충전일 기준 한 달)·이월·자동 충전을 받아 요약 Nimble 행('과금 방식'·'충전 잔액'·'충전액'·'주기 사용액'·'주기 끝 예상 사용액'(사용액 ÷ 지난 날수 × 주기 날수)·'주기 시작/끝'·'주기 요청')과 일별 저장(`nimble_billing`)에 넣는다. 이 계정은 선불 충전이라 요청마다 정가로 잔액에서 빠지고, 이 응답에는 무료 건수가 없다. 사용량 API(`/v2/usage`)의 `cost_usd`는 검색(lite·fast) 비용을 0으로 줘 결제 금액보다 작다(2026-10-27~11-10 실측: 사용량 API $0.07, 결제 $0.24). **사용처별 추정 금액(view=estimate, 2026-11-10)**: 결제 주기 시작부터 `/v2/usage?group_by=api_key&group_by=configuration`의 성공 건수 × 단가(1건당 — 검색 lite $0.0011·standard $0.005·fast 추정 기본 $0.0063(`NIMBLE_PRICE_SEARCH_FAST`, 1,000건당 달러), 읽기 $0.001(파일 변환은 light +$0.0025·pro +$0.0075), 템플릿 $0.003, 에이전트 low $0.025·medium $0.1·high $0.5·xhigh $2 — Nimble 문서 Pricing). 출처는 키 없음 = 계정 채팅 Nimble 커넥터, 전용 키 = 웹 도구 서버(이 서버의 경로 기록 nimble.search·nimble.extract 비율로 계정 웹 도구 커넥터/업무 에이전트 사용자별로 다시 나누고 남는 몫은 '경로 미분류'), 본인 키 = 공공데이터·건설 서버. 추정 합계·실제 차감액·차이와 fast 역산 단가((실제 − 문서 단가 항목) ÷ fast 건수)를 주고, `wvp` 해시(필드 = 주기 시작일)에 주기별로 덮어써 view=periods로 주기별 추정 vs 실제를 본다(예약 저장 때도 기록). Tavily 요약 행에 '종량제 금액'(종량제 크레딧 × $0.008)
- 함께 이 서버 경로별 호출(이번 달 한국시간)을 붙인다. 도구 목록에는 `WEB_ADMIN_LABELS` 키에만 나온다. 중계 서버는 `relay_usage`(group_by `web_vendor`)에서만 부른다
- `view`: `current`(기본 — 이번 달 합계·출처별), `daily`(지난달 1일부터 날짜별 — Nimble은 회사 일별 집계, Tavily는 저장한 누적값의 전날 대비 차), `monthly`(월별 — Tavily는 그 달 마지막 저장값, Nimble은 회사 월 합계)
- 일별 저장: Tavily는 청구 주기 누적값만 주므로 날마다 누적값을 `wv:<YYYY-MM>` 해시(필드 = 한국시간 날짜)에 저장한다. Vercel 예약 실행 `api/vendor-snapshot`(vercel.json crons, 매일 UTC 14:10 = 한국시간 23시대)과 `web_vendor_usage` current 조회 때마다 저장(같은 날은 덮어씀). 보관 `WEB_VENDOR_SNAPSHOT_DAYS`(기본 400일). 저장 시작 전 날짜·달의 Tavily 값은 없다

## 거래소 해설 쪽 읽기 `lib/krxguide.js` (2026-12-26)
- regulation·listing.krx.co.kr 쪽은 본문 앞에 메뉴 글이 약 13,700자 붙어 업무 에이전트(결과 약 14KB)가 본문을 못 받았다 → `article.body-content`만, 탭 쪽은 탭 내용까지, `/contents/COM/Sitemap.jsp`는 묶음별 목차(약 5,300자)로 준다
- 직접 접속이 403이면 Nimble 정적 드라이버(vx6). 첨부 PDF는 주소만 알린다. 시험 `node test/krx-guide.smoke.js`

## 거래소 제도 해설 수집 입구 `POST /api/krx-pages` (2026-12-26)
- `krx-regulation-mcp`의 GitHub 자동 작업(`recrawl.yml`)이 regulation.krx.co.kr 해설 쪽을 받는 통로. 그 사이트가 서버 직접 접속을 거절(HTTP 403)해 Nimble(vx6 — 화면 그리기 없음)로 받는다. Nimble 키는 이 서버에만 둔다
- 인증: GitHub Actions 신원 토큰(OIDC, `lib/gha-oidc.js`) — `Sejin-Koo/krx-regulation-mcp`의 예약·수동 실행만. 비밀값 등록 없음
- 해설 쪽(`/contents/RGL/…jsp`)과 사이트맵만, 한 번에 10쪽, 한 달 `KRX_PAGES_MONTHLY_MAX`(900)쪽. 월 Nimble 한도에도 함께 센다. 사용 기록 이름 `krx-collect`
- 시험: `node test/krx-pages.smoke.js`

## 2026-11-07 검색·읽기 보강 (search-upgrades)
- `web_search`: `start_date`·`end_date`(YYYY-MM-DD, Tavily 기간 필터 + 결과 게시일로 사후 점검 — 게시일 없는 결과는 남기고 안내), `exact_phrase`(최대 3개, Tavily `exact_match`, Nimble 결과는 제목·요약에 문구가 있는지 사후 점검). Tavily 결과에 게시일(`include_published_date`)을 항상 받는다.
- `fetch_page` 엑셀 바이너리·구형 엑셀(2026-12-01): XLSB(zip 안 xl/workbook.bin)와 구형 XLS(OLE)를 SheetJS(CDN 0.20.3 — npm 0.18.5는 조작 파일 처리 취약점이 있어 쓰지 않음)로 읽어 셀 서식이 적용된 값(백분율 등)으로 시트별 표를 만든다. 오피스 문서 틀([Content_Types].xml)인데 읽지 못하는 형식은 압축 묶음으로 풀지 않는다. 첨부 파일 이름이 UTF-8로 깨지면 CP949로 다시 읽는다. 시트가 4개 이상이면 맨 앞에 시트별 start 목차. 검증: `node test/xlsb.smoke.js`.
- `fetch_page` 압축 묶음·엑셀 서식(2026-12-01): 첨부가 ZIP 묶음이면 안의 PDF·한글·오피스·txt·csv 문서를 하나씩 읽어 `### 파일 N: 이름` 아래에 잇는다(맨 앞에 파일별 시작 위치 start 목차, CP949 파일 이름, 맥 찌꺼기 제외, 문서 30개·파일 20MB·합계 60MB·안의 묶음 한 단계 상한). 엑셀은 백분율 서식 칸을 %로, 지수 표기 값을 일반 소수로 낸다. 받은 첨부가 글로 바꿀 수 없는 바이너리(실행 파일·그림 등)면 Nimble·Tavily도 파일을 읽지 못하므로 유료 대체 경로를 부르지 않고 바로 실패를 돌려준다(스캔 PDF는 예외). 검증: `node test/archive.smoke.js`.
- `fetch_page` 묶음에서 문서 하나만 읽기(2026-12-22): 묶음 전체 읽기는 문서 30개·합계 60MB까지라, 넘친 문서는 이름을 모두 알리고(전에는 앞 10개만) `zip_entry=파일 이름`(또는 주소 끝 `#entry=파일 이름`)이면 그 문서만 글로 읽는다. 안의 묶음(zip·7z·rar) 한 단계까지 찾고, 정확한 경로 → 끝 이름 → 띄어쓰기·대소문자 무시 → 이름 일부 순으로 맞춘다. 여럿이 맞으면 고르지 않고 후보를 돌려준다. 번호·`이름#번호`는 전과 같이 그림. 전에는 이름을 넣고 쪽을 안 주면 PDF 1쪽 그림이었으나 이제 글이다(쪽 그림은 `pdf_pages`를 함께). 검증: `node test/archive-entry.smoke.js`.
- `fetch_page` 깨진 파일 글 거르기·문서 주소 다시 받기(2026-12-22): 대체 경로가 문서 바이트를 글자로 바꿔 돌려주면(OLE·ZIP·PDF 머리, 제어·대체 글자 비율) 본문으로 쓰지도 보관하지도 않는다. 문서 확장자 주소는 직접 접속이 시간 초과면 한 번 더 받고 Nimble은 건너뛴다(실측: 해관총서 xls가 간헐로 시간 초과 → Tavily가 깨진 글을 '성공'으로 줌). 한국인터넷진흥원 게시판 첨부 단추(fnPostAttachDownload)의 주소 틀을 넣었다. 시험 `test/binary-fallback.smoke.js`.
- `fetch_page` 문서 안 그림(2026-12-13, `lib/docimg.js`): 워드·파워포인트·엑셀·한글(HWPX·HWP 5) 문서를 글로 바꿀 때 본문에 넣은 그림 자리에 `[이미지 N]`, 차트 자리에 `[차트 N]`을 넣고 머리 안내에 개수를 적는다(결과 `doc_images`). 전에는 그림이 말없이 빠졌다(그림이 든 워드 → 글만, 표시 없음). `zip_entry=N`(또는 주소 끝 `#entry=N`)이면 그 그림을 그림으로 돌려준다 — 번호는 문서에 처음 나온 순서, 같은 그림은 같은 번호, 머리말·꼬리말 그림은 세지 않음, 호환용 대체 내용(mc:Fallback)은 건너뜀. HWP 5는 DocInfo의 BIN_DATA 목록과 그리기 개체의 그림 레코드(71바이트 위치 BinData 번호 — pyhwp 시료로 확인)로 찾는다. 묶음 안 문서의 그림은 `zip_entry='파일 이름#N'`. EMF·WMF·TIFF 그림은 보여 줄 수 없다고 알린다. **차트 값(같은 날 추가)**: 문서에서 만든 차트(워드·파워포인트·엑셀 차트 파일 chartSpace)는 `[차트 N — 종류: 제목 (축 제목)]` 아래에 파일에 저장된 값(numCache·strCache·여러 단계 항목·분산형 X값·거품 크기)을 '항목 | 계열…' 표로 넣는다(백분율·날짜 서식 반영, 항목 300·계열 30 상한). 값 저장이 없는 엑셀 차트(openpyxl 등)는 c:f가 가리키는 칸(숨긴 시트 포함)에서 읽고, 그래도 없으면 '(파일에 저장된 값 없음)'. 차트 이름공간 접두어가 다른 파일도 c:로 맞춰 읽는다. HWPX는 hp:chart chartIDRef → 꾸러미 안 chartSpace로 가정해 읽는다(실물 HWPX 차트로는 아직 확인 못 함). HWP 5 차트(OLE 개체)는 읽지 않는다. 검증: `node test/doc-images.smoke.js`.
- `fetch_page` EMF·WMF 그림 속 글(2026-12-14, `lib/vectortext.js`): 엑셀 표·차트를 복사해 붙인 문서 그림은 대부분 EMF이고 그 안에 숫자·글자가 글자 기록(EMR_EXTTEXTOUTW, 없으면 EMF+ DrawString / WMF는 META_EXTTEXTOUT·TEXTOUT, CP949)으로 남아 있다. 그 기록의 장치 좌표 경계로 줄을 묶고(세로 가운데가 글자 높이 절반 안), 줄 안에서 떨어진 글은 ' | '로 나눈다(붙은 글은 이음 — 단 숫자끼리는 나눔). 칸이 가장 많은 줄(4칸 이상)을 열 기준으로 삼아, 같은 표 덩어리(줄 간격 2.5배 안) 안의 칸이 적은 줄은 순서를 지키는 배정(가운데 거리 합 최소)으로 열 자리에 놓아 빈 칸을 남긴다. 결과는 `[이미지 N]` 바로 아래 `[이미지 N — 그림 속 글(EMF…)] … [그림 속 글 끝]`(그림당 160줄·9,000자, 문서당 약 4만 자), 결과 `vectorImages`, 머리 안내에서 해당 그림은 '보여 줄 수 없는 형식'에서 빠진다. `zip_entry=N`으로 EMF·WMF를 달라고 하면 그림 대신 같은 글을 돌려준다. 계기: 2026-12-14 성과보고 PPT — 핵심 수치 표 9개가 전부 EMF라 계정·에이전트 모두 쪽 그림 6장을 눈으로 읽었다. 차트 그림은 눈금·범례·값 표시가 섞인다. 검증: `node test/vector-text.smoke.js`.
- `fetch_page` 그림 있는 PDF 쪽·SmartArt·도형·Office 쪽 그림(2026-12-13 같은 날): ① PDF에서 큰 그림(쪽 면적 3% 이상, 여러 쪽에 같은 크기·자리로 되풀이되는 로고 제외)이나 도형이 많은 쪽(표 없는 쪽에 25개 이상 — 실측 꺾은선 차트 쪽 57, 글만 쪽 3), 그림 캡션이 있는 쪽을 `[이 쪽에 그림·차트가 있어 보인다 …]`·★ 안내·`figure_pages`로 알린다(전에는 캡션만 글로 나오고 알림 없음). ② 워드·PPT SmartArt(diagrams/data) 글을 `[도식 N]` 아래 계층 목록으로, PPT·엑셀 연결선(stCxn·endCxn)을 '도형 A → 도형 B'로, 엑셀 시트 위 도형·글상자 글을 넣는다. ③ 워드·파워포인트·엑셀 주소에 `pdf_pages`를 주면 Office 화면 확인 서버(office-render-mcp)를 서버끼리 불러(열쇠 `OFFICE_RENDER_KEY` — 그 서버 `MCP_GATE_KEYS_EXTRA`에 같은 값) 마이크로소프트 Office가 그린 쪽 그림을 돌려준다(3MB 이하 파일째, 넘으면 주소, JPEG 110dpi, 한 번에 3쪽). 파일은 사용자 개인 OneDrive를 잠깐 거쳐 바로 지워진다(사용자 결정). 한글 문서 쪽 그림은 아래 cloudrun-hwp(2026-12-13 추가).
- `fetch_page` 한글 문서 보강(2026-12-13 같은 날): 구형 한글(HWP 5) 그리기 개체 안 글상자·도형 글을 `[도형 글: …]`, 개체·표 캡션을 `[캡션: …]`으로(전에는 말없이 빠지거나 표 칸에 섞임 — pyhwp 시료 textbox·shaperect·table-caption으로 확인), 수식(eqed·EQEDIT 스크립트)을 `[수식: …]`으로(시료 없음 — 글이 정상일 때만). HWPX 수식(hp:script)·연결선(hp:connectLine startPt·endPt subjectIDRef → 도형 instid, 화살표 headStyle·tailStyle)을 글로. HWPX 차트는 한컴 저장 시료(hwpxlib 말뭉치 HwpxTest1)로 값 표 확인. 검증: `node test/doc-images.smoke.js`, pyhwp 시료 36건 중 34건 읽음(나머지 2건은 암호·배포용 — 종전과 같음).
- `fetch_page` '본문 없음' 판정의 사이트별 자동 교정: 자바스크립트 안내 없이 글이 짧기만 한 페이지(softThin)를 유료 경로로 넘겼는데 유료 결과가 더 풍부하지 않으면(1.5배 미만 또는 300자 미만 차이) 그 사이트에 '짧은 글 정상' 표시를 쌓고, 2회 이상이면 이후 유료 경로 없이 직접 결과를 쓴다. 유료 쪽이 확실히 풍부했던 사례가 나오면 표시를 지우고 30일간 교정하지 않는다. 유료 경로가 모두 실패하면 짧은 직접 결과라도 돌려준다.
- PDF 밑줄형 표(BMW 분기보고서처럼 칸마다 밑줄만 있는 표): 틈 10pt 이하로 이어진 밑줄 3개 이상이 3행 이상 같은 모양이면 표로 짠다. 왼쪽 밑줄 없는 항목명 열·위쪽 밑줄 없는 행과 열 이름 줄을 붙이고, 열 이름 줄이 없으면 확인 필요. 각주 위첨자 숫자("2,480"+"¹")는 위첨자 문자로 바꿔 숫자에 붙지 않게 한다. 강조 배경 사각형(세로선 2개 묶음)은 표로 보지 않는다.

## 한글 첨부 쪽 그림용 변환 서버(cloudrun-hwp, 2026-12-13)

- `fetch_page` 한글(HWPX) 화면 밖 정보(2026-12-16): 글 맨 앞 `[문서 정보]`(content.hpf의 제목·지은이·키워드·마지막 저장한 사람 등)·`[머리말·꼬리말]`(본문 줄에 섞지 않음), 본문 `~~취소선~~`·`[흰 글씨: …]`(짙은 배경 칸·글상자 안은 제외)·`바탕 글[덧말: …]`(전에는 바탕 글까지 빠짐)·`[삭제됨(작성자, 날짜): …][추가됨(…): …]`·`[글](주소)` 하이퍼링크·`[숨은 설명: …]`·`[각주 N]`·`[미주 N]`·`[메모 N]`, 글 끝 `[각주]`·`[미주]`·`[메모]`(작성자·날짜·대상 글). 검증: `node test/hwpx-extra.smoke.js`(시험 파일 `test/fixtures/hwpx-extra.hwpx`, `make_hwpx_extra.py` — python-hwpx 7.x), 한컴 저장 시료(hwpxlib testFile 49건 — ChangeTrack·SimpleDutmal·HeaderFooter 표시 확인, 49건 모두 읽음). 한글 저장본은 변경 추적 authorID가 작성자 id보다 1 큰 경우가 있어 같은 id → 하나 작은 id → 작성자 한 명 순으로 찾는다.

`cloudrun-hwp/`는 Vercel이 아니라 구글 Cloud Run에 따로 배포하는 한글→PDF 변환 서버다(`.vercelignore`로 Vercel 배포에서 뺌). 자세한 것은 `cloudrun-hwp/README.md`.

- `fetch_page` 한글 쪽 그림(2026-12-13): HWP·HWPX 주소(압축 묶음 안 한글 포함)에 `pdf_pages`를 주면 Cloud Run 변환 서버(`HWP_RENDER_URL`, 기본 `https://hwp-render-776898336612.us-central1.run.app`)에 파일을 보내 PDF를 받고, PDF 쪽 그림과 같은 방법으로 그려 돌려준다(한 번에 3쪽). 열쇠는 `HWP_RENDER_KEY`, 없으면 `OFFICE_RENDER_KEY`(같은 웹 읽기 서버용 값 — 변환 서버 `HWP_RENDER_KEYS`에 등록). 글꼴은 변환 서버가 켜질 때 사용자 드라이브 '글꼴' 폴더에서 받은 원본(함초롬바탕·함초롬돋움·맑은 고딕·바탕·굴림·돋움·휴먼명조·HY헤드라인M, cloudrun-hwp 1.1.x)으로, 없는 글꼴은 Noto CJK 등으로 그린다. 암호·배포용 문서는 변환되지 않는다(422).

- `fetch_page` 워드 읽기 보강(2026-12-14, `lib/docxplus.js`): 문서 읽기 시험 샘플(가상 자료, `test/fixtures/docx-marks.docx`)에서 빠지던 것을 글로 넣는다 — 머리글·바닥글(구역별, 쪽 필드는 `{쪽 번호}`·`{전체 쪽 수}`)과 워터마크(`[워터마크: …]`), 자동 번호(1. ①· 가. 등 numbering.xml — 문단에 직접 붙인 번호와 제목 1·2 같은 문단 스타일에 걸린 번호, 스타일 줄기 basedOn·번호 수준의 pStyle까지)와 글머리표, 변경 추적(`[삭제됨(고친 사람, 날짜): …]`·`[추가됨(…): …]`, 이동 포함), 하이퍼링크 주소(`[글](주소)`, HYPERLINK 필드 포함), 취소선(`~~ ~~`), 위·아래 첨자(²·₂ 또는 ^( )·_( )), 숨김 글자(`[숨김 글: …]`), 체크박스(내용 컨트롤·양식 필드 `[x]`/`[ ]`), 기호 글꼴(Wingdings 상자 등), 수식 OMML(`[수식: a/b, x_i, x^2, ∑_{i=1}^n]`), 각주·미주·메모(본문에 `[각주 N]`·`[미주 N]`·`[메모 N]`, 내용은 글 끝 — 메모는 작성자·날짜·대상 글), 단 나눔(`[단 나눔]`), 구역 바뀜(가로 쪽·여러 단일 때 `[구역 N — 가로 쪽, 2단]`), 도형 묶음(wpg)의 연결선과 선 옆 이름표(`바코드 인식? → 수작업 재분류 (아니오)` — 이름표는 채우기·테두리 없는 짧은 글 상자 중 가장 가까운 연결선에 붙임, 파워포인트·엑셀 연결선에도 같이 적용), 삽입한 개체(2026-12-14 `lib/embedded.js` — 워드·PPT 슬라이드·엑셀 시트 안 embeddings: 내장 .docx·.xlsx·.pptx·.pdf·.hwpx를 같은 읽기 기능으로 읽어 `[삽입 개체 N — Word 문서(ProgID)의 내용] … [삽입 개체 끝]`, oleObject.bin은 복합 문서를 열어 패키지 첨부(Ole10Native, 이름은 CP949) · Package·CONTENTS 스트림 · 구형 엑셀을 읽고, 구형 .doc·.ppt와 읽지 못하는 개체(think-cell 등)는 이름만 표시, 한 개체 8,000자·깊이 2까지. 검증 `node test/embedded.smoke.js`). 결과 머리 안내에 변경 추적·숨김·체크박스·수식·메모·워터마크 개수를 적는다. 검증: `node test/docx-marks.smoke.js`.
- `fetch_page` 문서 읽기 시험 v2 보강(2026-12-15, `lib/docxplus.js`·`lib/pdfextra.js`): 업무 에이전트가 '확인 불가'로 답한 요소를 글로 넣는다. **Word** — 글 맨 앞 `[문서 속성 — 파일 정보(본문 아님)]`(core·app·사용자 지정 속성 custom.xml)와 `[문서 보호·설정]`(settings의 편집 제한 종류·적용 여부·쓰기 보호·변경 추적 켜짐), 머리글·바닥글을 `홀수 쪽:`·`짝수 쪽:`·`첫 쪽:`으로 나누고 '첫 쪽 다르게'인데 첫 쪽 머리글이 없으면 `첫 쪽: (머리글 없음)`(종류마다 앞 구역 것을 이어 씀), 그림 대체 텍스트 `[이미지 N]  [대체 텍스트: …]`(wp:docPr descr·title, v:shape alt), 문서 밖 파일에 연결만 된 그림 `[연결된 그림 — … (연결 주소: …)]`(a:blip r:link), 메모 `(해결됨)`·`↳ 메모 N에 단 답글`(commentsExtended done·paraIdParent), 옛 양식 드롭다운 `[드롭다운 선택: 값 (보기: …)]`(ffData ddList). **PDF** — 맨 앞 `[문서 정보]`·`[레이어 — N개]`(켜짐·기본 꺼짐), 쪽 끝 `[주석 — 쪽 N에 달린 메모·표시]`(스티키 메모·형광펜·밑줄·취소선은 덮은 글자를 글자 자리로 추정해 '표시된 글'·'지운 글', 덧쓴 글상자는 옆 글과 덧쓴 글, 괄호 안 작성자·날짜, 답글 표시), `[양식 칸]`(단일 선택은 /Opt 보기 이름 또는 옆 글, 체크박스, 글 칸 빈칸 표시, 목록 상자), `[링크]`(보이는 글 → 주소), 기본 꺼진 레이어의 글은 본문에서 빼서 `[숨김 레이어 '이름'의 글]`(연산 목록의 OC 표시 순서와 글 조각 표시 구간을 맞춤 — 개수가 다르면 빼지 않고 안내), 글 끝 `[PDF에 첨부된 파일]`(EmbeddedFiles·첨부 주석 — 문서는 같은 읽기 기능, 글 파일은 UTF-8/CP949로 8,000자까지). 검증: `node test/doc-extra.smoke.js`(시험 파일 만드는 스크립트 test/fixtures/make_*.py).
- `fetch_page` 워드·PPT·엑셀 쪽 그림 대체(2026-12-13): Office 화면 확인 서버 1.5.0이 마이크로소프트 변환에 실패하면 Cloud Run 변환 서버(LibreOffice)로 대신 그리고 `engine: libreoffice`를 단다 — 이때 결과 머리를 `[LibreOffice 쪽 그림]`으로 바꾸고 Office와 다를 수 있다고 적는다(PowerPoint 변환이 마이크로소프트 쪽 시간 초과로 계속 실패해 도입).
- `fetch_page` 구형 워드·파워포인트(2026-12-16): .doc·.ppt(97-2003 OLE)를 LibreOffice 변환 서버(`HWP_RENDER_URL`·`HWP_RENDER_KEY`, cloudrun-hwp 1.4.0 `to=docx|pptx`)로 새 형식으로 바꾼 뒤 기존 DOCX·PPTX 읽기(표·차트 값·[이미지 N]·그림 속 글)로 처리하고 결과 머리에 `★ 구형 … 바꿔 읽었습니다` 안내를 붙인다. `zip_entry`도 바꾼 파일에서 그림을 꺼내고(함수 인스턴스 안 4개 기억), `pdf_pages`는 같은 서버로 PDF를 받아 쪽 그림(`[구형 파워포인트 쪽 그림]`). 업무 에이전트가 .ppt 첨부를 받지 못하던 문제(페이지가 원본을 서버에 올려도 이 도구가 읽지 못함)를 고치려고 넣었다. 검증: `node test/old-office.smoke.js`(흉내 서버), 실제 서버는 `OLD_OFFICE_LIVE=1`.
