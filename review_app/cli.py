"""argparse로 만든 명령 9개와 보너스 명령 compare."""

import argparse
import logging
import re
import sqlite3
import sys
from datetime import date
from pathlib import Path

from . import charts, report, stats
from .ai_client import AIClient
from .analyzer import LABELS, SENTIMENTS, analyze
from .cleaner import clean_reviews
from .config import POLICIES, load_config, resolve
from .errors import AppError
from .exporter import export
from .extractor import extract, format_extraction
from .importer import import_file
from .logger import setup_logging
from .storage import SORT_COLUMNS, connect, count_reviews, fetch_reviews, latest_extractions

log = logging.getLogger(__name__)
FILTERS = ("sentiment", "rating", "rating_min", "date_from", "date_to", "product", "search")


# 옵션 값 검사 -----------------------------------------------------------

def day(value: str) -> str:
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise argparse.ArgumentTypeError("날짜는 2026-01-31 형식으로 적어 주세요.") from None


def positive_int(value: str) -> int:
    if not value.isdigit() or int(value) < 1:
        raise argparse.ArgumentTypeError("1 이상의 정수를 적어 주세요.")
    return int(value)


def get_filters(args) -> dict:
    return {name: getattr(args, name, None) for name in FILTERS}


def slug(name: str) -> str:
    """제품 이름을 폴더 이름으로 바꾼다."""
    return re.sub(r"[^\w가-힣]+", "_", name).strip("_")[:60] or "product"


# 명령 ------------------------------------------------------------------

def cmd_import(args, config, db):
    policy = args.duplicate or config["cleaning"]["duplicate_policy"]
    import_file(db, Path(args.file).expanduser(), policy)


def cmd_clean(args, config, db):
    policy = args.duplicate or config["cleaning"]["duplicate_policy"]
    clean_reviews(db, policy, config["cleaning"]["min_text_length"], reprocess=args.reprocess)


def cmd_analyze(args, config, db):
    filters = {**get_filters(args), "ids": args.id}
    if args.id:
        known = {r["id"] for r in fetch_reviews(db, {"ids": args.id})}
        for missing in sorted(set(args.id) - known):
            log.warning("정제된 리뷰에 없는 ID: %d", missing)
    result = analyze(db, AIClient(config), filters, config["ai"]["batch_size"], force=args.force, limit=args.limit)
    if result["failed"] and not result["done"]:
        raise AppError("분석에 성공한 리뷰가 없습니다. 위의 오류를 확인해 주세요.")


def cmd_extract(args, config, db):
    filters = get_filters(args)
    result = extract(db, AIClient(config), filters, config["extraction"]["max_reviews"])
    print(format_extraction(result, f"{LABELS.get(args.sentiment, '전체')} 리뷰"))


