"""matplotlib으로 차트를 그려 PNG로 저장한다."""

import logging
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

import matplotlib

matplotlib.use("Agg")  # 화면 없이 파일로만 저장
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib import font_manager  # noqa: E402
from matplotlib.ticker import MaxNLocator  # noqa: E402

from .analyzer import LABELS, SENTIMENTS  # noqa: E402
from .errors import AppError  # noqa: E402

log = logging.getLogger(__name__)

INK, MUTED, GRID = "#191919", "#666666", "#e7e7e7"
COLORS = {"positive": "#2a78d6", "neutral": "#b4b4b0", "negative": "#e34948"}
LABEL_INK = {"positive": "white", "neutral": INK, "negative": "white"}


def _setup(font_path: Path) -> None:
    if not font_path.is_file():
        raise AppError(f"한글 폰트 파일을 찾을 수 없습니다: {font_path}")
    font_manager.fontManager.addfont(str(font_path))
    plt.rcParams.update({
        "font.family": font_manager.FontProperties(fname=str(font_path)).get_name(),
        "axes.unicode_minus": False,
        "axes.spines.top": False, "axes.spines.right": False, "axes.spines.left": False,
        "axes.edgecolor": GRID, "axes.axisbelow": True,
        "text.color": INK, "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": MUTED,
        "xtick.major.size": 0, "ytick.major.size": 0, "font.size": 11,
    })


def _figure(title: str, subtitle: str, height: float = 4.2):
    fig, ax = plt.subplots(figsize=(8, height), layout="constrained")
    ax.set_title(f"{title}\n", loc="left", fontsize=15)
    ax.text(0, 1.03, subtitle, transform=ax.transAxes, color=MUTED, fontsize=10)
    return fig, ax


def _legend(ax) -> None:
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.1), ncols=3, frameon=False,
              labelcolor=MUTED, handlelength=1, handleheight=1)


def _horizontal_bars(ax, labels, values, colors, total) -> None:
    ax.barh(labels, values, color=colors, height=0.5)
    ax.invert_yaxis()
    ax.set_xticks([])
    ax.spines["bottom"].set_visible(False)
    ax.set_xlim(0, max(values) * 1.18)
    for index, value in enumerate(values):
        ax.text(value + max(values) * 0.012, index, f"{value}건 ({value / total * 100:.1f}%)", va="center")
    ax.tick_params(axis="y", labelcolor=INK)


def sentiment_distribution(reviews):
    counts = Counter(r["sentiment"] for r in reviews if r["sentiment"])
    if not counts:
        return None
    total = sum(counts.values())
    fig, ax = _figure("감정 분포", f"분석한 리뷰 {total}건", 3.2)
    _horizontal_bars(ax, [LABELS[s] for s in SENTIMENTS], [counts[s] for s in SENTIMENTS],
                     [COLORS[s] for s in SENTIMENTS], total)
    return fig


def rating_distribution(reviews):
    counts = Counter(r["rating"] for r in reviews if r["rating"])
    if not counts:
        return None
    total = sum(counts.values())
    fig, ax = _figure("별점 분포", f"별점이 있는 리뷰 {total}건", 3.6)
    _horizontal_bars(ax, [f"{n}점" for n in range(5, 0, -1)], [counts[n] for n in range(5, 0, -1)],
                     "#5f6b7a", total)
    return fig


def _bucket(day: date, unit: str) -> date:
    if unit == "week":
        return day - timedelta(days=day.weekday())
    return day.replace(day=1) if unit == "month" else day


def _next(day: date, unit: str) -> date:
    if unit == "month":
        return (day.replace(day=28) + timedelta(days=4)).replace(day=1)
    return day + timedelta(days=7 if unit == "week" else 1)


