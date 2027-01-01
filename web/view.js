// 결과 화면 그리기. 리뷰와 AI가 만든 글은 남이 쓴 글이라 항상 textContent로만 넣는다.
import { LABELS, alertText, countryName, countText, csv, csvName, digest, isLowConfidence, isMismatch, percent, shortfall, summarize, tie, trend, units } from "./logic.js";

export const $ = (id) => document.getElementById(id);
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const MOODS = Object.keys(LABELS);
const PAGE = 20;
const FILTERS = {
  positive: (r) => r.sentiment === "positive", neutral: (r) => r.sentiment === "neutral", negative: (r) => r.sentiment === "negative",
  mismatch: isMismatch, low: isLowConfidence, failed: (r) => !r.sentiment,
};

let current = null;   // 화면에 그린 결과
let actions = {};     // 다시 분석하기처럼 서버를 불러야 하는 일. app.js가 넘겨준다
let shown = PAGE;     // 목록에 보여 준 리뷰 수
let chosen = null;    // 고른 키워드. 그 키워드의 근거 리뷰만 목록에 보여 준다
let keys = [];        // 키워드와 그 버튼
let chart = null;     // 추이 차트의 묶음과 막대

export function el(tag, { text, cls, style, ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  if (style) Object.assign(node.style, style);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children.filter((child) => child || child === 0));
  return node;
}

function button(label, onClick, attributes = {}, ...children) {
  const node = el("button", { type: "button", ...attributes }, label, ...children);
  node.addEventListener("click", onClick);
  return node;
}

/**
 * 안내 글을 문맥에 맞게 줄이 바뀌도록 넣을 조각으로 만든다. 문장과 구절을 한 덩이(style.css의 .s)로 싸서,
 * 줄에 남은 자리에 다 들어가지 않으면 통째로 다음 줄로 넘긴다. 덩이를 나누고 말을 묶는 규칙은 logic.js의 units에 있다.
 * 화면이 하는 말에만 쓴다. 리뷰 원문은 손대지 않는다.
 */
const chunk = (text) => el("span", { text, cls: "s" });
export const flow = (text) => units(text).flatMap((parts, i) => [i ? " " : null,
  parts.length > 1 ? el("span", { cls: "g" }, ...parts.flatMap((part, k) => [k ? " " : null, chunk(part)])) : chunk(parts[0])]).filter(Boolean);

export const say = (node, text) => node.replaceChildren(...flow(text));

const notice = (head, body, { warn = false, action = null, screenOnly = false } = {}) =>
  el("div", { cls: `notice${warn ? " warn" : ""}${screenOnly ? " screen-only" : ""}` },
    el("p", {}, el("strong", { text: tie(head), cls: "s" }), ...(body ? [" ", ...flow(body)] : [])), action);
const when = (time) => new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(time);
const localDay = (time) => { const d = new Date(time); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); };

