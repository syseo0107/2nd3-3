"""리뷰 집계: 통계, 품질 지표, 부정 급증 알림, 제품 비교."""

from collections import Counter
from datetime import date, timedelta

from .analyzer import LABELS, SENTIMENTS

SCORE = {"positive": 1, "neutral": 0, "negative": -1}


def _mean(values: list) -> float | None:
    return sum(values) / len(values) if values else None


def _ratio(part: int, whole: int) -> float | None:
    return part / whole if whole else None


def _correlation(pairs: list[tuple[int, int]]) -> float | None:
    """별점과 감정 점수(긍정 1, 중립 0, 부정 -1)의 피어슨 상관계수."""
    if len(pairs) < 3:
        return None
    xs, ys = zip(*pairs)
    mx, my = _mean(xs), _mean(ys)
    vx, vy = sum((x - mx) ** 2 for x in xs), sum((y - my) ** 2 for y in ys)
    if not vx or not vy:
        return None
    return sum((x - mx) * (y - my) for x, y in pairs) / (vx * vy) ** 0.5


def summarize(reviews: list[dict]) -> dict:
    analyzed = [r for r in reviews if r["sentiment"]]
    ratings = [r["rating"] for r in reviews if r["rating"]]
    pairs = [(r["rating"], SCORE[r["sentiment"]]) for r in analyzed if r["rating"]]
    mismatched = sum((rating >= 4 and s < 0) or (rating <= 2 and s > 0) for rating, s in pairs)
    counts = Counter(r["sentiment"] for r in analyzed)
    return {
        "total": len(reviews),
        "analyzed": len(analyzed),
        "analyzed_ratio": _ratio(len(analyzed), len(reviews)),
        "sentiments": {s: counts[s] for s in SENTIMENTS},
        "ratings": {n: ratings.count(n) for n in range(5, 0, -1)},
        "average_rating": _mean(ratings),
        "average_confidence": _mean([r["confidence"] for r in analyzed]),
        "low_confidence_ratio": _ratio(sum(r["confidence"] < 0.6 for r in analyzed), len(analyzed)),
        "mismatch_ratio": _ratio(mismatched, len(pairs)),
        "correlation": _correlation(pairs),
    }


def percent(value: float | None) -> str:
    return "-" if value is None else f"{value * 100:.1f}%"


def number(value: float | None) -> str:
    return "-" if value is None else f"{value:.2f}"


def format_stats(s: dict) -> str:
    lines = [
        "=== 리뷰 분석 통계 ===",
        f"총 리뷰 수: {s['total']}건",
        f"분석 완료: {s['analyzed']}건 ({percent(s['analyzed_ratio'])})",
        "[감정 분포]",
    ]
    lines += [f"- {LABELS[k]}: {n}건 ({percent(_ratio(n, s['analyzed']))})"
              for k, n in s["sentiments"].items()]
    rated = sum(s["ratings"].values())
    lines.append("[별점 분포]")
    lines += [f"- {'★' * n}{'☆' * (5 - n)}: {count}건 ({percent(_ratio(count, rated))})"
              for n, count in s["ratings"].items()]
    lines += [f"평균 별점: {number(s['average_rating'])}",
              f"평균 신뢰도 점수: {number(s['average_confidence'])}"]
    return "\n".join(lines)


def negative_alert(reviews: list[dict], settings: dict) -> str | None:
    """최근 N일의 부정 비율이 그 직전 N일보다 크게 늘었으면 경고 문장을 만든다.

    '최근'은 오늘이 아니라 자료에서 가장 늦은 작성일을 기준으로 한다.
    """
    dated = [(date.fromisoformat(r["date"]), r["sentiment"]) for r in reviews if r["date"] and r["sentiment"]]
    if not dated:
        return None
    days = settings["recent_days"]
    last = max(d for d, _ in dated)
    split, start = last - timedelta(days=days), last - timedelta(days=days * 2)
    recent = [s for d, s in dated if d > split]
    before = [s for d, s in dated if start < d <= split]
    if min(len(recent), len(before)) < settings["min_reviews"]:
        return None
    now_ratio = recent.count("negative") / len(recent)
    old_ratio = before.count("negative") / len(before)
    if (now_ratio - old_ratio) * 100 < settings["increase_points"]:
        return None
    return (f"부정 리뷰 급증: 최근 {days}일({last}까지) 부정 비율 {percent(now_ratio)}, "
            f"직전 {days}일 {percent(old_ratio)}")


def compare_products(reviews: list[dict]) -> list[dict]:
    groups = {}
    for review in reviews:
        groups.setdefault(review["product"] or "(제품명 없음)", []).append(review)
    rows = [{"product": name, **summarize(items)} for name, items in groups.items()]
    return sorted(rows, key=lambda r: -r["total"])


def format_comparison(rows: list[dict]) -> str:
    lines = ["=== 제품별 비교 ===", "제품 | 리뷰 | 평균 별점 | 긍정 | 중립 | 부정"]
    for r in rows:
        shares = [percent(_ratio(r["sentiments"][s], r["analyzed"])) for s in SENTIMENTS]
        lines.append(f"{r['product']} | {r['total']}건 | {number(r['average_rating'])} | {' | '.join(shares)}")
    return "\n".join(lines)
