"""Footage DB Upsert -- 생성된 에셋 메타데이터를 로컬 JSON DB에 기록한다.

comp 병렬 실행 시 동시 쓰기를 방지하기 위해 파일별 threading.Lock을 사용한다.
"""

from __future__ import annotations

import json
import logging
import re
import threading
from typing import Any

from pipeline.config import FOOTAGE_DB_DIR

log = logging.getLogger(__name__)

# 파일별 락
_locks: dict[str, threading.Lock] = {
    "image_db": threading.Lock(),
    "svg_db": threading.Lock(),
    "video_db": threading.Lock(),
}

# footage_type -> DB 파일명
_DB_FILES = {
    "image": "image_db",
    "svg": "svg_db",
    "video": "video_db",
}

# kind -> ID prefix 매핑
_ID_PREFIX = {
    ("image", "object"): "IMG_OBJ",
    ("image", "illustration"): "IMG_ILL",
    ("image", "infographic"): "IMG_INFO",
    ("image", "background"): "IMG_BG",
    ("svg", None): "SVG",
    ("video", "solo"): "VID_SOLO",
    ("video", "multi"): "VID_MULTI",
}


def _load_db(db_name: str) -> list[dict[str, Any]]:
    """DB JSON 파일을 로드한다."""
    path = FOOTAGE_DB_DIR / f"{db_name}.json"
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))


def _save_db(db_name: str, entries: list[dict[str, Any]]) -> None:
    """DB JSON 파일에 저장한다."""
    path = FOOTAGE_DB_DIR / f"{db_name}.json"
    path.write_text(
        json.dumps(entries, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def next_footage_id(footage_type: str, kind: str | None = None) -> str:
    """다음 사용 가능한 footage_id를 반환한다.

    기존 DB에서 해당 prefix의 최대 번호를 찾아 +1 한다.
    """
    db_name = _DB_FILES.get(footage_type)
    if not db_name:
        return f"UNKNOWN_001"

    prefix = _ID_PREFIX.get((footage_type, kind), "UNKNOWN")
    entries = _load_db(db_name)

    max_num = 0
    pattern = re.compile(rf"^{re.escape(prefix)}_(\d+)$")
    for entry in entries:
        fid = entry.get("footage_id", "")
        m = pattern.match(fid)
        if m:
            max_num = max(max_num, int(m.group(1)))

    return f"{prefix}_{max_num + 1:03d}"


def upsert_entry(*, footage_type: str, entry: dict[str, Any]) -> None:
    """footage DB JSON 파일에 항목을 추가하거나 갱신한다.

    footage_id가 이미 있으면 덮어쓰고, 없으면 추가한다.
    thread-safe: 파일별 Lock을 사용한다.
    """
    db_name = _DB_FILES.get(footage_type)
    if not db_name:
        log.error("알 수 없는 footage_type: %s", footage_type)
        return

    lock = _locks[db_name]
    with lock:
        entries = _load_db(db_name)
        fid = entry.get("footage_id", "")

        # 기존 항목 찾아서 교체
        for i, existing in enumerate(entries):
            if existing.get("footage_id") == fid:
                entries[i] = entry
                _save_db(db_name, entries)
                log.info("DB 갱신  %s -> %s", fid, db_name)
                return

        # 새 항목 추가
        entries.append(entry)
        _save_db(db_name, entries)
        log.info("DB 추가  %s -> %s", fid, db_name)
