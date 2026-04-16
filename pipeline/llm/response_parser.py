"""LLM JSON 응답 파서 — 마크다운 코드블록, 깨진 JSON 등을 안전하게 파싱한다.

주요 함수:
  - extract_json(): 원본 텍스트에서 JSON을 추출. 마크다운 펜스 제거,
    괄호 매칭 기반 추출, 복구 패스 적용.
  - safe_parse(): dict 또는 문자열을 받아 반드시 dict로 반환.
"""

from __future__ import annotations

import json
import re
import logging
from typing import Any

log = logging.getLogger(__name__)


def extract_json(raw: str) -> dict[str, Any]:
    """Extract JSON from a raw LLM text response that may contain markdown fences."""
    raw = raw.strip()

    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        pass

    m = re.search(r"```(?:json)?\s*\n(.*?)\n```", raw, re.DOTALL)
    if m:
        try:
            return json.loads(m.group(1))
        except json.JSONDecodeError:
            pass

    for open_ch, close_ch in [("{", "}"), ("[", "]")]:
        start = raw.find(open_ch)
        if start == -1:
            continue
        depth = 0
        for i in range(start, len(raw)):
            if raw[i] == open_ch:
                depth += 1
            elif raw[i] == close_ch:
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(raw[start : i + 1])
                    except json.JSONDecodeError:
                        break

    # repair pass
    fixed = raw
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

    if fixed != raw:
        try:
            return json.loads(fixed)
        except json.JSONDecodeError:
            pass

    raise ValueError(f"Could not extract JSON from LLM response (first 500 chars): {raw[:500]}")


def safe_parse(data: dict | str) -> dict[str, Any]:
    """Ensure data is a parsed dict."""
    if isinstance(data, str):
        return extract_json(data)
    return data
