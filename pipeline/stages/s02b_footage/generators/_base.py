"""Footage 생성기 공유 유틸리티 -- Gemini API 호출, 재시도, 결과 구조체.

모든 생성기가 공통으로 사용하는 API 래퍼와 데이터 클래스를 제공한다.
google.genai SDK를 사용하여 이미지/텍스트 생성 API를 호출한다.
"""

from __future__ import annotations

import base64
import json
import logging
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from google import genai
from google.genai import types

from pipeline.config import (
    GEMINI_API_KEY,
    FOOTAGE_IMAGE_MODEL,
    FOOTAGE_LLM_MODEL,
    PROMPTS_DIR,
)

log = logging.getLogger(__name__)

# SDK 클라이언트 (모듈 레벨 싱글턴)
_client: genai.Client | None = None


def _get_client() -> genai.Client:
    """genai 클라이언트 싱글턴을 반환한다."""
    global _client
    if _client is None:
        _client = genai.Client(api_key=GEMINI_API_KEY)
    return _client


# -- 결과 구조체 --

@dataclass
class GenerationResult:
    """생성기 출력 결과."""
    local_path: Path
    footage_type: str          # "image" | "svg"
    kind: str | None           # image 하위 종류 (object 등)
    format: str                # "png" | "svg"
    size: list[float] | None = None  # [width, height]


# -- 재시도 유틸 --

def _retry_wait(attempt: int, error_msg: str) -> float:
    """에러 유형에 따른 대기 시간을 반환한다."""
    if "429" in error_msg or "RESOURCE_EXHAUSTED" in error_msg:
        return 60.0 * (attempt + 1)
    if "503" in error_msg or "UNAVAILABLE" in error_msg:
        return 30.0 * (attempt + 1)
    return 10.0 * (attempt + 1)


# -- LLM 텍스트 호출 --

def call_gemini_llm(
    *,
    system_prompt: str,
    user_message: str,
    model: str | None = None,
    max_retries: int = 3,
    temperature: float = 1.0,
    thinking_budget: int = 8000,
) -> str:
    """Gemini LLM 텍스트 응답을 반환한다."""
    client = _get_client()
    model = model or FOOTAGE_LLM_MODEL

    for attempt in range(max_retries):
        try:
            response = client.models.generate_content(
                model=model,
                contents=user_message,
                config=types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    temperature=temperature,
                    thinking_config=types.ThinkingConfig(thinking_budget=thinking_budget),
                ),
            )
            text = response.text or ""
            return text.strip()
        except Exception as e:
            error_msg = str(e)
            if attempt < max_retries - 1:
                wait = _retry_wait(attempt, error_msg)
                log.warning("LLM 호출 실패 (attempt %d/%d): %s  -> %.0f초 대기",
                            attempt + 1, max_retries, error_msg[:100], wait)
                time.sleep(wait)
            else:
                log.error("LLM 호출 최종 실패: %s", error_msg[:200])
                raise


def call_gemini_llm_json(
    *,
    system_prompt: str,
    user_message: str,
    model: str | None = None,
    max_retries: int = 3,
) -> dict[str, Any]:
    """Gemini LLM JSON 응답을 파싱하여 반환한다."""
    text = call_gemini_llm(
        system_prompt=system_prompt,
        user_message=user_message,
        model=model,
        max_retries=max_retries,
    )
    # JSON 블록 추출
    json_match = re.search(r"```(?:json)?\s*\n(.*?)\n\s*```", text, re.DOTALL)
    if json_match:
        text = json_match.group(1)
    return json.loads(text)


# -- 이미지 생성 --

def call_gemini_image(
    *,
    prompt: str,
    model: str | None = None,
    max_retries: int = 3,
    aspect_ratio: str | None = None,
) -> bytes | None:
    """Gemini 이미지 생성 API를 호출한다. 성공 시 PNG bytes, 실패 시 None."""
    client = _get_client()
    model = model or FOOTAGE_IMAGE_MODEL

    config_kwargs: dict[str, Any] = {
        "response_modalities": ["IMAGE"],
    }
    if aspect_ratio:
        config_kwargs["image_config"] = types.ImageConfig(
            aspect_ratio=aspect_ratio,
        )

    for attempt in range(max_retries):
        try:
            response = client.models.generate_content(
                model=model,
                contents=prompt,
                config=types.GenerateContentConfig(**config_kwargs),
            )
            if response.candidates and response.candidates[0].content.parts:
                for part in response.candidates[0].content.parts:
                    if part.inline_data:
                        image_data = part.inline_data.data
                        if isinstance(image_data, str):
                            return base64.b64decode(image_data)
                        return image_data

            log.warning("이미지 생성 응답에 이미지 데이터 없음 (attempt %d/%d)",
                        attempt + 1, max_retries)
        except Exception as e:
            error_msg = str(e)
            if attempt < max_retries - 1:
                wait = _retry_wait(attempt, error_msg)
                log.warning("이미지 생성 실패 (attempt %d/%d): %s  -> %.0f초 대기",
                            attempt + 1, max_retries, error_msg[:100], wait)
                time.sleep(wait)
            else:
                log.error("이미지 생성 최종 실패: %s", error_msg[:200])
                return None
    return None


# -- 프롬프트 로드 --

_S02B_PROMPTS_DIR = PROMPTS_DIR / "s02b-footage"


def load_prompt(name: str) -> str:
    """s02b-footage 프롬프트 파일을 읽는다.

    name은 서브디렉터리 포함 경로 (예: "image/object", "svg/1-designer").
    """
    path = _S02B_PROMPTS_DIR / f"{name}.md"
    if path.exists():
        return path.read_text(encoding="utf-8")
    log.warning("프롬프트 파일 없음: %s", path)
    return ""


# -- 이미지 크기 측정 --

def get_image_dimensions(image_bytes: bytes) -> tuple[int, int]:
    """PNG/JPEG bytes에서 width, height를 반환한다."""
    from PIL import Image
    import io
    img = Image.open(io.BytesIO(image_bytes))
    return img.size
