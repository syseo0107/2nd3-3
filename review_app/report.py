"""종합 리포트를 TXT, MD, HTML로 만든다."""

import base64
import re
from html import escape
from pathlib import Path

from .analyzer import LABELS
from .stats import compare_products, format_comparison, number, percent
from .storage import now


def pick_extraction(latest: dict) -> dict:
    """감정별로 따로 뽑은 결과까지 모아, 리포트에 쓸 최신 내용을 고른다."""
    def newest(*names):
        found = [latest[n] for n in names if n in latest]
        return max(found, key=lambda e: e["id"]) if found else None

    positive, negative = newest("all", "positive"), newest("all", "negative")
    # 부정 리뷰만 요약한 글을 전체 요약처럼 보이지 않게, 전체 추출이 있을 때만 요약을 쓴다.
    overall = latest.get("all")
    return {
        "positive": positive["result"]["positive_keywords"] if positive else [],
        "negative": negative["result"]["negative_keywords"] if negative else [],
        "summary": overall["result"]["summary"] if overall else "",
        "suggestions": negative["result"]["suggestions"] if negative else [],
        "sources": sorted({(e["created_at"], e["review_count"]) for e in (positive, negative, overall) if e}),
    }


def build_report(reviews, summary, extraction, charts, title, scope, alert, top_n) -> dict:
    """리포트 내용을 한 번만 만들고, 출력 형식별 함수가 같은 내용을 쓴다."""
    s = summary
    sections = [
        ("핵심 지표", [
            f"총 리뷰 수: {s['total']}건",
            f"평균 별점: {number(s['average_rating'])}",
            *(f"{LABELS[k]} 비율: {percent(n / s['analyzed'] if s['analyzed'] else None)} ({n}건)"
              for k, n in s["sentiments"].items()),
        ]),
        ("품질 지표", [
            f"분석 완료율: {percent(s['analyzed_ratio'])}",
            f"평균 신뢰도: {number(s['average_confidence'])}",
            f"낮은 신뢰도(0.6 미만) 비율: {percent(s['low_confidence_ratio'])}",
            f"별점과 감정이 어긋난 비율: {percent(s['mismatch_ratio'])}",
            f"별점과 감정의 상관계수: {number(s['correlation'])}",
        ]),
    ]
    for key, label in (("positive", "긍정"), ("negative", "부정")):
        items = [f"{n}. {k['keyword']} ({k['count']}건)" for n, k in enumerate(extraction[key][:top_n], 1)]
        sections.append((f"{label} 키워드 TOP {top_n}", items or ["추출 결과 없음 (extract 실행 필요)"]))
    sections.append(("AI 인사이트 요약", [extraction["summary"] or "추출 결과 없음 (extract 실행 필요)"]))
    if extraction["suggestions"]:
        sections.append(("개선 제안", extraction["suggestions"]))
    if extraction["sources"]:
        sections.append(("AI 추출 근거", [f"{when}에 리뷰 {count}건으로 추출" for when, count in extraction["sources"]]))
    return {"title": title, "scope": scope, "created_at": now(), "alert": alert, "sections": sections,
            "charts": charts, "comparison": compare_products(reviews)}


def _numbered(item: str) -> bool:
    return re.match(r"\d+\. ", item) is not None


def to_text(report: dict) -> str:
    line = "=" * 60
    out = [line, report["title"], f"생성일시: {report['created_at']}", f"범위: {report['scope']}", line]
    if report["alert"]:
        out.append(f"[경고] {report['alert']}")
    for name, items in report["sections"]:
        out += ["", f"[{name}]", *(item if _numbered(item) else f"- {item}" for item in items)]
    if len(report["comparison"]) > 1:
        out += ["", format_comparison(report["comparison"])]
    out += ["", "[생성된 차트 파일]", *(f"- {path}" for _, path in report["charts"]), line]
    return "\n".join(out)


def _md(text: str) -> str:
    """리뷰나 AI 글에 섞인 마크다운, HTML 기호가 서식으로 바뀌지 않게 한다."""
    for char in "\\`*_[]<>|#":
        text = text.replace(char, "\\" + char)
    return text


