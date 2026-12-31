import json
from pathlib import Path

import pytest
import requests

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / "samples" / "reviews_sample.csv"


class FakeResponse:
    def __init__(self, content=None, status=200):
        self.status_code, self.content, self.text = status, content, str(content)

    def json(self):
        return {"choices": [{"message": {"content": self.content}}]}


NEGATIVE_WORDS = ("끊", "불량", "안 ", "실망", "disappointed", "부실", "걸렸", "아쉽", "장식품", "한쪽")


def fake_ai(url, json=None, headers=None, timeout=None):
    """실제 AI 대신 정해진 규칙으로 답한다. 테스트에서만 쓴다."""
    import json as j

    system, reviews = json["messages"][0]["content"], j.loads(json["messages"][1]["content"])
    if "감정 분석기" in system:
        results = [{"id": r["id"], "confidence": 0.9, "language": "ko",
                    "sentiment": "negative" if any(w in r["text"] for w in NEGATIVE_WORDS) else "positive"}
                   for r in reviews]
        return FakeResponse("```json\n" + j.dumps({"results": results}) + "\n```")
    ids = [r["id"] for r in reviews]
    return FakeResponse(j.dumps({
        "positive_keywords": [{"keyword": "음질", "review_ids": ids[:3] + [99999]}],
        "negative_keywords": [{"keyword": "연결 끊김 <script>", "review_ids": ids[3:5]},
                              {"keyword": "근거 없음", "review_ids": [99999]}],
        "praise_types": [], "complaint_types": [{"type": "품질", "detail": "끊김", "review_ids": ids[3:5]}],
        "summary": "전반적으로 만족합니다.", "suggestions": ["24시간 상담 운영"],
    }))


@pytest.fixture
def app(tmp_path, monkeypatch):
    """임시 폴더만 쓰는 설정으로 CLI를 실행하는 함수."""
    from review_app.cli import main

    monkeypatch.delenv("AI_API_KEY", raising=False)
    monkeypatch.setattr(requests, "post", fake_ai)
    monkeypatch.setattr("time.sleep", lambda _: None)
    config = tmp_path / "config.json"
    config.write_text(json.dumps({
        "ai": {"api_key": "test-key", "base_url": "http://ai.invalid/v1"},
        "storage": {"database": str(tmp_path / "reviews.db")},
        "visualization": {"output_dir": str(tmp_path / "output"), "dpi": 60},
        "logging": {"file": str(tmp_path / "app.log")},
    }), encoding="utf-8")

    def call(*args):
        return main(["--config", str(config), *args])

    call.path, call.config = tmp_path, config
    return call
