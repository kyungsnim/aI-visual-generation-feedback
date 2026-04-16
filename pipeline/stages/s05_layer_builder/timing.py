"""타이밍 계산 -- TTS duration 기반으로 marker별 inPoint/outPoint를 배정한다.

comp 단위로 시간을 관리한다. 각 comp 내에서 marker들이 순서대로 재생된다.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pipeline.config import THEME_DIR

log = logging.getLogger(__name__)


def _load_timing_config() -> dict[str, Any]:
    """테마에서 타이밍 설정을 로드한다."""
    config_path = THEME_DIR / "feedback" / "config.json"
    if config_path.exists():
        config = json.loads(config_path.read_text(encoding="utf-8"))
        return config.get("timing", {})
    return {}


def compute_comp_timing(
    markers: list[dict[str, Any]],
    tts_results: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """comp 내 marker들의 시작/종료 시간을 계산한다.

    Args:
        markers: feedback comp의 marker 목록
        tts_results: marker_id -> {duration, speak_id, ...}

    Returns:
        [{"id": "m1", "start": 0.0, "end": 3.5, "duration": 3.5}, ...]
    """
    cfg = _load_timing_config()
    mark_appear = cfg.get("markAppearDuration", 0.5)
    gap = cfg.get("gapBetweenItems", 0.5)

    timeline: list[dict[str, Any]] = []
    current_time = 0.0

    for marker in markers:
        mid = marker.get("id", "")
        tts = tts_results.get(mid, {})
        tts_duration = tts.get("duration", 3.0)

        # annotation 등장 + TTS 재생 시간
        total_duration = mark_appear + tts_duration

        timeline.append({
            "id": mid,
            "start": round(current_time, 3),
            "end": round(current_time + total_duration, 3),
            "duration": round(total_duration, 3),
            "tts_duration": round(tts_duration, 3),
            "mark_appear_at": round(current_time, 3),
            "tts_start_at": round(current_time + mark_appear, 3),
        })

        current_time += total_duration + gap

    return timeline


def compute_comp_duration(timeline: list[dict[str, Any]]) -> float:
    """comp의 전체 재생 시간을 계산한다."""
    if not timeline:
        return 0.0
    return round(timeline[-1]["end"], 3)
