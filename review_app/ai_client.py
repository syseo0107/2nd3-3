"""AI API 호출. OpenAI 호환 chat/completions 주소를 requests로 직접 부른다."""

import json
import logging
import time

import requests

from .errors import AppError

log = logging.getLogger(__name__)

RETRY_STATUS = {408, 409, 429, 500, 502, 503, 504}
FATAL_STATUS = {
    400: "요청이 거절됐습니다. config.json의 model 이름을 확인해 주세요.",
    401: "API 키가 올바르지 않습니다.",
    402: "API 사용 한도가 부족합니다.",
    403: "이 API 키로는 사용할 수 없습니다.",
    404: "API 주소나 모델을 찾을 수 없습니다. config.json의 base_url과 model을 확인해 주세요.",
}


class AIError(Exception):
    """이번 요청만 실패. 로그를 남기고 다음으로 넘어간다."""


class AIClient:
    def __init__(self, config: dict):
        ai = config["ai"]
        if not ai["api_key"]:
            raise AppError("AI API 키가 없습니다. 환경변수 AI_API_KEY 또는 config.json의 ai.api_key에 넣어 주세요.")
        self.model = ai["model"]
        self.url = ai["base_url"].rstrip("/") + "/chat/completions"
        self.timeout = ai["timeout_seconds"]
        self.max_retries = ai["max_retries"]
        self.headers = {"Authorization": f"Bearer {ai['api_key']}"}

    def ask_json(self, system: str, user: str) -> dict:
        """AI에게 물어 JSON 객체로 받는다."""
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        }
        error = ""
        for attempt in range(self.max_retries + 1):
            if attempt:
                time.sleep(2 ** attempt)
                log.warning("AI 요청 재시도 %d/%d (%s)", attempt, self.max_retries, error)
            try:
                response = requests.post(self.url, json=body, headers=self.headers, timeout=self.timeout)
            except requests.RequestException as exc:
                error = f"연결 실패: {type(exc).__name__}"
                continue
            if response.status_code in RETRY_STATUS:
                error = f"HTTP {response.status_code}"
                continue
            if response.status_code != 200:
                # 키나 모델 문제는 다음 요청도 똑같이 실패하므로 전체를 멈춘다.
                reason = FATAL_STATUS.get(response.status_code, "AI API가 요청을 거절했습니다.")
                log.error("AI API 응답 %d: %s", response.status_code, response.text[:300])
                raise AppError(f"{reason} (HTTP {response.status_code})")
            try:
                return parse_json_object(response.json()["choices"][0]["message"]["content"])
            except (ValueError, KeyError, IndexError, TypeError):
                error = "응답이 JSON 형식이 아님"
        raise AIError(error)


def parse_json_object(content: str) -> dict:
    """답변에서 JSON 객체를 꺼낸다. ```json 울타리나 앞뒤 설명이 붙어도 읽는다."""
    start, end = content.find("{"), content.rfind("}")
    if start < 0 or end < start:
        raise ValueError("JSON 객체가 없습니다.")
    return json.loads(content[start:end + 1])