def cmd_list(args, config, db):
    filters = get_filters(args)
    total = count_reviews(db, filters)
    pages = max(1, -(-total // args.size))
    if args.page > pages:
        raise AppError(f"마지막 페이지는 {pages}쪽입니다.")
    rows = fetch_reviews(db, filters, args.sort, args.order, args.size, (args.page - 1) * args.size)
    print(f"=== 리뷰 목록 (총 {total}건, {args.page}/{pages}페이지) ===")
    for r in rows:
        stars = "★" * r["rating"] + "☆" * (5 - r["rating"]) if r["rating"] else "별점없음"
        text = r["text"] if len(r["text"]) <= 40 else r["text"][:40] + "..."
        mood = f"{r['sentiment']} ({r['confidence']:.2f})" if r["sentiment"] else "미분석"
        print(f"[{r['id']}] {stars} | {r['date'] or '날짜없음'} | {text} | {mood}")
    if not rows:
        print("조건에 맞는 리뷰가 없습니다.")


def cmd_show(args, config, db):
    rows = fetch_reviews(db, {"ids": [args.id]})
    if not rows:
        raise AppError(f"정제된 리뷰에 ID {args.id}번이 없습니다.")
    r = rows[0]
    raw = db.execute("SELECT text, source_file FROM raw_reviews WHERE id = ?", (args.id,)).fetchone()
    print(f"=== 리뷰 {r['id']} ===")
    print(f"제품: {r['product'] or '-'}\n별점: {r['rating'] or '-'}\n작성일: {r['date'] or '-'}")
    print(f"파일: {raw['source_file']}\n[원문]\n{raw['text']}\n[정제문]\n{r['text']}\n[분석 결과]")
    if r["sentiment"]:
        print(f"감정: {LABELS[r['sentiment']]} ({r['sentiment']})\n신뢰도: {r['confidence']:.2f}\n"
              f"언어: {r['language'] or '-'}\n모델: {r['model']}\n분석일시: {r['analyzed_at']}")
    else:
        print("아직 분석하지 않았습니다.")


def cmd_stats(args, config, db):
    reviews = fetch_reviews(db, get_filters(args))
    print(stats.format_stats(stats.summarize(reviews)))
    alert = stats.negative_alert(reviews, config["alert"])
    if alert:
        log.warning(alert)


def make_dashboard(db, config, filters, formats, top_n=None, output_dir=None) -> list[Path]:
    """차트와 리포트를 만들고 콘솔에 출력한다. store_link.py도 이 함수를 쓴다."""
    reviews = fetch_reviews(db, filters)
    if not reviews:
        raise AppError("조건에 맞는 리뷰가 없습니다. import와 clean을 먼저 실행해 주세요.")
    visual = config["visualization"]
    target = Path(output_dir).expanduser() if output_dir else resolve(visual["output_dir"])
    if filters.get("product") and not output_dir:
        target = target / slug(filters["product"])
    images = charts.create_charts(reviews, target, resolve(visual["font_path"]), visual["dpi"])
    period = f"{filters.get('date_from') or '처음'} ~ {filters.get('date_to') or '끝'}"
    content = report.build_report(
        reviews, stats.summarize(reviews), report.pick_extraction(latest_extractions(db, filters)), images,
        title="고객 리뷰 감정 분석 대시보드", scope=f"{filters.get('product') or '전체 제품'}, {period}",
        alert=stats.negative_alert(reviews, config["alert"]), top_n=top_n or visual["top_n"])
    print(report.to_text(content))
    paths = report.save_report(content, target, formats)
    for path in paths:
        log.info("리포트 저장: %s", path)
    return paths


def cmd_dashboard(args, config, db):
    formats = [args.format] if args.format != "all" else ["txt", "md"]
    make_dashboard(db, config, get_filters(args), formats + ["html"] * args.html, args.top, args.output)


def cmd_export(args, config, db):
    reviews = fetch_reviews(db, get_filters(args))
    if not reviews:
        raise AppError("내보낼 리뷰가 없습니다.")
    path = Path(args.output).expanduser() if args.output else \
        resolve(config["visualization"]["output_dir"]) / f"reviews.{args.format}"
    export(reviews, path, args.format)
    log.info("%d건을 저장했습니다: %s", len(reviews), path)


def cmd_compare(args, config, db):
    reviews = fetch_reviews(db, get_filters(args))
    if not reviews:
        raise AppError("비교할 리뷰가 없습니다.")
    print(stats.format_comparison(stats.compare_products(reviews)))


# 명령줄 정의 -------------------------------------------------------------

def add_filters(parser, *names):
    options = {
        "sentiment": dict(choices=SENTIMENTS, help="감정"),
        "rating": dict(type=int, choices=range(1, 6), help="별점"),
        "rating-min": dict(type=int, choices=range(1, 6), help="최소 별점"),
        "date-from": dict(type=day, metavar="YYYY-MM-DD", help="시작일"),
        "date-to": dict(type=day, metavar="YYYY-MM-DD", help="종료일"),
        "product": dict(help="제품명(정확히 일치)"),
        "search": dict(help="본문에 들어 있는 단어"),
    }
    for name in names:
        parser.add_argument(f"--{name}", **options[name])


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="고객 리뷰 감정 분석 대시보드")
    parser.add_argument("--config", help="설정 파일 경로 (기본: config.json)")
    commands = parser.add_subparsers(dest="command", required=True, metavar="명령")

    def command(name, func, help_text):
        sub = commands.add_parser(name, help=help_text, description=help_text)
        sub.set_defaults(func=func)
        return sub

    scope = ("product", "date-from", "date-to")

    p = command("import", cmd_import, "CSV/Excel 파일을 원본 저장소에 넣기")
    p.add_argument("--file", required=True, help="CSV 또는 xlsx 파일")
    p.add_argument("--duplicate", choices=POLICIES, help="중복 처리 (기본: 설정 파일 값)")

    p = command("clean", cmd_clean, "원본을 정제해 정제 저장소에 넣기")
    p.add_argument("--duplicate", choices=POLICIES, help="중복 처리 (기본: 설정 파일 값)")
    p.add_argument("--reprocess", action="store_true", help="이미 정제한 리뷰도 다시 정제")

    p = command("analyze", cmd_analyze, "AI로 감정과 신뢰도 분석")
    target = p.add_mutually_exclusive_group(required=True)
    target.add_argument("--all", action="store_true", help="모든 리뷰 (이미 분석한 것은 스킵)")
    target.add_argument("--id", type=positive_int, nargs="+", help="지정한 리뷰 ID")
    target.add_argument("--unanalyzed", action="store_true", help="아직 분석하지 않은 리뷰")
    p.add_argument("--force", action="store_true", help="이미 분석한 리뷰도 다시 분석 (--all, --id와 함께)")
    p.add_argument("--limit", type=positive_int, help="최대 건수")
    add_filters(p, *scope)

    p = command("extract", cmd_extract, "AI로 키워드, 요약, 개선 제안 뽑기")
    add_filters(p, "sentiment", *scope)

    p = command("list", cmd_list, "리뷰 목록 조회")
    add_filters(p, "sentiment", "rating", "rating-min", "search", *scope)
    p.add_argument("--page", type=positive_int, default=1)
    p.add_argument("--size", type=positive_int, default=10)
    p.add_argument("--sort", choices=SORT_COLUMNS, default="date")
    p.add_argument("--order", choices=("asc", "desc"), default="desc")

    p = command("show", cmd_show, "리뷰 한 건 자세히 보기")
    p.add_argument("--id", type=positive_int, required=True)

    p = command("stats", cmd_stats, "통계 요약")
    add_filters(p, *scope)

    p = command("dashboard", cmd_dashboard, "차트와 종합 리포트 만들기")
    add_filters(p, *scope)
    p.add_argument("--format", choices=("txt", "md", "all"), default="all", help="리포트 파일 형식")
    p.add_argument("--html", action="store_true", help="차트까지 담은 HTML 파일도 만들기")
    p.add_argument("--top", type=positive_int, help="TOP N 키워드 수")
    p.add_argument("--output", help="저장할 폴더")

    p = command("export", cmd_export, "리뷰와 분석 결과 내보내기")
    p.add_argument("--format", choices=("csv", "jsonl", "xlsx"), default="csv")
    p.add_argument("--output", help="저장할 파일 경로")
    add_filters(p, "sentiment", "rating", "rating-min", *scope)

    p = command("compare", cmd_compare, "제품별 비교")
    add_filters(p, "date-from", "date-to")
    return parser


def run(action, config_path=None) -> int:
    """설정, 로그, 저장소를 준비해 action을 실행하고 오류를 한 줄로 보여 준다."""
    db = None
    try:
        config = load_config(config_path)
        setup_logging(config)
        db = connect(resolve(config["storage"]["database"]))
        action(config, db)
        return 0
    except AppError as exc:
        logging.getLogger("review_app").error("%s", exc)
        return 1
    except (OSError, sqlite3.Error) as exc:
        logging.getLogger("review_app").error("파일 또는 저장소 오류: %s", exc)
        return 1
    except KeyboardInterrupt:
        print("\n중단했습니다. 그때까지 저장된 결과는 남아 있습니다.", file=sys.stderr)
        return 130
    finally:
        if db is not None:
            db.close()


def main(argv=None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "analyze" and args.force and args.unanalyzed:
        parser.error("--force는 --all 또는 --id와 함께 써 주세요.")
    return run(lambda config, db: args.func(args, config, db), args.config)
