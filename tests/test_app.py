import csv
import json

import pytest
import requests
from conftest import SAMPLE, FakeResponse, fake_ai
from openpyxl import Workbook, load_workbook

from review_app.cleaner import normalize_text, parse_date, parse_rating
from review_app.stats import negative_alert, summarize
from review_app.storage import connect, count_reviews, fetch_reviews


def write_csv(path, rows, header=("review_id", "text", "rating", "date", "product")):
    with path.open("w", encoding="utf-8", newline="") as file:
        csv.writer(file).writerows([header, *rows])
    return str(path)


def database(app):
    return connect(app.path / "reviews.db")


@pytest.mark.parametrize("value, expected", [
    ("4", 4), ("4.0", 4), ("4점", 4), ("★★☆☆☆", 2), ("5/5", 5), ("4.5", None), ("0", None), ("9", None), ("좋음", None)])
def test_rating(value, expected):
    assert parse_rating(value) == expected


@pytest.mark.parametrize("value, expected", [
    ("2026-01-05", "2026-01-05"), ("2026.1.5", "2026-01-05"), ("2026. 1. 5.", "2026-01-05"),
    ("2026/01/05 13:20", "2026-01-05"), ("20260105", "2026-01-05"), ("2026년 1월 5일", "2026-01-05"),
    ("2026-01-05T13:20:00+09:00", "2026-01-05"), ("2026-02-30", None), ("어제", None)])
def test_date(value, expected):
    assert parse_date(value) == expected


def test_normalize():
    assert normalize_text("  좋아요 &amp;\n 추천<br>👍 ") == "좋아요 & 추천 👍"


def test_sample_pipeline(app, capsys):
    assert app("import", "--file", str(SAMPLE)) == 0
    assert app("clean") == 0
    db = database(app)
    reasons = dict(db.execute("SELECT reject_reason, COUNT(*) FROM raw_reviews WHERE reject_reason IS NOT NULL GROUP BY 1"))
    assert reasons == {"리뷰 텍스트 없음": 1, "너무 짧은 리뷰": 1, "중복 리뷰": 1}
    assert count_reviews(db) == 50

    assert app("analyze", "--unanalyzed", "--limit", "20") == 0
    assert count_reviews(db, {"unanalyzed": True}) == 30
    assert app("analyze", "--all") == 0
    assert count_reviews(db, {"unanalyzed": True}) == 0
    assert app("extract") == 0
    capsys.readouterr()

    assert app("dashboard", "--html") == 0
    out = capsys.readouterr().out
    assert "음질 (3건)" in out and "근거 없음" not in out  # 없는 리뷰 번호는 세지 않는다.
    assert "부정 리뷰 급증" in out
    files = {p.name for p in (app.path / "output").iterdir()}
    assert files == {"sentiment_distribution.png", "sentiment_trend.png", "rating_sentiment_matrix.png",
                     "rating_distribution.png", "report.txt", "report.md", "dashboard.html"}
    page = (app.path / "output" / "dashboard.html").read_text(encoding="utf-8")
    assert "<script>" not in page and "&lt;script&gt;" in page

    assert app("list", "--sentiment", "negative", "--page", "2", "--size", "5", "--date-from", "2026-12-01") == 0
    out = capsys.readouterr().out
    assert "2/" in out and "positive" not in out
    assert app("show", "--id", "1") == 0 and "긍정" in capsys.readouterr().out
    assert app("stats") == 0 and "총 리뷰 수: 50건" in capsys.readouterr().out
    assert app("compare") == 0 and "전기 주전자 K2" in capsys.readouterr().out
    assert app("show", "--id", "999") == 1


def test_skip_and_upsert(app):
    path = app.path / "r.csv"
    app("import", "--file", write_csv(path, [("a", "처음에는 좋았어요", 5, "2026-01-01", "P")]))
    app("clean")
    app("analyze", "--all")
    db = database(app)

    write_csv(path, [("a", "처음에는 좋았어요", 1, "2026-01-02", "P")])
    app("import", "--file", str(path))
    app("clean")
    assert fetch_reviews(db)[0]["rating"] == 5

    app("import", "--file", str(path), "--duplicate", "upsert")
    app("clean")
    review = fetch_reviews(db)[0]
    assert review["rating"] == 1 and review["sentiment"] == "positive"  # 본문이 같으면 분석은 유지

    write_csv(path, [("a", "지금은 불량입니다", 1, "2026-01-02", "P")])
    app("import", "--file", str(path), "--duplicate", "upsert")
    app("clean")
    review = fetch_reviews(db)[0]
    assert review["text"] == "지금은 불량입니다" and review["sentiment"] is None  # 본문이 바뀌면 다시 분석
    app("clean", "--reprocess", "--duplicate", "upsert")
    assert count_reviews(db) == 1


