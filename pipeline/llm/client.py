"""Gemini LLM 클라이언트 — Google Generative AI REST API를 호출하여 JSON 응답을 반환한다.

핵심 함수:
  - call_llm(): system prompt + user message를 Gemini에 전송하고, 파싱된 JSON dict를 반환.
  - call_llm_multimodal(): 이미지와 텍스트를 함께 전송하는 multimodal 호출.
"""

from __future__ import annotations

import base64
import json
import logging
from typing import Any

import httpx

from pipeline.config import (
    GEMINI_API_KEY,
    GEMINI_MAX_OUTPUT_TOKENS,
    GEMINI_MODEL,
    GEMINI_TEMPERATURE,
    GEMINI_THINKING_LEVEL,
    GEMINI_TIMEOUT_SECONDS,
    OUTPUT_DIR,
)

log = logging.getLogger(__name__)


def _dump_debug(body: dict, raw_text: str) -> None:
    """LLM 응답 파싱 실패 시 원본 텍스트를 디버그 파일에 저장."""
    debug_dir = OUTPUT_DIR / "_debug"
    debug_dir.mkdir(parents=True, exist_ok=True)
    candidates = body.get("candidates", [{}])
    finish = candidates[0].get("finishReason", "UNKNOWN") if candidates else "NO_CANDIDATES"
    usage = body.get("usageMetadata", {})
    header = (
        f"finishReason: {finish}\n"
        f"usageMetadata: {json.dumps(usage, indent=2)}\n"
        f"raw_text length: {len(raw_text)}\n"
        f"{'=' * 60}\n"
    )
    debug_path = debug_dir / "last_failed_llm_response.txt"
    debug_path.write_text(header + raw_text, encoding="utf-8")
    log.error("JSON parse failed -- finishReason=%s, raw=%d chars, dumped to %s",
              finish, len(raw_text), debug_path)

_GEMINI_URL = (
    "https://generativelanguage.googleapis.com/v1beta/models"
    "/{model}:generateContent"
)

# thinking budget mapping
_THINKING_BUDGETS = {"low": 1024, "medium": 8192, "high": 24576}


def _build_generation_config(
    *,
    json_mode: bool,
    temperature: float,
) -> dict[str, Any]:
    """공통 generation config 빌드."""
    config: dict[str, Any] = {
        "temperature": temperature,
        "maxOutputTokens": GEMINI_MAX_OUTPUT_TOKENS,
    }
    if json_mode:
        config["responseMimeType"] = "application/json"

    thinking_budget = _THINKING_BUDGETS.get(GEMINI_THINKING_LEVEL)
    if thinking_budget:
        config["thinkingConfig"] = {"thinkingBudget": thinking_budget}

    return config


