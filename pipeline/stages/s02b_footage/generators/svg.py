"""SVG 생성기 -- Designer LLM -> Coder LLM -> Python(svgwrite) 실행.

3단계 파이프라인:
  1. Designer: description -> 마크다운 디자인 문서
  2. Coder: 디자인 문서 -> svgwrite Python 코드
  3. Executor: Python 코드 실행 -> SVG 파일 생성
  실패 시 에러를 Coder에 피드백하여 최대 3회 재시도.
"""

from __future__ import annotations

import base64
import json
import logging
import re as _re
import subprocess
import sys
from pathlib import Path
from typing import Any

from ._base import (
    GenerationResult,
    call_gemini_llm,
    load_prompt,
)

log = logging.getLogger(__name__)

# KaTeX 폰트 디렉토리
_FONT_DIR = Path(__file__).resolve().parents[4] / "data" / "fonts" / "katex"

# 폰트 파일 -> @font-face 매핑
_KATEX_FONTS = [
    ("KaTeX_Main", "normal", "normal", "KaTeX_Main-Regular.woff2"),
    ("KaTeX_Math", "italic", "normal", "KaTeX_Math-Italic.woff2"),
]


def _build_font_face_css() -> str:
    """KaTeX woff2 폰트를 base64로 인코딩하여 @font-face CSS를 생성한다."""
    rules: list[str] = []
    for family, style, weight, filename in _KATEX_FONTS:
        font_path = _FONT_DIR / filename
        if not font_path.exists():
            log.warning("KaTeX 폰트 파일 없음: %s", font_path)
            continue
        b64 = base64.b64encode(font_path.read_bytes()).decode("ascii")
        rules.append(
            f"@font-face {{\n"
            f"  font-family: '{family}';\n"
            f"  font-style: {style};\n"
            f"  font-weight: {weight};\n"
            f"  src: url('data:font/woff2;base64,{b64}') format('woff2');\n"
            f"}}"
        )
    return "\n".join(rules)


def _inject_fonts_into_svg(svg_path: Path) -> None:
    """생성된 SVG 파일에 KaTeX @font-face 선언을 주입한다."""
    css = _build_font_face_css()
    if not css:
        return
    text = svg_path.read_text(encoding="utf-8")
    style_block = f"<defs><style type=\"text/css\">\n{css}\n</style></defs>"
    # <svg ...> 태그 바로 뒤에 삽입
    text = _re.sub(
        r"(<svg[^>]*>)",
        rf"\1\n{style_block}",
        text,
        count=1,
    )
    svg_path.write_text(text, encoding="utf-8")

_MAX_CODE_RETRIES = 3


def _extract_python_code(text: str) -> str:
    """LLM 응답에서 Python 코드 블록을 추출한다."""
    import re
    match = re.search(r"```python\s*\n(.*?)\n\s*```", text, re.DOTALL)
    if match:
        return match.group(1)
    return text


def _extract_svg_dimensions(svg_path: Path) -> tuple[float, float]:
    """SVG 파일에서 width/height를 추출한다."""
    import re
    text = svg_path.read_text(encoding="utf-8")
    w_match = re.search(r'width="([0-9.]+)', text)
    h_match = re.search(r'height="([0-9.]+)', text)
    width = float(w_match.group(1)) if w_match else 600.0
    height = float(h_match.group(1)) if h_match else 600.0
    return width, height