def test_analyze_skips_failures(app, monkeypatch):
    path = write_csv(app.path / "r.csv", [(i, f"리뷰 본문 {i}번입니다", 5, "2026-01-01", "P") for i in range(25)])
    app("import", "--file", path)
    app("clean")
    calls = []

    def flaky(*args, **kwargs):
        calls.append(1)
        if 2 <= len(calls) <= 4:  # 두 번째 묶음은 재시도까지 모두 실패
            return FakeResponse(status=500)
        return fake_ai(*args, **kwargs)

    monkeypatch.setattr(requests, "post", flaky)
    assert app("analyze", "--all") == 0
    db = database(app)
    assert count_reviews(db, {"unanalyzed": True}) == 10
    before = len(calls)
    assert app("analyze", "--unanalyzed") == 0
    assert len(calls) == before + 1 and count_reviews(db, {"unanalyzed": True}) == 0
    app("analyze", "--all")
    assert len(calls) == before + 1  # 이미 분석한 리뷰는 다시 부르지 않는다.
    app("analyze", "--id", "1", "--force")
    assert len(calls) == before + 2


def test_invalid_ai_results_are_not_saved(app, monkeypatch):
    app("import", "--file", write_csv(app.path / "r.csv", [(1, "좋은 제품이에요", 5, "", "P")]))
    app("clean")
    bad = {"results": [{"id": 1, "sentiment": "happy", "confidence": 0.9}, {"id": 1, "sentiment": "positive", "confidence": 7}]}
    monkeypatch.setattr(requests, "post", lambda *a, **k: FakeResponse(json.dumps(bad)))
    assert app("analyze", "--all") == 1
    assert count_reviews(database(app), {"unanalyzed": True}) == 1


def test_bad_key_stops_immediately(app, monkeypatch, capsys):
    app("import", "--file", str(SAMPLE))
    app("clean")
    calls = []
    monkeypatch.setattr(requests, "post", lambda *a, **k: calls.append(1) or FakeResponse("no", 401))
    assert app("analyze", "--all") == 1
    assert len(calls) == 1 and "test-key" not in (app.path / "app.log").read_text(encoding="utf-8")


def test_excel_import_and_exports(app):
    book = Workbook()
    book.active.append(["리뷰", "별점", "작성일", "제품명"])
    book.active.append(["엑셀에서 온 리뷰", 4, "2026-01-01", "P"])
    book.active.append(["'=HYPERLINK' 아님", 2, "2026-01-02", "P"])
    book.save(app.path / "r.xlsx")
    app("import", "--file", str(app.path / "r.xlsx"))
    app("import", "--file", write_csv(app.path / "f.csv", [("x", "=1+1 수식처럼 보이는 리뷰", 3, "", "P")]))
    app("clean")
    for fmt in ("csv", "jsonl", "xlsx"):
        assert app("export", "--format", fmt, "--rating-min", "3") == 0
    sheet = load_workbook(app.path / "output" / "reviews.xlsx").active
    assert sheet.max_row == 3 and all(c.data_type != "f" for row in sheet for c in row)
    lines = (app.path / "output" / "reviews.jsonl").read_text(encoding="utf-8").splitlines()
    assert json.loads(lines[0])["text"] == "엑셀에서 온 리뷰"


def test_input_errors(app):
    assert app("import", "--file", "없는파일.csv") == 1
    assert app("import", "--file", write_csv(app.path / "b.csv", [(1,)], header=("이름",))) == 1
    assert app("dashboard") == 1
    with pytest.raises(SystemExit):
        app("list", "--date-from", "2026-13-01")


def test_stats_and_alert():
    def review(day, sentiment, rating=5):
        return {"date": day, "sentiment": sentiment, "rating": rating, "confidence": 0.5, "product": "P"}

    old = [review("2026-01-05", "positive")] * 10
    new = [review("2026-01-12", "negative", 1)] * 5 + [review("2026-01-12", "positive")] * 5
    settings = {"recent_days": 7, "increase_points": 20, "min_reviews": 10}
    assert "50.0%" in negative_alert(old + new, settings)
    assert negative_alert(old + new[:9], settings) is None  # 표본이 적으면 알리지 않는다.
    summary = summarize(old + new)
    assert summary["correlation"] == pytest.approx(1) and summary["mismatch_ratio"] == 0
    assert summarize([])["average_rating"] is None