def sentiment_trend(reviews):
    """기간 길이에 따라 일, 주, 월 단위로 묶는다. 리뷰가 없는 기간도 빈칸으로 남긴다."""
    items = [(date.fromisoformat(r["date"]), r["sentiment"]) for r in reviews if r["date"] and r["sentiment"]]
    if not items:
        return None
    first, last = min(d for d, _ in items), max(d for d, _ in items)
    span = (last - first).days
    unit, name = ("day", "일별") if span <= 31 else ("week", "주별") if span <= 180 else ("month", "월별")
    counts = Counter((_bucket(d, unit), s) for d, s in items)
    buckets, cursor = [], _bucket(first, unit)
    while cursor <= last:
        buckets.append(cursor)
        cursor = _next(cursor, unit)

    fig, ax = _figure("시간별 감정 추이", f"{name} 리뷰 수, {first} ~ {last}")
    bottom = [0] * len(buckets)
    for sentiment in SENTIMENTS:
        values = [counts[(b, sentiment)] for b in buckets]
        ax.bar(range(len(buckets)), values, bottom=bottom, width=0.7, color=COLORS[sentiment],
               edgecolor="white", linewidth=1, label=LABELS[sentiment])
        bottom = [a + b for a, b in zip(bottom, values)]
    step = max(1, -(-len(buckets) // 8))
    ticks = list(range(0, len(buckets), step))
    ax.set_xticks(ticks, [buckets[i].strftime("%y.%m" if unit == "month" else "%m.%d") for i in ticks])
    ax.set_xlim(-0.6, max(len(buckets), 5) - 0.4)
    ax.yaxis.set_major_locator(MaxNLocator(integer=True, nbins=5))
    ax.grid(axis="y", color=GRID, linewidth=0.8)
    _legend(ax)
    return fig


def rating_sentiment(reviews):
    counts = Counter((r["rating"], r["sentiment"]) for r in reviews if r["rating"] and r["sentiment"])
    if not counts:
        return None
    totals = {n: sum(counts[(n, s)] for s in SENTIMENTS) for n in range(5, 0, -1)}
    fig, ax = _figure("별점별 감정 분포", "별점마다 감정이 차지하는 비율(%)")
    left = [0.0] * 5
    for sentiment in SENTIMENTS:
        values = [counts[(n, sentiment)] / totals[n] * 100 if totals[n] else 0 for n in totals]
        ax.barh(range(5), values, left=left, height=0.55, color=COLORS[sentiment],
                edgecolor="white", linewidth=2, label=LABELS[sentiment])
        for row, value in enumerate(values):
            if value >= 8:
                ax.text(left[row] + value / 2, row, f"{value:.0f}%", ha="center", va="center",
                        color=LABEL_INK[sentiment], fontsize=10)
        left = [a + b for a, b in zip(left, values)]
    ax.set_yticks(range(5), [f"{n}점 ({totals[n]}건)" for n in totals])
    ax.tick_params(axis="y", labelcolor=INK)
    ax.invert_yaxis()
    ax.set_xlim(0, 100)
    ax.set_xticks([])
    ax.spines["bottom"].set_visible(False)
    _legend(ax)
    return fig


CHARTS = {
    "sentiment_distribution": ("감정 분포", sentiment_distribution),
    "sentiment_trend": ("시간별 감정 추이", sentiment_trend),
    "rating_sentiment_matrix": ("별점별 감정 분포", rating_sentiment),
    "rating_distribution": ("별점 분포", rating_distribution),
}


def create_charts(reviews: list[dict], output_dir: Path, font_path: Path, dpi: int) -> list[tuple[str, Path]]:
    _setup(font_path)
    output_dir.mkdir(parents=True, exist_ok=True)
    created = []
    for name, (title, draw) in CHARTS.items():
        path = output_dir / f"{name}.png"
        fig = draw(reviews)
        if fig is None:
            path.unlink(missing_ok=True)  # 지난번에 그린 차트가 새 리포트에 섞이지 않게 한다.
            log.warning("자료가 없어 만들지 않은 차트: %s", title)
            continue
        fig.savefig(path, dpi=dpi, facecolor="white")
        plt.close(fig)
        created.append((title, path))
    return created
