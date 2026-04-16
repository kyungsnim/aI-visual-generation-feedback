"""Stage 03: Builder -- TTS 합성 + 레이어 생성 + 번들 조립.

처리 흐름:
  1. feedback의 모든 step/sol의 voice_text로 TTS 병렬 합성
  2. TTS duration 기반 순차 타이밍 (이전 TTS 끝나면 다음 시작)
  3. 좌표 변환 + ShapeLayer/TextLayer 생성
  4. feedback_areas -> 첨삭 comp, solution_steps -> 해설 comp
  5. 번들 JSON 출력

출력: feedback-bundle.json
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pipeline.config import VIEWPORT_WIDTH, VIEWPORT_HEIGHT, PLAYBACK_FPS, THEME_DIR
from pipeline.stages.s04_tts.tts_client import synthesize_batch

from pipeline.stages.s05_layer_builder.coord_transform import StageTransform
from pipeline.stages.s05_layer_builder.shape_factory import (
    x_mark, checkmark, circle, underline, annotation_border,
)
from pipeline.stages.s05_layer_builder.text_factory import (
    comment_layer, correction_layer, continuation_layer,
)
from pipeline.stages.s05_layer_builder.bundle_builder import build_bundle

log = logging.getLogger(__name__)

_BORDER_DRAW_DURATION = 0.6
_MARK_APPEAR_DURATION = 0.3
_GAP_BETWEEN_STEPS = 0.3
_COMP_TAIL_PADDING = 1.5
_TTS_TAIL_PADDING = 1.0  # TTS 오디오 끝이 잘리지 않도록 여유 시간
_TEXT_GAP = 40

# 피드백 타입별 색상 -- config.json의 text 설정에서 로드
def _load_feedback_colors() -> dict[str, str]:
    """테마에서 피드백 타입별 색상을 로드한다."""
    from pipeline.config import THEME_DIR
    config_path = THEME_DIR / "feedback" / "config.json"
    comment_color = "#4CAF50"
    correction_color = "#EF5350"
    continuation_color = "#42A5F5"
    if config_path.exists():
        import json
        cfg = json.loads(config_path.read_text(encoding="utf-8")).get("text", {})
        comment_color = cfg.get("comment", {}).get("color", comment_color)
        correction_color = cfg.get("correction", {}).get("color", correction_color)
        continuation_color = cfg.get("continuation", {}).get("color", continuation_color)
    return {
        "praise": comment_color,
        "correct": comment_color,
        "correction": correction_color,
        "incorrect": correction_color,
        "continuation": continuation_color,
        "solution_continuation": continuation_color,
    }

_COLORS = _load_feedback_colors()

def _get_color(feedback_type: str, assessment: str = "") -> str:
    """피드백 타입/assessment에 따른 색상."""
    if assessment in _COLORS:
        return _COLORS[assessment]
    return _COLORS.get(feedback_type, _COLORS.get("praise", "#519755"))


def _build_student_image_layer(transform: StageTransform) -> dict[str, Any]:
    """학생 풀이 이미지 AVLayer."""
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


def _find_hw(vision: dict, hw_id: str) -> dict | None:
    """handwriting_areas에서 hw_id로 찾기."""
    for hw in vision.get("handwriting_areas", []):
        if hw.get("id") == hw_id:
            return hw
    return None


def _find_best_space(vision: dict, hw_id: str | None) -> dict | None:
    """hw_id와 가장 가까운 빈 공간 찾기."""
    spaces = vision.get("empty_spaces", [])
    if not spaces:
        return None
    if hw_id:
        for s in spaces:
            if hw_id in s.get("near_handwriting", []):
                return s
    return spaces[0]


def _synthesize_all(feedback: dict) -> dict[str, dict]:
    """feedback의 모든 voice_text를 TTS로 합성한다."""
    items = []

    for fa in feedback.get("feedback_areas", []):
        for step in fa.get("steps", []):
            voice = step.get("voice_text", "")
            if voice:
                items.append({"id": step["id"], "text": voice})

    for sol in feedback.get("solution_steps", []):
        voice = sol.get("voice_text", "")
        if voice:
            items.append({"id": sol["id"], "text": voice})

    if not items:
        return {}

    batch_results = synthesize_batch(items)

    # fallback
    tts: dict[str, dict] = {}
    for item in items:
        if item["id"] in batch_results:
            tts[item["id"]] = batch_results[item["id"]]
        else:
            log.warning("TTS failed for %s -- fallback 3s", item["id"])
            tts[item["id"]] = {"speak_id": "", "duration": 3.0, "phoneme_seq": [], "phoneme_time": []}

    return tts


def _build_feedback_comp(
    fa: dict,
    vision: dict,
    transform: StageTransform,
    tts: dict[str, dict],
    comp_index: int,
) -> dict[str, Any]:
    """feedback_area -> 첨삭 comp (보더 있음, TTS 순차)."""
    comp_id = f"cmp.fb-{comp_index}"
    layers = [_build_student_image_layer(transform)]
    markers = []
    current_time = 0.0
    idx = 8
    placed: list[dict] = []

    for step in fa.get("steps", []):
        step_id = step["id"]
        action = step.get("action", "checkmark")
        hw_id = step.get("target_hw_id")
        display_text = step.get("display_text", "")
        correction_text = step.get("correction_text")
        placement = step.get("placement", "on_region")

        tts_info = tts.get(step_id, {})
        tts_duration = tts_info.get("duration", 3.0)

        # 대상 region 좌표
        hw = _find_hw(vision, hw_id) if hw_id else None
        if hw:
            stage = transform.to_stage(hw["bbox"])
            cx = stage["stageX"] + stage["stageW"] / 2
            cy = stage["stageY"] + stage["stageH"] / 2
        else:
            cx, cy = 960.0, 540.0
            stage = {"stageX": 900, "stageY": 500, "stageW": 120, "stageH": 40}

        step_start = current_time
        color = _get_color(fa.get("feedback_type", "praise"), fa.get("assessment", ""))

        # 1. 보더 (트림패스) — action에 따라 네모 또는 동그라미 (하나만)
        if action in ("circle",):
            # 동그라미 보더
            layers.append(circle(
                f"lyr.shp.{step_id}-border", cx, cy,
                stage["stageW"], stage["stageH"],
                in_point=step_start, out_point=9999.0, index=idx,
            ))
            # 색상 덮어쓰기
            layers[-1]["shapes"][0]["stroke"]["color"] = color
            layers[-1]["shapes"][0]["stroke"]["width"] = 5
        else:
            # 네모 보더
            layers.append(annotation_border(
                f"lyr.shp.{step_id}-border",
                stage["stageX"], stage["stageY"],
                stage["stageW"], stage["stageH"],
                feedback_type=fa.get("feedback_type", "praise"),
                trim_duration=_BORDER_DRAW_DURATION,
                in_point=step_start,
                out_point=9999.0,
                index=idx,
            ))
            # 색상 덮어쓰기
            layers[-1]["shapes"][0]["stroke"]["color"] = color
            layers[-1]["shapes"][0]["stroke"]["width"] = 5
        idx -= 1

        # 2. 체크/X 마크 (보더 완성 후, 동그라미일 때는 스킵)
        mark_in = step_start + _BORDER_DRAW_DURATION
        if action == "checkmark":
            layers.append(checkmark(f"lyr.shp.{step_id}-mark", cx, cy,
                                     in_point=mark_in, out_point=9999.0, index=idx))
            layers[-1]["shapes"][0]["stroke"]["color"] = color
            idx -= 1
        elif action in ("x_mark", "eraser_correction"):
            layers.append(x_mark(f"lyr.shp.{step_id}-mark", cx, cy,
                                  in_point=mark_in, out_point=9999.0, index=idx))
            layers[-1]["shapes"][0]["stroke"]["color"] = color
            idx -= 1

        # 3. 텍스트
        text_in = mark_in + _MARK_APPEAR_DURATION
        if display_text:
            if placement == "empty_space":
                space = _find_best_space(vision, hw_id)
                if space:
                    s = transform.to_stage(space["bbox"])
                    tx, ty = s["stageX"], s["stageY"]
                else:
                    tx = stage["stageX"] + stage["stageW"] + 30
                    ty = stage["stageY"]
            else:
                tx = stage["stageX"] + stage["stageW"] + 30
                ty = stage["stageY"]

            # 겹침 방지
            for p in placed:
                if abs(tx - p["x"]) < 100 and ty < p["y"] + p["h"] + _TEXT_GAP:
                    ty = p["y"] + p["h"] + _TEXT_GAP

            if action == "eraser_correction" and correction_text:
                layers.append(correction_layer(
                    f"lyr.txt.{step_id}", correction_text, tx, ty,
                    color=color, in_point=text_in, out_point=9999.0, index=idx,
                ))
            else:
                layers.append(comment_layer(
                    f"lyr.txt.{step_id}", display_text, tx, ty,
                    color=color, in_point=text_in, out_point=9999.0, index=idx,
                ))
            idx -= 1
            placed.append({"x": tx, "y": ty, "w": 400, "h": 50 * 1.4})

        # 마커 -- TTS 재생 시점은 시각 애니메이션(보더+마크) 이후
        tts_start = step_start + _BORDER_DRAW_DURATION + _MARK_APPEAR_DURATION
        step_duration = _BORDER_DRAW_DURATION + _MARK_APPEAR_DURATION + tts_duration + _TTS_TAIL_PADDING
        markers.append({
            "id": f"mrk.{step_id}",
            "time": tts_start,
            "duration": tts_duration + _TTS_TAIL_PADDING,
            "comment": display_text,
            "parameters": {
                "voiceScript": step.get("voice_text", ""),
                "visualScript": display_text,
                "speak_id": tts_info.get("speak_id", ""),
                "annotation_type": action,
                "feedback_type": fa.get("feedback_type", "praise"),
            },
        })

        current_time = step_start + step_duration + _GAP_BETWEEN_STEPS

    return {
        "id": comp_id,
        "name": fa.get("id", ""),
        "role": "feedback",
        "width": VIEWPORT_WIDTH,
        "height": VIEWPORT_HEIGHT,
        "frameRate": PLAYBACK_FPS,
        "duration": current_time + _COMP_TAIL_PADDING,
        "bgColor": "#FFFFFF",
        "markers": markers,
        "layers": layers,
    }


def _build_solution_comp(
    solution_steps: list[dict],
    vision: dict,
    transform: StageTransform,
    tts: dict[str, dict],
) -> dict[str, Any]:
    """solution_steps -> 해설 comp (보더 없음, TTS 순차)."""
    layers = [_build_student_image_layer(transform)]
    markers = []
    current_time = 0.0
    idx = 8

    # 해설 텍스트: 가장 넓은 빈 공간의 60% 너비 영역에 배치
    spaces = vision.get("empty_spaces", [])
    sorted_spaces = sorted(spaces, key=lambda s: s["bbox"][2] * s["bbox"][3], reverse=True)

    if sorted_spaces:
        sp = sorted_spaces[0]
        sp_x, sp_y, sp_w, sp_h = sp["bbox"]
        # 빈 공간 너비의 60% 중앙에 배치
        usable_w = sp_w * 0.5
        base_x = round(sp_x + (sp_w - usable_w) / 2)
        base_y = round(sp_y + 20)
    else:
        base_x = round(transform.image_stage_x + transform.image_stage_w + 40)
        base_y = round(transform.image_stage_y)

    line_height = 50 * 1.4 + _TEXT_GAP
    current_y = base_y

    for i, sol in enumerate(solution_steps):
        sol_id = sol["id"]
        display_text = sol.get("display_text", "")
        tts_info = tts.get(sol_id, {})
        tts_duration = tts_info.get("duration", 3.0)

        step_start = current_time

        if display_text:
            # 문장 단위로 분리하여 각각 TextLayer
            sentences = [s.strip() for s in display_text.replace("\\n", "\n").split("\n") if s.strip()]
            if not sentences:
                sentences = [display_text]

            for si, sentence in enumerate(sentences):
                layers.append(continuation_layer(
                    f"lyr.txt.{sol_id}-L{si+1}" if len(sentences) > 1 else f"lyr.txt.{sol_id}",
                    sentence,
                    base_x, current_y,
                    color=_COLORS.get("continuation"),
                    in_point=step_start + si * 0.15,
                    out_point=9999.0,
                    index=idx,
                ))
                idx -= 1
                current_y += line_height

        # 마커
        markers.append({
            "id": f"mrk.{sol_id}",
            "time": step_start,
            "duration": tts_duration + _TTS_TAIL_PADDING,
            "comment": display_text,
            "parameters": {
                "voiceScript": sol.get("voice_text", ""),
                "visualScript": display_text,
                "speak_id": tts_info.get("speak_id", ""),
                "annotation_type": "text_write",
                "feedback_type": "solution_continuation",
            },
        })

        # 다음 스텝: 이 TTS가 끝나면 시작
        current_time = step_start + tts_duration + _TTS_TAIL_PADDING + _GAP_BETWEEN_STEPS

    return {
        "id": "cmp.sol",
        "name": "해설 풀이",
        "role": "continuation",
        "width": VIEWPORT_WIDTH,
        "height": VIEWPORT_HEIGHT,
        "frameRate": PLAYBACK_FPS,
        "duration": current_time + _COMP_TAIL_PADDING,
        "bgColor": "#FFFFFF",
        "markers": markers,
        "layers": layers,
    }


def run(
    *,
    vision: dict[str, Any],
    feedback: dict[str, Any],
    run_dir: Path,
) -> dict[str, Any]:
    """TTS 합성 + 레이어 생성 + 번들 조립."""

    transform = StageTransform(
        vision["original_width"],
        vision["original_height"],
    )

    # 1. TTS 전체 합성
    log.info("TTS synthesizing...")
    tts = _synthesize_all(feedback)
    log.info("TTS complete: %d items", len(tts))

    # TTS 결과 저장
    tts_path = run_dir / "03-tts.json"
    tts_save = {k: {kk: vv for kk, vv in v.items()} for k, v in tts.items()}
    tts_path.write_text(json.dumps(tts_save, ensure_ascii=False, indent=2), encoding="utf-8")

    # 2. 첨삭 comp 빌드
    compositions = []
    for i, fa in enumerate(feedback.get("feedback_areas", [])):
        comp = _build_feedback_comp(fa, vision, transform, tts, i + 1)
        compositions.append(comp)

    # 3. 해설 comp 빌드
    sol_steps = feedback.get("solution_steps", [])
    if sol_steps:
        sol_comp = _build_solution_comp(sol_steps, vision, transform, tts)
        compositions.append(sol_comp)

    # 4. 번들 조립
    bundle = build_bundle(
        ingest=vision,
        feedback=feedback,
        tts_results=tts,
        compositions=compositions,
    )

    out_path = run_dir / "feedback-bundle.json"
    out_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 03 complete -- %d compositions -> %s", len(compositions), out_path)
    return bundle
