"""App Store 링크에서 앱 ID와 국가를 읽는다."""

import re
from dataclasses import dataclass
from urllib.parse import urlparse

from review_app.errors import AppError


@dataclass(frozen=True)
class AppLink:
    app_id: str
    country: str | None


def parse_link(url: str) -> AppLink:
    url = url.strip()
    parsed = urlparse(url if "://" in url else f"https://{url}")
    if (parsed.hostname or "").lower() in ("apps.apple.com", "itunes.apple.com"):
        app = re.search(r"/id(\d+)(?:/|$)", parsed.path)
        country = re.match(r"/([a-z]{2})/", parsed.path)
        if app:
            return AppLink(app.group(1), country.group(1) if country else None)
    raise AppError(
        f"App Store 앱 링크로 읽을 수 없습니다: {url}\n"
        "  예: https://apps.apple.com/kr/app/이름/id362057947")
