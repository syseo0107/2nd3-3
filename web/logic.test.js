// 화면 없이 확인할 수 있는 계산의 테스트. 실행: node --test web/
import assert from "node:assert/strict";
import { test } from "node:test";
import { alertText, countText, countryName, csv, csvName, digest, extraction, parseEntries, parseLink, percent, shortfall, summarize, tie, trend, units, usable } from "./logic.js";

const review = (date, sentiment, extra = {}) => ({ id: 1, key: "k", text: "본문입니다", rating: 3, date, sentiment, confidence: 0.9, ...extra });

test("링크: 여러 모양의 App Store 앱 링크에서 번호와 국가를 찾는다", () => {
  const kakao = { id: "362057947", country: "kr" };
  for (const value of [
    "https://apps.apple.com/kr/app/kakaotalk/id362057947",
    "https://apps.apple.com/kr/app/%EC%B9%B4%EC%B9%B4%EC%98%A4%ED%86%A1-kakaotalk/id362057947?l=en",
    "apps.apple.com/kr/app/kakaotalk/id362057947",
    "  https://apps.apple.com/KR/app/id362057947#reviews  ",
    "https://apps.apple.com/app/id362057947",
    "https://itunes.apple.com/kr/app/id362057947?mt=8",
    "카카오톡 https://apps.apple.com/kr/app/kakaotalk/id362057947",
    "https://apps.apple.com/kr/app/kakaotalk/id362057947 이 앱 분석해 줘",
    "362057947",
    "id362057947",
  ]) assert.deepEqual(parseLink(value), kakao, value);
  assert.deepEqual(parseLink("https://apps.apple.com/us/app/x/id6787290101"), { id: "6787290101", country: "us" });
});

test("링크: 받지 못하는 입력은 이유를 구분한다", () => {
  assert.equal(parseLink("").problem, "empty");
  assert.equal(parseLink("   ").problem, "empty");
  assert.equal(parseLink("카카오톡").problem, "other");
  assert.equal(parseLink("https://example.com/app/id362057947").problem, "other");
  assert.equal(parseLink("https://play.google.com/store/apps/details?id=com.kakao.talk").problem, "play");
  assert.equal(parseLink("https://apple.co/3abcd").problem, "short");
  assert.equal(parseLink("https://apps.apple.com/kr/developer/kakao-corp/id362057950").problem, "notApp");
  assert.equal(parseLink("https://apps.apple.com/kr/app-bundle/name/id123456789").problem, "notApp");
});

test("국가 코드를 한글 이름으로 바꾼다", () => {
  assert.equal(countryName("kr"), "대한민국");
  assert.equal(countryName("us"), "미국");
});

test("리뷰 피드: 제목과 본문을 잇고 한국 날짜로 바꾼다", () => {
  const entry = (title, body) => ({ id: { label: "1" }, title: { label: title }, content: { label: body }, "im:rating": { label: "4" }, updated: { label: "2026-12-30T16:10:00-07:00" } });
  const rows = parseEntries({ feed: { entry: [{ id: { label: "앱 정보" } }, entry("좋아요", "잘 쓰고 있어요"), entry("최고!", "감사합니다")] } });
  assert.deepEqual(rows.map((r) => r.text), ["좋아요. 잘 쓰고 있어요", "최고! 감사합니다"]);
  assert.equal(rows[0].date, "2026-12-31");
  assert.equal(rows[0].rating, 4);
  assert.equal(usable("ㅋㅋㅋㅋ 굿"), false);
  assert.equal(usable("좋아요"), true);
});

test("모자란 건수의 이유를 구분한다", () => {
  assert.equal(shortfall({ requested: 100, collected: 100, dropped: 0, pageFailed: false }), "");
  assert.match(shortfall({ requested: 100, collected: 59, dropped: 0, pageFailed: false }), /공개된 리뷰는 59건입니다/);
  assert.match(shortfall({ requested: 100, collected: 50, dropped: 0, pageFailed: true }), /응답하지 않아 100건 가운데 50건만/);
  assert.match(shortfall({ requested: 100, collected: 100, dropped: 3, pageFailed: false }), /^3자 미만 리뷰 3건/);
});

test("키워드: 근거 리뷰 번호를 직접 세고 번호를 남긴다", () => {
  const reviews = [1, 2, 3].map((id) => ({ id }));
  const result = extraction({
    positive_keywords: [{ keyword: " 편리함 ", review_ids: [1, 1, 2, 99] }, { keyword: "근거 없음", review_ids: [99] }],
    negative_keywords: [{ keyword: "오류", review_ids: [3] }, { keyword: "광고", review_ids: [1, 2, 3] }, "잘못된 값"],
    summary: " 요약 ", suggestions: ["제안", "", 3],
  }, reviews);
  assert.deepEqual(result.positive, [{ keyword: "편리함", ids: [1, 2], count: 2 }]);
  assert.deepEqual(result.negative.map((k) => k.keyword), ["광고", "오류"]);
  assert.equal(result.summary, "요약");
  assert.deepEqual(result.suggestions, ["제안"]);
});

