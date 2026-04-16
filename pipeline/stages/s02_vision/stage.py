"""Stage 02: Vision -- 이미지에서 문항/필기/빈공간 영역을 분리 추출한다.

Gemini multimodal API를 사용하여 학생 풀이 이미지를 분석한다.

출력: 02-vision.json
  - question_area: 문항 영역 (bbox, ocr_text, problem_number)
  - handwriting_areas[]: 필기 영역 (hw1, hw2, ... 순서대로)
  - empty_spaces[]: 빈 공간 (es1, es2, ...)
  - image_size: [width, height]

하위 호환: 기존 코드가 사용하는 regions[] 필드도 handwriting_areas에서 변환하여 포함.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pipeline.config import PROMPTS_DIR
from pipeline.llm.client import call_llm_multimodal

log = logging.getLogger(__name__)


def run(*, ingest: dict[str, Any], run_dir: Path) -> dict[str, Any]:
    """이미지를 Gemini vision으로 분석하여 문항/필기/빈공간을 추출한다."""

    system_prompt = (PROMPTS_DIR / "01-vision.md").read_text(encoding="utf-8")

    user_message = json.dumps({
        "task": "이미지를 분석하여 question_area, handwriting_areas, empty_spaces, image_size를 추출하라.",
        "image_width": ingest["original_width"],
        "image_height": ingest["original_height"],
    }, ensure_ascii=False)

    result = call_llm_multimodal(
        system_prompt=system_prompt,
        user_message=user_message,
        image_base64=ingest["image_base64"],
        mime_type=ingest["mime_type"],
    )

    # 기본 필드 보정
    if "image_size" not in result:
        result["image_size"] = [ingest["original_width"], ingest["original_height"]]
    if "question_area" not in result:
        result["question_area"] = {"bbox": [0, 0, 0, 0], "ocr_text": "", "problem_number": ""}
    if "handwriting_areas" not in result:
        result["handwriting_areas"] = []
    if "empty_spaces" not in result:
        result["empty_spaces"] = []

    # 하위 호환: regions[] 필드 생성 (S3 feedback, S5 layer_builder에서 사용)
    regions = []
    for hw in result["handwriting_areas"]:
        regions.append({
            "region_id": hw["id"],
            "bbox": hw["bbox"],
            "ocr_text": hw.get("ocr_text", ""),
            "region_type": hw.get("type", "formula"),
            "confidence": hw.get("confidence", 0.9),
            "line_index": len(regions),
        })
    result["regions"] = regions

    hw_count = len(result["handwriting_areas"])
    es_count = len(result["empty_spaces"])

    out_path = run_dir / "02-vision.json"
    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 02 complete -- question_area + %d handwriting + %d empty_spaces -> %s",
             hw_count, es_count, out_path)
    return result
