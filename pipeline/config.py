"""파이프라인 전역 설정값 관리.

프로젝트 루트의 dev.env 파일에서 환경변수를 로드하며, 다음 설정을 제공한다:
  - 경로: ROOT_DIR, DATA_DIR, INPUT_DIR, OUTPUT_DIR, THEME_DIR, PROMPTS_DIR
  - Gemini LLM: API 키, 모델명, temperature, thinking 예산, 타임아웃, 최대 출력 토큰
  - Typecast TTS: API 토큰, 액터 ID, 베이스 URL
  - 파이프라인 기본값: FPS(30), 뷰포트 크기(1920x1080), 센터라인 X(960)

환경변수가 없으면 각 항목의 기본값이 적용된다.
"""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

# -- paths --
ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
INPUT_DIR = DATA_DIR / "input"
OUTPUT_DIR = DATA_DIR / "output"
THEME_DIR = DATA_DIR / "theme"
FOOTAGE_DB_DIR = DATA_DIR / "footage-db"
PROMPTS_DIR = ROOT_DIR / "pipeline" / "prompts"

# -- load env --
_env_path = ROOT_DIR / "dev.env"
if _env_path.exists():
    load_dotenv(_env_path)

# -- Gemini --
GEMINI_API_KEY: str = os.environ["GEMINI_API_KEY"]
GEMINI_MODEL: str = os.environ["GEMINI_MODEL"]
GEMINI_TEMPERATURE: float = float(os.environ["GEMINI_TEMPERATURE"])
GEMINI_THINKING_LEVEL: str = os.environ["GEMINI_THINKING_LEVEL"]
GEMINI_TIMEOUT_SECONDS: int = int(os.environ["GEMINI_TIMEOUT_SECONDS"])
GEMINI_MAX_OUTPUT_TOKENS: int = int(os.getenv("GEMINI_MAX_OUTPUT_TOKENS", "65536"))

# -- Footage 생성 (SVG/이미지) --
FOOTAGE_LLM_MODEL: str = os.getenv("FOOTAGE_LLM_MODEL", "gemini-3.1-pro-preview")
FOOTAGE_IMAGE_MODEL: str = os.getenv("FOOTAGE_IMAGE_MODEL", "gemini-3-pro-image-preview")

# -- S3 --
S3_BUCKET: str = os.getenv("S3_BUCKET", "test-seomjae-admin-v3")
S3_REGION: str = os.getenv("S3_REGION", "ap-northeast-2")
S3_FOOTAGE_PREFIX: str = os.getenv("S3_FOOTAGE_PREFIX", "assets/footage")
AWS_ACCESS_KEY_ID: str = os.getenv("AWS_ACCESS_KEY_ID", "")
AWS_SECRET_ACCESS_KEY: str = os.getenv("AWS_SECRET_ACCESS_KEY", "")

# -- Typecast TTS --
TYPECAST_API_TOKEN: str = os.getenv("TYPECAST_API_TOKEN", "")
TYPECAST_ACTOR_ID: str = os.getenv("TYPECAST_ACTOR_ID", "")
TYPECAST_BASE_URL: str = "https://typecast.ai/api"

# -- pipeline defaults --
PLAYBACK_FPS: float = 30.0
VIEWPORT_WIDTH: int = 1920
VIEWPORT_HEIGHT: int = 1080
CENTERLINE_X: int = 960
