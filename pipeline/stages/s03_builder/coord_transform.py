"""좌표 변환 -- 이미지를 1920x1080 스테이지에 배치한다.

웹 학습장 오버레이 모드: offset=0, 이미지가 스테이지 전체를 채움.
standalone viewer 모드: offset=40 여백 포함 (기존 방식).

환경변수 FEEDBACK_OVERLAY_MODE=1 이면 오버레이 모드.
"""

from __future__ import annotations

import logging
import os
from typing import Any

from pipeline.config import VIEWPORT_WIDTH, VIEWPORT_HEIGHT

log = logging.getLogger(__name__)

# 오버레이 모드: offset 0, 이미지가 스테이지 전체 차지
_OVERLAY_MODE = os.getenv("FEEDBACK_OVERLAY_MODE", "1") == "1"

_IMAGE_X = 0 if _OVERLAY_MODE else 40
_IMAGE_Y = 0 if _OVERLAY_MODE else 40
_MARGIN_RIGHT = 0 if _OVERLAY_MODE else 40
_MARGIN_BOTTOM = 0 if _OVERLAY_MODE else 40


class StageTransform:
    """이미지를 스테이지에 배치. 오버레이 모드면 (0,0) 전체 채움."""

    def __init__(self, image_width: int, image_height: int):
        usable_w = VIEWPORT_WIDTH - _IMAGE_X - _MARGIN_RIGHT
        usable_h = VIEWPORT_HEIGHT - _IMAGE_Y - _MARGIN_BOTTOM

        self.scale = min(usable_w / image_width, usable_h / image_height)
        self.offset_x = _IMAGE_X
        self.offset_y = _IMAGE_Y

        self.image_stage_w = image_width * self.scale
        self.image_stage_h = image_height * self.scale
        self.image_stage_x = _IMAGE_X
        self.image_stage_y = _IMAGE_Y

        log.info("StageTransform: overlay=%s scale=%.4f  image at (%d,%d) size=%.0fx%.0f",
                 _OVERLAY_MODE, self.scale, _IMAGE_X, _IMAGE_Y,
                 self.image_stage_w, self.image_stage_h)

    def to_stage(self, bbox: list[int | float]) -> dict[str, float]:
        """bbox [x, y, w, h] -> 스테이지 좌표 dict."""
        x, y, w, h = bbox
        return {
            "stageX": round(x, 1),
            "stageY": round(y, 1),
            "stageW": round(w, 1),
            "stageH": round(h, 1),
        }

    def image_center_on_stage(self) -> tuple[float, float]:
        """스테이지에서 이미지 중심 좌표."""
        cx = self.image_stage_x + self.image_stage_w / 2
        cy = self.image_stage_y + self.image_stage_h / 2
        return round(cx, 1), round(cy, 1)