/** 결과 전체를 그린다. restored는 새로 고침 뒤 되살린 결과라는 뜻이다. */
export function draw(result, handlers, { restored = false } = {}) {
  current = result;
  actions = handlers;
  const { app, reviews, insight } = result, s = summarize(reviews), missing = s.total - s.analyzed;
  $("result").hidden = false;   // 리뷰가 몇 줄인지 재려면 먼저 보여야 한다
  document.title = `${app.trackName} · 앱 리뷰 분석`;

  const icon = $("icon");
  icon.onerror = () => { icon.hidden = true; };   // 아이콘을 못 받으면 깨진 그림 대신 비워 둔다
  icon.hidden = !app.artworkUrl100;
  if (app.artworkUrl100) icon.src = app.artworkUrl100;
  $("name").textContent = app.trackName;
  $("scope").replaceChildren(el("span", { text: tie(`${countryName(result.country)} App Store 최신 리뷰 ${s.total}건`) }), el("span", { text: `${s.from} ~ ${s.to}`, cls: "nowrap" }));
  say($("shortfall"), shortfall(result));
  $("shortfall").hidden = !$("shortfall").textContent;
  $("printed").textContent = result.sample ? "" : `${when(result.at)}에 분석`;

  const alert = alertText(reviews), cut = alert ? alert.indexOf(". ") + 1 : 0;
  $("notices").replaceChildren(...[
    result.sample && notice("예시 자료입니다.", "앱, 리뷰, 분석 결과는 지어낸 것입니다.",
      { action: button("예시 닫기", () => actions.closeSample(), { cls: "secondary" }) }),
    // 인쇄할 때는 제목 밑의 분석 시각(#printed)이 대신한다.
    restored && notice(`${when(result.at)}에 분석한 결과입니다.`, "탭을 닫으면 사라지고, 새로 분석하면 바뀝니다.", { screenOnly: true }),
    missing > 0 && notice(`${s.total}건 가운데 ${s.analyzed}건만 분석했습니다.`,
      `나머지 ${missing}건은 아래 숫자와 차트에 없습니다.${result.analysisError ? ` 이유: ${result.analysisError}` : ""}`,
      { warn: true, action: button(`나머지 ${missing}건 분석하기`, () => actions.resume(), { cls: "secondary" }) }),
    alert && notice(alert.slice(0, cut), alert.slice(cut + 1), { warn: true }),
    s.analyzed < 30 && notice(`분석한 리뷰가 ${s.analyzed}건입니다.`, "건수가 적어 비율이 정확하지 않을 수 있습니다."),
  ].filter(Boolean));

  $("mood-bar").replaceChildren(...MOODS.filter((m) => s[m]).map((m) => el("i", { cls: m, style: { flexGrow: s[m], flexBasis: 0 } })));
  $("mood-list").replaceChildren(...MOODS.map((m) => el("li", {},
    el("span", {}, el("i", { cls: m }), LABELS[m]), el("strong", { text: percent(s[m], s.analyzed) }), el("span", { text: `${s[m]}건` }))));

  // 스토어에 보이는 별점은 지금까지의 모든 평가라서 최신 리뷰만 센 값과 다르다. 둘을 나란히 적어 헷갈리지 않게 한다.
  const store = typeof app.averageUserRating === "number" && app.userRatingCount > 0
    ? `스토어 전체 평균은 ${app.averageUserRating.toFixed(1)}점입니다 (평가 ${countText(app.userRatingCount)}).` : `최신 리뷰 ${s.total}건만 센 값입니다.`;
  $("rating").replaceChildren(el("span", { text: "최신 리뷰 평균 별점", cls: "stat-label" }),
    el("strong", { text: `${s.average.toFixed(1)}점` }), el("span", { cls: "stat-note" }, ...flow(store)));
  // 읽는 순서는 상태(감정, 별점) → 이유(요약, 키워드) → 할 일(제안) → 근거(차트, 리뷰)다.
  // 아래 두 타일은 근거를 확인하는 도구라서 리뷰 목록 바로 위에 둔다.
  $("tiles").replaceChildren(
    tile("별점과 내용이 다른 리뷰", `${s.mismatch}건`, "별점은 높은데 부정이거나, 별점은 낮은데 긍정인 리뷰입니다.", s.mismatch && "mismatch"),
    tile("AI 확신이 낮은 리뷰", `${s.low}건`, "AI가 감정을 확신하지 못한 리뷰입니다. 읽고 판단해 주세요.", s.low && "low"));

  const empty = !insight?.summary;
  if (empty) say($("summary"), `요약을 만들지 못했습니다.${result.insightError ? ` 이유: ${result.insightError}` : ""}`);
  else $("summary").textContent = tie(insight.summary, { prose: true });   // AI가 쓴 요약과 제안은 문단 그대로 두고 말만 묶는다. 복사하는 글(digest)은 원문 그대로다
  $("summary").classList.toggle("error", empty);
  $("retry-summary").hidden = !empty || Boolean(result.sample);
  $("copy-note").textContent = "";
  keys = [];
  keywords("positive", insight?.positive);
  keywords("negative", insight?.negative);
  $("suggest-box").hidden = !insight?.suggestions.length;
  $("suggestions").replaceChildren(...(insight?.suggestions ?? []).map((text) => el("li", { text: tie(text, { prose: true }) })));

  drawRatings(reviews);
  drawTrend(reviews);

  // '분석하지 못함'은 그런 리뷰가 있을 때만 고를 수 있게 한다. (iOS는 option의 hidden을 무시해서 넣었다 뺐다 한다)
  $("filter").querySelector('[value="failed"]')?.remove();
  if (missing) $("filter").append(el("option", { text: "분석하지 못함", value: "failed" }));
  $("filter").value = "";
  $("download-note").textContent = "";
  // 다 읽은 뒤의 다음 행동. 예시에서는 닫고 돌아가는 길만 둔다.
  $("another").hidden = Boolean(result.sample);
  $("close-sample").hidden = !result.sample;
  chosen = null;
  shown = PAGE;
  drawList();
}