test("요약 숫자: 분석한 리뷰만 비율에 넣고, 어긋난 리뷰와 확신이 낮은 리뷰를 센다", () => {
  const s = summarize([
    review("2026-12-01", "positive", { rating: 5 }),
    review("2026-12-02", "negative", { rating: 5 }),                       // 별점과 내용이 다름
    review("2026-12-03", "positive", { rating: 1, confidence: 0.4 }),      // 다름 + 확신 낮음
    review("2026-12-04", "neutral", { rating: 3, confidence: 0.59 }),      // 확신 낮음
    review("2026-12-05", undefined, { rating: 2, confidence: undefined }), // 분석 못 함
  ]);
  assert.deepEqual([s.total, s.analyzed, s.positive, s.neutral, s.negative, s.mismatch, s.low], [5, 4, 2, 1, 1, 2, 2]);
  assert.equal(s.average, 3.2);
  assert.deepEqual([s.from, s.to], ["2026-12-01", "2026-12-05"]);
  assert.equal(percent(1, 3), "33%");
  assert.equal(percent(0, 0), "-");
  assert.equal(countText(976371), "97.6만 개");
  assert.equal(countText(20000), "2만 개");
  assert.equal(countText(912), "912개");
});

test("추이: 묶음이 24개를 넘지 않는 가장 작은 단위를 고른다", () => {
  const span = (from, to) => trend([review(from, "positive"), review(to, "negative")]);
  assert.equal(span("2026-12-27", "2026-12-31").unit, "일별");
  assert.equal(span("2026-12-27", "2026-12-31").buckets.length, 5);
  assert.equal(span("2026-12-01", "2026-12-24").unit, "일별");
  assert.equal(span("2026-12-01", "2026-12-25").unit, "주별");
  assert.equal(span("2026-07-14", "2026-12-29").unit, "월별");
  assert.equal(span("2025-01-05", "2026-12-30").unit, "월별");
  assert.equal(span("2021-02-10", "2026-12-30").unit, "분기별");
  assert.equal(span("2016-06-15", "2026-03-11").unit, "연도별");
  for (const [from, to] of [["2026-12-01", "2026-12-25"], ["2026-07-14", "2026-12-29"], ["2021-02-10", "2026-12-30"], ["2016-06-15", "2026-03-11"], ["2008-07-11", "2026-12-31"]]) {
    const { buckets } = span(from, to);
    assert.ok(buckets.length <= 24, `${from}~${to}: ${buckets.length}개`);
    assert.equal(buckets.reduce((sum, b) => sum + b.total, 0), 2, `${from}~${to}: 빠진 리뷰가 없어야 한다`);
  }
});

test("추이: 묶음의 이름과 건수", () => {
  const week = trend([review("2026-12-01", "positive"), review("2026-12-03", "negative"), review("2026-12-25", "negative")]);
  assert.equal(week.unit, "주별");
  assert.deepEqual(week.buckets.map((b) => b.label), ["11.30", "12.7", "12.14", "12.21"]);   // 월요일에 시작
  assert.deepEqual(week.buckets.map((b) => b.total), [2, 0, 0, 1]);
  assert.equal(week.max, 2);
  assert.equal(week.buckets[0].title, "2026년 11월 30일부터 한 주");
  const quarter = trend([review("2021-02-10", "neutral"), review("2026-12-30", "neutral")]);
  assert.equal(quarter.buckets[0].label, "21.1분기");
  assert.equal(quarter.buckets.at(-1).title, "2026년 4분기");
  assert.deepEqual(trend([review("2026-12-01", undefined)]), { unit: "일별", buckets: [], max: 0 });
});

test("급증 알림: 최근 7일 부정 비율이 직전 7일보다 20%p 이상 늘 때만", () => {
  const days = (start, moods) => moods.map((m, i) => review(`2026-12-${String(start + i % 7).padStart(2, "0")}`, m));
  const before = days(1, Array(10).fill("positive")), calm = days(8, Array(10).fill("positive"));
  const angry = days(8, [...Array(6).fill("negative"), ...Array(4).fill("positive")]);
  assert.equal(alertText([...before, ...calm]), null);
  assert.equal(alertText([...before, ...angry]), "부정 리뷰가 늘었습니다. 최근 7일 60%, 직전 7일 0%");
  assert.equal(alertText([...before.slice(0, 9), ...angry]), null);   // 기간마다 10건이 안 되면 판단하지 않는다
});

