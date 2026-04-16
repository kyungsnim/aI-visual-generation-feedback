"""Typecast TTS API 클라이언트 -- 텍스트를 음성으로 합성하고 단어별 타이밍을 추출한다.

API 흐름:
  1. POST /api/speak           -> speak_id 반환 (합성 요청)
  2. GET  /api/speak/{id}      -> 폴링 (status=done 대기) -> duration
  3. POST /api/speak/prosody-meta/{id} -> 단어별 타이밍 (phoneme_seq, phoneme_time)

NOTE: 오디오 파일은 다운로드하지 않음. 뷰어가 런타임에 Typecast API로 실시간 합성하여 재생.

주요 함수:
  - synthesize_with_timing(): 단일 텍스트의 전체 TTS 흐름
  - synthesize_batch(): 여러 마커를 병렬로 합성 (최대 16개 동시)
"""

from __future__ import annotations

import logging
import time
from typing import Any

import httpx

from pipeline.config import TYPECAST_API_TOKEN, TYPECAST_ACTOR_ID, TYPECAST_BASE_URL

log = logging.getLogger(__name__)

_HEADERS = {
    "Authorization": f"Bearer {TYPECAST_API_TOKEN}",
    "Content-Type": "application/json",
}

_POLL_INTERVAL = 1.5
_POLL_MAX = 40


def _request_speak(text: str, actor_id: str, speed_x: float, max_seconds: float) -> str:
    """POST /api/speak -> speak_id 반환."""
    payload = {
        "text": text,
        "tts_mode": "actor",
        "actor_id": actor_id,
        "lang": "auto",
        "xapi_audio_format": "wav",
        "speed_x": speed_x,
        "max_seconds": max_seconds,
    }

    resp = httpx.post(
        f"{TYPECAST_BASE_URL}/speak",
        headers=_HEADERS,
        json=payload,
        timeout=30,
    )
    resp.raise_for_status()

    data = resp.json()
    speak_url = data.get("result", {}).get("speak_url", "")
    speak_id = speak_url.rsplit("/", 1)[-1] if speak_url else ""

    if not speak_id:
        raise RuntimeError(f"No speak_id in response: {data}")

    log.info("TTS speak requested  speak_id=%s", speak_id)
    return speak_id


def _poll_speak(speak_id: str) -> dict[str, Any]:
    """GET /api/speak/{id} 폴링하여 done 될 때까지 대기."""
    for _ in range(_POLL_MAX):
        resp = httpx.get(
            f"{TYPECAST_BASE_URL}/speak/{speak_id}",
            headers=_HEADERS,
            timeout=30,
        )
        resp.raise_for_status()
        data = resp.json().get("result", {})
        status = data.get("status", "")

        if status == "done":
            audio_url = data.get("audio", {}).get("url", "")
            duration = float(data.get("duration", 0))
            log.info("TTS done  duration=%.3fs  speak_id=%s", duration, speak_id)
            return {"audio_url": audio_url, "duration": duration}

        if status in ("error", "failed"):
            error_msg = data.get("error_message", "unknown error")
            raise RuntimeError(f"TTS speak failed: {error_msg}")

        time.sleep(_POLL_INTERVAL)

    raise TimeoutError(f"TTS speak polling timeout after {_POLL_MAX * _POLL_INTERVAL}s")


def get_prosody_meta(speak_id: str, language: str = "ko-kr") -> dict[str, Any]:
    """POST /api/speak/prosody-meta/{id} -> 단어별 시작/끝 시간."""
    resp = httpx.post(
        f"{TYPECAST_BASE_URL}/speak/prosody-meta/{speak_id}",
        headers=_HEADERS,
        json={"language": language, "version": "v2"},
        timeout=30,
    )
    resp.raise_for_status()

    data = resp.json().get("result", {})
    prosody = data.get("prosody_meta", {})
    duration = float(data.get("duration", 0))

    return {
        "phoneme_seq": prosody.get("phoneme_seq", []),
        "phoneme_time": prosody.get("phoneme_time", []),
        "duration": duration,
    }


def synthesize_with_timing(
    text: str,
    *,
    actor_id: str | None = None,
    speed_x: float = 1.0,
    max_seconds: float = 60.0,
) -> dict[str, Any]:
    """TTS 흐름: speak 요청 -> 폴링(duration) -> 타이밍 추출."""
    actor_id = actor_id or TYPECAST_ACTOR_ID
    log.info("TTS synthesize  text='%s...'(%d chars)", text[:30], len(text))

    speak_id = _request_speak(text, actor_id, speed_x, max_seconds)
    speak_data = _poll_speak(speak_id)
    prosody = get_prosody_meta(speak_id)

    return {
        "speak_id": speak_id,
        "duration": speak_data["duration"],
        "phoneme_seq": prosody["phoneme_seq"],
        "phoneme_time": prosody["phoneme_time"],
    }


_MAX_CONCURRENT = 16


def synthesize_batch(
    items: list[dict[str, Any]],
    *,
    actor_id: str | None = None,
    speed_x: float = 1.0,
    max_seconds: float = 60.0,
) -> dict[str, dict[str, Any]]:
    """여러 마커를 병렬로 TTS -- duration + prosody만 추출.

    Args:
        items: [{"id": "m1", "text": "..."}, ...]

    Returns:
        marker_id -> {speak_id, duration, phoneme_seq, phoneme_time}
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed

    actor_id = actor_id or TYPECAST_ACTOR_ID
    total = len(items)
    log.info("TTS batch start: %d markers, max_concurrent=%d", total, _MAX_CONCURRENT)

    # Phase 1: speak 요청 병렬 제출
    speak_ids: dict[str, str] = {}
    with ThreadPoolExecutor(max_workers=_MAX_CONCURRENT) as pool:
        future_to_mid = {
            pool.submit(_request_speak, item["text"], actor_id, speed_x, max_seconds): item["id"]
            for item in items
        }
        for future in as_completed(future_to_mid):
            mid = future_to_mid[future]
            try:
                speak_ids[mid] = future.result()
            except Exception as e:
                log.warning("TTS speak request failed for %s: %s", mid, e)

    # Phase 2: 폴링 병렬
    speak_data: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=_MAX_CONCURRENT) as pool:
        future_to_mid = {
            pool.submit(_poll_speak, sid): mid
            for mid, sid in speak_ids.items()
        }
        for future in as_completed(future_to_mid):
            mid = future_to_mid[future]
            try:
                speak_data[mid] = future.result()
            except Exception as e:
                log.warning("TTS poll failed for %s: %s", mid, e)

    # Phase 3: prosody 추출 병렬
    results: dict[str, dict[str, Any]] = {}

    def _get_prosody(mid: str) -> tuple[str, dict[str, Any]]:
        sd = speak_data[mid]
        prosody = get_prosody_meta(speak_ids[mid])
        return mid, {
            "speak_id": speak_ids[mid],
            "duration": sd["duration"],
            "phoneme_seq": prosody["phoneme_seq"],
            "phoneme_time": prosody["phoneme_time"],
        }

    with ThreadPoolExecutor(max_workers=_MAX_CONCURRENT) as pool:
        futures = [pool.submit(_get_prosody, mid) for mid in speak_data]
        for future in as_completed(futures):
            try:
                mid, result = future.result()
                results[mid] = result
            except Exception as e:
                log.warning("TTS prosody failed: %s", e)

    log.info("TTS batch complete: %d/%d markers synthesized", len(results), total)
    return results
