// 화면과 상관없는 계산. 감정, 키워드, 급증 알림의 규칙은 파이썬 본체(review_app/)와 같다.
// 추이 묶음만 다르다. 좁은 화면에서도 막대가 보이도록 분기와 연 단위까지 쓴다.
const MOODS = ["positive", "neutral", "negative"];
export const LABELS = { positive: "긍정", neutral: "중립", negative: "부정" };
const DAY = 86_400_000;
/** 확신도가 이 값보다 낮으면 사람이 확인해야 할 판단으로 본다. (파이썬 본체의 낮은 신뢰도 기준과 같다) */
export const LOW_CONFIDENCE = 0.6;

/**
 * 붙여 넣은 글에서 App Store 앱 번호와 국가를 찾는다.
 * 찾으면 { id, country }, 못 찾으면 안내 문구를 고를 수 있게 이유를 담아 { problem }을 돌려준다.
 */
export function parseLink(value) {
  const text = String(value ?? "").trim();
  if (!text) return { problem: "empty" };
  const bare = text.match(/^(?:id)?(\d{6,12})$/i);
  if (bare) return { id: bare[1], country: "kr" };
  let problem = "other";
  for (const word of text.split(/\s+/)) {
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(word) ? word : `https://${word}`);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (host === "play.google.com") problem = "play";
    if (host === "apple.co") problem = "short";
    if (!["apps.apple.com", "itunes.apple.com"].includes(host)) continue;
    const id = url.pathname.match(/\/app\/(?:[^/]+\/)?id(\d+)/i)?.[1];
    if (id) return { id, country: url.pathname.match(/^\/([a-z]{2})\//i)?.[1].toLowerCase() ?? "kr" };
    problem = "notApp";   // 개발자, 묶음 상품 같은 다른 App Store 페이지
  }
  return { problem };
}

/** 국가 코드를 한글 이름으로 바꾼다. 모르는 코드는 그대로 돌려준다. */
export function countryName(code) {
  const upper = String(code).toUpperCase();
  try {
    return new Intl.DisplayNames(["ko"], { type: "region" }).of(upper) ?? upper;
  } catch {
    return upper;
  }
}

const koreanDay = (iso) => new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 10);

export function parseEntries(data) {
  return [data?.feed?.entry ?? []].flat().filter((e) => e["im:rating"]).map((e) => {
    const title = (e.title?.label ?? "").trim(), body = (e.content?.label ?? "").trim();
    const joined = !title || body.startsWith(title) ? body : `${title}${/[.!?~]$/.test(title) ? " " : ". "}${body}`;
    return { key: e.id.label, text: joined.replace(/\s+/g, " ").trim(), rating: Number(e["im:rating"].label), date: koreanDay(e.updated.label) };
  });
}

/** 글자와 숫자가 3자 이상인 리뷰만 쓴다. 'ㅋㅋㅋ' 같은 낱자음은 세지 않는다. */
export const usable = (text) => (text.replace(/[ㄱ-ㅣ]/g, "").match(/[\p{L}\p{N}]/gu) ?? []).length >= 3;

/** 요청한 건수보다 적게 분석할 때 그 이유를 한 줄로 만든다. 모자라지 않으면 빈 글이다. */
export function shortfall({ requested, collected, dropped, pageFailed }) {
  const notes = [];
  if (collected < requested) {
    notes.push(pageFailed ? `App Store가 응답하지 않아 ${requested}건 가운데 ${collected}건만 모았습니다.`
      : `이 스토어에 공개된 리뷰는 ${collected}건입니다.`);
  }
  if (dropped) notes.push(`3자 미만 리뷰 ${dropped}건은 뺐습니다.`);
  return notes.join(" ");
}

export function validResults(answer, batch) {
  const ids = new Set(batch.map((r) => r.id)), valid = new Map();
  for (const item of Array.isArray(answer?.results) ? answer.results : []) {
    const id = Number(item?.id), confidence = item?.confidence;
    if (ids.has(id) && MOODS.includes(item.sentiment) && typeof confidence === "number" && confidence >= 0 && confidence <= 1) {
      valid.set(id, { sentiment: item.sentiment, confidence });
    }
  }
  return valid;
}

