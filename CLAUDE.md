# CLAUDE.md — 프로젝트 규칙

## 프로젝트 개요

학생 풀이 이미지를 3단계 파이프라인(Gemini Vision + LLM + Typecast TTS)으로 처리하여 첨삭 번들 JSON을 생성하는 시스템.

```
입력: data/input/*.jpg|png
파이프라인: S1 Vision+Ingest → S2 Feedback → S3 Builder(TTS+Layer+Bundle)
출력: data/output/{date}/{time}/feedback-bundle.json
```

## 절대 규칙

### 1. 이모지 사용 금지

코드, 커밋 메시지, 주석, 문서에 이모지를 사용하지 않는다.

### 2. 한국어 주석

코드 주석과 docstring은 한국어로 작성한다. 변수명/함수명은 영어.

### 3. 매직 넘버 금지

테마에 따라 달라질 수 있는 수치는 `data/theme/feedback/config.json`에 정의한다.
뷰포트(1920x1080), FPS(30) 등 전역 상수는 `pipeline/config.py`에서 가져온다.

### 4. LLM 좌표 생성 금지

LLM은 픽셀 좌표를 직접 생성하지 않는다. Vision 단계가 제공한 region_id/space_id만 참조한다.
layer_builder가 최종 스테이지 좌표를 계산한다.

## 아키텍처 규칙

### 번들 출력 형식

출력은 `aeProjectBundle/v1alpha1` 형식으로, `ai-viz-system-lecture` 프로젝트의 뷰어와 호환된다.

### 피드백 구조

- 피드백 하나 = comp 하나 (cmp.fb-1, cmp.fb-2, ...)
- 설명 스텝 하나 = marker 하나 (voiceScript + visualScript 포함)
- correction 시 eraserWipe FX 사용 가능

### 파이프라인 실행

`runner.py`에서 S1→S2→S3→S4→S5 순차 실행. 단일 이미지 처리이므로 병렬화 불필요.

## 파일 구조

```
pipeline/
  config.py          — 전역 상수 (경로, API, 뷰포트)
  runner.py          — 오케스트레이터 (순차 실행)
  llm/
    client.py        — Gemini API 클라이언트
    response_parser.py — JSON 파싱 유틸
  prompts/
    01-vision.md     — OCR + region + 빈공간 추출
    02-feedback.md   — comp/marker 구조화된 첨삭
  stages/
    s01_ingest/      — 이미지 로드 + 메타데이터
    s02_vision/      — OCR + region + 빈공간
    s03_feedback/    — LLM 첨삭 (comp/marker 구조)
    s04_tts/         — 음성 합성 + 타이밍
    s05_layer_builder/ — 좌표 변환 + 레이어 + 번들 조립

data/
  theme/feedback/
    config.json      — 색상, 폰트, 타이밍, eraserWipe 설정
    sound-presets.json — SFX 매핑
```

## 실행

```bash
python -m pipeline <image_path>
python -m pipeline data/input/sample.jpg
```