def to_markdown(report: dict) -> str:
    out = [f"# {_md(report['title'])}", "", f"생성일시: {report['created_at']}  ", f"범위: {_md(report['scope'])}"]
    if report["alert"]:
        out += ["", f"> **경고** {_md(report['alert'])}"]
    for name, items in report["sections"]:
        out += ["", f"## {name}", ""]
        out += [_md(item) if _numbered(item) else f"- {_md(item)}" for item in items]
    if len(report["comparison"]) > 1:
        rows = [_table_cells(r) for r in report["comparison"]]
        out += ["", "## 제품별 비교", "", "| " + " | ".join(TABLE_HEAD) + " |", "|" + "---|" * len(TABLE_HEAD)]
        out += ["| " + " | ".join(_md(cell) for cell in row) + " |" for row in rows]
    out += ["", "## 차트", ""]
    for title, path in report["charts"]:
        out += [f"![{title}]({path.name})", ""]
    return "\n".join(out)


TABLE_HEAD = ["제품", "리뷰", "평균 별점", "긍정", "중립", "부정"]


def _table_cells(row: dict) -> list[str]:
    total = row["analyzed"]
    return [row["product"], f"{row['total']}건", number(row["average_rating"]),
            *(percent(n / total if total else None) for n in row["sentiments"].values())]


STYLE = """
:root{color-scheme:light}*{box-sizing:border-box}
body{margin:0;background:#f5f5f3;color:#191919;font:16px/1.65 system-ui,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}
main{max-width:1080px;margin:auto;padding:40px 20px}h1{font-size:28px;line-height:1.3;margin:0 0 4px}
h2{font-size:17px;margin:0 0 10px}.meta{color:#666;margin:0 0 24px}
.alert{background:#fdecec;border:1px solid #e34948;border-radius:8px;padding:12px 16px;margin-bottom:20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px;margin-bottom:16px}
section{background:#fff;border:1px solid #e7e7e7;border-radius:8px;padding:20px;min-width:0;overflow-x:auto}
ul{margin:0;padding:0;list-style:none}li{padding:3px 0;overflow-wrap:anywhere}img{width:100%;height:auto;display:block}
.charts{grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr))}
table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:8px;border-bottom:1px solid #e7e7e7;white-space:nowrap}
th:first-child,td:first-child{text-align:left;white-space:normal}
"""


def to_html(report: dict) -> str:
    """차트까지 한 파일에 담은 HTML. 리뷰와 AI 글은 모두 escape해 코드로 실행되지 않게 한다."""
    cards = "".join(
        f"<section><h2>{escape(name)}</h2><ul>{''.join(f'<li>{escape(i)}</li>' for i in items)}</ul></section>"
        for name, items in report["sections"])
    images = "".join(
        f'<section><img alt="{escape(title)} 차트" src="data:image/png;base64,'
        f'{base64.b64encode(path.read_bytes()).decode()}"></section>' for title, path in report["charts"])
    table = ""
    if len(report["comparison"]) > 1:
        head = "".join(f"<th>{h}</th>" for h in TABLE_HEAD)
        body = "".join("<tr>" + "".join(f"<td>{escape(c)}</td>" for c in _table_cells(r)) + "</tr>"
                       for r in report["comparison"])
        table = f"<section><h2>제품별 비교</h2><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></section>"
    alert = f'<p class="alert"><strong>경고</strong> {escape(report["alert"])}</p>' if report["alert"] else ""
    return (
        '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<title>{escape(report['title'])}</title><style>{STYLE}</style></head><body><main>"
        f"<h1>{escape(report['title'])}</h1><p class=\"meta\">{escape(report['scope'])} · {report['created_at']} 생성</p>"
        f'{alert}<div class="grid charts">{images}</div><div class="grid">{cards}</div>{table}</main></body></html>'
    )


def save_report(report: dict, output_dir: Path, formats: list[str]) -> list[Path]:
    writers = {"txt": to_text, "md": to_markdown, "html": to_html}
    paths = []
    for fmt in formats:
        path = output_dir / ("dashboard.html" if fmt == "html" else f"report.{fmt}")
        path.write_text(writers[fmt](report), encoding="utf-8")
        paths.append(path)
    return paths