function tile(label, value, note, filter) {
  const parts = [el("span", { text: label, cls: "tile-label" }), el("strong", { text: value }), el("span", { cls: "tile-note" }, ...flow(note))];
  if (!filter) return el("li", {}, el("div", { cls: "tile" }, ...parts));
  return el("li", {}, button("", () => { chosen = null; $("filter").value = filter; showList(); }, { cls: "tile" },
    ...parts, el("span", { text: "리뷰 보기", cls: "tile-go" })));
}

function keywords(id, items) {
  if (!items?.length) {
    return $(id).replaceChildren(el("p", { cls: "note" }, ...flow(items ? "키워드가 없습니다." : "요약을 만들지 못해 키워드가 없습니다.")));
  }
  $(id).replaceChildren(el("ul", { cls: "keywords" }, ...items.slice(0, 7).map((item) => {
    const node = button(`${item.keyword}\u00a0`, () => {   // 건수가 키워드에서 떨어져 다음 줄로 가지 않게 묶는다
      chosen = chosen?.item === item ? null : { item, ids: new Set(item.ids) };
      $("filter").value = "";
      if (chosen) showList(); else drawList();
    }, { cls: "keyword", "aria-pressed": "false" }, el("span", { text: `${item.count}건` }));
    keys.push({ item, node });
    return el("li", {}, node);
  })));
}

/** 막대 길이는 리뷰 수에 비례한다. 가장 많은 별점이 칸을 다 채운다. */
function drawRatings(reviews) {
  const groups = [5, 4, 3, 2, 1].map((rating) => [rating, reviews.filter((r) => r.rating === rating)]);
  const max = Math.max(...groups.map(([, rows]) => rows.length));
  $("ratings").replaceChildren(...groups.map(([rating, rows]) => {
    const counts = [...MOODS.map((m) => [m, LABELS[m], rows.filter((r) => r.sentiment === m).length]),
      ["missing", "분석하지 못함", rows.filter((r) => !r.sentiment).length]].filter(([, , n]) => n);
    const spoken = `${rating}점 ${rows.length}건${counts.length ? `: ${counts.map(([, label, n]) => `${label} ${n}건`).join(", ")}` : ""}`;
    return el("div", { cls: "bar-row", role: "img", "aria-label": spoken },
      el("span", { text: `${rating}점` }),
      el("div", { cls: "bar-track" }, rows.length > 0 && el("div", { cls: "bar", style: { width: `${rows.length / max * 100}%` } },
        ...counts.map(([m, , n]) => el("i", { cls: m, style: { flexGrow: n, flexBasis: 0 } })))),
      el("span", { text: `${rows.length}건`, cls: "bar-count" }),
      counts.length > 0 && el("small", { text: counts.map(([, label, n]) => `${label} ${n}`).join(" · ") }));
  }));
}

