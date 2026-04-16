"""Object 이미지 생성기 -- LLM 분석 -> 이미지 생성 -> 배경 제거.

오브젝트(단일 사물) 이미지를 생성한다.
투명 배경의 PNG를 최종 산출물로 만든다.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from ._base import (
    GenerationResult,
    call_gemini_llm_json,
    call_gemini_image,
    get_image_dimensions,
    load_prompt,
)

log = logging.getLogger(__name__)


def _build_image_prompt(analysis: dict[str, Any]) -> str:
    """분석 결과에서 이미지 생성 프롬프트를 조립한다."""
    images = analysis.get("images", [])
    if not images:
        return ""

    img = images[0]
    objects_desc = ", ".join(
        f"{o.get('count', 1)} {o.get('size', '')} {o.get('color', '')} {o.get('name', '')} ({o.get('style', '')})"
        for o in img.get("objects", [])
    )
    layout = img.get("layout", "")
    container = img.get("container", {}).get("description", "none")
    background = img.get("background", "solid black")
    emphasis = img.get("emphasis", "none")

    container_part = f"{container}. " if container and container != "none" else ""
    emphasis_part = f"{emphasis}. " if emphasis and emphasis != "none" else ""

    return (
        f"A clean realistic 3D render of {objects_desc}, {layout}. "
        f"{container_part}"
        f"Background is {background}. "
        f"{emphasis_part}"
        f"Sharp focus on objects, soft even studio lighting, "
        f"three-quarter view, clean composition, 8k resolution."
    )


def generate(
    *,
    description: str,
    theme_config: dict[str, Any],
    run_dir: Path,
) -> GenerationResult | None:
    """오브젝트 이미지를 생성한다.

    1단계: LLM이 description을 분석하여 오브젝트 사양 추출
    2단계: 사양으로 이미지 프롬프트 조립 -> 이미지 생성
    3단계: rembg로 배경 제거
    """
    max_retries = theme_config.get("footageGeneration", {}).get("maxRetries", 3)

    # 1단계: LLM 분석
    system_prompt = load_prompt("image/object")
    if not system_prompt:
        log.error("image/object 프롬프트 없음")
        return None

    try:
        analysis = call_gemini_llm_json(
            system_prompt=system_prompt,
            user_message=description,
            max_retries=max_retries,
        )
    except Exception:
        log.exception("오브젝트 분석 실패: %s", description[:80])
        return None

    # 2단계: 이미지 생성
    image_prompt = _build_image_prompt(analysis)
    if not image_prompt:
        image_prompt = (
            f"A single {description}, centered on plain black background, "
            f"studio lighting, high detail, realistic 3D render style"
        )

    image_bytes = call_gemini_image(prompt=image_prompt, max_retries=max_retries)
    if not image_bytes:
        log.error("오브젝트 이미지 생성 실패: %s", description[:80])
        return None

    # 3단계: 배경 제거
    try:
        from rembg import remove as rembg_remove
        image_bytes = rembg_remove(image_bytes)
    except ImportError:
        log.warning("rembg 미설치 -- 배경 제거 건너뜀")
    except Exception:
        log.warning("배경 제거 실패 -- 원본 이미지 사용")

    # 저장
    output_dir = run_dir / "footage" / "image"
    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / "object_temp.png"
    output_path.write_bytes(image_bytes)

    width, height = get_image_dimensions(image_bytes)

    return GenerationResult(
        local_path=output_path,
        footage_type="image",
        kind="object",
        format="png",
        size=[width, height],
    )
