"""FastAPI 서버 -- 웹 학습장에서 이미지를 받아 파이프라인을 실행하고 번들 JSON을 반환한다.

엔드포인트:
  POST /api/feedback  (multipart/form-data, field: image)
    -> 파이프라인 S1~S3 실행
    -> feedback-bundle.json 반환

실행:
  pip install fastapi uvicorn python-multipart
  uvicorn pipeline.api:app --host 0.0.0.0 --port 8200
"""

from __future__ import annotations

import logging
import tempfile
import time
from pathlib import Path

try:
    from fastapi import FastAPI, UploadFile, File, HTTPException
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import JSONResponse
except ImportError as e:
    raise ImportError(
        "FastAPI 의존성이 필요합니다: pip install fastapi uvicorn python-multipart"
    ) from e

import base64
import mimetypes

from pipeline.runner import run_pipeline

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(message)s")
log = logging.getLogger(__name__)

app = FastAPI(title="AI Feedback Pipeline API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/api/feedback")
async def generate_feedback(image: UploadFile = File(...)):
    """이미지를 받아 파이프라인을 실행하고 feedback-bundle.json을 반환한다."""

    if not image.content_type or not image.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="image file required (jpg/png)")

    ext = ".png" if "png" in (image.content_type or "") else ".jpg"

    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        content = await image.read()
        tmp.write(content)
        tmp_path = tmp.name

    log.info("Received image: %s (%d bytes) -> %s", image.filename, len(content), tmp_path)

    # 디버그: 캡처 이미지를 data/input/에 복사해서 확인 가능하게
    debug_path = Path(__file__).resolve().parent.parent / "data" / "input" / "latest-capture.png"
    debug_path.parent.mkdir(parents=True, exist_ok=True)
    debug_path.write_bytes(content)
    log.info("Debug capture saved: %s", debug_path)

    t0 = time.time()
    try:
        bundle = run_pipeline(image_path=tmp_path)
    except Exception as e:
        log.error("Pipeline failed: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"pipeline_error: {e}") from e
    finally:
        Path(tmp_path).unlink(missing_ok=True)

    elapsed = time.time() - t0
    comp_count = len(bundle.get("project", {}).get("compositions", []))
    log.info("Pipeline complete: %.1fs, %d compositions", elapsed, comp_count)

    # 번들 내 items의 로컬 파일 경로를 base64 data URL로 변환.
    # 브라우저가 파이프라인 서버의 로컬 파일에 접근할 수 없으므로 인라인 필수.
    _inline_items(bundle)

    return JSONResponse(content=bundle)


def _inline_items(bundle: dict) -> None:
    """번들의 items[].link를 base64 data URL로 변환한다."""
    from pipeline.config import ROOT_DIR

    items = bundle.get("project", {}).get("items", [])
    for item in items:
        link = item.get("link", "")
        if not link or link.startswith("data:"):
            continue

        file_path = Path(link)
        # 상대 경로면 프로젝트 루트 기준으로 해석
        if not file_path.is_absolute():
            file_path = ROOT_DIR / file_path

        if not file_path.is_file():
            log.warning("Item file not found, skipping: %s (resolved: %s)", link, file_path)
            continue

        mime = mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"
        data = file_path.read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        item["link"] = f"data:{mime};base64,{b64}"
        log.info("Inlined item %s (%s, %d bytes)", item.get("id"), mime, len(data))
