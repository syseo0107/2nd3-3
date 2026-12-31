"""App Store와 Google Play에서 앱 정보와 최신 리뷰를 가져온다.

App Store는 Apple이 공개한 고객 리뷰 피드를 쓴다. 국가마다 최신 500건까지만 준다.
Google Play는 공개 API가 없어 google-play-scraper 라이브러리를 쓴다.
작성자 닉네임은 분석에 필요 없는 개인정보라서 저장하지 않는다.
"""

import logging
import time
from datetime import datetime, timedelta, timezone

import requests

from review_app.errors import AppError

from .links import StoreLink

log = logging.getLogger(__name__)

APPLE = "https://itunes.apple.com"
PAGE_SIZE, MAX_PAGES = 50, 10
KST = timezone(timedelta(hours=9))


def _get_json(url: str, **params) -> dict:
    for attempt in range(3):
        if attempt:
            time.sleep(2 * attempt)
        try:
            response = requests.get(url, params=params, timeout=20)
            response.raise_for_status()
            return response.json()
        except (requests.RequestException, ValueError) as exc:
            error = exc
    raise AppError(f"App Store에서 자료를 가져오지 못했습니다: {type(error).__name__}")


def _label(entry: dict, name: str) -> str:
    return (entry.get(name) or {}).get("label") or ""


def parse_apple_entries(feed: dict) -> list[dict]:
    entries = feed.get("feed", {}).get("entry", [])
    rows = []
    for entry in entries if isinstance(entries, list) else [entries]:
        rating = _label(entry, "im:rating")
        if not rating:  # 첫 항목이 리뷰가 아니라 앱 소개일 때가 있다.
            continue
        title, body = _label(entry, "title").strip(), _label(entry, "content").strip()
        joiner = " " if title.endswith((".", "!", "?", "~")) else ". "
        updated = _label(entry, "updated")
        rows.append({
            "review_id": _label(entry, "id"),
            "text": body if not title or body.startswith(title) else f"{title}{joiner}{body}",
            "rating": rating,
            "date": datetime.fromisoformat(updated).astimezone(KST).strftime("%Y-%m-%d") if updated else "",
        })
    return rows


def fetch_app_store(link: StoreLink, country: str, count: int) -> tuple[str, list[dict]]:
    found = _get_json(f"{APPLE}/lookup", id=link.app_id, country=country).get("results")
    if not found:
        raise AppError(f"App Store {country.upper()} 스토어에서 앱을 찾을 수 없습니다. --country로 국가를 바꿔 보세요.")
    limit = PAGE_SIZE * MAX_PAGES
    if count > limit:
        log.warning("App Store는 국가마다 최신 %d건까지만 제공합니다.", limit)

    rows = {}
    for page in range(1, MAX_PAGES + 1):
        try:
            batch = parse_apple_entries(_get_json(
                f"{APPLE}/{country}/rss/customerreviews/page={page}/id={link.app_id}/sortBy=mostRecent/json"))
        except AppError:
            if not rows:
                raise
            log.warning("%d쪽을 읽지 못해 그 앞까지의 리뷰만 씁니다.", page)
            break
        rows.update({row["review_id"]: row for row in batch})
        if not batch or len(rows) >= count:
            break
        time.sleep(0.5)
    return found[0]["trackName"], list(rows.values())[:count]


def fetch_google_play(link: StoreLink, country: str, lang: str, count: int) -> tuple[str, list[dict]]:
    import google_play_scraper as play
    from google_play_scraper.exceptions import GooglePlayScraperException, NotFoundError, ReviewPageError

    try:
        title = play.app(link.app_id, lang=lang, country=country)["title"]
        try:
            items, _ = play.reviews(link.app_id, lang=lang, country=country, sort=play.Sort.NEWEST, count=count)
        except ReviewPageError as exc:
            items = exc.reviews
            log.warning("중간에 연결이 끊겨 %d건만 가져왔습니다.", len(items))
    except NotFoundError:
        raise AppError("Google Play에서 앱을 찾을 수 없습니다. 링크와 --country를 확인해 주세요.") from None
    except (GooglePlayScraperException, OSError, ValueError, LookupError, TypeError) as exc:
        log.debug("Google Play 오류", exc_info=True)
        raise AppError(f"Google Play에서 리뷰를 가져오지 못했습니다: {type(exc).__name__}") from exc
    rows = [{
        "review_id": item["reviewId"],
        "text": item["content"] or "",
        "rating": str(item["score"]),
        "date": item["at"].strftime("%Y-%m-%d") if item["at"] else "",
    } for item in items]
    return title, rows[:count]


def fetch(link: StoreLink, country: str, lang: str, count: int) -> tuple[str, list[dict]]:
    if link.store == "App Store":
        return fetch_app_store(link, country, count)
    return fetch_google_play(link, country, lang, count)