/** 막대 높이는 그 기간의 리뷰 수다. 막대 하나를 골라 두고 그 건수를 차트 아래에 글로 보여 준다. */
function drawTrend(reviews) {
  const { unit, buckets, max } = trend(reviews);
  const counts = (b) => (b.total ? MOODS.map((m) => `${LABELS[m]} ${b[m]}건`).join(", ") : "리뷰 없음");
  const describe = (b) => `${b.title}: ${counts(b)}`;
  const columns = buckets.map((bucket) => el("button", { cls: "column", type: "button", tabindex: "-1", "aria-label": describe(bucket) },
    ...["negative", "neutral", "positive"].filter((m) => bucket[m]).map((m) => el("i", { cls: m, style: { height: `${bucket[m] / max * 148}px` } }))));
  chart = { buckets, columns, counts, index: -1 };
  $("trend-title").textContent = `${unit} 리뷰 수와 감정`;
  $("trend-max").textContent = max ? `최대 ${max}건` : "";
  $("trend").replaceChildren(...columns);
  // 화면이 아주 좁아 차트가 옆으로 넘칠 때는 손가락으로 밀 수 있게 둔다. 평소에는 좌우로 문질러 막대를 고른다.
  $("trend").style.touchAction = $("trend").scrollWidth > $("trend").clientWidth ? "auto" : "";
  $("trend-hint").hidden = buckets.length < 2;

  // 날짜 이름은 320px 화면에서도 겹치지 않을 만큼만 쓴다(분기 이름은 길어서 셋까지). 가장 최근 묶음에는 항상 쓴다.
  const step = Math.ceil(buckets.length / (unit === "분기별" ? 3 : 5));
  $("trend-axis").replaceChildren(...buckets.map((bucket, i) => {
    if ((buckets.length - 1 - i) % step) return null;
    const half = [...bucket.label].reduce((width, ch) => width + (ch > "\u2e7f" ? 12.5 : ch === "." ? 4 : 7.5), 0) / 2;
    return el("span", { text: bucket.label, style: { left: `clamp(${half}px, ${(i + 0.5) / buckets.length * 100}%, calc(100% - ${half}px))` } });
  }).filter(Boolean));
  pick(buckets.length - 1);
}

function pick(index, focus = false) {
  if (!chart?.columns[index] || (index === chart.index && !focus)) return;
  chart.columns.forEach((column, i) => {
    column.tabIndex = i === index ? 0 : -1;   // 차트 전체가 Tab 한 번에 지나가게 하나만 남긴다
    if (i === index) column.setAttribute("aria-current", "true"); else column.removeAttribute("aria-current");
  });
  chart.index = index;
  // 기간과 건수를 한 덩이씩. 좁으면 건수가 통째로 다음 줄로 간다.
  $("trend-detail").replaceChildren(chunk(tie(`${chart.buckets[index].title}:`)), " ", chunk(tie(chart.counts(chart.buckets[index]))));
  if (focus) chart.columns[index].focus();
}

/** 막대가 가늘어도 고를 수 있게, 누른 자리에서 가장 가까운 막대를 찾는다. */
function nearest(x) {
  let best = 0, gap = Infinity;
  chart.columns.forEach((column, i) => {
    const box = column.getBoundingClientRect(), distance = Math.abs(x - (box.left + box.width / 2));
    if (distance < gap) [best, gap] = [i, distance];
  });
  return best;
}

function reviewItem(r) {
  return el("li", { tabindex: "-1" },
    // 별점 · 날짜 · 감정. 좁아서 줄이 바뀌면 감정과 그 꼬리표가 함께 넘어간다(style.css의 .dots).
    el("p", { cls: "meta dots" },
      el("span", { text: "★".repeat(r.rating) + "☆".repeat(5 - r.rating), role: "img", "aria-label": `별점 ${r.rating}점` }),
      el("span", { text: r.date }),
      el("span", {},
        r.sentiment ? el("span", { cls: `tag ${r.sentiment}` }, el("i"), LABELS[r.sentiment]) : "분석하지 못함",
        isLowConfidence(r) && el("span", { text: "확신 낮음", cls: "low" }))),
    el("p", { text: r.text, cls: "text clamp" }));
}

/** 다섯 줄을 넘는 리뷰에만 펼치기 버튼을 단다. 화면 폭이 바뀌면 다시 잰다. */
function fit(item) {
  const text = item.querySelector(".text"), toggle = item.querySelector("button");
  if (!text.classList.contains("clamp")) return;   // 펼쳐 둔 글은 그대로 둔다
  const long = text.scrollHeight > text.clientHeight + 1;
  if (long && !toggle) {
    const node = button("펼치기", () => {
      const open = !text.classList.toggle("clamp");
      node.textContent = open ? "접기" : "펼치기";
      node.setAttribute("aria-expanded", String(open));
    }, { cls: "link", "aria-expanded": "false" });
    item.append(node);
  } else if (!long && toggle) {
    toggle.remove();
  }
}

