// 실행 흐름: 입력 확인, 리뷰 모으기, 분석 서버 부르기, 진행 표시, 결과 보존.
import { countryName, extraction, parseEntries, parseLink, usable, validResults } from "./logic.js";
import { $, calm, draw } from "./view.js";

const SERVER = "https://2nd3-3.syseo0107.workers.dev";
const APPLE = "https://itunes.apple.com";
const EXAMPLE = "https://apps.apple.com/kr/app/kakaotalk/id362057947";
const LINK_PROBLEMS = {
  empty: "App Store 링크를 넣어 주세요.",
  play: "Google Play 링크는 분석할 수 없습니다. App Store(apps.apple.com) 링크를 넣어 주세요.",
  short: "짧은 링크(apple.co)는 읽을 수 없습니다. 링크를 연 뒤 주소창의 apps.apple.com 주소를 넣어 주세요.",
  notApp: "앱 하나의 링크가 아닙니다. 개발자나 묶음 페이지 말고 앱 화면의 링크를 넣어 주세요.",
  other: "App Store 앱 링크가 아닙니다. apps.apple.com으로 시작하고 id와 숫자가 들어 있는 주소를 넣어 주세요.",
};

/** 저장소가 막힌 브라우저(사생활 보호 모드, 일부 앱 속 브라우저)에서도 멈추지 않게 감싼다. */
const storage = (area) => ({
  get(key) { try { return area().getItem(key); } catch { return null; } },
  set(key, value) { try { area().setItem(key, value); return true; } catch { return false; } },
  remove(key) { try { area().removeItem(key); } catch { /* 지울 것이 없다 */ } },
});
const saved = storage(() => localStorage);   // 접속 암호만 둔다
const tab = storage(() => sessionStorage);   // 마지막 결과와 입력. 탭을 닫으면 사라진다

let current = null;   // 화면에 있는 결과
let job = null;       // 돌고 있는 분석. 돌지 않으면 null

/** 취소한 분석이면 여기서 멈춘다. 실패를 잡아 계속 진행하는 곳마다 먼저 부른다. */
const halt = (signal) => { if (signal.aborted) throw new DOMException("분석을 취소했습니다.", "AbortError"); };
/** 사용자에게 그대로 보여 줄 수 있는 오류. field가 있으면 그 입력 칸 밑에 보여 준다. */
const problem = (message, extra) => Object.assign(new Error(message), { known: true, ...extra });

function status(message, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
}

/** 기억한 암호가 있으면 지우는 버튼을, 없으면 암호 없이 볼 수 있는 예시로 가는 길을 암호 칸 밑에 둔다. */
function remembered(has) {
  $("forget").hidden = !has;
  $("sample-link").hidden = has;
}

function clearError(field) {
  $(`${field}-error`).hidden = true;
  $(`${field}-error`).textContent = "";
  $(field).removeAttribute("aria-invalid");
}

/** 오류를 해당 입력 칸 밑에 쓰고 첫 칸으로 포커스를 옮긴다. */
function showErrors(errors) {
  status("");
  for (const [field, message] of Object.entries(errors)) {
    $(`${field}-error`).textContent = message;
    $(`${field}-error`).hidden = false;
    $(field).setAttribute("aria-invalid", "true");
  }
  $(Object.keys(errors)[0]).focus();
}

/** step은 네 단계 가운데 몇 번째인지(0부터), fraction은 전체에서 얼마나 왔는지다. */
function progress(step, fraction, message) {
  [...$("steps").children].forEach((item, i) => {
    item.className = i < step ? "done" : i === step ? "now" : "";
    if (i === step) item.setAttribute("aria-current", "step"); else item.removeAttribute("aria-current");
  });
  $("progress").value = fraction;
  status(message);
}

/** 이전 결과는 새 결과가 나올 때까지 흐리게 남겨 둔다. 실패하거나 취소하면 그대로 돌아온다. */
function setStale(on) {
  const stale = on && Boolean(current);
  $("result").classList.toggle("stale", stale);
  $("result").inert = stale;
  $("stale").hidden = !stale;
}

function begin() {
  const controller = new AbortController(), started = Date.now();
  const tick = () => { $("elapsed").textContent = `${Math.round((Date.now() - started) / 1000)}초 지남 · 이 탭을 닫으면 분석이 멈춥니다.`; };
  job = { controller, signal: controller.signal, code: "", timer: setInterval(tick, 1000) };
  tick();
  $("fields").disabled = $("submit").disabled = $("sample").disabled = true;   // 도는 동안 값이 바뀌지 않게 잠근다
  $("cancel").hidden = $("run").hidden = false;
  setStale(true);
  $("run").focus();   // 입력 칸이 잠기면 포커스를 잃으므로 진행 표시로 옮긴다
  return job;
}

