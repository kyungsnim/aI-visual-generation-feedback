"""CLI 진입점 -- python -m pipeline <image_path>

사용법:
    python -m pipeline data/input/sample.jpg
    python -m pipeline /path/to/student_solution.png
"""

from __future__ import annotations

import argparse
import logging
import sys

from pipeline.runner import run_pipeline


def main() -> None:
    parser = argparse.ArgumentParser(
        description="학생 풀이 이미지 첨삭 파이프라인",
    )
    parser.add_argument(
        "image_path",
        help="학생 풀이 이미지 파일 경로 (jpg, png, webp)",
    )
    parser.add_argument(
        "--log-level",
        default="INFO",
        choices=["DEBUG", "INFO", "WARNING", "ERROR"],
        help="로깅 레벨 (기본: INFO)",
    )

    args = parser.parse_args()

    logging.basicConfig(
        level=getattr(logging, args.log_level),
        format="%(asctime)s %(name)-30s %(levelname)-5s %(message)s",
        datefmt="%H:%M:%S",
    )

    try:
        bundle = run_pipeline(image_path=args.image_path)
        comps = bundle.get("project", {}).get("compositions", [])
        print(f"\nComplete: {len(comps)} compositions generated.")
    except Exception as e:
        logging.getLogger(__name__).error("Pipeline failed: %s", e, exc_info=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
