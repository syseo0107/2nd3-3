// 웹페이지(web/)와 AI API 사이의 서버. API 키를 여기에만 두고 브라우저에는 보내지 않는다.
// 지시문을 서버가 정하므로, 접속 암호를 아는 사람도 리뷰 분석 말고 다른 용도로 AI를 부를 수 없다.
import analyzePrompt from "../../prompts/analyze.txt";
import extractPrompt from "../../prompts/extract.txt";

const JOBS = {
  "/analyze": { prompt: analyzePrompt, maxReviews: 10, maxText: 2000, withRating: false },
  "/extract": { prompt: extractPrompt, maxReviews: 200, maxText: 1000, withRating: true },
};
const MAX_BODY = 1_000_000;

// 쿠키를 쓰지 않고 접속 암호로만 확인하므로 어느 주소에서 부르든 허용해도 된다.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const json = (data, status = 200) => Response.json(data, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

/** 글자 수나 앞부분이 맞는 정도가 응답 시간으로 드러나지 않게 비교한다. */
async function sameText(a, b) {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));
  return crypto.subtle.timingSafeEqual(x, y);
}

function readReviews(body, job) {
  const list = body?.reviews;
  if (!Array.isArray(list) || !list.length || list.length > job.maxReviews) return null;
  const reviews = [];
  for (const item of list) {
    if (!Number.isInteger(item?.id) || typeof item.text !== "string" || !item.text.trim()) return null;
    const review = { id: item.id, text: item.text.slice(0, job.maxText) };
    if (job.withRating) review.rating = Number.isInteger(item.rating) ? item.rating : null;
    reviews.push(review);
  }
  return reviews;
}

async function askAI(env, prompt, reviews) {
  const response = await fetch(`${env.AI_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.AI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: env.AI_MODEL,
      messages: [{ role: "system", content: prompt.trim() }, { role: "user", content: JSON.stringify(reviews) }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) {
    console.error("AI API", response.status, (await response.text()).slice(0, 300));
    const reason = {
      401: "서버에 넣은 AI 키가 올바르지 않습니다.",
      402: "AI 사용 한도가 부족합니다.",
      429: "AI 요청이 몰렸습니다. 잠시 뒤 다시 해 주세요.",
    }[response.status];
    return json({ error: reason ?? `AI가 응답하지 않았습니다. (HTTP ${response.status})` }, response.status === 429 ? 503 : 502);
  }
  const content = (await response.json())?.choices?.[0]?.message?.content ?? "";
  try {
    return json(JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1)));
  } catch {
    return json({ error: "AI 답변 형식이 잘못됐습니다." }, 503);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const { pathname } = new URL(request.url);
    if (pathname === "/ping") {
      return json({ ok: true, ready: Boolean(env.AI_API_KEY && env.ACCESS_CODE), model: env.AI_MODEL });
    }

    const job = JOBS[pathname];
    if (!job && pathname !== "/login") return json({ error: "없는 주소입니다." }, 404);
    if (request.method !== "POST") return json({ error: "POST로 요청해 주세요." }, 405);
    if (!env.AI_API_KEY || !env.ACCESS_CODE) return json({ error: "서버에 AI 키나 접속 암호가 아직 없습니다." }, 500);

    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    if (!(await env.LIMITER.limit({ key: ip })).success) {
      return json({ error: "요청이 너무 많습니다. 1분 뒤 다시 해 주세요." }, 429);
    }
    let code = "";
    try {
      code = decodeURIComponent((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
    } catch { /* 잘못된 글자는 틀린 암호로 본다 */ }
    if (!(await sameText(code, env.ACCESS_CODE))) return json({ error: "접속 암호가 다릅니다." }, 401);
    if (pathname === "/login") return json({ ok: true });

    if (Number(request.headers.get("Content-Length")) > MAX_BODY) return json({ error: "보낸 자료가 너무 큽니다." }, 413);
    const reviews = readReviews(await request.json().catch(() => null), job);
    if (!reviews) return json({ error: "리뷰 형식이 잘못됐습니다." }, 400);
    try {
      return await askAI(env, job.prompt, reviews);
    } catch (error) {
      console.error("AI 연결 실패", error.name);
      return json({ error: "AI에 연결하지 못했습니다." }, 503);
    }
  },
};