function end() {
  clearInterval(job.timer);
  job = null;
  $("fields").disabled = $("submit").disabled = $("sample").disabled = false;
  $("cancel").hidden = $("run").hidden = true;
  setStale(false);
}

/** task는 끝난 뒤 할 일을 함수로 돌려준다. 입력 칸 잠금을 푼 다음에 실행해야 포커스를 옮길 수 있다. */
async function run(task) {
  if (job) return;
  const mine = begin();
  let after;
  try {
    after = await task(mine);
  } catch (error) {
    after = () => fail(error, mine.code);
  }
  end();
  after();
}

function fail(error, code) {
  if (error.name === "AbortError") {
    status("분석을 취소했습니다.");
    return $("submit").focus();
  }
  if (error.status === 401) {
    if (saved.get("access-code") === code) {   // 기억해 둔 암호가 틀린 것이면 계속 실패하므로 지운다
      saved.remove("access-code");
      remembered(false);
    }
    return showErrors({ code: "접속 암호가 다릅니다. 다시 확인해 주세요." });
  }
  if (error.field) return showErrors({ [error.field]: error.message });
  if (!error.known) console.error(error);
  status(error.known ? error.message : "알 수 없는 문제로 멈췄습니다. 새로 고친 뒤 다시 해 주세요.", true);
  $("submit").focus();
}

async function apple(path, signal) {
  let response;
  try {
    response = await fetch(APPLE + path, { signal });
  } catch {
    halt(signal);
    throw problem("App Store에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.");
  }
  if (!response.ok) throw problem("App Store가 응답하지 않았습니다. 잠시 뒤 다시 해 주세요.");
  return response.json().catch(() => {
    halt(signal);
    throw problem("App Store의 답을 읽지 못했습니다. 잠시 뒤 다시 해 주세요.");
  });
}

async function collect(link, count, { signal }) {
  const place = countryName(link.country);
  progress(1, 0.05, "앱 정보를 확인하는 중");
  const app = (await apple(`/lookup?id=${link.id}&country=${link.country}`, signal)).results?.[0];
  if (!app?.trackName) throw problem(`${place} App Store에서 이 앱을 찾지 못했습니다. 링크를 다시 확인해 주세요.`, { field: "url" });

  const rows = new Map();
  let pageFailed = false;
  for (let page = 1; page <= 10 && rows.size < count; page++) {
    progress(1, 0.05 + 0.15 * rows.size / count, `${app.trackName} 리뷰를 모으는 중 (${rows.size}건)`);
    let batch;
    try {
      batch = parseEntries(await apple(`/${link.country}/rss/customerreviews/page=${page}/id=${link.id}/sortBy=mostRecent/json`, signal));
    } catch (error) {
      halt(signal);
      if (!rows.size) throw error;
      pageFailed = true;   // 모은 데까지로 계속하고, 결과에 모자란 이유를 적는다
      break;
    }
    if (!batch.length) break;
    batch.forEach((row) => rows.set(row.key, row));
  }
  const collected = [...rows.values()].slice(0, count);
  const reviews = collected.filter((r) => usable(r.text)).map((r, i) => ({ ...r, id: i + 1 }));
  if (!reviews.length) {
    throw problem(collected.length ? `모은 리뷰 ${collected.length}건이 모두 너무 짧아 분석할 수 없습니다.`
      : `${place} App Store에는 이 앱의 리뷰가 없습니다. 다른 국가의 App Store 링크로 해 보세요. 주소에서 apps.apple.com 바로 뒤 두 글자가 국가입니다.`, { field: "url" });
  }
  const { trackName, artworkUrl100, averageUserRating, userRatingCount } = app;
  return { app: { trackName, artworkUrl100, averageUserRating, userRatingCount }, reviews, collected: collected.length, dropped: collected.length - reviews.length, pageFailed };
}

