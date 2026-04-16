"""Blur 복사본 팩토리 -- 원본 레이어의 Gaussian Blur 복사본을 생성한다.

원본 레이어와 동일한 geometry/position을 갖되,
Gaussian Blur 이펙트가 적용된 레이어를 반환한다.
뷰어(shape.js/text.js)는 effects 배열의 matchName="Gaussian Blur"를 읽어 CSS blur를 적용한다.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

from pipeline.config import THEME_DIR


def _load_blur_config() -> dict[str, Any]:
    """테마에서 blur 설정을 로드한다."""
    config_path = THEME_DIR / "feedback" / "config.json"
    if config_path.exists():
        config = json.loads(config_path.read_text(encoding="utf-8"))
        return config.get("blur", {})
    return {}


def make_blur_copy(layer: dict[str, Any], *, index_offset: int = -1) -> dict[str, Any]:
    """원본 레이어의 Gaussian Blur 복사본을 생성한다.

    Args:
        layer: 원본 레이어 dict (ShapeLayer 또는 TextLayer)
        index_offset: 원본 대비 index 오프셋 (음수 = 뒤쪽)

    Returns:
        blur 이펙트가 적용된 복사본 레이어
    """
    cfg = _load_blur_config()
    blurriness = cfg.get("blurriness", 8)
    opacity = cfg.get("opacity", 60)

    blur_layer = copy.deepcopy(layer)

    # ID에 -blur 접미사 추가
    blur_layer["id"] = layer["id"] + "-blur"

    # index를 원본 뒤로 배치
    blur_layer["index"] = layer.get("index", 5) + index_offset

    # opacity 조정
    if "properties" in blur_layer and "transform" in blur_layer["properties"]:
        blur_layer["properties"]["transform"]["opacity"] = {"value": opacity}

    # Gaussian Blur 이펙트 추가
    blur_layer["effects"] = [
        {
            "matchName": "Gaussian Blur",
            "blurriness": {"value": blurriness},
        },
    ]

    return blur_layer
