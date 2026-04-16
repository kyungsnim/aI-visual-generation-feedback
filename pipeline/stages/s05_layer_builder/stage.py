"""Stage 05: Layer Builder -- vision + feedback + TTS를 결합하여 최종 번들을 생성한다.

처리 흐름:
  1. StageTransform으로 좌표 변환기 초기화
  2. feedback의 각 comp에 대해:
     a. marker 타이밍 계산
     b. region 좌표를 스테이지 좌표로 변환
     c. annotation_border(트림패스) + annotation mark + 텍스트(나눔펜) 레이어 생성
     d. 텍스트는 빈 공간에만 배치, 겹침 방지
     e. composition 조립
  3. 전체 번들 조립

출력: feedback-bundle.json
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pipeline.config import THEME_DIR

from .coord_transform import StageTransform
from .shape_factory import x_mark, checkmark, circle, underline, arrow, annotation_border
from .text_factory import (
    comment_layer, correction_layer, continuation_layer,
    split_text_to_layers, estimate_multiline_height,
)
from .timing import compute_comp_timing, compute_comp_duration
from .blur_factory import make_blur_copy
from .bundle_builder import build_bundle, build_composition

log = logging.getLogger(__name__)

# 텍스트 배치 시 예상 높이 (fontSize 기반 근사값)
_LINE_HEIGHT_RATIO = 1.6
_TEXT_GAP = 40  # 텍스트 간 세로 간격 (px)
_BORDER_DRAW_DURATION = 0.6  # 테두리 트림패스 애니메이션 시간


def _build_student_image_layer(
    transform: StageTransform,
    ingest: dict[str, Any],
) -> dict[str, Any]:
    """학생 풀이 이미지 AVLayer를 생성한다."""
    cx, cy = transform.image_center_on_stage()
    scale_pct = transform.scale * 100

    return {
        "id": "lyr.av.student-image",
        "type": "AVLayer",
        "matchName": "ADBE AV Layer",
        "source": "itm.student-image",
        "index": 10,
        "inPoint": 0.0,
        "outPoint": 9999.0,
        "properties": {
            "transform": {
                "position": {"value": [cx, cy, 0]},
                "scale": {"value": [scale_pct, scale_pct, 100]},
                "opacity": {"value": 100},
            },
        },
    }


def _find_region(vision: dict[str, Any], region_id: str) -> dict[str, Any] | None:
    """vision 결과에서 region(handwriting)을 찾는다."""
    # handwriting_areas에서 먼저 검색
    for hw in vision.get("handwriting_areas", []):
        if hw.get("id") == region_id:
            return {"region_id": hw["id"], "bbox": hw["bbox"], **hw}
    # 하위 호환: regions에서도 검색
    for r in vision.get("regions", []):
        if r.get("region_id") == region_id:
            return r
    return None


def _find_space(vision: dict[str, Any], space_id: str) -> dict[str, Any] | None:
    """vision 결과에서 빈 공간을 찾는다."""
    for s in vision.get("empty_spaces", []):
        if s.get("id") == space_id or s.get("space_id") == space_id:
            return s
    return None


def _find_best_empty_space(
    vision: dict[str, Any],
    target_region_id: str | None,
    placed: list[dict[str, float]],
    transform: StageTransform,
) -> tuple[float, float]:
    """가장 적합한 빈 공간의 스테이지 좌표를 반환한다.

    우선순위: target region과 가까운 빈 공간 > 첫 번째 빈 공간 > 이미지 오른쪽
    """
    spaces = vision.get("empty_spaces", [])

    # target_region과 가까운 빈 공간 찾기
    if target_region_id and spaces:
        for s in spaces:
            near = s.get("near_handwriting", s.get("near_regions", []))
            if target_region_id in near:
                stage = transform.to_stage(s["bbox"])
                tx, ty = stage["stageX"], stage["stageY"]
                ty = _find_non_overlapping_y(tx, ty, 400, 60, placed)
                return tx, ty

    # 사용 가능한 빈 공간 중 첫 번째
    if spaces:
        s = spaces[0]
        stage = transform.to_stage(s["bbox"])
        tx, ty = stage["stageX"], stage["stageY"]
        ty = _find_non_overlapping_y(tx, ty, 400, 60, placed)
        return tx, ty

    # fallback: 이미지 오른쪽
    img_right = transform.image_stage_x + transform.image_stage_w + 30
    return img_right, 80.0


def estimate_multiline_height(text: str, font_size: float = 24) -> float:
    """텍스트 높이를 근사적으로 계산한다."""
    line_count = max(1, text.count("\n") + 1)
    return line_count * font_size * _LINE_HEIGHT_RATIO


def _find_non_overlapping_y(
    x: float,
    y: float,
    width: float,
    height: float,
    placed: list[dict[str, float]],
) -> float:
    """이미 배치된 텍스트와 겹치지 않는 y 좌표를 찾는다."""
    candidate_y = y
    for placed_bbox in placed:
        # x 범위가 겹치는지 확인
        if x < placed_bbox["x"] + placed_bbox["w"] and x + width > placed_bbox["x"]:
            # y 범위가 겹치는지 확인
            if candidate_y < placed_bbox["y"] + placed_bbox["h"] and candidate_y + height > placed_bbox["y"]:
                # 겹치면 아래로 밀기
                candidate_y = placed_bbox["y"] + placed_bbox["h"] + _TEXT_GAP
    return candidate_y


def _build_layers_for_marker(
    marker: dict[str, Any],
    vision: dict[str, Any],
    transform: StageTransform,
    timing_entry: dict[str, Any],
    layer_index_start: int,
    placed_text_bboxes: list[dict[str, float]],
    comp_role: str = "feedback",
) -> list[dict[str, Any]]:
    """marker의 annotation_type에 따라 레이어들을 생성한다.

    placed_text_bboxes: 이미 배치된 텍스트의 bbox 목록 (겹침 방지용, in-place 추가)
    comp_role: "feedback"/"correction"이면 보더 생성, "continuation"이면 보더 없음
    """
    use_border = comp_role not in ("continuation",)
    layers: list[dict[str, Any]] = []
    ann_type = marker.get("annotation_type", "")
    feedback_type = marker.get("type", "correction")
    target_region_id = marker.get("target_region_id")
    in_point = timing_entry.get("mark_appear_at", 0.0)
    out_point = timing_entry.get("end", 9999.0)
    idx = layer_index_start

    # 대상 region의 스테이지 좌표
    region = _find_region(vision, target_region_id) if target_region_id else None
    if region:
        stage = transform.to_stage(region["bbox"])
        cx = stage["stageX"] + stage["stageW"] / 2
        cy = stage["stageY"] + stage["stageH"] / 2
    else:
        cx, cy = 960.0, 540.0
        stage = {"stageX": 900, "stageY": 500, "stageW": 120, "stageH": 40}

    # --- 1. 테두리 ShapeLayer (트림패스) -- 첨삭 comp만 ---
    if use_border and ann_type in ("checkmark", "x_mark", "circle", "underline", "eraser_correction"):
        layers.append(annotation_border(
            f"lyr.shp.{marker['id']}-border",
            stage["stageX"], stage["stageY"],
            stage["stageW"], stage["stageH"],
            feedback_type=feedback_type,
            trim_duration=_BORDER_DRAW_DURATION,
            in_point=in_point,
            out_point=out_point,
            index=idx,
        ))
        idx -= 1

    # --- 2. Annotation mark (테두리 완성 후) ---
    mark_in = in_point + _BORDER_DRAW_DURATION

    if ann_type == "checkmark":
        layers.append(checkmark(
            f"lyr.shp.{marker['id']}-check", cx, cy,
            in_point=mark_in, out_point=out_point, index=idx,
        ))
        idx -= 1

    elif ann_type == "x_mark":
        layers.append(x_mark(
            f"lyr.shp.{marker['id']}-xmark", cx, cy,
            in_point=mark_in, out_point=out_point, index=idx,
        ))
        idx -= 1

    elif ann_type == "circle":
        layers.append(circle(
            f"lyr.shp.{marker['id']}-circle", cx, cy,
            stage["stageW"], stage["stageH"],
            in_point=mark_in, out_point=out_point, index=idx,
        ))
        idx -= 1

    elif ann_type == "underline":
        layers.append(underline(
            f"lyr.shp.{marker['id']}-underline",
            stage["stageX"], stage["stageY"] + stage["stageH"] + 2,
            stage["stageW"],
            in_point=mark_in, out_point=out_point, index=idx,
        ))
        idx -= 1

    elif ann_type == "eraser_correction":
        layers.append(x_mark(
            f"lyr.shp.{marker['id']}-xmark", cx, cy,
            in_point=mark_in, out_point=out_point, index=idx,
        ))
        idx -= 1

        corr_text = marker.get("correction_text", "")
        if corr_text:
            text_in = in_point + 1.5
            layers.append(correction_layer(
                f"lyr.txt.{marker['id']}-correction", corr_text,
                stage["stageX"], stage["stageY"],
                in_point=text_in, out_point=out_point, index=idx,
            ))
            idx -= 1

    elif ann_type == "text_write":
        # 빈 공간에 텍스트 작성 -- 겹침 방지
        space_id = marker.get("placement_space_id")
        space = _find_space(vision, space_id) if space_id else None

        if space:
            s = transform.to_stage(space["bbox"])
            tx, ty = s["stageX"], s["stageY"]
        else:
            tx, ty = _find_best_empty_space(
                vision, target_region_id, placed_text_bboxes, transform,
            )

        cont_text = marker.get("continuation_text") or marker.get("visualScript", "")
        if cont_text:
            text_h = estimate_multiline_height(cont_text)
            text_w = 400.0
            ty = _find_non_overlapping_y(tx, ty, text_w, text_h, placed_text_bboxes)

            text_in = timing_entry.get("tts_start_at", in_point)

            # 텍스트 영역에 테두리 (첨삭 comp만)
            if use_border:
                layers.append(annotation_border(
                    f"lyr.shp.{marker['id']}-border",
                    tx, ty, text_w, text_h,
                    feedback_type=feedback_type,
                    trim_duration=_BORDER_DRAW_DURATION,
                    in_point=text_in - _BORDER_DRAW_DURATION,
                    out_point=out_point,
                    index=idx,
                ))
                idx -= 1

            fn = continuation_layer if marker.get("type") == "solution_continuation" else comment_layer
            prefix = f"lyr.txt.{marker['id']}-cont" if marker.get("type") == "solution_continuation" else f"lyr.txt.{marker['id']}-comment"
            line_layers = split_text_to_layers(
                prefix, cont_text, tx, ty,
                layer_fn=fn,
                in_point=text_in,
                out_point=out_point,
                index_start=idx,
            )
            layers.extend(line_layers)
            idx -= len(line_layers)

            placed_text_bboxes.append({"x": tx, "y": ty, "w": text_w, "h": text_h})

    elif ann_type == "arrow":
        layers.append(arrow(
            f"lyr.shp.{marker['id']}-arrow",
            stage["stageX"] + stage["stageW"], cy,
            stage["stageX"] + stage["stageW"] + 60, cy,
            in_point=in_point, out_point=out_point, index=idx,
        ))
        idx -= 1

    # --- 3. 코멘트 텍스트 (annotation과 별도) -- 빈 공간에 배치 ---
    visual_script = marker.get("visualScript", "")
    if visual_script and ann_type not in ("text_write", "eraser_correction"):
        text_in = timing_entry.get("tts_start_at", in_point)
        text_h = estimate_multiline_height(visual_script)
        text_w = 400.0

        # 빈 공간에서 최적 위치 찾기
        text_x, text_y = _find_best_empty_space(
            vision, target_region_id, placed_text_bboxes, transform,
        )
        text_y = _find_non_overlapping_y(text_x, text_y, text_w, text_h, placed_text_bboxes)

        line_layers = split_text_to_layers(
            f"lyr.txt.{marker['id']}-comment", visual_script,
            text_x, text_y,
            layer_fn=comment_layer,
            in_point=text_in,
            out_point=out_point,
            index_start=idx,
        )
        layers.extend(line_layers)
        idx -= len(line_layers)

        placed_text_bboxes.append({"x": text_x, "y": text_y, "w": text_w, "h": text_h})

    # --- 4. 모든 원본 레이어에 대해 blur 복사본을 뒤에 추가 ---
    blur_copies = [make_blur_copy(lyr) for lyr in layers]
    layers.extend(blur_copies)

    return layers


def run(
    *,
    ingest: dict[str, Any],
    vision: dict[str, Any],
    feedback: dict[str, Any],
    tts: dict[str, Any],
    run_dir: Path,
) -> dict[str, Any]:
    """모든 데이터를 결합하여 최종 번들을 생성한다."""
    tts_results = tts.get("tts_results", {})

    transform = StageTransform(
        ingest["original_width"],
        ingest["original_height"],
    )

    student_layer = _build_student_image_layer(transform, ingest)

    theme_path = THEME_DIR / "feedback" / "config.json"
    bg_color = "#FFFFFF"
    if theme_path.exists():
        theme = json.loads(theme_path.read_text(encoding="utf-8"))
        bg_color = theme.get("stageBgColor", "#FFFFFF")

    compositions: list[dict[str, Any]] = []

    for comp in feedback.get("comps", []):
        comp_id = comp.get("comp_id", "")
        title = comp.get("title", "")
        comp_role = comp.get("role", "feedback")
        markers = comp.get("markers", [])

        timeline = compute_comp_timing(markers, tts_results)
        duration = compute_comp_duration(timeline)

        comp_layers = [student_layer.copy()]
        layer_index = 8
        placed_text_bboxes: list[dict[str, float]] = []

        for i, marker in enumerate(markers):
            timing_entry = timeline[i] if i < len(timeline) else {}
            marker_layers = _build_layers_for_marker(
                marker, vision, transform, timing_entry, layer_index,
                placed_text_bboxes,
                comp_role=comp_role,
            )
            comp_layers.extend(marker_layers)
            layer_index -= len(marker_layers)

        enriched_markers = []
        for i, marker in enumerate(markers):
            t = timeline[i] if i < len(timeline) else {}
            enriched = {**marker, **t}
            enriched_markers.append(enriched)

        screen_fx_list = []
        for marker in markers:
            if marker.get("screen_fx") == "eraserWipe":
                fx_time = next(
                    (t["mark_appear_at"] + 0.5 for t in timeline if t["id"] == marker["id"]),
                    0.0,
                )
                screen_fx_list.append({
                    "type": "eraser_wipe",
                    "time": fx_time,
                    "target_region_id": marker.get("target_region_id"),
                })

        composition = build_composition(
            comp_id=comp_id,
            title=title,
            role=comp_role,
            duration=duration,
            layers=comp_layers,
            markers=enriched_markers,
            tts_results=tts_results,
            bg_color=bg_color,
        )

        if screen_fx_list:
            composition["screen_fx"] = screen_fx_list

        compositions.append(composition)

    bundle = build_bundle(
        ingest=ingest,
        feedback=feedback,
        tts_results=tts_results,
        compositions=compositions,
    )

    out_path = run_dir / "feedback-bundle.json"
    out_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 05 complete -- %d compositions -> %s", len(compositions), out_path)
    return bundle