test("CSV: 수식으로 읽힐 글자를 막고, 파일 이름에 앱과 건수와 날짜를 담는다", () => {
  const text = csv([review("2026-12-01", "positive", { text: '=SUM(1) "인용"' })], "앱");
  assert.equal(text.split("\r\n")[1], '"k","\'=SUM(1) ""인용""","3","2026-12-01","앱","positive","0.9"');
  assert.equal(csvName("카카오톡 KakaoTalk", 100, "2027-01-01"), "카카오톡_KakaoTalk_리뷰_100건_2027-01-01.csv");
  assert.equal(csvName('a/b:c*?"<>|', 5, "2027-01-01"), "a_b_c_리뷰_5건_2027-01-01.csv");
  assert.equal(csvName("   ", 5, "2027-01-01"), "앱_리뷰_5건_2027-01-01.csv");
});

test("결과 요약 글: 화면의 숫자, 요약, 키워드, 제안을 담고 없는 것은 뺀다", () => {
  const reviews = [
    review("2026-12-01", "positive", { id: 1, rating: 5 }),
    review("2026-12-02", "negative", { id: 2, rating: 1 }),
    review("2026-12-03", "negative", { id: 3, rating: 2 }),
    review("2026-12-04", undefined, { id: 4, rating: 4 }),   // 분석 못 함
  ];
  const insight = extraction({
    positive_keywords: [{ keyword: "편리함", review_ids: [1] }], negative_keywords: [{ keyword: "오류", review_ids: [2, 3] }],
    summary: "오류 불만이 많습니다.", suggestions: ["오류를 먼저 고친다"],
  }, reviews);
  const text = digest({ app: { trackName: "앱", averageUserRating: 4.25, userRatingCount: 10 }, country: "kr", reviews, insight });
  assert.deepEqual(text.split("\n"), [
    "앱 리뷰 분석",
    "대한민국 App Store 최신 리뷰 4건, 2026-12-01 ~ 2026-12-04",
    "",
    "감정: 긍정 33% (1건), 중립 0% (0건), 부정 67% (2건)",
    "4건 가운데 3건만 분석한 값입니다.",
    "최신 리뷰 평균 별점: 3.0점 (스토어 전체 평균 4.3점)",
    "",
    "요약",
    "오류 불만이 많습니다.",
    "",
    "칭찬 키워드",
    "- 편리함 (1건)",
    "",
    "불만 키워드",
    "- 오류 (2건)",
    "",
    "개선 제안",
    "- 오류를 먼저 고친다",
    "",
    "감정, 요약, 개선 제안은 AI가 만들어 틀릴 수 있습니다.",
  ]);
  // 요약을 만들지 못한 결과와 예시 결과
  const bare = digest({ app: { trackName: "앱" }, country: "us", reviews: reviews.slice(0, 3), insight: null, sample: true });
  assert.deepEqual(bare.split("\n"), [
    "앱 리뷰 분석 (예시 자료)",
    "미국 App Store 최신 리뷰 3건, 2026-12-01 ~ 2026-12-03",
    "",
    "감정: 긍정 33% (1건), 중립 0% (0건), 부정 67% (2건)",
    "최신 리뷰 평균 별점: 2.7점",
    "",
    "감정, 요약, 개선 제안은 AI가 만들어 틀릴 수 있습니다.",
  ]);
});

// 줄바꿈 없는 공백을 눈에 보이게 바꿔서 비교한다.
const seen = (value) => JSON.parse(JSON.stringify(value).replaceAll("\u00a0", "⍽"));

