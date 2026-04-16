"""Stage 04: TTS -- 각 marker의 voiceScript를 Typecast로 합성하고 타이밍을 추출한다.

처리 흐름:
  1. feedback의 모든 comp에서 marker를 수집
  2. 각 marker의 voiceScript를 TTS로 합성 (병렬)
  3. duration + phoneme 타이밍을 반환

출력: 04-tts.json
  - tts_results: marker_id -> {speak_id, duration, phoneme_seq, phoneme_time}
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from .tts_client import synthesize_batch

log = logging.getLogger(__name__)


def _collect_markers(feedback: dict[str, Any]) -> list[dict[str, Any]]:
    """feedback에서 모든 marker를 수집한다."""
    items: list[dict[str, Any]] = []
    for comp in feedback.get("comps", []):
        for marker in comp.get("markers", []):
            items.append({
                "id": marker["id"],
                "text": marker.get("voiceScript", ""),
            })
    return items


def run(*, feedback: dict[str, Any], run_dir: Path) -> dict[str, Any]:
    """모든 marker의 voiceScript를 TTS로 합성한다."""
    items = _collect_markers(feedback)

    if not items:
        log.warning("TTS: 합성할 marker가 없습니다.")
        result = {"tts_results": {}}
    else:
        batch_results = synthesize_batch(items)

        # 실패한 marker에 fallback 적용
        tts_results: dict[str, dict[str, Any]] = {}
        for item in items:
            mid = item["id"]
            if mid in batch_results:
                tts_results[mid] = batch_results[mid]
            else:
                log.warning("TTS failed for %s -- using fallback 3s", mid)
                tts_results[mid] = {
                    "speak_id": "",
                    "duration": 3.0,
                    "phoneme_seq": [],
                    "phoneme_time": [],
                }

        result = {"tts_results": tts_results}

    out_path = run_dir / "04-tts.json"
    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 04 complete -- %d markers synthesized -> %s",
             len(result["tts_results"]), out_path)
    return result
