"""Footage DB 검색 -- description 기반 유사도 검색.

footage_type으로 DB를 선택하고, kind로 필터한 뒤,
description 필드 대상 n-gram 유사도를 계산하여 최적 매칭을 반환한다.
"""

from __future__ import annotations

import logging
import re
from typing import Any

log = logging.getLogger(__name__)


def _normalize(text: str) -> str:
    """검색용 텍스트 정규화: 소문자, 특수문자 제거, 공백 통일."""
    text = text.lower()
    text = re.sub(r"[^\w\s가-힣]", " ", text)
    return " ".join(text.split())


def _char_ngrams(text: str, n: int = 2) -> set[str]:
    """문자 단위 n-gram 집합을 반환한다."""
    text = _normalize(text)
    if len(text) < n:
        return {text}
    return {text[i:i + n] for i in range(len(text) - n + 1)}


def _word_overlap(query: str, target: str) -> float:
    """단어 단위 포함 점수를 반환한다 (0.0~1.0)."""
    q_words = set(_normalize(query).split())
    t_words = set(_normalize(target).split())
    if not q_words:
        return 0.0
    return len(q_words & t_words) / len(q_words)


def _ngram_similarity(query: str, target: str, n: int = 2) -> float:
    """문자 n-gram Jaccard 유사도를 반환한다 (0.0~1.0)."""
    q_ngrams = _char_ngrams(query, n)
    t_ngrams = _char_ngrams(target, n)
    if not q_ngrams or not t_ngrams:
        return 0.0
    intersection = q_ngrams & t_ngrams
    union = q_ngrams | t_ngrams
    return len(intersection) / len(union)


def _combined_score(query: str, target: str) -> float:
    """단어 겹침 + n-gram 유사도 결합 점수."""
    word_score = _word_overlap(query, target)
    ngram_score = _ngram_similarity(query, target)
    # 단어 겹침에 더 높은 가중치
    return word_score * 0.6 + ngram_score * 0.4


def _select_db(footage_type: str, dbs: dict[str, list[dict]]) -> list[dict]:
    """footage_type에 해당하는 DB 항목 목록을 반환한다."""
    mapping = {
        "image": "image_db",
        "svg": "svg_db",
        "video": "video_db",
    }
    key = mapping.get(footage_type)
    if key:
        return dbs.get(key, [])
    return []


def search_footage(
    *,
    description: str,
    footage_type: str,
    kind: str | None = None,
    dbs: dict[str, list[dict]],
    threshold: float = 0.75,
) -> dict[str, Any] | None:
    """DB에서 description으로 최적 매칭 에셋을 반환한다. 없으면 None.

    Args:
        description: 검색 쿼리 (footage description)
        footage_type: "image" | "svg" | "video"
        kind: image/video 필터 (예: "object", "solo")
        dbs: {"image_db": [...], "svg_db": [...], "video_db": [...]}
        threshold: 최소 유사도 (0.0~1.0)

    Returns:
        매칭된 DB 항목 dict, 또는 None
    """
    candidates = _select_db(footage_type, dbs)
    if not candidates:
        return None

    # kind 필터
    if kind is not None:
        candidates = [e for e in candidates if e.get("kind") == kind]

    if not candidates:
        return None

    # 유사도 계산
    best: dict[str, Any] | None = None
    best_score = 0.0

    for entry in candidates:
        entry_desc = entry.get("description", "")
        if not entry_desc:
            continue
        score = _combined_score(description, entry_desc)
        if score > best_score:
            best_score = score
            best = entry

    if best and best_score >= threshold:
        log.info("DB 매칭 성공  score=%.3f  footage_id=%s  desc=%s",
                 best_score, best.get("footage_id"), description[:50])
        return best

    log.info("DB 매칭 실패  best_score=%.3f < threshold=%.3f  desc=%s",
             best_score, threshold, description[:50])
    return None
