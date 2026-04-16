"""ShapeLayer 팩토리 -- X, checkmark, circle, underline, arrow 등의 레이어를 생성한다.

각 함수는 aeProjectBundle 형식의 ShapeLayer dict를 반환한다.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pipeline.config import THEME_DIR


def _load_annotation_config() -> dict[str, Any]:
    """테마에서 annotation 스타일 설정을 로드한다."""
    config_path = THEME_DIR / "feedback" / "config.json"
    if config_path.exists():
        config = json.loads(config_path.read_text(encoding="utf-8"))
        return config.get("annotation", {})
    return {}


_TRIM_DURATION_BORDER = 0.6
_TRIM_DURATION_MARK = 0.3


def _base_shape_layer(
    layer_id: str,
    *,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 5,
    trim_duration: float = 0.0,
) -> dict[str, Any]:
    """ShapeLayer 기본 구조. trim_duration > 0이면 트림패스 애니메이션 추가."""
    layer: dict[str, Any] = {
        "id": layer_id,
        "type": "ShapeLayer",
        "matchName": "ADBE Vector Layer",
        "index": index,
        "inPoint": in_point,
        "outPoint": out_point,
        "properties": {
            "transform": {
                "position": {"value": [0, 0, 0]},
                "scale": {"value": [100, 100, 100]},
                "opacity": {"value": 100},
            },
        },
        "shapes": [],
    }
    if trim_duration > 0:
        layer["trimPaths"] = {
            "start": 0,
            "end": 100,
            "offset": 0,
            "duration": trim_duration,
        }
    return layer


def x_mark(
    layer_id: str,
    cx: float,
    cy: float,
    *,
    size: float | None = None,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 5,
) -> dict[str, Any]:
    """X 표시 ShapeLayer."""
    cfg = _load_annotation_config().get("xMark", {})
    size = size or cfg.get("size", 30)
    color = cfg.get("color", "#E53935")
    stroke_w = cfg.get("strokeWidth", 4)
    half = size / 2

    layer = _base_shape_layer(layer_id, in_point=in_point, out_point=out_point, index=index,
                              trim_duration=_TRIM_DURATION_MARK)
    layer["properties"]["transform"]["position"]["value"] = [cx, cy, 0]
    layer["shapes"] = [
        {
            "type": "path",
            "vertices": [[-half, -half], [half, half]],
            "stroke": {"color": color, "width": stroke_w},
        },
        {
            "type": "path",
            "vertices": [[half, -half], [-half, half]],
            "stroke": {"color": color, "width": stroke_w},
        },
    ]
    return layer


def checkmark(
    layer_id: str,
    cx: float,
    cy: float,
    *,
    size: float | None = None,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 5,
) -> dict[str, Any]:
    """체크마크 ShapeLayer."""
    cfg = _load_annotation_config().get("checkmark", {})
    size = size or cfg.get("size", 28)
    color = cfg.get("color", "#43A047")
    stroke_w = cfg.get("strokeWidth", 4)
    s = size / 2

    layer = _base_shape_layer(layer_id, in_point=in_point, out_point=out_point, index=index,
                              trim_duration=_TRIM_DURATION_MARK)
    layer["properties"]["transform"]["position"]["value"] = [cx, cy, 0]
    layer["shapes"] = [
        {
            "type": "path",
            "vertices": [[-s, 0], [-s * 0.3, s * 0.7], [s, -s * 0.7]],
            "stroke": {"color": color, "width": stroke_w},
            "fill": None,
        },
    ]
    return layer


def circle(
    layer_id: str,
    cx: float,
    cy: float,
    width: float,
    height: float,
    *,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 5,
) -> dict[str, Any]:
    """동그라미 ShapeLayer."""
    cfg = _load_annotation_config().get("circle", {})
    color = cfg.get("color", "#E53935")
    stroke_w = cfg.get("strokeWidth", 3)

    layer = _base_shape_layer(layer_id, in_point=in_point, out_point=out_point, index=index,
                              trim_duration=_TRIM_DURATION_BORDER)
    layer["properties"]["transform"]["position"]["value"] = [cx, cy, 0]
    layer["shapes"] = [
        {
            "type": "ellipse",
            "size": [width + 10, height + 10],
            "stroke": {"color": color, "width": stroke_w},
            "fill": None,
        },
    ]
    return layer


def underline(
    layer_id: str,
    x: float,
    y: float,
    width: float,
    *,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 5,
) -> dict[str, Any]:
    """밑줄 ShapeLayer."""
    cfg = _load_annotation_config().get("underline", {})
    color = cfg.get("color", "#E53935")
    stroke_w = cfg.get("strokeWidth", 3)

    layer = _base_shape_layer(layer_id, in_point=in_point, out_point=out_point, index=index,
                              trim_duration=_TRIM_DURATION_MARK)
    layer["shapes"] = [
        {
            "type": "path",
            "vertices": [[x, y], [x + width, y]],
            "stroke": {"color": color, "width": stroke_w},
        },
    ]
    return layer


def arrow(
    layer_id: str,
    from_x: float,
    from_y: float,
    to_x: float,
    to_y: float,
    *,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 6,
) -> dict[str, Any]:
    """화살표 ShapeLayer."""
    cfg = _load_annotation_config().get("arrow", {})
    color = cfg.get("color", "#757575")
    stroke_w = cfg.get("strokeWidth", 2)

    layer = _base_shape_layer(layer_id, in_point=in_point, out_point=out_point, index=index,
                              trim_duration=_TRIM_DURATION_MARK)
    layer["shapes"] = [
        {
            "type": "path",
            "vertices": [[from_x, from_y], [to_x, to_y]],
            "stroke": {"color": color, "width": stroke_w},
            "arrowHead": True,
        },
    ]
    return layer


# 피드백 타입별 테두리 색상
_BORDER_COLORS = {
    "praise": "#43A047",
    "correction": "#E53935",
    "hint": "#1565C0",
    "solution_continuation": "#2E7D32",
}


def annotation_border(
    layer_id: str,
    x: float,
    y: float,
    width: float,
    height: float,
    *,
    feedback_type: str = "correction",
    trim_duration: float = 0.6,
    in_point: float = 0.0,
    out_point: float = 9999.0,
    index: int = 7,
) -> dict[str, Any]:
    """첨삭 영역 테두리 ShapeLayer -- 트림패스 애니메이션으로 그려진다."""
    cfg = _load_annotation_config().get("border", {})
    color = _BORDER_COLORS.get(feedback_type, cfg.get("color", "#E53935"))
    stroke_w = cfg.get("strokeWidth", 2)
    padding = cfg.get("padding", 6)

    bx = x - padding
    by = y - padding
    bw = width + padding * 2
    bh = height + padding * 2

    layer = _base_shape_layer(layer_id, in_point=in_point, out_point=out_point, index=index,
                              trim_duration=trim_duration)
    layer["properties"]["transform"]["position"]["value"] = [0, 0, 0]
    layer["shapes"] = [
        {
            "type": "rect",
            "position": [bx + bw / 2, by + bh / 2],
            "size": [bw, bh],
            "roundness": 4,
            "stroke": {"color": color, "width": stroke_w},
            "fill": None,
        },
    ]
    return layer
