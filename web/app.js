import { alertText, csv, extraction, parseEntries, parseLink, percent, summarize, trend, usable, validResults } from "./logic.js";

const SERVER = "https://2nd3-3.syseo0107.workers.dev";
const APPLE = "https://itunes.apple.com";
const LABELS = { positive: "긍정", neutral: "중립", negative: "부정" };
const MOODS = Object.keys(LABELS);
const $ = (id) => document.getElementById(id);
const PAGE = 20;
let current = null;
let shown = PAGE;

/** 리뷰와 AI 글은 남이 쓴 글이라 항상 textContent로 넣는다. */
function el(tag, { text, cls, style, title } = {}, ...children) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  if (style) Object.assign(node.style, style);
  if (title) node.title = title;
  node.append(...children);
  return node;
}

function status(message, { error = false, progress = null } = {}) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
  $("progress").hidden = progress === null;
  if (progress !== null) $("progress").value = progress;
}

async function apple(path) {
  let response;
  try {
    response = await fetch(APPLE + path);
  } catch {
    throw new Error("App Store에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.");
  }
  if (!response.ok) throw new Error(`App Store가 응답하지 않았습니다. (HTTP ${response.status})`);
  return response.json();
}

async function collect(link, count) {
  const app = (await apple(`/lookup?id=${link.id}&country=${link.country}`)).results?.[0];
  if (!app) throw new Error("앱을 찾을 수 없습니다. 링크의 국가를 확인해 주세요.");
  const rows = new Map();
  for (let page = 1; page <= 10 && rows.size < count; page++) {
    status(`리뷰를 모으는 중 (${rows.size}건)`, { progress: 0 });
    let batch;
    try {
      batch = parseEntries(await apple(`/${link.country}/rss/customerreviews/page=${page}/id=${link.id}/sortBy=mostRecent/json`));
    } catch (error) {
      if (!rows.size) throw error;
      break;
    }
    if (!batch.length) break;
    batch.forEach((row) => rows.set(row.key, row));
  }
  const reviews = [...rows.values()].slice(0, count).filter((r) => usable(r.text)).map((r, i) => ({ ...r, id: i + 1 }));
  if (!reviews.length) throw new Error("이 국가의 App Store에 분석할 리뷰가 없습니다.");
  return { app, reviews };
}

async function server(path, body, retry = 1) {
  let response;
  try {
    response = await fetch(SERVER + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${encodeURIComponent($("code").value)}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    if (retry) return server(path, body, retry - 1);
    throw new Error("분석 서버에 연결하지 못했습니다.");
  }
  if (response.status === 503 && retry) return server(path, body, retry - 1);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error ?? `분석 서버 오류 (HTTP ${response.status})`), { status: response.status });
  return data;
}

/** 10건씩 묶어 세 묶음을 동시에 보낸다. 한 묶음이 실패해도 나머지는 계속한다. */
async function analyze(reviews) {
  const batches = [];
  for (let i = 0; i < reviews.length; i += 10) batches.push(reviews.slice(i, i + 10));
  let done = 0, failure = null;
  const work = async () => {
    for (let batch; !failure?.fatal && (batch = batches.shift());) {
      try {
        const valid = validResults(await server("/analyze", { reviews: batch.map(({ id, text }) => ({ id, text })) }), batch);
        batch.forEach((r) => Object.assign(r, valid.get(r.id)));
      } catch (error) {
        failure = { message: error.message, fatal: [401, 429, 500, 502].includes(error.status) };
      }
      done += batch.length;
      status(`감정을 분석하는 중 (${done}/${reviews.length}건)`, { progress: done / reviews.length * 0.85 });
    }
  };
  await Promise.all([work(), work(), work()]);
  if (!reviews.some((r) => r.sentiment)) throw new Error(failure?.message ?? "감정 분석 결과를 받지 못했습니다.");
}

// 화면 그리기 -------------------------------------------------------------

function keywords(id, items) {
  $(id).replaceChildren(...items.slice(0, 7).map((k) => el("li", { text: `${k.keyword} ` }, el("span", { text: `${k.count}건` }))));
  if (!items.length) $(id).replaceChildren(el("p", { text: "뚜렷하게 나온 내용이 없습니다.", cls: "note" }));
}

function drawRatings(reviews) {
  $("ratings").replaceChildren(...[5, 4, 3, 2, 1].map((rating) => {
    const rows = reviews.filter((r) => r.rating === rating && r.sentiment);
    const counts = MOODS.map((m) => [m, rows.filter((r) => r.sentiment === m).length]).filter(([, n]) => n);
    const text = counts.map(([m, n]) => `${LABELS[m]} ${n}`).join(", ") || "리뷰 없음";
    return el("div", { cls: "bar-row" },
      el("span", { text: `${rating}점 (${rows.length}건)` }),
      el("div", { cls: "bar" }, ...counts.map(([m, n]) => el("i", { cls: m, style: { flexGrow: n, flexBasis: 0 } }))),
      el("small", { text }));
  }));
}