/** focusFrom이 있으면 새로 나온 첫 리뷰로 포커스를 옮겨, 더 보기 버튼이 사라져도 자리를 잃지 않게 한다. */
function drawList(focusFrom = -1) {
  const test = chosen ? (r) => chosen.ids.has(r.id) : FILTERS[$("filter").value];
  const rows = test ? current.reviews.filter(test) : current.reviews;
  $("list-count").textContent = `${rows.length}건`;
  $("chip").hidden = !chosen;
  $("chip-text").textContent = chosen ? tie(`"${chosen.item.keyword}"의 근거 리뷰만 보입니다.`) : "";
  keys.forEach(({ item, node }) => node.setAttribute("aria-pressed", String(chosen?.item === item)));
  const items = rows.slice(0, shown).map(reviewItem);
  $("reviews").replaceChildren(...items);
  items.forEach(fit);
  $("empty").hidden = rows.length > 0;
  $("more").hidden = rows.length <= shown;
  $("more").textContent = `${Math.min(PAGE, rows.length - shown)}건 더 보기 (${Math.min(shown, rows.length)}/${rows.length})`;
  say($("print-note"), rows.length > shown ? `리뷰 ${rows.length}건 가운데 화면에 펼친 ${shown}건만 인쇄됩니다. 전체는 CSV로 저장해 주세요.` : "");
  items[focusFrom]?.focus();
}

/** 타일이나 키워드로 거른 뒤에는 목록으로 데려간다. */
function showList() {
  shown = PAGE;
  drawList();
  $("list").scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
  $("list-title").focus({ preventScroll: true });
}

function reset() {
  chosen = null;
  $("filter").value = "";
  shown = PAGE;
  drawList();
  $("filter").focus();
}

$("trend").addEventListener("pointerdown", (event) => pick(nearest(event.clientX)));
$("trend").addEventListener("pointermove", (event) => pick(nearest(event.clientX)));
$("trend").addEventListener("keydown", (event) => {
  const to = { ArrowLeft: chart.index - 1, ArrowRight: chart.index + 1, Home: 0, End: chart.columns.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  pick(Math.max(0, Math.min(chart.columns.length - 1, to)), true);
});
$("retry-summary").addEventListener("click", () => actions.retrySummary());

/** 클립보드 API가 막힌 브라우저(일부 앱 속 브라우저)에서 쓰는 옛 방식. */
function copyByHand(text) {
  const area = el("textarea", { readonly: "", "aria-hidden": "true", style: { position: "fixed", top: "0", opacity: "0" } });
  area.value = text;
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length);   // iOS는 select()만으로는 고르지 않는다
  let copied = false;
  try { copied = document.execCommand("copy"); } catch { /* 이 방식도 없는 브라우저 */ }
  area.remove();
  return copied;
}

// 요약, 키워드, 제안은 CSV에 들어가지 않는다. 메신저나 문서에 바로 붙일 수 있게 글로 복사해 준다.
$("copy").addEventListener("click", async () => {
  const text = digest(current);
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = copyByHand(text);
    $("copy").focus();
  }
  say($("copy-note"), copied ? "결과 요약을 복사했습니다." : "복사하지 못했습니다. 요약 글을 길게 눌러 복사해 주세요.");
});
$("filter").addEventListener("change", () => { chosen = null; shown = PAGE; drawList(); });
$("more").addEventListener("click", () => { const from = shown; shown += PAGE; drawList(from); });
$("chip-clear").addEventListener("click", reset);
$("show-all").addEventListener("click", reset);
$("download").addEventListener("click", () => {
  const name = csvName(current.app.trackName, current.reviews.length, localDay(current.at));
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv(current.reviews, current.app.trackName)], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  // 파일 이름은 한 줄에 들어가면 자르지 않고, 더 길면 밑줄 뒤에서만 줄을 바꾼다.
  const file = el("span", { cls: "g" }, ...name.split("_").flatMap((part, i, all) => (i < all.length - 1 ? [chunk(`${part}_`), el("wbr")] : [chunk(part)])));
  $("download-note").replaceChildren(el("span", { cls: "g" }, file, " ", chunk(tie("파일로 내려받습니다."))), " ",
    ...flow(`거른 목록이 아닌 전체 ${current.reviews.length}건이 들어 있습니다.`));
});
let measuring = 0;
addEventListener("resize", () => {
  cancelAnimationFrame(measuring);
  measuring = requestAnimationFrame(() => { if (current) [...$("reviews").children].forEach(fit); });
});
