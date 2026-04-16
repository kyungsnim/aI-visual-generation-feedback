"""Stage 03: Feedback Engine -- LLM이 학생 풀이를 분석하여 첨삭 결과를 생성한다.

Gemini multimodal API를 사용하여:
- 원본 이미지 + OCR region 목록 + 빈공간 후보를 입력으로 전달
- comp/marker 구조로 구성된 피드백을 반환

출력: 03-feedback.json
  - overall_assessment: 전체 요약
  - comps[]: comp_id, role, title, markers[]
    - markers[]: id, type, annotation_type, voiceScript, visualScript, targets, ...
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pipeline.config import PROMPTS_DIR
from pipeline.llm.client import call_llm_multimodal

log = logging.getLogger(__name__)


def run(
    *,
    ingest: dict[str, Any],
    vision: dict[str, Any],
    run_dir: Path,
) -> dict[str, Any]:
    """이미지 + vision 결과를 LLM에 전달하여 첨삭 피드백을 생성한다."""

    system_prompt = (PROMPTS_DIR / "02-feedback.md").read_text(encoding="utf-8")

    # vision 결과를 구조화하여 전달
    vision_data = {
        "question_area": vision.get("question_area", {}),
        "handwriting_areas": vision.get("handwriting_areas", []),
        "empty_spaces": vision.get("empty_spaces", []),
        "image_size": vision.get("image_size", []),
        # 하위 호환
        "regions": vision.get("regions", []),
    }

    user_message = json.dumps({
        "task": "학생 풀이를 분석하고 comp/marker 구조의 첨삭 피드백을 생성하라.",
        "vision_data": vision_data,
    }, ensure_ascii=False)

    result = call_llm_multimodal(
        system_prompt=system_prompt,
        user_message=user_message,
        image_base64=ingest["image_base64"],
        mime_type=ingest["mime_type"],
    )

    # 기본 필드 보정
    if "overall_assessment" not in result:
        result["overall_assessment"] = ""
    if "comps" not in result:
        result["comps"] = []

    # marker ID 유일성 검증
    seen_ids: set[str] = set()
    for comp in result["comps"]:
        for marker in comp.get("markers", []):
            mid = marker.get("id", "")
            if mid in seen_ids:
                log.warning("중복 marker ID 발견: %s", mid)
            seen_ids.add(mid)

    out_path = run_dir / "03-feedback.json"
    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    total_markers = sum(len(c.get("markers", [])) for c in result["comps"])
    log.info("Stage 03 complete -- %d comps, %d markers -> %s",
             len(result["comps"]), total_markers, out_path)
    return result