function drawTrend(reviews) {
  const { unit, buckets } = trend(reviews);
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const step = Math.ceil(buckets.length / 6);
  $("trend-title").textContent = `${unit} 감정`;
  const describe = (b) => `${b.label}: 긍정 ${b.positive}건, 중립 ${b.neutral}건, 부정 ${b.negative}건`;
  const columns = buckets.map((bucket, index) => {
    const column = el("button", { cls: "column" });
    column.type = "button";
    column.setAttribute("aria-label", describe(bucket));
    column.append(...["negative", "neutral", "positive"].filter((m) => bucket[m])
      .map((m) => el("i", { cls: m, style: { height: `${bucket[m] / max * 150}px` } })),
    el("span", { text: index % step === 0 ? bucket.label : "" }));
    const select = () => {
      columns.forEach((c) => c.setAttribute("aria-pressed", String(c === column)));
      $("trend-detail").textContent = describe(bucket);
    };
    column.addEventListener("click", select);
    column.addEventListener("pointerenter", select);
    column.addEventListener("focus", select);
    return column;
  });
  $("trend").replaceChildren(...columns);
  $("trend-detail").textContent = "막대를 누르면 건수가 나옵니다.";
}

function drawList() {
  const filter = $("filter").value;
  const rows = current.reviews.filter((r) => !filter || (filter === "mismatch"
    ? (r.rating >= 4 && r.sentiment === "negative") || (r.rating <= 2 && r.sentiment === "positive") : r.sentiment === filter));
  $("list-count").textContent = `${rows.length}건`;
  $("reviews").replaceChildren(...rows.slice(0, shown).map((r) => {
    const info = el("small", { text: `${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)} · ${r.date} · ` });
    info.append(r.sentiment
      ? el("span", { cls: `tag ${r.sentiment}` }, el("i"), `${LABELS[r.sentiment]} ${r.confidence.toFixed(2)}`) : "분석 실패");
    return el("li", {}, info, el("span", { text: r.text }));
  }));
  $("more").hidden = rows.length <= shown;
}

function draw() {
  const { app, reviews, country, insight, insightError } = current;
  const s = summarize(reviews);
  $("icon").src = app.artworkUrl100;
  $("name").textContent = app.trackName;
  $("scope").textContent = `${country.toUpperCase()} App Store 최신 리뷰 ${s.total}건, ${s.from} ~ ${s.to}`;
  const alert = alertText(reviews);
  $("alert").hidden = !alert;
  $("alert").textContent = alert ?? "";
  $("tiles").replaceChildren(...[
    ["평균 별점", s.average.toFixed(2)],
    ["긍정", percent(s.positive, s.analyzed)], ["중립", percent(s.neutral, s.analyzed)], ["부정", percent(s.negative, s.analyzed)],
    ["별점과 감정이 다름", percent(s.mismatch, s.analyzed)], ["분석 완료", percent(s.analyzed, s.total)],
  ].map(([name, value]) => el("div", {}, el("dt", { text: name }), el("dd", { text: value }))));
  $("summary").textContent = insight?.summary || insightError || "요약을 만들지 못했습니다.";
  keywords("positive", insight?.positive ?? []);
  keywords("negative", insight?.negative ?? []);
  $("suggest-box").hidden = !insight?.suggestions.length;
  $("suggestions").replaceChildren(...(insight?.suggestions ?? []).map((text) => el("li", { text })));
  drawRatings(reviews);
  drawTrend(reviews);
  shown = PAGE;
  $("filter").value = "";
  drawList();
  $("result").hidden = false;
}

// 실행 ------------------------------------------------------------------

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const link = parseLink($("url").value);
  if (!link) return status("App Store 앱 링크를 넣어 주세요. 예: https://apps.apple.com/kr/app/이름/id362057947", { error: true });
  if (!$("code").value) return status("접속 암호를 넣어 주세요.", { error: true });

  $("submit").disabled = true;
  $("result").hidden = true;
  try {
    status("접속 암호를 확인하는 중", { progress: 0 });
    await server("/login", {});
    try { localStorage.setItem("access-code", $("code").value); } catch { /* 저장이 막힌 브라우저에서는 매번 입력 */ }
    const { app, reviews } = await collect(link, Number($("count").value));
    await analyze(reviews);
    status("키워드와 개선점을 정리하는 중", { progress: 0.9 });
    let insight = null, insightError = "";
    try {
      insight = extraction(await server("/extract", { reviews: reviews.map(({ id, text, rating }) => ({ id, text, rating })) }), reviews);
    } catch (error) {
      insightError = `요약을 만들지 못했습니다. ${error.message}`;
    }
    current = { app, reviews, country: link.country, insight, insightError };
    draw();
    const failed = reviews.filter((r) => !r.sentiment).length;
    status(failed ? `분석을 마쳤습니다. ${failed}건은 분석에 실패해 통계에서 뺐습니다.` : "분석을 마쳤습니다.");
    $("result").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  } catch (error) {
    status(error.message, { error: true });
  } finally {
    $("submit").disabled = false;
  }
});

$("filter").addEventListener("change", () => { shown = PAGE; drawList(); });
$("more").addEventListener("click", () => { shown += PAGE; drawList(); });
$("download").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv(current.reviews, current.app.trackName)], { type: "text/csv" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "reviews.csv" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});
try { $("code").value = localStorage.getItem("access-code") ?? ""; } catch { /* 저장이 막힌 브라우저 */ }