/** AI가 말한 횟수 대신 근거로 댄 리뷰 번호를 직접 센다. 번호는 남겨 두어 화면에서 근거 리뷰를 보여 준다. */
export function extraction(answer, reviews) {
  const known = new Set(reviews.map((r) => r.id));
  const count = (items) => (Array.isArray(items) ? items : [])
    .filter((k) => typeof k?.keyword === "string" && k.keyword.trim() && Array.isArray(k.review_ids))
    .map((k) => { const ids = [...new Set(k.review_ids.filter((i) => known.has(i)))]; return { keyword: k.keyword.trim(), ids, count: ids.length }; })
    .filter((k) => k.count).sort((a, b) => b.count - a.count);
  return {
    positive: count(answer?.positive_keywords), negative: count(answer?.negative_keywords),
    summary: typeof answer?.summary === "string" ? answer.summary.trim() : "",
    suggestions: (Array.isArray(answer?.suggestions) ? answer.suggestions : []).filter((s) => typeof s === "string" && s.trim()),
  };
}

/** 리뷰가 많아야 200건이라 소수점은 뜻이 없다. 정수로 보여 준다. */
export const percent = (part, whole) => (whole ? `${Math.round(part / whole * 100)}%` : "-");

/** 평가 개수처럼 큰 수를 읽기 쉽게 줄인다. 976371 → "97.6만 개" */
export const countText = (n) => (n >= 10_000 ? `${(n / 10_000).toFixed(1).replace(/\.0$/, "")}만 개` : `${n.toLocaleString("ko-KR")}개`);

export const isMismatch = (r) => (r.rating >= 4 && r.sentiment === "negative") || (r.rating <= 2 && r.sentiment === "positive");
export const isLowConfidence = (r) => Boolean(r.sentiment) && r.confidence < LOW_CONFIDENCE;

export function summarize(reviews) {
  const analyzed = reviews.filter((r) => r.sentiment), dates = reviews.map((r) => r.date).sort();
  const count = (mood) => analyzed.filter((r) => r.sentiment === mood).length;
  return {
    total: reviews.length, analyzed: analyzed.length, from: dates[0], to: dates.at(-1),
    average: reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length,
    positive: count("positive"), neutral: count("neutral"), negative: count("negative"),
    mismatch: analyzed.filter(isMismatch).length, low: analyzed.filter(isLowConfidence).length,
  };
}

