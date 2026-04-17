"""Stage 01: Vision + Ingest -- 이미지 로드 + 영역 분석 + 빈 공간 계산.

처리 흐름:
  1. 이미지 파일 로드, 크기 추출, base64 인코딩
  2. StageTransform으로 스테이지 배치 계산
  3. Gemini multimodal로 문항/필기 영역 분석 (스테이지 좌표 0~1920, 0~1080)
  4. 코드로 빈 공간 자동 계산 (스테이지 좌표)

출력: 01-vision.json — 모든 좌표가 스테이지 좌표 (좌표 변환 불필요)
"""

from __future__ import annotations

import base64
import json
import logging
import shutil
from pathlib import Path
from typing import Any

from PIL import Image

from pipeline.config import PROMPTS_DIR
from pipeline.llm.client import call_llm_multimodal
from pipeline.stages.s03_builder.coord_transform import StageTransform

log = logging.getLogger(__name__)

_MIME_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}

_MIN_SPACE_W = 150
_MIN_SPACE_H = 80


def _compute_empty_spaces(
    transform: StageTransform,
    question_bbox: list[int],
    hw_areas: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """문항 + 필기 영역을 제외한 빈 공간을 스테이지 좌표로 계산한다."""
    spaces: list[dict[str, Any]] = []
    space_idx = 1

    # 이미지 영역 정보
    img_x = transform.image_stage_x
    img_y = transform.image_stage_y
    img_right = img_x + transform.image_stage_w
    img_bottom = img_y + transform.image_stage_h

    # 0. 문항 오른쪽 ~ 이미지 끝 (상단 넓은 빈 영역)
    qx, qy, qw, qh = question_bbox
    if qw > 0 and qh > 0:
        q_right = qx + qw + 20
        if q_right < img_right - _MIN_SPACE_W:
            space_w = round(img_right - q_right)
            space_h = round(img_bottom - img_y)
            spaces.append({
                "id": f"es{space_idx}",
                "bbox": [round(q_right), round(img_y), space_w, space_h],
                "location": "right_of_question",
                "near_handwriting": [hw["id"] for hw in hw_areas],
                "usable_width": space_w,
                "usable_height": space_h,
            })
            space_idx += 1

    # 1. 각 필기 영역의 오른쪽 빈 공간
    for hw in hw_areas:
        hx, hy, hw_w, hw_h = hw["bbox"]
        right_x = hx + hw_w + 20
        space_w = round(img_right - right_x)
        if space_w >= _MIN_SPACE_W:
            spaces.append({
                "id": f"es{space_idx}",
                "bbox": [round(right_x), round(hy), space_w, round(max(hw_h, _MIN_SPACE_H))],
                "location": "right_of_handwriting",
                "near_handwriting": [hw["id"]],
                "usable_width": space_w,
                "usable_height": round(max(hw_h, _MIN_SPACE_H)),
            })
            space_idx += 1

    # 2. 마지막 필기 아래쪽 빈 공간
    if hw_areas:
        last = hw_areas[-1]
        lx, ly, lw, lh = last["bbox"]
        below_y = ly + lh + 20
        if below_y < 1080 - _MIN_SPACE_H:
            space_h = 1080 - below_y - 20
            spaces.append({
                "id": f"es{space_idx}",
                "bbox": [round(img_x), round(below_y), round(1920 - img_x - 20), round(space_h)],
                "location": "below_handwriting",
                "near_handwriting": [last["id"]],
                "usable_width": round(1920 - img_x - 20),
                "usable_height": round(space_h),
            })
            space_idx += 1

    # 3. 이미지 오른쪽 전체 여백
    right_start = round(img_right + 20)
    if right_start < 1920 - _MIN_SPACE_W:
        spaces.append({
            "id": f"es{space_idx}",
            "bbox": [right_start, round(img_y), round(1920 - right_start - 20), round(transform.image_stage_h)],
            "location": "right_margin",
            "near_handwriting": [hw["id"] for hw in hw_areas],
            "usable_width": round(1920 - right_start - 20),
            "usable_height": round(transform.image_stage_h),
        })
        space_idx += 1

    return spaces


def run(*, image_path: str, run_dir: Path) -> dict[str, Any]:
    """이미지를 로드하고 영역을 분석한다."""
    src = Path(image_path)
    if not src.exists():
        raise FileNotFoundError(f"이미지 파일을 찾을 수 없습니다: {src}")

    ext = src.suffix.lower()
    mime_type = _MIME_TYPES.get(ext)
    if not mime_type:
        raise ValueError(f"지원하지 않는 이미지 형식: {ext}")

    with Image.open(src) as img:
        img_w, img_h = img.size

    raw_bytes = src.read_bytes()
    img_b64 = base64.b64encode(raw_bytes).decode("ascii")

    run_dir.mkdir(parents=True, exist_ok=True)
    dst = run_dir / f"original{ext}"
    shutil.copy2(src, dst)

    log.info("Image loaded: %dx%d %s", img_w, img_h, mime_type)

    # 스테이지 배치 계산
    transform = StageTransform(img_w, img_h)

    # Gemini vision 호출 — 이미지 내 백분율 좌표 (0~100%)
    system_prompt = (PROMPTS_DIR / "01-vision.md").read_text(encoding="utf-8")
    user_message = json.dumps({
        "task": "이미지를 분석하여 question_area와 handwriting_areas를 추출하라. 좌표는 이미지 내 백분율(0~100)로.",
    }, ensure_ascii=False)

    vision_result = call_llm_multimodal(
        system_prompt=system_prompt,
        user_message=user_message,
        image_base64=img_b64,
        mime_type=mime_type,
    )

    # 백분율 bbox를 스테이지 좌표로 변환
    def pct_to_stage(bbox_pct: list[float]) -> list[int]:
        """이미지 내 백분율 좌표 -> 스테이지 좌표."""
        px, py, pw, ph = bbox_pct
        sx = transform.image_stage_x + (px / 100) * transform.image_stage_w
        sy = transform.image_stage_y + (py / 100) * transform.image_stage_h
        sw = (pw / 100) * transform.image_stage_w
        sh = (ph / 100) * transform.image_stage_h
        return [round(sx), round(sy), round(sw), round(sh)]

    question_area = vision_result.get("question_area", {"bbox": [0, 0, 0, 0], "ocr_text": "", "problem_number": ""})
    question_area["bbox"] = pct_to_stage(question_area.get("bbox", [0, 0, 0, 0]))

    # 문항 그림 추출 (bbox를 스테이지 좌표로 변환)
    question_diagrams = vision_result.get("question_diagrams", [])
    for qd in question_diagrams:
        qd["bbox"] = pct_to_stage(qd.get("bbox", [0, 0, 0, 0]))

    hw_areas = vision_result.get("handwriting_areas", [])
    for hw in hw_areas:
        hw["bbox"] = pct_to_stage(hw.get("bbox", [0, 0, 0, 0]))

    # 빈 공간 자동 계산 (스테이지 좌표)
    empty_spaces = _compute_empty_spaces(transform, question_area["bbox"], hw_areas)

    # 하위 호환: regions[]
    regions = []
    for hw in hw_areas:
        regions.append({
            "region_id": hw["id"],
            "bbox": hw["bbox"],
            "ocr_text": hw.get("ocr_text", ""),
            "region_type": hw.get("type", "formula"),
            "confidence": hw.get("confidence", 0.9),
            "line_index": len(regions),
        })

    result = {
        "image_path": str(dst),
        "original_width": img_w,
        "original_height": img_h,
        "mime_type": mime_type,
        "image_base64": img_b64,
        "image_size": [img_w, img_h],
        "question_area": question_area,
        "question_diagrams": question_diagrams,
        "handwriting_areas": hw_areas,
        "empty_spaces": empty_spaces,
        "regions": regions,
        # 스테이지 배치 정보 (S3 builder에서 사용)
        "stage_transform": {
            "scale": transform.scale,
            "offset_x": transform.offset_x,
            "offset_y": transform.offset_y,
            "image_stage_x": transform.image_stage_x,
            "image_stage_y": transform.image_stage_y,
            "image_stage_w": transform.image_stage_w,
            "image_stage_h": transform.image_stage_h,
        },
    }

    save_data = {k: v for k, v in result.items() if k != "image_base64"}
    out_path = run_dir / "01-vision.json"
    out_path.write_text(json.dumps(save_data, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 01 complete -- %dx%d, %d handwriting, %d empty_spaces -> %s",
             img_w, img_h, len(hw_areas), len(empty_spaces), out_path)
    return result
