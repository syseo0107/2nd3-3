"""원본 리뷰를 규칙에 맞게 다듬어 정제(clean) 저장소에 넣는다."""

import html
import logging
import re
import unicodedata
from collections import Counter
from datetime import datetime

from .importer import dedup_key
from .storage import now

log = logging.getLogger(__name__)

DATE_FORMATS = ("%Y-%m-%d", "%Y%m%d", "%y-%m-%d")


def normalize_text(value: str | None) -> str:
    """HTML 기호, 제어 문자, 겹친 공백을 정리한다. 이모지는 감정 단서라서 남긴다."""
    text = unicodedata.normalize("NFC", html.unescape(value or ""))
    text = re.sub(r"<br\s*/?>", " ", text, flags=re.IGNORECASE)
    text = "".join(" " if unicodedata.category(ch) == "Cc" else ch for ch in text)
    return re.sub(r"\s+", " ", text).strip()


def meaningful_length(text: str) -> int:
    """글자와 숫자만 센다. 'ㅋㅋㅋ' 같은 낱자음, 문장부호, 이모지는 세지 않는다."""
    return sum(ch.isalnum() and not "ㄱ" <= ch <= "ㅣ" for ch in text)


def parse_rating(value: str | None) -> int | None:
    """'4', '4.0', '4점', '★★★★☆'를 1~5 정수로 바꾼다. 맞지 않으면 None."""
    if not value:
        return None
    value = value.strip()
    if set(value) <= {"★", "☆"}:
        stars = value.count("★")
        return stars if 1 <= stars <= 5 else None
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(?:점|/\s*5)?", value)
    if not match:
        return None
    number = float(match.group(1))
    return int(number) if number.is_integer() and 1 <= number <= 5 else None


def parse_date(value: str | None) -> str | None:
    """여러 날짜 표기를 YYYY-MM-DD로 바꾼다. 맞지 않으면 None."""
    if not value:
        return None
    text = re.sub(r"[T ]\d{1,2}:\d{2}.*$", "", value.strip())
    text = re.sub(r"\s*[년월./]\s*", "-", text).replace("일", "").strip(" -")
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def _reject(db, raw_id: int, reason: str) -> None:
    db.execute("DELETE FROM clean_reviews WHERE id = ?", (raw_id,))
    db.execute("UPDATE raw_reviews SET clean_status = 'rejected', reject_reason = ? WHERE id = ?",
               (reason, raw_id))


def _save(db, clean_id: int, key: str, text: str, rating, date, product) -> None:
    before = db.execute("SELECT text FROM clean_reviews WHERE id = ?", (clean_id,)).fetchone()
    if before and before["text"] != text:
        # 본문이 바뀌면 예전 감정 분석은 더 이상 맞지 않는다.
        db.execute("DELETE FROM analyses WHERE review_id = ?", (clean_id,))
    db.execute(
        "INSERT INTO clean_reviews VALUES (?, ?, ?, ?, ?, ?, ?)"
        " ON CONFLICT(id) DO UPDATE SET dedup_key=excluded.dedup_key, text=excluded.text,"
        " rating=excluded.rating, date=excluded.date, product=excluded.product,"
        " cleaned_at=excluded.cleaned_at",
        (clean_id, key, text, rating, date, product, now()),
    )


def clean_reviews(db, policy: str, min_length: int, reprocess: bool = False) -> dict:
    """정제 전 리뷰를 처리한다. reprocess이면 이미 처리한 리뷰도 다시 정제한다."""
    where = "" if reprocess else " WHERE clean_status IS NULL"
    rows = [dict(r) for r in db.execute(f"SELECT * FROM raw_reviews{where} ORDER BY id")]
    result = {"total": len(rows), "ok": 0, "rejected": Counter(), "bad_rating": 0, "bad_date": 0}

    with db:
        for row in rows:
            text = normalize_text(row["text"])
            if not text:
                _reject(db, row["id"], "리뷰 텍스트 없음")
                result["rejected"]["리뷰 텍스트 없음"] += 1
                continue
            if meaningful_length(text) < min_length:
                _reject(db, row["id"], "너무 짧은 리뷰")
                result["rejected"]["너무 짧은 리뷰"] += 1
                continue

            rating, date = parse_rating(row["rating"]), parse_date(row["date"])
            product = normalize_text(row["product"]) or None
            # 별점과 날짜는 선택 항목이라, 값이 틀리면 리뷰는 살리고 그 칸만 비운다.
            result["bad_rating"] += bool(row["rating"]) and rating is None
            result["bad_date"] += bool(row["date"]) and date is None

            key = dedup_key({**row, "date": date, "product": product}, text)
            twin = db.execute("SELECT id FROM clean_reviews WHERE dedup_key = ? AND id != ?",
                              (key, row["id"])).fetchone()
            if twin:
                if policy == "upsert":
                    _save(db, twin["id"], key, text, rating, date, product)
                _reject(db, row["id"], "중복 리뷰")
                result["rejected"]["중복 리뷰"] += 1
                continue

            _save(db, row["id"], key, text, rating, date, product)
            db.execute("UPDATE raw_reviews SET clean_status = 'ok', reject_reason = NULL WHERE id = ?",
                       (row["id"],))
            result["ok"] += 1

    log.info("정제 완료: 대상 %d건, 통과 %d건, 제외 %d건",
             result["total"], result["ok"], sum(result["rejected"].values()))
    for reason, count in result["rejected"].items():
        log.info("  제외 사유 - %s: %d건", reason, count)
    if result["bad_rating"]:
        log.warning("별점이 1~5 정수가 아니어서 비워 둔 리뷰: %d건", result["bad_rating"])
    if result["bad_date"]:
        log.warning("날짜를 알아볼 수 없어 비워 둔 리뷰: %d건", result["bad_date"])
    return result