test("줄바꿈: 떨어지면 어색한 말을 묶는다", () => {
  for (const [text, tied] of [
    ["App Store 링크를 넣어 주세요.", "App⍽Store 링크를 넣어⍽주세요."],
    ["Google Play 링크는 분석할 수 없습니다.", "Google⍽Play 링크는 분석할⍽수⍽없습니다."],
    ["대한민국 App Store에서 이 앱을 찾지 못했습니다.", "대한민국 App⍽Store에서 이⍽앱을 찾지⍽못했습니다."],
    ["건수가 적어 비율이 정확하지 않을 수 있습니다.", "건수가 적어 비율이 정확하지⍽않을⍽수⍽있습니다."],
    ["잠시 뒤 다시 해 주세요.", "잠시⍽뒤 다시⍽해⍽주세요."],
    ["카카오톡 리뷰를 모으는 중 (50건)", "카카오톡 리뷰를 모으는⍽중⍽(50건)"],
    ["스토어 전체 평균은 4.2점입니다 (평가 97.6만 개).", "스토어 전체 평균은 4.2점입니다 (평가⍽97.6만⍽개)."],
    ["1월 1일 오후 1:06에 분석한 결과입니다.", "1월⍽1일 오후⍽1:06에 분석한⍽결과입니다."],
    ['"깔끔한 화면"의 근거 리뷰만 보입니다.', '"깔끔한⍽화면"의 근거⍽리뷰만⍽보입니다.'],
    ["긍정 1건, 중립 0건, 부정 0건", "긍정⍽1건, 중립⍽0건, 부정⍽0건"],
    ["이유: AI 답변 형식이 잘못됐습니다.", "이유:⍽AI⍽답변 형식이⍽잘못됐습니다."],
    ["불만이 많습니다. 그 전에는 칭찬하는 리뷰가 많았습니다.", "불만이 많습니다. 그⍽전에는 칭찬하는 리뷰가⍽많았습니다."],   // 문단은 끝의 두 마디만
  ]) assert.equal(seen(tie(text)), tied);
});

test("줄바꿈: 짝을 이루는 말은 화면의 짧은 말에서만 묶고, AI가 쓴 긴 글에서는 묶지 않는다", () => {
  assert.equal(seen(tie("나머지 70건은 아래 숫자와 차트에 없습니다.")), "나머지⍽70건은 아래 숫자와⍽차트에⍽없습니다.");
  const summary = "그 전에는 걸음 수가 덜 잡힌다는 불만과 광고가 늘었다는 불만이 많았습니다.";
  assert.equal(seen(tie(summary, { prose: true })), "그⍽전에는 걸음 수가 덜 잡힌다는 불만과 광고가 늘었다는 불만이⍽많았습니다.");
  assert.equal(seen(tie("앱을 다시 설치해도 로그인할 수 없습니다.", { prose: true })), "앱을 다시⍽설치해도 로그인할⍽수⍽없습니다.");
});

test("줄바꿈: 끝의 두 마디를 묶어 마지막 줄에 낱말 하나만 남지 않게 한다", () => {
  assert.equal(seen(tie("키워드가 없습니다.")), "키워드가⍽없습니다.");
  assert.equal(seen(tie("100건 가운데 30건만 분석했습니다.")), "100건⍽가운데 30건만⍽분석했습니다.");
  assert.equal(seen(tie("나머지 70건은 아래 숫자와 차트에 없습니다.")), "나머지⍽70건은 아래 숫자와⍽차트에⍽없습니다.");
  // 끝이 이미 묶음이면 더 묶지 않고, 묶음이 14자를 넘으면 좁은 화면에서 넘치므로 그대로 둔다.
  assert.equal(seen(tie("링크를 확인해 주세요.")), "링크를 확인해⍽주세요.");
  assert.equal(seen(tie("통조림가계부를 다운로드했습니다.")), "통조림가계부를 다운로드했습니다.");
});

test("줄바꿈: 문장마다 한 덩이로, 쉼표가 하나뿐인 문장은 쉼표에서 두 구절로 나눈다", () => {
  assert.deepEqual(seen(units("접속 암호가 다릅니다. 확인해 주세요.")), [["접속⍽암호가⍽다릅니다."], ["확인해⍽주세요."]]);
  assert.deepEqual(seen(units("탭을 닫으면 사라지고, 새로 분석하면 바뀝니다.")), [["탭을 닫으면⍽사라지고,", "새로 분석하면⍽바뀝니다."]]);
  assert.deepEqual(seen(units("최근 7일 64%, 직전 7일 18%")), [["최근⍽7일⍽64%,", "직전⍽7일⍽18%"]]);
  assert.deepEqual(seen(units("앱, 리뷰, 분석 결과는 지어낸 것입니다.")), [["앱, 리뷰, 분석⍽결과는 지어낸⍽것입니다."]]);   // 쉼표가 여럿이면 나열
  // 낱말 안의 마침표는 문장 끝이 아니다.
  assert.deepEqual(seen(units("주소에서 apps.apple.com 뒤 두 글자가 국가입니다.")), [["주소에서 apps.apple.com⍽뒤 두⍽글자가⍽국가입니다."]]);
  assert.deepEqual(seen(units("이유: 요청이 너무 많습니다. 1분 뒤 다시 해 주세요.")), [["이유:⍽요청이 너무⍽많습니다."], ["1분⍽뒤 다시⍽해⍽주세요."]]);
  assert.deepEqual(units(""), []);
});
