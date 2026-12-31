"""SQLite 저장소.

raw_reviews    파일에서 읽은 원본 그대로
clean_reviews  정제 규칙을 통과한 리뷰 (id는 원본과 같다)
analyses       리뷰별 감정 분석 결과
extractions    키워드와 요약 추출 결과
"""

import json
import sqlite3
from datetime import datetime
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS raw_reviews (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    dedup_key     TEXT NOT NULL UNIQUE,
    review_id     TEXT,
    text          TEXT,
    rating        TEXT,
    date          TEXT,
    product       TEXT,
    author        TEXT,
    source_file   TEXT NOT NULL,
    imported_at   TEXT NOT NULL,
    clean_status  TEXT,          -- NULL: 정제 전, ok, rejected
    reject_reason TEXT
);
CREATE TABLE IF NOT EXISTS clean_reviews (
    id         INTEGER PRIMARY KEY REFERENCES raw_reviews(id),
    dedup_key  TEXT NOT NULL UNIQUE,
    text       TEXT NOT NULL,
    rating     INTEGER CHECK (rating BETWEEN 1 AND 5),
    date       TEXT,             -- YYYY-MM-DD
    product    TEXT,
    cleaned_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS analyses (
    review_id   INTEGER PRIMARY KEY REFERENCES clean_reviews(id) ON DELETE CASCADE,
    sentiment   TEXT NOT NULL CHECK (sentiment IN ('positive', 'negative', 'neutral')),
    confidence  REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    language    TEXT,
    model       TEXT NOT NULL,
    analyzed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS extractions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    product      TEXT,
    sentiment    TEXT,
    date_from    TEXT,
    date_to      TEXT,
    review_count INTEGER NOT NULL,
    result       TEXT NOT NULL,  -- JSON
    model        TEXT NOT NULL,
    created_at   TEXT NOT NULL
);
"""


def now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(SCHEMA)
    return db


# 조회 조건 -------------------------------------------------------------

def build_where(filters: dict) -> tuple[str, list]:
    """조회 조건을 SQL로 바꾼다. 값은 모두 ? 자리에 넣어 SQL 삽입을 막는다."""
    rules = {
        "sentiment": "a.sentiment = ?",
        "rating": "c.rating = ?",
        "rating_min": "c.rating >= ?",
        "date_from": "c.date >= ?",
        "date_to": "c.date <= ?",
        "product": "c.product = ?",
    }
    clauses, params = [], []
    for name, sql in rules.items():
        if filters.get(name) is not None:
            clauses.append(sql)
            params.append(filters[name])
    if filters.get("search"):
        clauses.append("instr(lower(c.text), lower(?)) > 0")
        params.append(filters["search"])
    if filters.get("unanalyzed"):
        clauses.append("a.review_id IS NULL")
    if filters.get("ids"):
        clauses.append(f"c.id IN ({','.join('?' * len(filters['ids']))})")
        params.extend(filters["ids"])
    return (" WHERE " + " AND ".join(clauses) if clauses else ""), params


SORT_COLUMNS = {"date": "c.date", "rating": "c.rating", "confidence": "a.confidence", "id": "c.id"}
JOINED = " FROM clean_reviews c LEFT JOIN analyses a ON a.review_id = c.id"


def fetch_reviews(db, filters=None, sort="id", order="asc", limit=None, offset=0) -> list[dict]:
    where, params = build_where(filters or {})
    column = SORT_COLUMNS[sort]
    direction = "DESC" if order == "desc" else "ASC"
    sql = (
        "SELECT c.id, c.text, c.rating, c.date, c.product,"
        " a.sentiment, a.confidence, a.language, a.model, a.analyzed_at"
        f"{JOINED}{where} ORDER BY {column} IS NULL, {column} {direction}, c.id {direction}"
    )
    if limit is not None:
        sql += " LIMIT ? OFFSET ?"
        params += [limit, offset]
    return [dict(row) for row in db.execute(sql, params)]


def count_reviews(db, filters=None) -> int:
    where, params = build_where(filters or {})
    return db.execute(f"SELECT COUNT(*){JOINED}{where}", params).fetchone()[0]


# 분석 결과 -------------------------------------------------------------

def save_analysis(db, review_id: int, item: dict, model: str) -> None:
    db.execute(
        "INSERT INTO analyses VALUES (?, ?, ?, ?, ?, ?)"
        " ON CONFLICT(review_id) DO UPDATE SET sentiment=excluded.sentiment,"
        " confidence=excluded.confidence, language=excluded.language,"
        " model=excluded.model, analyzed_at=excluded.analyzed_at",
        (review_id, item["sentiment"], item["confidence"], item.get("language"), model, now()),
    )


def save_extraction(db, filters: dict, review_count: int, result: dict, model: str) -> None:
    db.execute(
        "INSERT INTO extractions (product, sentiment, date_from, date_to,"
        " review_count, result, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (filters.get("product"), filters.get("sentiment"), filters.get("date_from"),
         filters.get("date_to"), review_count, json.dumps(result, ensure_ascii=False), model, now()),
    )


def latest_extractions(db, filters: dict) -> dict:
    """제품과 기간이 같은 추출 결과 중 감정 조건별로 가장 최근 것을 돌려준다."""
    rows = db.execute(
        "SELECT * FROM extractions WHERE product IS ? AND date_from IS ? AND date_to IS ? ORDER BY id",
        (filters.get("product"), filters.get("date_from"), filters.get("date_to")),
    )
    latest = {}
    for row in rows:
        latest[row["sentiment"] or "all"] = {**dict(row), "result": json.loads(row["result"])}
    return latest
