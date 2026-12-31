"""앱 스토어 링크에서 스토어 종류, 앱 ID, 국가를 읽는다."""

import re
from dataclasses import dataclass
from urllib.parse import parse_qs, urlparse

from review_app.errors import AppError


@dataclass(frozen=True)
class StoreLink:
    store: str  # "App Store" 또는 "Google Play"
    app_id: str
    country: str | None


def parse_link(url: str) -> StoreLink:
    url = url.strip()
    parsed = urlparse(url if "://" in url else f"https://{url}")
    host, query = (parsed.hostname or "").lower(), parse_qs(parsed.query)

    if host in ("apps.apple.com", "itunes.apple.com"):
        app = re.search(r"/id(\d+)(?:/|$)", parsed.path)
        country = re.match(r"/([a-z]{2})/", parsed.path)
        if app:
            return StoreLink("App Store", app.group(1), country.group(1) if country else None)
    elif host == "play.google.com":
        app_id = query.get("id", [""])[0]
        if parsed.path.rstrip("/") == "/store/apps/details" and re.fullmatch(r"[A-Za-z]\w*(\.\w+)+", app_id):
            country = query.get("gl", [""])[0].lower()
            return StoreLink("Google Play", app_id, country if re.fullmatch("[a-z]{2}", country) else None)
    raise AppError(
        f"앱 링크로 읽을 수 없습니다: {url}\n"
        "  App Store 예: https://apps.apple.com/kr/app/이름/id362057947\n"
        "  Google Play 예: https://play.google.com/store/apps/details?id=com.kakao.talk")
