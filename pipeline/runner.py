"""파이프라인 오케스트레이터 -- 3단계 파이프라인을 순차 실행한다.

실행 흐름:
    S1 Vision+Ingest -> S2 Feedback -> S3 Builder(TTS+Layer+Bundle)

주요 함수:
  - run_pipeline(): 이미지 경로를 받아 전체 파이프라인 실행
"""

from __future__ import annotations

import logging
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from pipeline.config import OUTPUT_DIR
from pipeline.stages.s01_vision import stage as s01_vision
from pipeline.stages.s02_feedback import stage as s02_feedback
from pipeline.stages.s02b_footage import stage as s02b_footage
from pipeline.stages.s03_builder import stage as s03_builder

log = logging.getLogger(__name__)


def run_pipeline(*, image_path: str) -> dict[str, Any]:
    """전체 파이프라인을 순차 실행한다."""
    now = datetime.now()
    run_dir = OUTPUT_DIR / now.strftime("%Y-%m-%d") / now.strftime("%H-%M-%S")
    run_dir.mkdir(parents=True, exist_ok=True)

    log.info("Pipeline start -- image=%s  run_dir=%s", image_path, run_dir)
    t0 = time.time()

    # S1: Vision + Ingest
    log.info("--- Stage 1: Vision + Ingest ---")
    t1 = time.time()
    vision = s01_vision.run(image_path=image_path, run_dir=run_dir)
    log.info("S1 done (%.1fs)", time.time() - t1)

    # S2: Feedback
    log.info("--- Stage 2: Feedback ---")
    t2 = time.time()
    feedback = s02_feedback.run(vision=vision, run_dir=run_dir)
    log.info("S2 done (%.1fs)", time.time() - t2)

    # S2.5: Footage (SVG/이미지 생성)
    log.info("--- Stage 2.5: Footage ---")
    t2b = time.time()
    feedback = s02b_footage.run(vision=vision, feedback=feedback, run_dir=run_dir)
    log.info("S2.5 done (%.1fs)", time.time() - t2b)

    # S3: Builder (TTS + Layer + Bundle)
    log.info("--- Stage 3: Builder ---")
    t3 = time.time()
    bundle = s03_builder.run(vision=vision, feedback=feedback, run_dir=run_dir)
    log.info("S3 done (%.1fs)", time.time() - t3)

    elapsed = time.time() - t0
    log.info("Pipeline complete -- %.1fs total, %d comps -> %s",
             elapsed, len(bundle.get("project", {}).get("compositions", [])),
             run_dir / "feedback-bundle.json")

    return bundle
