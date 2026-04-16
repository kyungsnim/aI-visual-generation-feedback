"""Stage 02: Feedback -- LLM이 학생 풀이를 분석하여 첨삭 내용을 생성한다.

LLM은 피드백 내용만 생성하고 레이어/좌표/TTS 매핑은 하지 않는다.

출력: 02-feedback.json
  - problem_understanding: 문제 이해
  - solution_analysis: 풀이 분석
  - feedback_areas[]: 필기 영역별 피드백 (steps[] 포함)
  - solution_steps[]: 해설 풀이 (줄별 분리)
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pipeline.config import PROMPTS_DIR
from pipeline.llm.client import call_llm_multimodal

log = logging.getLogger(__name__)


def run(*, vision: dict[str, Any], run_dir: Path) -> dict[str, Any]:
    """이미지 + vision 결과로 첨삭 피드백을 생성한다."""

    system_prompt = (PROMPTS_DIR / "02-feedback.md").read_text(encoding="utf-8")

    vision_data = {
        "question_area": vision.get("question_area", {}),
        "handwriting_areas": vision.get("handwriting_areas", []),
        "image_size": vision.get("image_size", []),
    }

    user_message = json.dumps({
        "task": "학생 풀이를 분석하고 feedback_areas와 solution_steps를 생성하라.",
        "vision_data": vision_data,
    }, ensure_ascii=False)

    result = call_llm_multimodal(
        system_prompt=system_prompt,
        user_message=user_message,
        image_base64=vision["image_base64"],
        mime_type=vision["mime_type"],
    )

    # 기본 필드 보정
    if "feedback_areas" not in result:
        result["feedback_areas"] = []
    if "solution_steps" not in result:
        result["solution_steps"] = []
    if "problem_understanding" not in result:
        result["problem_understanding"] = {}
    if "solution_analysis" not in result:
        result["solution_analysis"] = {}

    fa_count = len(result["feedback_areas"])
    step_count = sum(len(fa.get("steps", [])) for fa in result["feedback_areas"])
    sol_count = len(result["solution_steps"])

    out_path = run_dir / "02-feedback.json"
    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 02 complete -- %d feedback_areas (%d steps), %d solution_steps -> %s",
             fa_count, step_count, sol_count, out_path)
    return result
