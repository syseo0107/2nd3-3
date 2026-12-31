"""화면과 파일에 함께 남기는 로그 설정."""

import logging

from .config import resolve


def setup_logging(config: dict) -> None:
    log_path = resolve(config["logging"]["file"])
    log_path.parent.mkdir(parents=True, exist_ok=True)

    console = logging.StreamHandler()
    console.setFormatter(logging.Formatter("[%(levelname)s] %(message)s"))
    file = logging.FileHandler(log_path, encoding="utf-8")
    file.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s"))

    root = logging.getLogger()
    root.handlers.clear()
    root.setLevel(config["logging"]["level"].upper())
    root.addHandler(console)
    root.addHandler(file)
    # matplotlib과 네트워크 라이브러리의 자잘한 로그는 숨긴다.
    for noisy in ("matplotlib", "PIL", "urllib3"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
