"""번들 빌더 -- 모든 데이터를 aeProjectBundle/v1alpha1 형식으로 조립한다.

최종 출력인 feedback-bundle.json을 생성한다.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from pipeline.config import VIEWPORT_WIDTH, VIEWPORT_HEIGHT, PLAYBACK_FPS, DATA_DIR

log = logging.getLogger(__name__)


def build_bundle(
    *,
    ingest: dict[str, Any],
    feedback: dict[str, Any],
    tts_results: dict[str, dict[str, Any]],
    compositions: list[dict[str, Any]],
    footage_items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """aeProjectBundle/v1alpha1 형식의 최종 번들을 조립한다.

    Args:
        ingest: S1 출력 (이미지 경로, 크기)
        feedback: S3 출력 (overall_assessment, comps)
        tts_results: S4 출력 (marker_id -> TTS 결과)
        compositions: S5에서 빌드한 comp별 데이터 (layers, markers, duration)
        footage_items: S2.5에서 생성된 시각 자료 FootageItem 목록

    Returns:
        aeProjectBundle 형식 dict
    """
    # 학생 이미지 footage item
    image_link = ingest.get("image_path", "")
    # 로컬 경로를 /assets/ URL로 변환
    data_prefix = str(DATA_DIR)
    if image_link.startswith(data_prefix):
        image_link = f"/assets{image_link[len(data_prefix):]}"

    items = [
        {
            "id": "itm.student-image",
            "type": "FootageItem",
            "name": "student-solution",
            "link": image_link,
            "size": [ingest.get("original_width", 0), ingest.get("original_height", 0)],
        },
    ]

    # 시각 자료 footage items (SVG/이미지)
    if footage_items:
        items.extend(footage_items)

    bundle = {
        "schemaVersion": "aeProjectBundle/v1alpha1",
        "project": {
            "id": "prj.feedback",
            "name": feedback.get("overall_assessment", "학생 풀이 첨삭"),
            "activeItemId": compositions[0]["id"] if compositions else "",
            "metadata": {
                "viewer": {
                    "entryCompId": compositions[0]["id"] if compositions else "",
                    "playbackFps": PLAYBACK_FPS,
                    "layerOrdering": "ae_index_1_is_frontmost",
                    "navigationMode": "comp_step",
                },
                "feedback": {
                    "overall_assessment": feedback.get("overall_assessment", ""),
                    "total_comps": len(compositions),
                },
            },
            "items": items,
            "compositions": compositions,
        },
    }

    return bundle


def build_composition(
    *,
    comp_id: str,
    title: str,
    role: str = "feedback",
    duration: float,
    layers: list[dict[str, Any]],
    markers: list[dict[str, Any]],
    tts_results: dict[str, dict[str, Any]],
    bg_color: str = "#FFFFFF",
) -> dict[str, Any]:
    """단일 comp를 aeProjectBundle composition 형식으로 빌드한다."""

    # marker를 aeProjectBundle marker 형식으로 변환
    bundle_markers = []
    for m in markers:
        mid = m.get("id", "")
        tts = tts_results.get(mid, {})

        bundle_markers.append({
            "id": f"mrk.{mid}",
            "time": m.get("start", 0.0),
            "duration": m.get("duration", 3.0),
            "comment": m.get("visualScript", ""),
            "parameters": {
                "voiceScript": m.get("voiceScript", ""),
                "visualScript": m.get("visualScript", ""),
                "speak_id": tts.get("speak_id", ""),
                "annotation_type": m.get("annotation_type", ""),
                "feedback_type": m.get("type", ""),
            },
        })

    return {
        "id": comp_id,
        "name": title,
        "role": role,
        "width": VIEWPORT_WIDTH,
        "height": VIEWPORT_HEIGHT,
        "frameRate": PLAYBACK_FPS,
        "duration": duration,
        "bgColor": bg_color,
        "markers": bundle_markers,
        "layers": layers,
    }