def generate(
    *,
    description: str,
    theme_config: dict[str, Any],
    run_dir: Path,
    svg_theme: dict[str, Any] | None = None,
    item_id: str = "",
) -> GenerationResult | None:
    """SVG를 생성한다.

    Designer -> Coder -> Executor 3단계.
    Executor 실패 시 에러 피드백 후 재시도.
    """
    max_retries = theme_config.get("footageGeneration", {}).get("maxRetries", 3)

    # 참조 문서 로드
    design_tokens = load_prompt("svg/design-tokens")
    method_guide = load_prompt("svg/viz-methods")
    designer_guide = load_prompt("svg/designer-guide")
    coder_guide = load_prompt("svg/coder-guide")
    theme_data = svg_theme or {}

    # 1단계: Designer
    designer_prompt = load_prompt("svg/1-designer")
    if not designer_prompt:
        log.error("svg-designer 프롬프트 없음")
        return None

    # 디자이너에게 참조 문서 추가
    ref_docs = []
    if design_tokens:
        ref_docs.append(design_tokens)
    if method_guide:
        ref_docs.append(method_guide)
    if designer_guide:
        ref_docs.append(designer_guide)
    if ref_docs:
        designer_prompt = designer_prompt + "\n\n---\n\n" + "\n\n---\n\n".join(ref_docs)

    # 디자이너에게 테마 데이터 전달
    designer_user_msg = json.dumps({"description": description}, ensure_ascii=False)
    if theme_data:
        designer_user_msg += f"\n\n## Theme\n```json\n{json.dumps(theme_data, indent=2)}\n```"

    design_doc = call_gemini_llm(
        system_prompt=designer_prompt,
        user_message=designer_user_msg,
        model="gemini-3.1-pro-preview",
        max_retries=max_retries,
    )
    if not design_doc:
        log.error("SVG 디자인 문서 생성 실패")
        return None

    # 2단계 + 3단계: Coder -> Executor (재시도 루프)
    coder_prompt = load_prompt("svg/2-coder")
    if not coder_prompt:
        log.error("svg-coder 프롬프트 없음")
        return None

    # 코더에게 구현 가이드 추가
    if coder_guide:
        coder_prompt = f"{coder_prompt}\n\n---\n\n{coder_guide}"

    output_dir = run_dir / "footage" / "svg"
    output_dir.mkdir(parents=True, exist_ok=True)
    svg_path = output_dir / "output.svg"

    extra_instruction = ""
    for retry in range(_MAX_CODE_RETRIES):
        user_msg = f"## Design Document\n{design_doc}"
        if theme_data:
            user_msg += f"\n\n## Theme\n```json\n{json.dumps(theme_data, indent=2)}\n```"
        if extra_instruction:
            user_msg += f"\n\n## Error Feedback\n{extra_instruction}"

        code_text = call_gemini_llm(
            system_prompt=coder_prompt,
            user_message=user_msg,
            model="gemini-3.1-pro-preview",
            max_retries=max_retries,
        )
        code = _extract_python_code(code_text)
        if not code:
            log.warning("SVG 코드 추출 실패 (retry %d/%d)", retry + 1, _MAX_CODE_RETRIES)
            continue

        # 코드에 출력 경로 주입
        code = code.replace("output.svg", str(svg_path))

        # 실행
        safe_id = item_id.replace(".", "_") if item_id else "svg"
        code_path = output_dir / f"generate_{safe_id}.py"
        code_path.write_text(code, encoding="utf-8")

        result = subprocess.run(
            [sys.executable, str(code_path)],
            cwd=str(output_dir),
            capture_output=True,
            text=True,
            timeout=30,
        )

        if result.returncode == 0 and svg_path.exists():
            _inject_fonts_into_svg(svg_path)
            width, height = _extract_svg_dimensions(svg_path)
            log.info("SVG 생성 성공: %s (%.0fx%.0f)", svg_path.name, width, height)
            return GenerationResult(
                local_path=svg_path,
                footage_type="svg",
                kind=None,
                format="svg",
                size=[width, height],
            )

        error_msg = result.stderr or result.stdout or "알 수 없는 오류"
        log.warning("SVG 코드 실행 실패 (retry %d/%d): %s",
                     retry + 1, _MAX_CODE_RETRIES, error_msg[:1000])
        extra_instruction = (
            f"이전 코드 실행 시 다음 오류가 발생했습니다:\n"
            f"```\n{error_msg[:500]}\n```\n"
            f"이 오류를 수정한 코드를 작성해주세요."
        )

    log.error("SVG 생성 최종 실패: %s", description[:80])
    return None
