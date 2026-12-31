import json
import sys

import pytest
import requests

import store_link
from review_app.errors import AppError
from review_app.storage import connect, fetch_reviews
from store_tool import app_store
from store_tool.links import AppLink, parse_link


@pytest.mark.parametrize("url, expected", [
    ("https://apps.apple.com/kr/app/%EC%B9%B4%ED%86%A1/id362057947?l=en", AppLink("362057947", "kr")),
    ("apps.apple.com/app/id362057947", AppLink("362057947", None)),
])
def test_parse(url, expected):
    assert parse_link(url) == expected


@pytest.mark.parametrize("url", [
    "", "hello", "https://example.com/kr/app/x/id1", "https://apps.apple.com/kr/developer/x/id1x",
    "https://apps.apple.com.evil.com/kr/app/x/id1", "https://play.google.com/store/apps/details?id=com.kakao.talk"])
def test_parse_rejects(url):
    with pytest.raises(AppError):
        parse_link(url)


def entry(number, title="제목", body="내용이 좋아요"):
    return {"id": {"label": str(number)}, "title": {"label": title}, "content": {"label": body},
            "im:rating": {"label": "4"}, "author": {"name": {"label": "비공개 닉네임"}}, "updated": {"label": "2026-12-30T20:00:00-07:00"}}


def test_apple_entries():
    rows = app_store.parse_apple_entries({"feed": {"entry": [{"im:name": {"label": "앱"}}, entry(1)]}})
    assert rows == [{"review_id": "1", "text": "제목. 내용이 좋아요", "rating": "4", "date": "2026-12-31"}]
    assert len(app_store.parse_apple_entries({"feed": {"entry": entry(1)}})) == 1
    assert app_store.parse_apple_entries({"feed": {"entry": entry(1, "최고!")}})[0]["text"] == "최고! 내용이 좋아요"
    assert app_store.parse_apple_entries({"feed": {}}) == []


@pytest.fixture
def run_link(app, monkeypatch):
    monkeypatch.setattr(store_link, "resolve", lambda path: app.path / path)

    def call(*args):
        monkeypatch.setattr(sys, "argv", ["store_link.py", "--config", str(app.config), *args])
        return store_link.main()

    call.path, call.config = app.path, app.config
    return call


@pytest.fixture
def fake_store(monkeypatch):
    """App Store 대신 한 쪽에 50건씩 돌려준다. 요청한 리뷰 쪽 주소를 기록한다."""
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
    return pages


def test_end_to_end(run_link, fake_store):
    assert run_link("https://apps.apple.com/us/app/x/id1", "--count", "70") == 0
    assert len(fake_store) == 2 and "/us/rss/" in fake_store[0]
    reviews = fetch_reviews(connect(run_link.path / "reviews.db"))
    assert len(reviews) == 70 and all(r["sentiment"] for r in reviews)
    assert (run_link.path / "output" / "테스트_앱_App_Store_US" / "dashboard.html").exists()


def test_without_key(run_link, fake_store):
    config = json.loads(run_link.config.read_text())
    config["ai"]["api_key"] = ""
    run_link.config.write_text(json.dumps(config))

    url = "https://apps.apple.com/kr/app/x/id1"
    assert run_link(url) == 1 and not fake_store  # 키가 없으면 받기 전에 멈춘다.
    assert run_link(url, "--no-ai") == 0
    saved = (run_link.path / "data" / "store" / "app_store_1_kr.csv").read_text(encoding="utf-8-sig")
    assert "비공개 닉네임" not in saved