/** 암호는 job.code에 고정해 둔 값만 쓴다. 분석 도중 입력 칸이 바뀌어도 요청이 섞이지 않는다. */
async function server(path, body, job, retry = 1) {
  let response;
  try {
    response = await fetch(SERVER + path, {
      method: "POST", signal: job.signal,
      headers: { Authorization: `Bearer ${encodeURIComponent(job.code)}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    halt(job.signal);
    if (retry) return server(path, body, job, retry - 1);
    throw problem("분석 서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.");
  }
  if (response.status === 503 && retry) return server(path, body, job, retry - 1);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof data.error === "string" ? data.error.replace(/\s*\(HTTP \d+\)/, "") : "분석 서버에 문제가 생겼습니다. 잠시 뒤 다시 해 주세요.";
    throw problem(message, { status: response.status });
  }
  return data;
}

async function login(job, code) {
  job.code = code;
  progress(0, 0.03, "접속 암호를 확인하는 중");
  await server("/login", {}, job);
  if (saved.set("access-code", code)) remembered(true);
}

/**
 * 아직 감정이 없는 리뷰만 10건씩 묶어 세 묶음을 동시에 보낸다. 한 묶음이 실패해도 나머지는 계속한다.
 * 분석하지 못한 리뷰가 남으면 그 이유를, 다 했으면 null을 돌려준다.
 */
async function analyze(reviews, job) {
  const todo = reviews.filter((r) => !r.sentiment), batches = [];
  for (let i = 0; i < todo.length; i += 10) batches.push(todo.slice(i, i + 10));
  let done = 0, failure = null;
  const report = () => progress(2, 0.2 + 0.65 * done / (todo.length || 1), `감정을 분석하는 중 (${done}/${todo.length}건)`);
  const work = async () => {
    for (let batch; !failure?.fatal && (batch = batches.shift());) {
      try {
        const valid = validResults(await server("/analyze", { reviews: batch.map(({ id, text }) => ({ id, text })) }, job), batch);
        batch.forEach((r) => Object.assign(r, valid.get(r.id)));
        if (valid.size < batch.length) failure ??= { message: "AI가 일부 리뷰에는 답하지 않았습니다." };
      } catch (error) {
        halt(job.signal);
        if (!error.known) throw error;
        // 암호 오류, 요청 제한, 서버 고장은 다음 묶음도 실패할 것이므로 더 보내지 않는다.
        failure = { message: error.message, status: error.status, fatal: [401, 429, 500, 502].includes(error.status) };
      }
      done += batch.length;
      report();
    }
  };
  report();
  await Promise.all([work(), work(), work()]);
  if (!reviews.some((r) => r.sentiment)) throw problem(failure?.message ?? "감정 분석 결과를 받지 못했습니다.", { status: failure?.status });
  return reviews.some((r) => !r.sentiment) ? failure?.message ?? "" : null;
}

/** 요약이 실패해도 감정 분석 결과는 보여 줄 수 있게, 실패 이유를 값으로 돌려준다. */
async function insightFor(reviews, job) {
  progress(3, 0.9, "요약과 키워드를 정리하는 중");
  try {
    const answer = await server("/extract", { reviews: reviews.map(({ id, text, rating }) => ({ id, text, rating })) }, job);
    return { insight: extraction(answer, reviews), insightError: "" };
  } catch (error) {
    halt(job.signal);
    if (!error.known) throw error;
    return { insight: null, insightError: error.message };
  }
}

/** 결과를 화면에 올리고 이 탭에 남긴다. 예시 결과는 남기지 않는다. */
function show(result, { restored = false } = {}) {
  current = result;
  if (!result.sample) tab.set("result", JSON.stringify(result));
  $("intro").hidden = true;
  draw(result, actions, { restored });
  if (restored) return;
  const missing = result.reviews.filter((r) => !r.sentiment).length;
  status(result.sample ? "예시 결과를 열었습니다."
    : missing ? `분석을 마쳤지만 ${missing}건은 분석하지 못했습니다. 결과 위의 안내를 확인해 주세요.`
      : result.insight?.summary ? "분석을 마쳤습니다." : "분석을 마쳤지만 요약은 만들지 못했습니다. 요약 칸에서 다시 만들 수 있습니다.");
  $("result").scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
  $("name").focus({ preventScroll: true });
}

/** 새로 고침한 뒤에도 이 탭에서 마지막으로 본 결과를 되살린다. */
function restore() {
  try {
    const last = JSON.parse(tab.get("result"));
    if (!last?.reviews?.length || !last.app?.trackName) return false;
    show(last, { restored: true });
    return true;
  } catch {
    tab.remove("result");
    current = null;
    $("result").hidden = true;
    $("intro").hidden = false;
    return false;
  }
}

/** 이미 있는 결과에 이어서 하는 일. 결과의 복사본에 작업하고, 끝까지 성공했을 때만 화면의 결과를 바꾼다. */
function again(work) {
  const code = $("code").value.trim();
  if (!code) return showErrors({ code: "접속 암호를 넣어 주세요. 다시 분석하려면 필요합니다." });
  run(async (job) => {
    const result = JSON.parse(JSON.stringify(current));
    await login(job, code);
    await work(result, job);
    return () => show(result);
  });
}

const actions = {
  resume: () => again(async (result, job) => {
    result.analysisError = await analyze(result.reviews, job);
    Object.assign(result, await insightFor(result.reviews, job));   // 분석한 리뷰가 늘었으니 요약도 다시 만든다
  }),
  retrySummary: () => again(async (result, job) => Object.assign(result, await insightFor(result.reviews, job))),
  closeSample() {
    current = null;
    if (restore()) return $("name").focus();
    $("result").hidden = true;
    $("intro").hidden = false;
    document.title = "앱 리뷰 분석";
    status("");
    $("sample").focus();
  },
};

$("form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (job) return;
  // 링크, 건수, 암호는 여기서 읽은 값으로 끝까지 간다.
  const link = parseLink($("url").value), count = Number($("count").value), code = $("code").value.trim();
  ["url", "code"].forEach(clearError);
  const errors = {};
  if (link.problem) errors.url = LINK_PROBLEMS[link.problem];
  if (!code) errors.code = "접속 암호를 넣어 주세요.";
  if (Object.keys(errors).length) return showErrors(errors);

  tab.set("form", JSON.stringify({ url: $("url").value, count: $("count").value }));
  run(async (job) => {
    await login(job, code);
    const data = await collect(link, count, job);
    const analysisError = await analyze(data.reviews, job);
    const result = { ...data, country: link.country, requested: count, at: Date.now(), analysisError, ...(await insightFor(data.reviews, job)) };
    return () => show(result);
  });
});

$("cancel").addEventListener("click", () => job?.controller.abort());
["url", "code"].forEach((field) => $(field).addEventListener("input", () => clearError(field)));

$("example").addEventListener("click", () => {
  $("url").value = EXAMPLE;
  clearError("url");
  status("예시로 카카오톡의 App Store 링크를 넣었습니다.");
});

$("reveal").addEventListener("click", () => {
  const reveal = $("code").type === "password";
  $("code").type = reveal ? "text" : "password";
  $("reveal").textContent = reveal ? "숨기기" : "보기";
  $("reveal").setAttribute("aria-label", reveal ? "접속 암호 숨기기" : "접속 암호 보기");
});

$("forget").addEventListener("click", () => {
  saved.remove("access-code");
  $("code").value = "";
  remembered(false);
  clearError("code");
  status("이 브라우저가 기억하던 접속 암호를 지웠습니다.");
  $("code").focus();
});

// 예시 결과는 지어낸 자료(sample.json)를 같은 화면 코드로 그린다. 서버를 부르지 않아 접속 암호가 필요 없다.
async function openSample() {
  try {
    const response = await fetch(new URL(`sample.json${new URL(import.meta.url).search}`, import.meta.url));
    if (!response.ok) throw new Error(response.status);
    const { answer, ...data } = await response.json();
    if (job) return;   // 받는 사이에 실제 분석을 시작했으면 끼어들지 않는다
    ["url", "code"].forEach(clearError);   // 암호가 없어 막혔다가 예시로 온 사람에게 오류를 남겨 두지 않는다
    show({ ...data, sample: true, at: Date.now(), analysisError: null, insight: extraction(answer, data.reviews), insightError: "" });
  } catch {
    status("예시 결과를 불러오지 못했습니다. 잠시 뒤 다시 해 주세요.", true);
  }
}
$("sample").addEventListener("click", openSample);
$("sample-link").addEventListener("click", openSample);

// 결과를 다 읽은 자리에서 다음 분석으로 바로 갈 수 있게 한다. 링크 칸의 글을 골라 두어 붙여 넣으면 바뀐다.
$("another").addEventListener("click", () => {
  scrollTo({ top: 0, behavior: calm() ? "auto" : "smooth" });
  $("url").focus({ preventScroll: true });
  $("url").select();
});
$("close-sample").addEventListener("click", () => actions.closeSample());

// 처음 열 때: 기억한 암호, 이 탭에서 마지막으로 쓴 입력과 결과를 되살린다.
$("code").value = saved.get("access-code") ?? "";
remembered(Boolean($("code").value));
try {
  const form = JSON.parse(tab.get("form")) ?? {};
  if (typeof form.url === "string") $("url").value = form.url;
  if (["50", "100", "200"].includes(form.count)) $("count").value = form.count;
} catch { /* 남은 값을 읽지 못하면 빈 칸으로 시작한다 */ }
restore();
