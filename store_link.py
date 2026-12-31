"""앱 스토어 링크 분석 도구.

링크의 앱 리뷰를 CSV로 저장한 뒤, 미션 본체의 기능(가져오기, 정제, 분석, 추출,
대시보드)을 차례로 실행한다. 미션 본체(main.py)는 이 파일 없이도 동작한다.

사용법: python store_link.py "https://apps.apple.com/kr/app/.../id123456789"
"""

import argparse
import csv
import logging
import sys
import webbrowser

from review_app.ai_client import AIClient
from review_app.analyzer import analyze
from review_app.cleaner import clean_reviews
from review_app.cli import make_dashboard, positive_int, run, slug
from review_app.config import resolve
from review_app.errors import AppError
from review_app.extractor import extract
from review_app.importer import import_file
from store_tool.links import parse_link
from store_tool.stores import fetch

log = logging.getLogger("store_link")
CSV_COLUMNS = ["review_id", "text", "rating", "date", "product"]


def save_csv(path, product, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=CSV_COLUMNS)
        writer.writeheader()
        writer.writerows({**row, "product": product} for row in rows)


def analyze_link(args, config, db):
    link = parse_link(args.url)
    client = None if args.no_ai else AIClient(config)  # 키가 없으면 리뷰를 받기 전에 알린다.
    country = args.country or link.country or "kr"

    log.info("%s에서 리뷰를 가져오는 중 (앱 %s, 국가 %s)", link.store, link.app_id, country)
    title, rows = fetch(link, country, args.lang, args.count)
    if not rows:
        raise AppError(f"'{title}'에 공개된 리뷰가 없습니다. --country로 국가를 바꿔 보세요.")
    product = f"{title} ({link.store} {country.upper()})"
    log.info("%s: 리뷰 %d건을 받았습니다.", product, len(rows))

    csv_path = resolve("data/store") / f"{slug(link.store)}_{link.app_id}_{country}.csv"
    save_csv(csv_path, product, rows)
    log.info("리뷰 CSV 저장: %s", csv_path)

    # 스토어 리뷰는 고유 번호가 있고 작성자가 고칠 수 있으므로 항상 갱신(upsert)한다.
    import_file(db, csv_path, "upsert")
    clean_reviews(db, "upsert", config["cleaning"]["min_text_length"])
    # 정제 과정에서 공백 등이 정리된 이름으로 찾아야 한다.
    saved = db.execute("SELECT c.product FROM clean_reviews c JOIN raw_reviews r USING (id)"
                       " WHERE r.product = ? LIMIT 1", (product,)).fetchone()
    if saved is None:
        raise AppError("정제 규칙을 통과한 리뷰가 없습니다.")
    filters = {"product": saved["product"]}

    if client:
        result = analyze(db, client, filters, config["ai"]["batch_size"])
        if result["failed"] and not result["done"] and not result["skipped"]:
            raise AppError("감정 분석에 모두 실패했습니다. 위의 오류를 확인해 주세요.")
        try:
            extract(db, client, filters, config["extraction"]["max_reviews"])
        except AppError as exc:
            log.error("%s 키워드 없이 리포트를 만듭니다.", exc)

    dashboard = make_dashboard(db, config, filters, ["txt", "md", "html"])[-1]
    if args.open:
        webbrowser.open(dashboard.resolve().as_uri())


def main() -> int:
    parser = argparse.ArgumentParser(description="App Store 또는 Google Play 링크의 리뷰를 분석합니다.")
    parser.add_argument("url", help="앱 링크 (따옴표로 감싸 주세요)")
    parser.add_argument("--count", type=positive_int, default=100, help="가져올 최신 리뷰 수 (기본 100)")
    parser.add_argument("--country", type=str.lower, help="스토어 국가 코드 (기본: 링크의 국가, 없으면 kr)")
    parser.add_argument("--lang", default="ko", help="Google Play 리뷰 언어 (기본 ko)")
    parser.add_argument("--no-ai", action="store_true", help="AI 없이 별점 리포트만 만들기")
    parser.add_argument("--open", action="store_true", help="끝나면 HTML 대시보드 열기")
    parser.add_argument("--config", help="설정 파일 경로")
    args = parser.parse_args()
    return run(lambda config, db: analyze_link(args, config, db), args.config)


if __name__ == "__main__":
    sys.exit(main())
