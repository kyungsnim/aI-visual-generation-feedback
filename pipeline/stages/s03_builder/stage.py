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

from pipeline.config import VIEWPORT_WIDTH, VIEWPORT_HEIGHT, PLAYBACK_FPS, THEME_DIR, DATA_DIR

from .tts_client import synthesize_batch
from .coord_transform import StageTransform
from .shape_factory import x_mark, checkmark, circle, underline, annotation_border
from .text_factory import comment_layer, correction_layer, continuation_layer
from .bundle_builder import build_bundle

log = logging.getLogger(__name__)

_BORDER_DRAW_DURATION = 0.6
_MARK_APPEAR_DURATION = 0.3
_GAP_BETWEEN_STEPS = 0.3
_COMP_TAIL_PADDING = 1.5
_TTS_TAIL_PADDING = 1.0  # TTS 오디오 끝이 잘리지 않도록 여유 시간
_TEXT_GAP = 40
# 시각 자료 기본값 (config.json의 visualAid에서 오버라이드 가능)
_VISUAL_AID_GAP = 20
_VISUAL_AID_MAX_WIDTH = 500
_VISUAL_AID_MAX_HEIGHT = 400

# 피드백 타입별 색상 -- config.json의 text 설정에서 로드
def _load_feedback_colors() -> dict[str, str]:
    """테마에서 피드백 타입별 색상을 로드한다."""
    config_path = THEME_DIR / "feedback" / "config.json"
    comment_color = "#4CAF50"
    correction_color = "#EF5350"
    continuation_color = "#42A5F5"
    if config_path.exists():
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


def _resolve_footage_link(raw_path: str) -> str:
    """footage 링크를 뷰어에서 접근 가능한 URL로 변환한다.

    S3 URL(https://)은 그대로 반환.
    로컬 경로는 /assets/ 프리픽스로 변환 (Vite 미들웨어가 서빙).
    """
    if raw_path.startswith("http://") or raw_path.startswith("https://"):
        return raw_path
    # 로컬 경로: data/ 하위 상대경로로 변환 -> /assets/{relative}
    data_prefix = str(DATA_DIR)
    if raw_path.startswith(data_prefix):
        rel = raw_path[len(data_prefix):]
        return f"/assets{rel}"
    return raw_path


def _build_visual_aid_item(step_id: str, va: dict[str, Any]) -> dict[str, Any]:
    """visual_aid.generated 정보로 FootageItem을 생성한다."""
    gen = va["generated"]
    item_id = f"itm.{step_id}-visual"
    return {
        "id": item_id,
        "type": "FootageItem",
        "name": f"{step_id}-{gen['footage_type']}",
        "link": _resolve_footage_link(gen["local_path"]),
        "size": gen.get("size", [600, 400]),
    }


