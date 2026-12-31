"""여러 리뷰를 모아 키워드, 요약, 개선 제안을 AI로 뽑는다."""

import json
import logging

from .ai_client import AIClient, AIError
from .config import ROOT
from .errors import AppError
from .storage import count_reviews, fetch_reviews, save_extraction

log = logging.getLogger(__name__)

SYSTEM_PROMPT = (ROOT / "prompts" / "extract.txt").read_text(encoding="utf-8").strip()


def _count_by_evidence(items, name_key: str, valid_ids: set[int]) -> list[dict]:
    """AI가 말한 횟수 대신, 근거로 댄 리뷰 번호를 직접 세어 건수를 만든다."""
    counted = []
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get(name_key), str) or not item[name_key].strip():
            continue
        ids = item.get("review_ids")
        ids = sorted({i for i in ids if isinstance(i, int) and i in valid_ids}) if isinstance(ids, list) else []
        if ids:
            entry = {name_key: item[name_key].strip(), "count": len(ids), "review_ids": ids}
            if name_key == "type":
                entry["detail"] = str(item.get("detail") or "")
            counted.append(entry)
    return sorted(counted, key=lambda e: -e["count"])


def extract(db, client: AIClient, filters: dict, max_reviews: int) -> dict:
    total = count_reviews(db, filters)
    if not total:
        hint = " 감정 조건은 analyze를 먼저 실행해야 쓸 수 있습니다." if filters.get("sentiment") else ""
        raise AppError("조건에 맞는 리뷰가 없습니다." + hint)
    reviews = fetch_reviews(db, filters, sort="date", order="desc", limit=max_reviews)
    if total > len(reviews):
        log.warning("리뷰 %d건 중 최신 %d건만 사용합니다. (config의 extraction.max_reviews)", total, len(reviews))
    log.info("추출 대상: %d건, AI 분석 요청 중...", len(reviews))

    payload = json.dumps(
        [{"id": r["id"], "rating": r["rating"], "text": r["text"][:1000]} for r in reviews], ensure_ascii=False)
    try:
        answer = client.ask_json(SYSTEM_PROMPT, payload)
    except AIError as exc:
        raise AppError(f"키워드 추출에 실패했습니다: {exc}") from exc

    ids = {r["id"] for r in reviews}
    suggestions = answer.get("suggestions")
    result = {
        "positive_keywords": _count_by_evidence(answer.get("positive_keywords"), "keyword", ids),
        "negative_keywords": _count_by_evidence(answer.get("negative_keywords"), "keyword", ids),
        "praise_types": _count_by_evidence(answer.get("praise_types"), "type", ids),
        "complaint_types": _count_by_evidence(answer.get("complaint_types"), "type", ids),
        "summary": str(answer.get("summary") or "").strip(),
        "suggestions": [s.strip() for s in suggestions if isinstance(s, str) and s.strip()]
        if isinstance(suggestions, list) else [],
    }
    if not result["summary"] and not result["positive_keywords"] and not result["negative_keywords"]:
        raise AppError("키워드 추출에 실패했습니다: AI 답변에 쓸 수 있는 내용이 없습니다.")
    with db:
        save_extraction(db, filters, len(reviews), result, client.model)
    log.info("추출 완료")
    return result


def format_extraction(result: dict, title: str) -> str:
    lines = [f"=== {title} 키워드 분석 ==="]
    for key, label in (("positive_keywords", "주요 칭찬 키워드"), ("negative_keywords", "주요 불만 키워드")):
        if result[key]:
            lines += [f"[{label}]", ", ".join(f"{k['keyword']}({k['count']}건)" for k in result[key])]
    for key, label in (("praise_types", "주요 칭찬 유형"), ("complaint_types", "주요 불만 유형")):
        if result[key]:
            lines.append(f"[{label}]")
            lines += [f"{n}. {t['type']} ({t['count']}건): {t['detail']}" for n, t in enumerate(result[key], 1)]
    if result["summary"]:
        lines += ["[전체 요약]", result["summary"]]
    if result["suggestions"]:
        lines += ["[개선 제안]"] + [f"- {s}" for s in result["suggestions"]]
    return "\n".join(lines)
