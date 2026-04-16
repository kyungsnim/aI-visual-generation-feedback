"""Stage 01: Ingest -- 학생 풀이 이미지를 로드하고 메타데이터를 추출한다.

처리 흐름:
  1. 이미지 파일 경로를 받아 존재 여부 확인
  2. Pillow로 원본 크기(width, height) 추출
  3. base64 인코딩 (Gemini vision API 전송용)
  4. MIME 타입 결정
  5. 원본 이미지를 run_dir에 복사
  6. 01-ingest.json 저장

출력: 01-ingest.json
  - image_path: 복사된 이미지 경로
  - original_width, original_height: 원본 크기
  - mime_type: image/jpeg 또는 image/png
  - image_base64: base64 인코딩된 이미지 데이터
"""

from __future__ import annotations

import base64
import json
import logging
import shutil
from pathlib import Path
from typing import Any

from PIL import Image

log = logging.getLogger(__name__)

_MIME_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def run(*, image_path: str, run_dir: Path) -> dict[str, Any]:
    """이미지를 로드하고 메타데이터를 추출한다."""
    src = Path(image_path)
    if not src.exists():
        raise FileNotFoundError(f"이미지 파일을 찾을 수 없습니다: {src}")

    ext = src.suffix.lower()
    mime_type = _MIME_TYPES.get(ext)
    if not mime_type:
        raise ValueError(f"지원하지 않는 이미지 형식: {ext}")

    # 원본 크기 추출
    with Image.open(src) as img:
        width, height = img.size

    # base64 인코딩
    raw_bytes = src.read_bytes()
    img_b64 = base64.b64encode(raw_bytes).decode("ascii")

    # run_dir에 복사
    run_dir.mkdir(parents=True, exist_ok=True)
    dst = run_dir / f"original{ext}"
    shutil.copy2(src, dst)

    result: dict[str, Any] = {
        "image_path": str(dst),
        "original_width": width,
        "original_height": height,
        "mime_type": mime_type,
        "image_base64": img_b64,
    }

    out_path = run_dir / "01-ingest.json"
    # base64는 너무 크므로 저장 시 제외
    save_data = {k: v for k, v in result.items() if k != "image_base64"}
    out_path.write_text(json.dumps(save_data, ensure_ascii=False, indent=2), encoding="utf-8")

    log.info("Stage 01 complete -- %dx%d %s -> %s", width, height, mime_type, out_path)
    return result
