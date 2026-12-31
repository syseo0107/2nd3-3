import json
import sys

import google_play_scraper
import pytest
import requests

import store_link
from review_app.errors import AppError
from review_app.storage import connect, fetch_reviews
from store_tool import stores
from store_tool.links import StoreLink, parse_link


@pytest.mark.parametrize("url, expected", [
    ("https://apps.apple.com/kr/app/%EC%B9%B4%ED%86%A1/id362057947?l=en", StoreLink("App Store", "362057947", "kr")),
    ("apps.apple.com/app/id362057947", StoreLink("App Store", "362057947", None)),
    ("https://play.google.com/store/apps/details?id=com.kakao.talk&hl=ko&gl=US", StoreLink("Google Play", "com.kakao.talk", "us")),
])
def test_parse(url, expected):
    assert parse_link(url) == expected


@pytest.mark.parametrize("url", [
    "", "hello", "https://example.com/kr/app/x/id1", "https://apps.apple.com/kr/developer/x/id1x",
    "https://play.google.com/store/apps/details", "https://play.google.com.evil.com/store/apps/details?id=a.b"])
def test_parse_rejects(url):
    with pytest.raises(AppError):
        parse_link(url)


def entry(number, title="제목", body="내용이 좋아요"):
    return {"id": {"label": str(number)}, "title": {"label": title}, "content": {"label": body},
            "im:rating": {"label": "4"}, "updated": {"label": "2026-12-30T20:00:00-07:00"}}


def test_apple_entries():
    rows = stores.parse_apple_entries({"feed": {"entry": [{"im:name": {"label": "앱"}}, entry(1)]}})
    assert rows == [{"review_id": "1", "text": "제목. 내용이 좋아요", "rating": "4", "date": "2026-12-31"}]
    assert len(stores.parse_apple_entries({"feed": {"entry": entry(1)}})) == 1
    assert stores.parse_apple_entries({"feed": {"entry": entry(1, "최고!")}})[0]["text"] == "최고! 내용이 좋아요"
    assert stores.parse_apple_entries({"feed": {}}) == []


@pytest.fixture
def run_link(app, monkeypatch):
    monkeypatch.setattr(store_link, "resolve", lambda path: app.path / path)

    def call(*args):
        monkeypatch.setattr(sys, "argv", ["store_link.py", "--config", str(app.config), *args])
        return store_link.main()

    call.path, call.config = app.path, app.config
    return call


def test_app_store_end_to_end(run_link, monkeypatch):
    pages = []

    class Response:
        def __init__(self, data):
            self.data = data

        def raise_for_status(self):
            pass

        def json(self):
            return self.data

    def get(url, params=None, timeout=None):
        if "lookup" in url:
            return Response({"results": [{"trackName": "테스트  앱"}]})
        pages.append(url)
        start = len(pages) * 100
        return Response({"feed": {"entry": [entry(start + n, body=f"내용 {start + n}번") for n in range(50)]}})

    monkeypatch.setattr(requests, "get", get)
    assert run_link("https://apps.apple.com/us/app/x/id1", "--count", "70") == 0
    assert len(pages) == 2 and "/us/rss/" in pages[0]
    reviews = fetch_reviews(connect(run_link.path / "reviews.db"))
    assert len(reviews) == 70 and all(r["sentiment"] for r in reviews)
    assert (run_link.path / "output" / "테스트_앱_App_Store_US" / "dashboard.html").exists()


def test_google_play_without_key(run_link, monkeypatch):
    from datetime import datetime

    items = [{"reviewId": str(n), "content": f"리뷰 {n}번입니다", "score": 5, "at": datetime(2026, 1, n + 1),
              "userName": "비공개 닉네임"} for n in range(5)]
    monkeypatch.setattr(google_play_scraper, "app", lambda *a, **k: {"title": "앱"})
    monkeypatch.setattr(google_play_scraper, "reviews", lambda *a, **k: (items, None))
    config = json.loads(run_link.config.read_text())
    config["ai"]["api_key"] = ""
    run_link.config.write_text(json.dumps(config))

    url = "https://play.google.com/store/apps/details?id=com.a.b"
    assert run_link(url) == 1  # 키가 없으면 받기 전에 멈춘다.
    assert run_link(url, "--no-ai") == 0
    saved = next((run_link.path / "data" / "store").glob("*.csv")).read_text(encoding="utf-8-sig")
    assert "비공개 닉네임" not in saved