// 추이 묶음 단위. start는 그 날짜가 속한 묶음의 첫날, next는 다음 묶음의 첫날이다. (날짜는 모두 UTC 자정으로 다룬다)
const shift = (time, change) => { const d = new Date(time); change(d); return d.getTime(); };
const parts = (time) => { const d = new Date(time); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
const UNITS = [
  { name: "일별", start: (t) => t, next: (t) => t + DAY,
    label: (t) => `${parts(t).m}.${parts(t).d}`, title: (t) => `${parts(t).y}년 ${parts(t).m}월 ${parts(t).d}일` },
  { name: "주별", start: (t) => t - (new Date(t).getUTCDay() + 6) % 7 * DAY, next: (t) => t + 7 * DAY,
    label: (t) => `${parts(t).m}.${parts(t).d}`, title: (t) => `${parts(t).y}년 ${parts(t).m}월 ${parts(t).d}일부터 한 주` },
  { name: "월별", start: (t) => shift(t, (d) => d.setUTCDate(1)), next: (t) => shift(t, (d) => d.setUTCMonth(d.getUTCMonth() + 1)),
    label: (t) => `${String(parts(t).y).slice(2)}.${parts(t).m}`, title: (t) => `${parts(t).y}년 ${parts(t).m}월` },
  { name: "분기별", start: (t) => shift(t, (d) => d.setUTCMonth(d.getUTCMonth() - d.getUTCMonth() % 3, 1)), next: (t) => shift(t, (d) => d.setUTCMonth(d.getUTCMonth() + 3)),
    label: (t) => `${String(parts(t).y).slice(2)}.${Math.ceil(parts(t).m / 3)}분기`, title: (t) => `${parts(t).y}년 ${Math.ceil(parts(t).m / 3)}분기` },
  { name: "연도별", start: (t) => shift(t, (d) => d.setUTCMonth(0, 1)), next: (t) => shift(t, (d) => d.setUTCFullYear(d.getUTCFullYear() + 1)),
    label: (t) => `${parts(t).y}`, title: (t) => `${parts(t).y}년` },
];

/**
 * 기간별 감정 건수. 묶음이 limit개를 넘지 않는 가장 작은 단위를 고른다.
 * 리뷰가 없는 기간도 빈 묶음으로 남겨 간격이 보이게 한다.
 */
export function trend(reviews, limit = 24) {
  const rows = reviews.filter((r) => r.sentiment), times = rows.map((r) => Date.parse(r.date));
  if (!rows.length) return { unit: UNITS[0].name, buckets: [], max: 0 };
  const first = Math.min(...times), last = Math.max(...times);
  for (const unit of UNITS) {
    const buckets = new Map();
    for (let t = unit.start(first); t <= last && buckets.size <= limit; t = unit.next(t)) {
      buckets.set(t, { label: unit.label(t), title: unit.title(t), total: 0, positive: 0, neutral: 0, negative: 0 });
    }
    if (buckets.size > limit && unit !== UNITS.at(-1)) continue;
    rows.forEach((r) => { const b = buckets.get(unit.start(Date.parse(r.date))); if (b) { b[r.sentiment]++; b.total++; } });
    const list = [...buckets.values()];
    return { unit: unit.name, buckets: list, max: Math.max(...list.map((b) => b.total)) };
  }
}

/** 최근 7일 부정 비율이 직전 7일보다 20%p 이상 늘면 알린다. 기간마다 10건 이상일 때만 판단한다. */
export function alertText(reviews) {
  const rows = reviews.filter((r) => r.sentiment).map((r) => [Date.parse(r.date), r.sentiment]);
  const last = Math.max(...rows.map(([t]) => t));
  const recent = rows.filter(([t]) => t > last - 7 * DAY), before = rows.filter(([t]) => t <= last - 7 * DAY && t > last - 14 * DAY);
  if (Math.min(recent.length, before.length) < 10) return null;
  const bad = (list) => list.filter(([, s]) => s === "negative").length;
  if (bad(recent) / recent.length - bad(before) / before.length < 0.2) return null;
  return `부정 리뷰가 늘었습니다. 최근 7일 ${percent(bad(recent), recent.length)}, 직전 7일 ${percent(bad(before), before.length)}`;
}

/**
 * 메신저나 문서에 붙여 넣을 글. 화면의 숫자, 요약, 키워드, 제안을 화면과 같은 순서로 담는다.
 * 리뷰 원문은 넣지 않는다. 원문은 CSV로 남긴다.
 */
export function digest(result) {
  const { app, reviews, insight } = result, s = summarize(reviews);
  const store = typeof app.averageUserRating === "number" && app.userRatingCount > 0 ? ` (스토어 전체 평균 ${app.averageUserRating.toFixed(1)}점)` : "";
  const block = (title, items) => (items?.length ? ["", title, ...items.map((text) => `- ${text}`)] : []);
  const words = (items) => items?.slice(0, 7).map((k) => `${k.keyword} (${k.count}건)`);
  return [
    `${app.trackName} 리뷰 분석${result.sample ? " (예시 자료)" : ""}`,
    `${countryName(result.country)} App Store 최신 리뷰 ${s.total}건, ${s.from} ~ ${s.to}`,
    "",
    `감정: ${MOODS.map((m) => `${LABELS[m]} ${percent(s[m], s.analyzed)} (${s[m]}건)`).join(", ")}`,
    s.analyzed < s.total ? `${s.total}건 가운데 ${s.analyzed}건만 분석한 값입니다.` : null,
    `최신 리뷰 평균 별점: ${s.average.toFixed(1)}점${store}`,
    alertText(reviews),
    ...(insight?.summary ? ["", "요약", insight.summary] : []),
    ...block("칭찬 키워드", words(insight?.positive)),
    ...block("불만 키워드", words(insight?.negative)),
    ...block("개선 제안", insight?.suggestions),
    "",
    "감정, 요약, 개선 제안은 AI가 만들어 틀릴 수 있습니다.",
  ].filter((line) => line !== null).join("\n");
}

/** main.py import로 다시 읽을 수 있는 열 이름을 쓴다. 엑셀 수식으로 실행될 글자는 막는다. */
export function csv(reviews, product) {
  const cell = (v) => { const s = String(v ?? ""); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };
  return [["review_id", "text", "rating", "date", "product", "sentiment", "confidence"],
    ...reviews.map((r) => [r.key, r.text, r.rating, r.date, product, r.sentiment, r.confidence])]
    .map((row) => row.map(cell).join(",")).join("\r\n");
}

/** 어느 앱을 언제 몇 건 분석한 파일인지 이름에서 알 수 있게 한다. 파일 이름에 못 쓰는 글자는 밑줄로 바꾼다. */
export function csvName(product, count, day) {
  const name = String(product).replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  return `${name || "앱"}_리뷰_${count}건_${day}.csv`;
}

/*
  줄바꿈. 화면의 글이 좁은 화면에서 뜻이 이어지는 자리에서 끊기지 않게 하는 규칙이다.
  화면에 넣을 때만 쓴다. 복사하는 글과 CSV, 리뷰 원문에는 쓰지 않는다.
*/
const TIE = "\u00a0";   // 줄바꿈 없는 공백
/** 이 화면에서 한 낱말처럼 쓰는 말. */
const TERMS = ["App Store", "Google Play", "접속 암호", "개선 제안", "근거 리뷰", "최신 리뷰", "감정 분석", "분석 결과", "분석 서버", "결과 요약",
  "예시 결과", "묶음 페이지", "인터넷 연결", "요약 칸", "요약 글", "apps.apple.com 주소"];
/** 앞말($1)과 뒷말 사이의 공백을 묶는 자리. */
const TIES = [
  /((?:^|[ \u00a0])(?:[이그한두새앱]|AI|다시)) (?=\S)/g,             // 이 앱, 그 기간, 두 글자, AI 서버, 다시 해
  /(\S:) (?=\S)/g,                                                    // 이유: 요청이
  /(\S) (?=수 [있없])/g, /([ \u00a0]수) (?=[있없])/g,                 // 분석할 수 없습니다
  /(\S) (?=주세요)/g, /(\S지) (?=[않못])/g, /(들어) (?=있)/g,         // 넣어 주세요, 찾지 못했습니다, 들어 있습니다
  /(\S) (?=(?:뒤|중|위|가운데)(?:[ \u00a0.,]|$))/g, /([ \u00a0]위) (?=\S)/g, /(중) (?=\()/g,   // 잠시 뒤, 모으는 중 (50건), 결과 위 안내
  /(최근|직전|전체|나머지|리뷰|평가|긍정|중립|부정|오전|오후) (?=\d)/g,   // 최근 7일, 리뷰 50건
  /(\d[년월일]) (?=\d)/g, /(\d\S*) (?=미만)/g, /(만) (?=개)/g,        // 12월 31일, 7일 64%, 3자 미만, 97.6만 개
];

/** "숫자와 차트"처럼 짝을 이루는 말. 화면이 하는 짧은 말에만 쓴다. 남이 쓴 긴 글에서는 "~와", "~과" 뒤가 줄을 바꾸기 좋은 자리다. */
const PAIR = /(\S[와과]) (?=\S)/g;

/** 떨어지면 어색한 말 사이의 공백을 줄바꿈 없는 공백으로 바꾼다. prose는 AI가 쓴 요약처럼 문단으로 흐르는 글이다. */
export function tie(text, { prose = false } = {}) {
  let out = TERMS.reduce((s, term) => s.replaceAll(term, term.replace(" ", TIE)), String(text));
  for (const rule of prose ? TIES : [...TIES, PAIR]) out = out.replace(rule, `$1${TIE}`);
  out = out.replace(/"[^"]{1,12}"|\([^()]{1,14}\)/g, (inside) => inside.replaceAll(" ", TIE));   // 짧은 따옴표와 괄호 안
  // 마지막 줄에 낱말 하나만 남지 않게 끝의 두 마디를 묶는다. 묶음이 길어지면 좁은 화면에서 넘치므로 14자까지만.
  const words = out.split(" "), last = words.at(-1);
  if (words.length > 1 && !last.includes(TIE) && words.at(-2).length + last.length < 14) words.splice(-2, 2, `${words.at(-2)}${TIE}${last}`);
  return words.join(" ");
}

/**
 * 안내 글을 줄바꿈 덩이로 나눈다. 문장마다 한 덩이이고, 쉼표가 하나뿐인 문장은 쉼표에서 두 구절로 나눈다(쉼표가 여럿이면 나열로 본다).
 * 화면은 덩이를 통째로 다음 줄로 넘긴다(view.js의 flow). 돌려주는 값은 문장의 배열이고, 문장은 구절의 배열이다.
 */
export function units(text) {
  return String(text ?? "").trim().replace(/([.?!]["”)]?) +/g, "$1\n").split("\n").filter(Boolean).map((sentence) => {
    const parts = sentence.split(", ");
    return (parts.length === 2 && parts.every((part) => part.includes(" ")) ? [`${parts[0]},`, parts[1]] : [sentence]).map(tie);
  });
}
