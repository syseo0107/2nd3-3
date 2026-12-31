"""설정 파일(config.json)을 읽는다.

config.example.json이 기본값이고, config.json에 적은 값이 그 위를 덮는다.
API 키는 환경변수 AI_API_KEY가 있으면 그 값을 먼저 쓴다.
"""

import json
import os
from pathlib import Path

from .errors import AppError

ROOT = Path(__file__).resolve().parent.parent
POLICIES = ("skip", "upsert")


def _merge(base: dict, override: dict) -> dict:
    merged = dict(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def _read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise AppError(f"설정 파일을 찾을 수 없습니다: {path}") from None
    except json.JSONDecodeError as exc:
        raise AppError(f"설정 파일 형식이 잘못됐습니다: {path} ({exc.lineno}번째 줄)") from None


def load_config(path: str | None = None) -> dict:
    config = _read_json(ROOT / "config.example.json")
    custom = Path(path) if path else ROOT / "config.json"
    if path or custom.exists():
        config = _merge(config, _read_json(custom))

    env_key = os.environ.get("AI_API_KEY", "").strip()
    if env_key:
        config["ai"]["api_key"] = env_key

    policy = config["cleaning"]["duplicate_policy"]
    if policy not in POLICIES:
        raise AppError(f"duplicate_policy는 skip 또는 upsert여야 합니다: {policy}")
    if config["ai"]["batch_size"] < 1:
        raise AppError("batch_size는 1 이상이어야 합니다.")
    return config


def resolve(path: str) -> Path:
    """설정에 적힌 상대 경로를 프로젝트 폴더 기준으로 바꾼다."""
    target = Path(path).expanduser()
    return target if target.is_absolute() else ROOT / target
