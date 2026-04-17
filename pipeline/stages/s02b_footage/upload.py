"""S3 업로드 -- 생성된 footage 에셋을 S3에 업로드하고 공개 URL을 반환한다."""

from __future__ import annotations

import logging
import mimetypes
from pathlib import Path

from pipeline.config import (
    S3_BUCKET,
    S3_REGION,
    S3_FOOTAGE_PREFIX,
    AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY,
)

log = logging.getLogger(__name__)

# footage_type -> S3 하위 디렉터리
_TYPE_DIR = {
    "image": "image",
    "svg": "svg",
    "video": "video",
}


def upload_to_s3(
    *,
    local_path: Path,
    footage_type: str,
    footage_id: str,
) -> str:
    """로컬 파일을 S3에 업로드하고 public URL을 반환한다.

    Args:
        local_path: 업로드할 로컬 파일 경로
        footage_type: "image" | "svg" | "video"
        footage_id: DB footage_id (파일명으로 사용)

    Returns:
        업로드된 파일의 public URL
    """
    import boto3

    ext = local_path.suffix  # .png, .svg, .mp4
    subdir = _TYPE_DIR.get(footage_type, footage_type)
    s3_key = f"{S3_FOOTAGE_PREFIX}/{subdir}/{footage_id}{ext}"

    content_type = mimetypes.guess_type(str(local_path))[0] or "application/octet-stream"

    s3_client = boto3.client(
        "s3",
        region_name=S3_REGION,
        aws_access_key_id=AWS_ACCESS_KEY_ID or None,
        aws_secret_access_key=AWS_SECRET_ACCESS_KEY or None,
    )

    log.info("S3 업로드  %s -> s3://%s/%s", local_path.name, S3_BUCKET, s3_key)

    s3_client.upload_file(
        Filename=str(local_path),
        Bucket=S3_BUCKET,
        Key=s3_key,
        ExtraArgs={"ContentType": content_type},
    )

    url = f"https://{S3_BUCKET}.s3.{S3_REGION}.amazonaws.com/{s3_key}"
    log.info("S3 업로드 완료  %s", url)
    return url
