// 화면과 상관없는 계산. 규칙은 파이썬 본체(review_app/)와 같다.
const MOODS = ["positive", "neutral", "negative"];
const DAY = 86_400_000;

export function parseLink(value) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`);
  } catch {
    return null;
  }
  if (!["apps.apple.com", "itunes.apple.com"].includes(url.hostname)) return null;
  const id = url.pathname.match(/\/id(\d+)(?:\/|$)/)?.[1];
  return id ? { id, country: url.pathname.match(/^\/([a-z]{2})\//)?.[1] ?? "kr" } : null;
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

/** AI가 말한 횟수 대신 근거로 댄 리뷰 번호를 직접 센다. */
export function extraction(answer, reviews) {
  const ids = new Set(reviews.map((r) => r.id));
  const count = (items) => (Array.isArray(items) ? items : [])
    .filter((k) => typeof k?.keyword === "string" && k.keyword.trim() && Array.isArray(k.review_ids))
    .map((k) => ({ keyword: k.keyword.trim(), count: new Set(k.review_ids.filter((i) => ids.has(i))).size }))
    .filter((k) => k.count).sort((a, b) => b.count - a.count);
  return {
    positive: count(answer?.positive_keywords), negative: count(answer?.negative_keywords),
    summary: typeof answer?.summary === "string" ? answer.summary.trim() : "",
    suggestions: (Array.isArray(answer?.suggestions) ? answer.suggestions : []).filter((s) => typeof s === "string" && s.trim()),
  };
}

export const percent = (part, whole) => (whole ? `${(part / whole * 100).toFixed(1)}%` : "-");

export function summarize(reviews) {
  const analyzed = reviews.filter((r) => r.sentiment), dates = reviews.map((r) => r.date).sort();
  const count = (mood) => analyzed.filter((r) => r.sentiment === mood).length;
  return {
    total: reviews.length, analyzed: analyzed.length, from: dates[0], to: dates.at(-1),
    average: reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length,
    positive: count("positive"), neutral: count("neutral"), negative: count("negative"),
    mismatch: analyzed.filter((r) => (r.rating >= 4 && r.sentiment === "negative") || (r.rating <= 2 && r.sentiment === "positive")).length,
  };
}

/** 기간 길이에 따라 일, 주, 월로 묶는다. 리뷰가 없는 날도 빈칸으로 남긴다. */
export function trend(reviews) {
  const rows = reviews.filter((r) => r.sentiment), times = rows.map((r) => Date.parse(r.date));
  const first = Math.min(...times), last = Math.max(...times), span = (last - first) / DAY;
  const unit = span <= 31 ? "일별" : span <= 180 ? "주별" : "월별";
  const start = (time) => {
    const d = new Date(time);
    if (unit === "주별") d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    if (unit === "월별") d.setUTCDate(1);
    return d.getTime();
  };
  const next = (time) => {
    const d = new Date(time);
    if (unit === "월별") d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCDate(d.getUTCDate() + (unit === "주별" ? 7 : 1));
    return d.getTime();
  };
  const buckets = new Map();
  for (let t = start(first); t <= last; t = next(t)) {
    const d = new Date(t), month = d.getUTCMonth() + 1;
    buckets.set(t, { label: unit === "월별" ? `${String(d.getUTCFullYear()).slice(2)}.${month}` : `${month}.${d.getUTCDate()}`, total: 0, positive: 0, neutral: 0, negative: 0 });
  }
  rows.forEach((r) => { const b = buckets.get(start(Date.parse(r.date))); b[r.sentiment]++; b.total++; });
  return { unit, buckets: [...buckets.values()] };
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

/** main.py import로 다시 읽을 수 있는 열 이름을 쓴다. 엑셀 수식으로 실행될 글자는 막는다. */
export function csv(reviews, product) {
  const cell = (v) => { const s = String(v ?? ""); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };
  return [["review_id", "text", "rating", "date", "product", "sentiment", "confidence"],
    ...reviews.map((r) => [r.key, r.text, r.rating, r.date, product, r.sentiment, r.confidence])]
    .map((row) => row.map(cell).join(",")).join("\r\n");
}
