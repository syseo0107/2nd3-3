"""조회 결과를 CSV, JSONL, Excel 파일로 내보낸다."""

import csv
import json
from pathlib import Path

COLUMNS = ["id", "product", "date", "rating", "text", "sentiment", "confidence", "language", "model", "analyzed_at"]


def _safe(value):
    """엑셀에서 열 때 수식으로 실행될 수 있는 글자로 시작하면 앞에 작은따옴표를 붙인다."""
    return "'" + value if isinstance(value, str) and value[:1] in ("=", "+", "-", "@") else value


def export(reviews: list[dict], path: Path, fmt: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if fmt == "csv":
        with path.open("w", encoding="utf-8-sig", newline="") as file:
            writer = csv.writer(file)
            writer.writerow(COLUMNS)
            writer.writerows([_safe(r[c]) for c in COLUMNS] for r in reviews)
    elif fmt == "jsonl":
        with path.open("w", encoding="utf-8") as file:
            for review in reviews:
                file.write(json.dumps({c: review[c] for c in COLUMNS}, ensure_ascii=False) + "\n")
    else:
        from openpyxl import Workbook

        book = Workbook()
        sheet = book.active
        sheet.title = "reviews"
        sheet.append(COLUMNS)
        for review in reviews:
            sheet.append([_safe(review[c]) for c in COLUMNS])
        sheet.freeze_panes = "A2"
        sheet.column_dimensions["B"].width = 24
        sheet.column_dimensions["E"].width = 80
        book.save(path)
