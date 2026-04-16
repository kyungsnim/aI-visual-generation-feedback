"""S2.5 Footage 생성 -- visual_aid가 있는 step에 대해 SVG/이미지를 생성한다.

S2(Feedback)와 S3(Builder) 사이에서 실행된다.
두 가지 트리거를 처리한다:
  1. question_diagram 참조 (source_id) -- S1에서 감지된 문항 그림을 재현 + annotation
  2. LLM 독자 판단 (description) -- S2 LLM이 직접 요청한 시각 자료

처리 흐름:
  1. DB에서 유사 에셋 검색 (유사도 >= threshold 이면 재사용)
  2. 없으면 새로 생성
  3. 생성 성공 시 S3 업로드 + DB upsert
  4. 생성 실패 시 visual_aid 제거 (텍스트 fallback)
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pipeline.config import THEME_DIR, FOOTAGE_DB_DIR

log = logging.getLogger(__name__)

_VALID_TYPES = {"svg", "image_object"}


def _load_theme_config() -> dict[str, Any]:
    """feedback 테마 설정을 로드한다."""
    config_path = THEME_DIR / "feedback" / "config.json"
    if config_path.exists():
        return json.loads(config_path.read_text(encoding="utf-8"))
    return {}


def _load_footage_theme() -> dict[str, Any]:
    """02b-footage.json에서 footage 생성 테마(SVG 토큰 등)를 로드한다."""
    path = THEME_DIR / "feedback" / "02b-footage.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {}


def _load_footage_dbs() -> dict[str, list[dict]]:
    """footage DB JSON 파일들을 로드한다."""
    dbs: dict[str, list[dict]] = {}
    for name in ("image_db", "svg_db"):
        path = FOOTAGE_DB_DIR / f"{name}.json"
        if path.exists():
            dbs[name] = json.loads(path.read_text(encoding="utf-8"))
        else:
            dbs[name] = []
    return dbs


def _build_diagram_index(vision: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """question_diagrams를 id -> dict 인덱스로 변환한다."""
    index: dict[str, dict[str, Any]] = {}
    for qd in vision.get("question_diagrams", []):
        qd_id = qd.get("id", "")
        if qd_id:
            index[qd_id] = qd
    return index


def _resolve_description(
    va: dict[str, Any],
    diagram_index: dict[str, dict[str, Any]],
) -> str:
    """visual_aid의 최종 description을 결정한다.

    source_id가 있으면 원본 diagram description + annotation을 합친다.
    없으면 va["description"]을 그대로 사용한다.
    """
    source_id = va.get("source_id")
    if source_id and source_id in diagram_index:
        qd = diagram_index[source_id]
        base_desc = qd.get("description", "")
        annotation = va.get("annotation", "")
        if annotation:
            return f"{base_desc}\n\n추가 표시: {annotation}"
        return base_desc

    return va.get("description", "")


def _collect_visual_tasks(
    feedback: dict[str, Any],
    diagram_index: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """feedback에서 visual_aid가 있는 모든 step/sol을 수집한다."""
    tasks: list[dict[str, Any]] = []

    for sol in feedback.get("solution_steps", []):
        va = sol.get("visual_aid")
        if va and va.get("type") in _VALID_TYPES:
            tasks.append({
                "ref_id": sol["id"],
                "visual_aid": va,
                "source": sol,
                "description": _resolve_description(va, diagram_index),
            })

    for fa in feedback.get("feedback_areas", []):
        for step in fa.get("steps", []):
            va = step.get("visual_aid")
            if va and va.get("type") in _VALID_TYPES:
                tasks.append({
                    "ref_id": step["id"],
                    "visual_aid": va,
                    "source": step,
                    "description": _resolve_description(va, diagram_index),
                })

    return tasks


def _find_unreferenced_diagrams(
    feedback: dict[str, Any],
    diagram_index: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """S2 LLM이 참조하지 않은 question_diagram을 찾는다."""
    referenced_ids: set[str] = set()

    for sol in feedback.get("solution_steps", []):
        va = sol.get("visual_aid")
        if va and va.get("source_id"):
            referenced_ids.add(va["source_id"])

    for fa in feedback.get("feedback_areas", []):
        for step in fa.get("steps", []):
            va = step.get("visual_aid")
            if va and va.get("source_id"):
                referenced_ids.add(va["source_id"])

    unreferenced = []
    for qd_id, qd in diagram_index.items():
        if qd_id not in referenced_ids:
            unreferenced.append(qd)

    return unreferenced


def run(
    *,
    vision: dict[str, Any],
    feedback: dict[str, Any],
    run_dir: Path,
) -> dict[str, Any]:
    """visual_aid가 있는 항목에 대해 footage를 생성하고 feedback을 보강한다.

    처리 흐름:
      1. DB에서 유사 에셋 검색 (매칭 시 재사용)
      2. 없으면 새로 생성
      3. S3 업로드 + DB upsert
      4. 실패 시 visual_aid 제거 (텍스트 fallback)
    """
    diagram_index = _build_diagram_index(vision)
    tasks = _collect_visual_tasks(feedback, diagram_index)

    # S2가 참조하지 않은 문항 그림이 있으면 자동 생성 태스크 추가
    unreferenced = _find_unreferenced_diagrams(feedback, diagram_index)
    for qd in unreferenced:
        qd_id = qd["id"]
        auto_step = {
            "id": f"auto-{qd_id}",
            "voice_text": "",
            "display_text": "",
            "visual_aid": {
                "type": "svg",
                "source_id": qd_id,
            },
        }
        feedback.setdefault("solution_steps", []).insert(0, auto_step)
        tasks.insert(0, {
            "ref_id": f"auto-{qd_id}",
            "visual_aid": auto_step["visual_aid"],
            "source": auto_step,
            "description": qd.get("description", ""),
        })
        log.info("문항 그림 %s 미참조 -- 자동 재현 step 추가", qd_id)

    if not tasks:
        log.info("visual_aid 없음 -- footage 생성 건너뜀")
        return feedback

    log.info("visual_aid %d건 발견 -- footage 생성 시작", len(tasks))
    theme_config = _load_theme_config()
    footage_theme = _load_footage_theme()
    svg_theme = footage_theme.get("svg", {})
    search_threshold = theme_config.get("footageGeneration", {}).get("searchThreshold", 0.75)

    # 지연 임포트
    from .generators import svg as svg_gen
    from .generators import image_object as img_obj_gen
    from .db_search import search_footage
    from .db_upsert import upsert_entry, next_footage_id
    from .upload import upload_to_s3

    dbs = _load_footage_dbs()

    generated_count = 0
    for task in tasks:
        va = task["visual_aid"]
        va_type = va["type"]
        description = task["description"]
        ref_id = task["ref_id"]

        # footage_type 결정 (visual_aid type -> DB footage_type)
        footage_type = "svg" if va_type == "svg" else "image"
        kind = "object" if va_type == "image_object" else None

        log.info("  [%s] %s: %s", ref_id, va_type, description[:60])

        # 1. DB 검색
        match = search_footage(
            description=description,
            footage_type=footage_type,
            kind=kind,
            dbs=dbs,
            threshold=search_threshold,
        )

        if match:
            # DB 매칭 성공 -- 기존 에셋 재사용
            va["generated"] = {
                "local_path": match.get("link", ""),
                "format": match.get("format", "svg"),
                "size": match.get("size", [600, 400]),
                "footage_type": footage_type,
                "footage_id": match.get("footage_id", ""),
                "from_db": True,
            }
            generated_count += 1
            log.info("  -> DB 재사용: %s", match.get("footage_id"))
            continue

        # 2. 새로 생성
        result = None
        try:
            if va_type == "svg":
                result = svg_gen.generate(
                    description=description,
                    theme_config=theme_config,
                    run_dir=run_dir,
                    item_id=ref_id,
                    svg_theme=svg_theme if svg_theme else None,
                )
            elif va_type == "image_object":
                result = img_obj_gen.generate(
                    description=description,
                    theme_config=theme_config,
                    run_dir=run_dir,
                )
        except Exception:
            log.exception("footage 생성 중 예외: %s", ref_id)

        if not result:
            log.warning("  -> 생성 실패, visual_aid 제거 (텍스트 fallback): %s", ref_id)
            if "visual_aid" in task["source"]:
                del task["source"]["visual_aid"]
            if ref_id.startswith("auto-"):
                sol_steps = feedback.get("solution_steps", [])
                feedback["solution_steps"] = [s for s in sol_steps if s["id"] != ref_id]
            continue

        # 3. S3 업로드 + DB upsert
        footage_id = next_footage_id(footage_type, kind)

        # 파일 이름 변경
        final_name = f"{footage_id}{result.local_path.suffix}"
        final_path = result.local_path.parent / final_name
        result.local_path.rename(final_path)

        link = ""
        try:
            link = upload_to_s3(
                local_path=final_path,
                footage_type=footage_type,
                footage_id=footage_id,
            )
        except Exception:
            log.warning("S3 업로드 실패 -- 로컬 경로 사용: %s", ref_id)
            link = str(final_path)

        # DB upsert
        db_entry = {
            "footage_id": footage_id,
            "footage_type": footage_type,
            "kind": kind,
            "description": description,
            "format": result.format,
            "link": link,
            "size": result.size,
        }
        try:
            upsert_entry(footage_type=footage_type, entry=db_entry)
        except Exception:
            log.warning("DB upsert 실패: %s", ref_id)

        va["generated"] = {
            "local_path": link,
            "format": result.format,
            "size": result.size,
            "footage_type": footage_type,
            "footage_id": footage_id,
            "from_db": False,
        }
        generated_count += 1
        log.info("  -> 생성 성공: %s (%s)", footage_id,
                 f"{result.size[0]:.0f}x{result.size[1]:.0f}" if result.size else "?")

    # 결과 저장
    out_path = run_dir / "02b-footage.json"
    out_path.write_text(
        json.dumps(feedback, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    log.info("footage 생성 완료: %d/%d 성공 -> %s", generated_count, len(tasks), out_path)

    return feedback
