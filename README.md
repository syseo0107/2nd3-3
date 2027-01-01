# 고객 리뷰 감정 분석 대시보드

리뷰 파일을 읽어 AI로 감정(긍정, 중립, 부정)을 분석하고, 차트와 리포트로 정리하는 CLI 프로그램입니다. App Store 링크만 넣어 같은 분석을 한 번에 돌리는 도구와 웹페이지도 함께 들어 있습니다.

| 실행 파일 | 하는 일 | 입력 |
|---|---|---|
| `main.py` | 미션 본체. 명령 9개와 보너스 명령 `compare` | CSV, Excel 파일 |
| `store_link.py` | 추가 도구. 링크의 리뷰를 CSV로 저장한 뒤 본체 기능을 차례로 실행 | App Store 링크 |
| [웹페이지](https://2nd3-3.uxdbea.com/) | 추가 도구. 휴대폰이나 컴퓨터 브라우저에서 링크 분석 | App Store 링크, 접속 암호 (암호가 없어도 예시 결과는 볼 수 있음) |

미션 제약에 "크롤링은 구현하지 않고 파일 기반 입력만 사용한다"는 조건과 "실시간 웹 대시보드는 구현하지 않는다"는 조건이 있어 추가 도구를 미션 본체와 나눴습니다. `main.py`는 스토어에 접속하지 않으며, `store_link.py`, `store_tool/`, `index.html`, `web/`, `worker/`를 지워도 그대로 동작합니다.

## 설치

Python 3.10 이상이 필요합니다.

```bash
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp config.example.json config.json
```

`config.json`의 `ai.api_key`에 Codyssey API의 OpenAI 방식 키를 넣습니다. 파일에 적고 싶지 않으면 환경변수로 넣습니다.

```bash
export AI_API_KEY="발급받은 키"
```

`config.json`은 `.gitignore`에 있어 GitHub에 올라가지 않습니다. OpenAI 키를 쓰려면 `base_url`을 `https://api.openai.com/v1`로, `model`을 그 키로 쓸 수 있는 모델로 바꿉니다.

## App Store 링크 분석

```bash
python store_link.py "https://apps.apple.com/kr/app/카카오톡/id362057947" --open
python store_link.py "앱 링크" --count 200
```

리뷰 받기, 정제, 감정 분석, 키워드 추출, 대시보드 생성까지 이어서 실행합니다. 결과는 `output/앱이름_App_Store_국가/dashboard.html`에 저장됩니다.

| 옵션 | 뜻 |
|---|---|
| `--count 200` | 가져올 최신 리뷰 수 (기본 100) |
| `--country us` | 스토어 국가 (기본: 링크의 국가, 없으면 kr) |
| `--no-ai` | API 키 없이 별점 리포트만 만들기 |
| `--open` | 끝나면 HTML 대시보드를 브라우저로 열기 |

- Apple의 고객 리뷰 피드를 쓰며, 국가마다 최신 500건까지만 받을 수 있습니다.
- 작성자 닉네임은 저장하지 않습니다.
- 앱을 두 개 이상 분석한 뒤 `python main.py compare`를 실행하면 비교표가 나옵니다.

## 웹페이지

```mermaid
flowchart LR
  B["브라우저<br>GitHub Pages"] -->|리뷰 받기| P["Apple 리뷰 피드"]
  B -->|리뷰와 접속 암호| W["Cloudflare Worker<br>AI 키 보관"]
  W --> A["AI API"]
```

- 화면(`web/`)은 GitHub Pages가 `main` 브랜치에서 바로 보여 줍니다. 주소 `2nd3-3.uxdbea.com`은 루트의 `CNAME` 파일에 적혀 있고, 첫 주소로 들어오면 `index.html`이 `web/`으로 보냅니다. `http`로 들어오면 화면이 `https`로 다시 엽니다.
- 서버(`worker/`)는 AI 키를 보관하고 AI를 대신 부릅니다. 지시문은 파이썬 본체와 같은 `prompts/` 파일을 씁니다.
- 접속 암호는 남이 AI 사용량을 쓰지 못하게 막습니다. 맞는 암호는 그 브라우저에만 기억되고, 화면에서 지울 수 있습니다.
- 분석 결과는 서버에 저장하지 않습니다. 마지막 결과는 그 브라우저 탭에 남아 새로 고쳐도 보이고, 탭을 닫으면 사라집니다.
- 결과를 남기는 방법은 세 가지입니다. 리뷰 원문과 감정은 CSV로 저장하고, 숫자와 요약, 키워드, 개선 제안은 "결과 요약 복사"로 글로 복사해 메신저나 문서에 붙입니다. 인쇄하거나 PDF로 저장하면 입력 칸 없이 결과만 나옵니다.
- 결과는 지금 상태(감정 분포, 평균 별점), 이유(요약, 키워드), 할 일(개선 제안), 근거(차트, 리뷰 원문) 순서로 보여 줍니다. 결과 끝에는 다음 분석으로 가는 버튼이 있습니다.
- 일부 리뷰의 분석이나 요약이 실패하면 결과 위에 이유를 알리고, 실패한 부분만 다시 돌릴 수 있습니다.
- "예시 결과 보기"는 접속 암호 없이 화면을 보여 줍니다. 암호 칸 바로 밑에도 같은 길이 있습니다. `web/sample.json`은 화면을 보여 주려고 지어낸 자료이며 실제 앱이나 리뷰가 아닙니다.
- 추이 차트는 좁은 화면에서도 막대가 보이도록 묶음을 24개 이하로 맞춥니다. 그래서 파이썬 본체(일, 주, 월)와 달리 분기와 연 단위까지 씁니다.

| 파일 | 역할 |
|---|---|
| `web/logic.js` | 화면 없이 확인할 수 있는 계산 (링크 읽기, 추이 묶음, 요약 숫자, CSV, 복사할 요약 글) |
| `web/view.js` | 결과 화면 그리기 (숫자, 차트, 키워드, 리뷰 목록, 요약 복사) |
| `web/app.js` | 실행 흐름 (입력 확인, 진행 표시, 취소, 다시 분석, 결과 보존) |

`web/`의 파일을 고치면 `web/index.html`에 있는 `v=` 값 네 곳을 같은 숫자로 올립니다. GitHub Pages가 파일을 10분 동안 캐시하므로, 새 화면과 옛 스크립트가 섞이지 않게 하기 위해서입니다.

Worker `2nd3-3`에는 Secret 두 개가 필요합니다. `AI_API_KEY`는 Codyssey의 OpenAI 방식 키, `ACCESS_CODE`는 직접 정한 접속 암호입니다.

서버 코드나 `prompts/`를 고친 뒤에는 `cd worker && npx wrangler deploy`로 다시 배포합니다. 등록한 Secret은 그대로 남습니다.

## 파일로 분석하기

```bash
python main.py import --file samples/reviews_sample.csv
python main.py clean
python main.py analyze --unanalyzed --limit 20
python main.py analyze --all
python main.py extract
python main.py dashboard --html
```

| 명령 | 하는 일 | 주요 옵션 |
|---|---|---|
| `import` | 파일을 원본 저장소에 저장 | `--file`, `--duplicate skip/upsert` |
| `clean` | 정제해서 정제 저장소에 저장 | `--duplicate`, `--reprocess` |
| `analyze` | 감정과 신뢰도 분석 | `--all`, `--id`, `--unanalyzed`, `--limit`, `--force` |
| `extract` | 키워드, 유형, 요약, 개선 제안 추출 | `--sentiment`, `--product`, `--date-from/to` |
| `list` | 목록 조회 | `--sentiment`, `--rating`, `--date-from/to`, `--search`, `--page`, `--size`, `--sort`, `--order` |
| `show` | 원문과 분석 결과 보기 | `--id` |
| `stats` | 통계 요약 | `--product`, `--date-from/to` |
| `dashboard` | 차트 PNG와 리포트 저장 | `--format txt/md/all`, `--html`, `--top`, `--product` |
| `export` | 파일로 내보내기 | `--format csv/jsonl/xlsx`, `--sentiment`, `--rating-min` |
| `compare` | 제품별 비교 (보너스) | `--date-from/to` |

모든 옵션은 `python main.py 명령 --help`로 볼 수 있습니다.

입력 파일에는 리뷰 텍스트 열(`리뷰`, `text`, `내용` 등)이 꼭 있어야 하고, `별점`, `작성일`, `제품명`은 없어도 됩니다. `samples/reviews_sample.csv`는 시험용으로 지어낸 리뷰 54건이며 실제 고객 리뷰가 아닙니다. 정제 기능을 볼 수 있게 중복, 빈 리뷰, 잘못된 별점과 날짜를 일부러 섞었습니다.

## 동작 흐름

```mermaid
flowchart LR
  L["스토어 링크"] -.->|store_link.py| F["CSV / Excel"]
  F -->|import| R[("raw_reviews")]
  R -->|clean| C[("clean_reviews")]
  C -->|analyze| A[("analyses")]
  C -->|extract| E[("extractions")]
  A --> D["dashboard<br>PNG, TXT, MD, HTML"]
  E --> D
  A --> X["export<br>CSV, JSONL, Excel"]
```

네 표는 모두 SQLite 파일 `data/reviews.db`에 저장됩니다.

### 정한 규칙

| 항목 | 규칙 | 이유 |
|---|---|---|
| 중복 기준 | 리뷰 번호가 있으면 번호, 없으면 제품, 작성자, 작성일, 본문이 모두 같을 때 | 별점은 빼 두어야 별점만 고친 리뷰를 upsert로 갱신할 수 있다 |
| 짧은 리뷰 | 글자와 숫자가 3자 미만이면 제외 (`min_text_length`) | "굿", "ㅋㅋ"는 빼고 "좋아요"는 살린다 |
| 잘못된 별점, 날짜 | 리뷰는 살리고 그 칸만 비운다 | 둘 다 선택 항목이고 본문은 분석할 수 있다 |
| 본문이 바뀐 리뷰 | 예전 감정 분석을 지우고 다시 분석한다 | 예전 결과가 새 글에 붙어 있으면 틀린 통계가 된다 |
| AI 호출 단위 | 리뷰 10건씩 묶어 요청 (`batch_size`) | 건별 호출보다 빠르고 요청 수가 적다 |
| API 실패 | 두 번 재시도한 뒤 로그를 남기고 스킵. 키나 모델이 틀리면 바로 멈춘다 | 키 문제는 다음 요청도 똑같이 실패한다 |
| 키워드 건수 | AI가 근거로 댄 리뷰 번호를 프로그램이 직접 센다 | AI가 말한 횟수는 틀릴 수 있다 |
| 추출 대상 | 최신 200건까지 (`max_reviews`) | 한 번에 보낼 수 있는 글의 양을 넘지 않게 한다 |

### 품질 지표 읽는 법

- **낮은 신뢰도 비율**: AI가 확신하지 못한(0.6 미만) 리뷰의 비율입니다. 높으면 결과를 사람이 확인해야 합니다. 신뢰도는 AI가 스스로 매긴 점수라 정확도와 같지는 않습니다.
- **별점과 감정이 어긋난 비율**: 4~5점인데 부정이거나 1~2점인데 긍정인 리뷰의 비율입니다. 반어법, 잘못 누른 별점, 분석 오류를 찾는 단서입니다.
- **상관계수**: 1에 가까울수록 별점과 감정이 같은 방향으로 움직입니다.

## 보너스 기능

- 다국어: 영어 등 다른 언어 리뷰도 분석하고 언어 코드를 저장합니다.
- 급증 알림: 최근 7일 부정 비율이 직전 7일보다 20%p 이상 늘면 `stats`와 `dashboard`에서 경고합니다. 기간마다 리뷰가 10건 이상일 때만 판단합니다.
- HTML 대시보드: `dashboard --html`로 차트까지 한 파일에 담습니다.
- 제품 비교: `compare` 명령과 리포트의 비교표입니다.

## 코드 구조

| 파일 | 역할 |
|---|---|
| `review_app/cli.py` | 명령과 옵션 정의, 실행 |
| `review_app/config.py`, `logger.py`, `errors.py` | 설정, 로그, 오류 |
| `review_app/storage.py` | SQLite 표와 조회 |
| `review_app/importer.py`, `cleaner.py` | 파일 읽기, 정제 |
| `review_app/ai_client.py`, `analyzer.py`, `extractor.py` | AI 호출, 감정 분석, 키워드 추출 |
| `review_app/stats.py`, `charts.py`, `report.py`, `exporter.py` | 집계, 차트, 리포트, 내보내기 |
| `prompts/` | AI에 보내는 지시문 (본체와 웹페이지가 함께 사용) |
| `store_tool/`, `store_link.py` | 스토어 링크 분석 (추가 도구) |
| `web/`, `worker/` | 링크 분석 웹페이지와 서버 (추가 도구) |

## 테스트

```bash
pip install -r requirements-dev.txt
python -m pytest
```

테스트는 AI와 스토어 응답을 가짜로 바꿔 실행하므로 API 키와 인터넷이 필요 없습니다.

웹페이지의 계산은 Node.js 22 이상에서 따로 확인합니다. 설치할 것은 없습니다.

```bash
node --test web/logic.test.js
```

## 폰트

차트에는 `fonts/`의 나눔고딕을 씁니다. 라이선스는 [SIL Open Font License](fonts/OFL.txt)입니다.
