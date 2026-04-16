"""TextLayer 팩토리 -- 코멘트, 교정, 이어쓰기 텍스트 레이어를 생성한다.

각 함수는 aeProjectBundle 형식의 TextLayer dict를 반환한다.
나눔펜 필기 이펙트를 사용한다.

수학 풀이 식은 줄 단위로 분리된 개별 TextLayer로 생성한다.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pipeline.config import THEME_DIR


def _load_text_config() -> dict[str, Any]:
    """테마에서 텍스트 스타일 설정을 로드한다."""
    config_path = THEME_DIR / "feedback" / "config.json"
    if config_path.exists():
        config = json.loads(config_path.read_text(encoding="utf-8"))
        return config.get("text", {})
    return {}


def _base_text_layer(
    layer_id: str,
    text: str,
    x: float,
    y: float,
    *,
    font_family: str = "NanumPen",
    font_size: float = 50,
    color: str = "#333333",
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 3,
    behavior: str = "TypeOn",
) -> dict[str, Any]:
    """TextLayer 기본 구조."""
    return {
        "id": layer_id,
        "type": "TextLayer",
        "matchName": "ADBE Text Layer",
        "index": index,
        "inPoint": in_point,
        "outPoint": out_point,
        "behavior": behavior,
        "textContent": {
            "sourceText": text,
            "plainText": text,
        },
        "properties": {
            "transform": {
                "position": {"value": [x, y, 0]},
                "scale": {"value": [100, 100, 100]},
                "opacity": {"value": 100},
            },
            "textDocument": {
                "fontFamily": font_family,
                "fontSize": font_size,
                "fillColor": color,
            },
        },
    }


def comment_layer(
    layer_id: str,
    text: str,
    x: float,
    y: float,
    *,
    color: str | None = None,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 3,
) -> dict[str, Any]:
    """코멘트 TextLayer -- 첨삭 설명 텍스트."""
    cfg = _load_text_config().get("comment", {})
    return _base_text_layer(
        layer_id, text, x, y,
        font_family=cfg.get("fontFamily", "NanumPen"),
        font_size=cfg.get("fontSize", 70),
        color=color or cfg.get("color", "#333333"),
        in_point=in_point,
        out_point=out_point,
        index=index,
        behavior="NanumPen",
    )


def correction_layer(
    layer_id: str,
    text: str,
    x: float,
    y: float,
    *,
    color: str | None = None,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 3,
) -> dict[str, Any]:
    """교정 TextLayer -- 올바른 풀이로 덮어쓰는 텍스트."""
    cfg = _load_text_config().get("correction", {})
    return _base_text_layer(
        layer_id, text, x, y,
        font_family=cfg.get("fontFamily", "NanumPen"),
        font_size=cfg.get("fontSize", 70),
        color=color or cfg.get("color", "#1565C0"),
        in_point=in_point,
        out_point=out_point,
        index=index,
        behavior="NanumPen",
    )


def continuation_layer(
    layer_id: str,
    text: str,
    x: float,
    y: float,
    *,
    color: str | None = None,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 3,
) -> dict[str, Any]:
    """이어쓰기 TextLayer -- 빈 공간에 풀이를 이어 작성."""
    cfg = _load_text_config().get("continuation", {})
    return _base_text_layer(
        layer_id, text, x, y,
        font_family=cfg.get("fontFamily", "NanumPen"),
        font_size=cfg.get("fontSize", 70),
        color=color or cfg.get("color", "#4772EB"),
        in_point=in_point,
        out_point=out_point,
        index=index,
        behavior="NanumPen",
    )


# 줄 간격 (px)
_LINE_GAP = 30


def _split_lines(text: str) -> list[str]:
    """텍스트를 줄 단위로 분리한다. 빈 줄은 제거."""
    lines = text.replace("\\n", "\n").split("\n")
    return [line.strip() for line in lines if line.strip()]


def split_text_to_layers(
    layer_id_prefix: str,
    text: str,
    x: float,
    y: float,
    *,
    layer_fn,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index_start: int = 3,
    line_delay: float = 0.3,
    font_size: float = 50,
) -> list[dict[str, Any]]:
    """여러 줄 텍스트를 줄별 개별 TextLayer 리스트로 생성한다.

    Args:
        layer_id_prefix: 레이어 ID 접두사
        text: 여러 줄 텍스트
        x, y: 첫 줄 좌상단 위치
        layer_fn: 레이어 생성 함수 (comment_layer, correction_layer, continuation_layer)
        in_point: 첫 줄 시작 시점
        line_delay: 줄 간 등장 딜레이 (초)
        font_size: 줄 간격 계산용 폰트 크기

    Returns:
        줄별 TextLayer dict 리스트
    """
    lines = _split_lines(text)
    if not lines:
        return []

    line_height = font_size * 1.4 + _LINE_GAP
    layers = []

    for i, line in enumerate(lines):
        line_y = y + i * line_height
        line_in = in_point + i * line_delay
        lid = f"{layer_id_prefix}-L{i+1}" if len(lines) > 1 else layer_id_prefix

        layer = layer_fn(
            lid, line, x, line_y,
            in_point=line_in,
            out_point=out_point,
            index=index_start - i,
        )
        layers.append(layer)

    return layers


def estimate_multiline_height(text: str, font_size: float = 90) -> float:
    """여러 줄 텍스트의 전체 높이를 계산한다."""
    lines = _split_lines(text)
    if not lines:
        return 0.0
    line_height = font_size * 1.4 + _LINE_GAP
    return len(lines) * line_height