def _build_visual_aid_layer(
    step_id: str,
    va: dict[str, Any],
    x: float,
    y: float,
    in_point: float,
    index: int,
) -> tuple[dict[str, Any], float]:
    """visual_aid에 대한 AVLayer와 차지하는 높이를 반환한다."""
    gen = va["generated"]
    item_id = f"itm.{step_id}-visual"
    orig_w, orig_h = gen.get("size", [600, 400])

    # 최대 크기 내에서 aspect ratio 유지하며 축소
    scale = min(_VISUAL_AID_MAX_WIDTH / orig_w, _VISUAL_AID_MAX_HEIGHT / orig_h, 1.0)
    display_w = orig_w * scale
    display_h = orig_h * scale
    scale_pct = scale * 100

    # 위치: 왼쪽 상단 기준 (AE는 앵커 기준이므로 center로 변환)
    cx = x + display_w / 2
    cy = y + display_h / 2

    layer = {
        "id": f"lyr.av.{step_id}-visual",
        "type": "AVLayer",
        "matchName": "ADBE AV Layer",
        "source": item_id,
        "sourceItemId": item_id,
        "index": index,
        "inPoint": in_point,
        "outPoint": 9999.0,
        "properties": {
            "transform": {
                "position": {"value": [round(cx, 1), round(cy, 1), 0]},
                "scale": {"value": [round(scale_pct, 2), round(scale_pct, 2), 100]},
                "opacity": {"value": 100},
            },
        },
    }
    return layer, display_h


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
    footage_items: list[dict[str, Any]],
) -> dict[str, Any]:
    """solution_steps -> 해설 comp (보더 없음, TTS 순차).

    Args:
        footage_items: 시각 자료 FootageItem을 수집할 리스트 (in-place 추가)
    """
    layers = [_build_student_image_layer(transform)]
    markers = []
    current_time = 0.0
    idx = 8

    # 해설 텍스트: 가장 넓은 빈 공간의 왼쪽 상단에서 시작
    spaces = vision.get("empty_spaces", [])
    sorted_spaces = sorted(spaces, key=lambda s: s["bbox"][2] * s["bbox"][3], reverse=True)

    if sorted_spaces:
        sp = sorted_spaces[0]
        sp_x, sp_y, sp_w, sp_h = sp["bbox"]
        base_x = round(sp_x + 15)
        base_y = round(sp_y + 15)
    else:
        base_x = round(transform.image_stage_x + transform.image_stage_w + 40)
        base_y = round(transform.image_stage_y)

    line_height = 50 * 1.4 + _TEXT_GAP
    current_y = base_y
    _COL_BOTTOM = VIEWPORT_HEIGHT - 40  # 하단 여백
    _COL_SHIFT_X = 500                  # 다음 열로 넘어갈 때 X 이동량

    _VISUAL_TEXT_GAP = 20  # 푸티지와 텍스트 사이 가로 간격

    for i, sol in enumerate(solution_steps):
        sol_id = sol["id"]
        display_text = sol.get("display_text", "")
        va = sol.get("visual_aid")
        has_visual = va and va.get("generated")
        tts_info = tts.get(sol_id, {})
        tts_duration = tts_info.get("duration", 3.0)

        step_start = current_time

        # 이 step이 차지할 높이를 미리 계산
        step_height = 0
        va_display_w = 0
        va_display_h = 0
        if has_visual:
            gen = va["generated"]
            orig_w, orig_h = gen.get("size", [600, 400])
            va_scale = min(_VISUAL_AID_MAX_WIDTH / orig_w, _VISUAL_AID_MAX_HEIGHT / orig_h, 1.0)
            va_display_w = orig_w * va_scale
            va_display_h = orig_h * va_scale

        if display_text:
            sentences = [s.strip() for s in display_text.replace("\\n", "\n").split("\n") if s.strip()]
            if not sentences:
                sentences = [display_text]
            text_block_height = line_height * len(sentences)
        else:
            sentences = []
            text_block_height = 0

        if has_visual:
            # 좌우 배치: 높이는 둘 중 큰 쪽
            step_height = max(va_display_h, text_block_height) + _TEXT_GAP
        else:
            step_height = text_block_height

        # 뷰포트 하단을 넘으면 오른쪽 열로 이동
        if current_y + step_height > _COL_BOTTOM and current_y > base_y:
            base_x += _COL_SHIFT_X
            current_y = base_y

        # 시각 자료가 있으면: 왼쪽=푸티지, 오른쪽=텍스트
        visual_item_id = None
        if has_visual:
            # FootageItem 수집
            fi = _build_visual_aid_item(sol_id, va)
            footage_items.append(fi)
            visual_item_id = fi["id"]

            # 푸티지 AVLayer (왼쪽)
            visual_in = step_start + 0.3 if display_text else step_start
            av_layer, av_height = _build_visual_aid_layer(
                sol_id, va, base_x, current_y,
                in_point=visual_in, index=idx,
            )
            layers.append(av_layer)
            idx -= 1

            # 텍스트는 푸티지 오른쪽에 배치
            text_x = base_x + va_display_w + _VISUAL_TEXT_GAP
        else:
            text_x = base_x

        if sentences:
            text_y = current_y
            for si, sentence in enumerate(sentences):
                layers.append(continuation_layer(
                    f"lyr.txt.{sol_id}-L{si+1}" if len(sentences) > 1 else f"lyr.txt.{sol_id}",
                    sentence,
                    text_x, text_y,
                    color=_COLORS.get("continuation"),
                    in_point=step_start + si * 0.15,
                    out_point=9999.0,
                    index=idx,
                ))
                idx -= 1
                text_y += line_height

        current_y += step_height

        # 마커
        marker_params: dict[str, Any] = {
            "voiceScript": sol.get("voice_text", ""),
            "visualScript": display_text,
            "speak_id": tts_info.get("speak_id", ""),
            "annotation_type": "text_write",
            "feedback_type": "solution_continuation",
        }
        if visual_item_id:
            marker_params["visual_aid_item"] = visual_item_id

        markers.append({
            "id": f"mrk.{sol_id}",
            "time": step_start,
            "duration": tts_duration + _TTS_TAIL_PADDING,
            "comment": display_text,
            "parameters": marker_params,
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
    footage_items: list[dict[str, Any]] = []
    for i, fa in enumerate(feedback.get("feedback_areas", [])):
        comp = _build_feedback_comp(fa, vision, transform, tts, i + 1)
        compositions.append(comp)

    # 3. 해설 comp 빌드
    sol_steps = feedback.get("solution_steps", [])
    if sol_steps:
        sol_comp = _build_solution_comp(sol_steps, vision, transform, tts, footage_items)
        compositions.append(sol_comp)

    # 4. 번들 조립
    bundle = build_bundle(
        ingest=vision,
        feedback=feedback,
        tts_results=tts,
        compositions=compositions,
        footage_items=footage_items if footage_items else None,
    )

    out_path = run_dir / "feedback-bundle.json"
    out_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 03 complete -- %d compositions -> %s", len(compositions), out_path)
    return bundle
