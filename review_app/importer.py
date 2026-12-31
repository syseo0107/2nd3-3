"""CSV/Excel 파일을 읽어 원본(raw) 저장소에 넣는다."""

import csv
import hashlib
import io
import logging
from datetime import date, datetime
from pathlib import Path

from .errors import AppError
from .storage import now

log = logging.getLogger(__name__)

# 파일마다 다른 열 이름을 하나로 맞춘다.
COLUMN_ALIASES = {
    "text": ("text", "review", "content", "comment", "리뷰", "리뷰텍스트", "리뷰내용", "내용", "후기"),
    "rating": ("rating", "score", "star", "stars", "별점", "평점"),
    "date": ("date", "created_at", "작성일", "날짜", "등록일"),
    "product": ("product", "product_name", "item", "제품명", "제품", "상품명", "앱이름"),
    "author": ("author", "user", "작성자", "닉네임"),
    "review_id": ("review_id", "리뷰id", "리뷰번호"),
}
FIELDS = tuple(COLUMN_ALIASES)


def _cell(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.strftime("%Y-%m-%d")
    text = str(value)
    return text if text.strip() else None


def _read_csv(path: Path) -> list[list]:
    data = path.read_bytes()
    for encoding in ("utf-8-sig", "cp949"):
        try:
            return list(csv.reader(io.StringIO(data.decode(encoding), newline="")))
        except UnicodeDecodeError:
            continue
    raise AppError("CSV 글자를 읽을 수 없습니다. UTF-8 또는 CP949로 저장해 주세요.")


def _read_excel(path: Path) -> list[list]:
    from openpyxl import load_workbook

    try:
        book = load_workbook(path, read_only=True, data_only=True)
    except Exception as exc:
        raise AppError(f"Excel 파일을 열 수 없습니다: {path} ({exc})") from exc
    try:
        return [list(row) for row in book.worksheets[0].iter_rows(values_only=True)]
    finally:
        book.close()


def read_rows(path: Path) -> list[dict]:
    if not path.is_file():
        raise AppError(f"파일을 찾을 수 없습니다: {path}")
    suffix = path.suffix.lower()
    if suffix == ".csv":
        table = _read_csv(path)
    elif suffix == ".xlsx":
        table = _read_excel(path)
    else:
        raise AppError("CSV(.csv) 또는 Excel(.xlsx) 파일만 읽을 수 있습니다.")
    if not table:
        raise AppError("파일이 비어 있습니다.")

    header = [str(name or "").strip().lower().replace(" ", "") for name in table[0]]
    positions = {}
    for field, aliases in COLUMN_ALIASES.items():
        found = next((header.index(alias) for alias in aliases if alias in header), None)
        if found is not None:
            positions[field] = found
    if "text" not in positions:
        raise AppError(f"리뷰 텍스트 열이 없습니다. 열 이름을 'text' 또는 '리뷰'로 바꿔 주세요. 현재 열: {table[0]}")

    rows = []
    for line in table[1:]:
        row = {f: _cell(line[i]) if i < len(line) else None for f, i in positions.items()}
        if any(row.values()):
            rows.append({field: row.get(field) for field in FIELDS})
    return rows


def dedup_key(row: dict, text: str | None) -> str:
    """같은 리뷰인지 판단하는 값.

    리뷰 고유 번호가 있으면 그것을 쓴다. 없으면 제품, 작성자, 작성일, 본문이
    모두 같은 리뷰를 중복으로 본다. 별점은 넣지 않아 별점만 고친 리뷰를 갱신할 수 있다.
    """
    if row["review_id"]:
        parts = ["id", row["product"], row["review_id"]]
    else:
        parts = ["content", row["product"], row["author"], row["date"], text]
    return hashlib.sha256("\x1f".join(p or "" for p in parts).encode()).hexdigest()


def import_file(db, path: Path, policy: str) -> dict:
    rows = read_rows(path)
    log.info("파일 로드: %s (%d건)", path.name, len(rows))
    result = {"total": len(rows), "added": 0, "updated": 0, "skipped": 0}

    with db:
        for row in rows:
            key = dedup_key(row, row["text"])
            existing = db.execute("SELECT * FROM raw_reviews WHERE dedup_key = ?", (key,)).fetchone()
            values = [row[f] for f in FIELDS]
            if existing is None:
                db.execute(
                    f"INSERT INTO raw_reviews (dedup_key, {', '.join(FIELDS)}, source_file, imported_at)"
                    f" VALUES (?, {', '.join('?' * len(FIELDS))}, ?, ?)",
                    [key, *values, path.name, now()],
                )
                result["added"] += 1
            elif policy == "upsert" and any(existing[f] != row[f] for f in FIELDS):
                # 내용이 바뀌었으니 정제도 다시 하도록 상태를 비운다.
                db.execute(
                    f"UPDATE raw_reviews SET {', '.join(f'{f} = ?' for f in FIELDS)},"
                    " source_file = ?, imported_at = ?, clean_status = NULL, reject_reason = NULL"
                    " WHERE id = ?",
                    [*values, path.name, now(), existing["id"]],
                )
                result["updated"] += 1
            else:
                result["skipped"] += 1

    log.info("raw 저장 완료: 추가 %d건, 갱신 %d건, 중복 스킵 %d건",
             result["added"], result["updated"], result["skipped"])
    return result