def _send_request(payload: dict[str, Any], model: str) -> dict[str, Any]:
    """Gemini API에 요청을 보내고 응답 body를 반환. 재시도 포함."""
    import time as _time

    url = _GEMINI_URL.format(model=model)
    max_retries = 3

    for attempt in range(1, max_retries + 1):
        try:
            resp = httpx.post(
                url,
                params={"key": GEMINI_API_KEY},
                json=payload,
                timeout=GEMINI_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            return resp.json()
        except httpx.ReadTimeout:
            if attempt < max_retries:
                log.warning("LLM read timeout (attempt %d/%d), retrying...", attempt, max_retries)
                _time.sleep(2 * attempt)
            else:
                raise
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (429, 500, 502, 503, 504) and attempt < max_retries:
                wait = 2 * attempt
                log.warning("LLM HTTP %d (attempt %d/%d), retrying in %ds...",
                            exc.response.status_code, attempt, max_retries, wait)
                _time.sleep(wait)
            else:
                raise
    raise RuntimeError("Unreachable")


def _extract_text(body: dict[str, Any]) -> str:
    """응답 body에서 텍스트 추출."""
    candidates = body.get("candidates", [])
    if not candidates:
        raise RuntimeError(f"Gemini returned no candidates: {body}")

    finish_reason = candidates[0].get("finishReason", "")
    if finish_reason == "MAX_TOKENS":
        log.warning("LLM response truncated (MAX_TOKENS). "
                     "Increase GEMINI_MAX_OUTPUT_TOKENS (current=%d).",
                     GEMINI_MAX_OUTPUT_TOKENS)
        raise RuntimeError(
            f"LLM 응답이 토큰 한도({GEMINI_MAX_OUTPUT_TOKENS})에 걸려 잘렸습니다."
        )

    parts = candidates[0].get("content", {}).get("parts", [])
    text_parts = [p["text"] for p in parts if "text" in p and "thought" not in p]
    if not text_parts:
        text_parts = [p["text"] for p in parts if "text" in p]

    return "\n".join(text_parts).strip()


def _parse_json(raw_text: str, body: dict[str, Any]) -> dict[str, Any]:
    """JSON 파싱 + 복구."""
    import re

    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError:
        fixed = raw_text
        fixed = re.sub(
            r'"value"\s*:\s*(?!\[)([-\d.]+(?:\s*,\s*[-\d.]+)+)',
            lambda m: '"value": [' + m.group(1) + ']',
            fixed,
        )
        fixed = re.sub(r',\s*([}\]])', r'\1', fixed)
        fixed = re.sub(
            r'\\(?:["\\/bfnrtu]|u[0-9a-fA-F]{4})|\\',
            lambda m: m.group(0) if len(m.group(0)) >= 2 else '\\\\',
            fixed,
        )
        try:
            parsed = json.loads(fixed)
        except json.JSONDecodeError:
            _dump_debug(body, raw_text)
            from pipeline.llm.response_parser import extract_json
            parsed = extract_json(raw_text)

    if isinstance(parsed, list) and len(parsed) == 1 and isinstance(parsed[0], dict):
        parsed = parsed[0]

    return parsed


def call_llm(
    *,
    system_prompt: str,
    user_message: str,
    json_mode: bool = True,
    model: str | None = None,
    temperature: float | None = None,
) -> dict[str, Any]:
    """텍스트 전용 Gemini 호출."""
    model = model or GEMINI_MODEL
    temperature = temperature if temperature is not None else GEMINI_TEMPERATURE

    payload: dict[str, Any] = {
        "contents": [
            {"role": "user", "parts": [{"text": user_message}]},
        ],
        "generationConfig": _build_generation_config(
            json_mode=json_mode, temperature=temperature,
        ),
    }
    if system_prompt:
        payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}

    log.info("LLM request  model=%s  system=%d chars  user=%d chars",
             model, len(system_prompt), len(user_message))

    body = _send_request(payload, model)
    raw_text = _extract_text(body)
    log.info("LLM response %d chars", len(raw_text))

    if json_mode:
        return _parse_json(raw_text, body)
    return {"text": raw_text}


def call_llm_multimodal(
    *,
    system_prompt: str,
    user_message: str,
    image_base64: str,
    mime_type: str = "image/jpeg",
    json_mode: bool = True,
    model: str | None = None,
    temperature: float | None = None,
) -> dict[str, Any]:
    """이미지 + 텍스트 multimodal Gemini 호출."""
    model = model or GEMINI_MODEL
    temperature = temperature if temperature is not None else GEMINI_TEMPERATURE

    payload: dict[str, Any] = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "inlineData": {
                            "mimeType": mime_type,
                            "data": image_base64,
                        }
                    },
                    {"text": user_message},
                ],
            },
        ],
        "generationConfig": _build_generation_config(
            json_mode=json_mode, temperature=temperature,
        ),
    }
    if system_prompt:
        payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}

    log.info("LLM multimodal request  model=%s  system=%d chars  user=%d chars  image=%s",
             model, len(system_prompt), len(user_message), mime_type)

    body = _send_request(payload, model)
    raw_text = _extract_text(body)
    log.info("LLM multimodal response %d chars", len(raw_text))

    if json_mode:
        return _parse_json(raw_text, body)
    return {"text": raw_text}
