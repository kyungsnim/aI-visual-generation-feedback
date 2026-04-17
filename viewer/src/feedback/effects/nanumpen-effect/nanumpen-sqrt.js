/**
 * 나눔펜 루트 기호 렌더러 -- \sqrt{...} 를 SVG path + HTML 내용으로 렌더링한다.
 *
 * nanumpen_test 프로젝트의 editing-lecture-sqrt-utils.js 방식을 그대로 따른다.
 * 핵심 원리:
 *   1. DOM에서 \sqrt{} 패턴을 찾아 placeholder로 교체
 *   2. 내용물을 HTML span으로 렌더링 (frac, sup, sub 지원)
 *   3. 실제 크기(offsetWidth/Height)를 측정
 *   4. 크기에 맞는 루트 기호(hook + 세로선 + vinculum)를 SVG path로 동적 생성
 */

/**
 * 요소 내부의 \sqrt{...} 패턴을 SVG 루트 기호로 변환한다.
 * @param {HTMLElement} element - 변환할 요소
 * @param {string} textColor - 텍스트 색상
 */
export function convertSqrtToSVG(element, textColor = '#42A5F5') {
  // .math 요소들을 찾아서 각각 처리
  const mathElements = element.querySelectorAll('.math');
  if (mathElements.length > 0) {
    mathElements.forEach(mathEl => _processElementSqrt(mathEl, textColor));
    return;
  }
  _processElementSqrt(element, textColor);
}

/**
 * 개별 요소의 \sqrt{...} 패턴을 SVG로 변환
 */
function _processElementSqrt(element, textColor) {
  const html = element.innerHTML;

  const sqrtStartRegex = /(\$)?\\sqrt\{/g;
  let match;
  const replacements = [];

  while ((match = sqrtStartRegex.exec(html)) !== null) {
    const hasLeadingDollar = match[1] === '$';
    const startIdx = match.index;
    const braceStart = startIdx + match[0].length - 1;

    // balanced brace 찾기
    let depth = 1;
    let i = braceStart + 1;
    while (i < html.length && depth > 0) {
      if (html[i] === '{') depth++;
      else if (html[i] === '}') depth--;
      i++;
    }

    if (depth === 0) {
      const hasTrailingDollar = i < html.length && html[i] === '$';
      const endIdx = hasTrailingDollar ? i + 1 : i;
      const fullMatch = html.substring(startIdx, endIdx);
      const content = html.substring(braceStart + 1, i - 1);
      replacements.push({ original: fullMatch, content });
    }
  }

  if (replacements.length === 0) return;

  // placeholder 삽입
  let newHtml = html;
  replacements.reverse().forEach(({ original }, idx) => {
    newHtml = newHtml.replace(original, `<span class="sqrt-placeholder" data-idx="${idx}"></span>`);
  });
  element.innerHTML = newHtml;

  // placeholder를 SVG 루트로 교체
  replacements.reverse().forEach(({ content }, idx) => {
    const placeholder = element.querySelector(`.sqrt-placeholder[data-idx="${idx}"]`);
    if (placeholder) {
      const svgWrapper = _createSVGSqrt(content, textColor);
      placeholder.replaceWith(svgWrapper);
    }
  });
}

/**
 * LaTeX sqrt 내용을 MathML 문자열로 변환
 */
function _latexToMathML(latexContent) {
  let content = latexContent;

  // \dfrac{a}{b} 또는 \frac{a}{b} -> <mfrac>
  content = _convertFracToMathML(content);

  // a^2 -> <msup>
  content = content.replace(/([a-zA-Z])\^(\d+)/g, '<msup><mi>$1</mi><mn>$2</mn></msup>');
  content = content.replace(/([a-zA-Z])\^\{(\d+)\}/g, '<msup><mi>$1</mi><mn>$2</mn></msup>');
  content = content.replace(/(\d+)\^(\d+)/g, '<msup><mn>$1</mn><mn>$2</mn></msup>');
  content = content.replace(/(\d+)\^\{(\d+)\}/g, '<msup><mn>$1</mn><mn>$2</mn></msup>');

  // 연산자
  content = content.replace(/\+/g, '<mo>+</mo>');
  content = content.replace(/-/g, '<mo>-</mo>');
  content = content.replace(/=/g, '<mo>=</mo>');

  // 남은 단일 문자
  content = content.replace(/(?<![<\w])([a-zA-Z])(?![>\w])/g, '<mi>$1</mi>');
  content = content.replace(/(?<![<\w>])(\d+)(?![<\w>])/g, '<mn>$1</mn>');

  return `<msqrt><mrow>${content}</mrow></msqrt>`;
}

/**
 * \frac{}{} 또는 \dfrac{}{} 를 MathML mfrac으로 변환
 */
function _convertFracToMathML(content) {
  const fracRegex = /\\d?frac\{/g;
  let result = content;
  let match;

  while ((match = fracRegex.exec(content)) !== null) {
    const startIdx = match.index;
    const firstBraceStart = startIdx + match[0].length - 1;

    let depth = 1;
    let i = firstBraceStart + 1;
    while (i < content.length && depth > 0) {
      if (content[i] === '{') depth++;
      else if (content[i] === '}') depth--;
      i++;
    }
    const numerator = content.substring(firstBraceStart + 1, i - 1);

    if (i < content.length && content[i] === '{') {
      const secondBraceStart = i;
      depth = 1;
      i++;
      while (i < content.length && depth > 0) {
        if (content[i] === '{') depth++;
        else if (content[i] === '}') depth--;
        i++;
      }
      const denominator = content.substring(secondBraceStart + 1, i - 1);

      const numMathML = _convertSimpleLatex(numerator);
      const denMathML = _convertSimpleLatex(denominator);

      const fullMatch = content.substring(startIdx, i);
      const replacement = `<mfrac>${numMathML}${denMathML}</mfrac>`;

      result = result.replace(fullMatch, replacement);
      fracRegex.lastIndex = 0;
      content = result;
    }
  }

  return result;
}

/**
 * 단순 LaTeX 내용을 MathML로 변환
 */
function _convertSimpleLatex(content) {
  let result = content.trim();
  if (/^[a-zA-Z]$/.test(result)) return `<mi>${result}</mi>`;
  if (/^\d+$/.test(result)) return `<mn>${result}</mn>`;
  result = result.replace(/([a-zA-Z])/g, '<mi>$1</mi>');
  result = result.replace(/(\d+)/g, '<mn>$1</mn>');
  return result;
}

/**
 * SVG로 루트 기호 생성
 */
function _createSVGSqrt(latexContent, textColor) {
  const mathmlString = _latexToMathML(latexContent);
  const contentText = _extractSqrtContent(mathmlString);

  const hasFrac = mathmlString.includes('<mfrac');
  const hasSup = mathmlString.includes('<msup');

  const wrapper = document.createElement('span');
  wrapper.className = 'nanumpen-sqrt-wrapper';
  wrapper.style.cssText = `
    display: inline-block;
    position: relative;
    font-family: 'NanumPen', cursive;
    vertical-align: baseline;
    margin-right: 0.5em;
    color: ${textColor};
  `;

  const contentSpan = document.createElement('span');
  contentSpan.className = 'nanumpen-sqrt-content';
  contentSpan.innerHTML = contentText || 'X';
  contentSpan.style.cssText = `
    display: inline-block;
    font-family: 'NanumPen', cursive !important;
    font-style: normal !important;
    position: relative;
    z-index: 1;
    background: none !important;
    -webkit-background-clip: initial !important;
    background-clip: initial !important;
    color: ${textColor};
    -webkit-text-fill-color: ${textColor};
  `;

  wrapper.appendChild(contentSpan);

  requestAnimationFrame(() => {
    const contentWidth = contentSpan.offsetWidth || 20;
    const contentHeight = contentSpan.offsetHeight || 30;

    const hookWidth = 6;
    const vertWidth = 6;
    const topPadding = 3;
    const contentPadding = 3;
    const barOverhang = 3;

    const totalWidth = hookWidth + vertWidth + contentPadding + contentWidth + contentPadding + barOverhang;
    const totalHeight = contentHeight + topPadding;

    // 내용 복잡도에 따른 세로 비율 조정
    let vertRatio;
    if (hasFrac && hasSup) vertRatio = 1.05;
    else if (hasFrac) vertRatio = 1.0;
    else if (hasSup) vertRatio = 0.75;
    else vertRatio = 0.65;

    contentSpan.style.marginLeft = `${hookWidth + vertWidth + contentPadding}px`;

    const svgNS = 'http://www.w3.org/2000/svg';
    const svgPadding = 5;
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', totalWidth + svgPadding * 2);
    svg.setAttribute('height', totalHeight + svgPadding * 2);
    svg.setAttribute('viewBox', `0 0 ${totalWidth + svgPadding * 2} ${totalHeight + svgPadding * 2}`);
    svg.style.cssText = `
      position: absolute;
      top: -${svgPadding}px;
      left: -${svgPadding}px;
      overflow: visible;
      pointer-events: none;
    `;

    const path = document.createElementNS(svgNS, 'path');
    const ox = svgPadding;
    const oy = svgPadding;

    const hookStartX = 1 + ox;
    const hookEndY = totalHeight * vertRatio + oy;
    const hookLength = 8;
    const hookStartY = hookEndY - hookLength;
    const hookEndX = hookWidth + ox;
    const vertTopX = hookWidth + vertWidth + ox;
    const vertTopY = 4 + oy;
    const barEndX = totalWidth - 1 + ox;

    const hookCtrl1X = hookStartX + 3;
    const hookCtrl1Y = hookStartY + (hookEndY - hookStartY) * 0.5;
    const hookCtrl2X = hookEndX;
    const hookCtrl2Y = hookEndY - 3;
    const barMidX = (vertTopX + barEndX) / 2;
    const barCtrlY = vertTopY - 1.5;

    const d = `M ${hookStartX} ${hookStartY} C ${hookCtrl1X} ${hookCtrl1Y} ${hookCtrl2X} ${hookCtrl2Y} ${hookEndX} ${hookEndY} L ${vertTopX} ${vertTopY} Q ${barMidX} ${barCtrlY} ${barEndX} ${vertTopY}`;

    path.setAttribute('d', d);
    path.setAttribute('stroke', textColor);
    path.setAttribute('stroke-width', '3');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');

    svg.appendChild(path);
    wrapper.insertBefore(svg, wrapper.firstChild);
  });

  return wrapper;
}

/**
 * MathML 문자열에서 sqrt 내부 콘텐츠 추출
 */
function _extractSqrtContent(mathmlString) {
  const match = mathmlString.match(/<msqrt[^>]*>([\s\S]*?)<\/msqrt>/i);
  if (!match) return '';

  let content = match[1];

  // <mfrac> -> CSS flex 분수
  content = content.replace(/<mfrac[^>]*>([\s\S]*?)<\/mfrac>/gi, (_, inner) => {
    const parts = inner.match(/<[^>]+>([^<]*)<\/[^>]+>/g) || [];
    if (parts.length >= 2) {
      const num = parts[0].replace(/<[^>]+>([^<]*)<\/[^>]+>/, '$1');
      const den = parts[1].replace(/<[^>]+>([^<]*)<\/[^>]+>/, '$1');
      return `<span class="nanumpen-sqrt-frac" style="display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;line-height:1.1;margin-left:3px;margin-top:4px;"><span style="padding:0 4px;">${num}</span><span style="width:100%;height:2px;background:currentColor;"></span><span style="padding:0 4px;">${den}</span></span>`;
    }
    return inner;
  });

  // <msup> -> base<sup>exp</sup>
  content = content.replace(/<msup[^>]*>([\s\S]*?)<\/msup>/gi, (_, inner) => {
    const parts = inner.match(/<[^>]+>([^<]*)<\/[^>]+>/g) || [];
    if (parts.length >= 2) {
      const base = parts[0].replace(/<[^>]+>([^<]*)<\/[^>]+>/, '$1');
      const exp = parts[1].replace(/<[^>]+>([^<]*)<\/[^>]+>/, '$1');
      return `${base}<sup>${exp}</sup>`;
    }
    return inner;
  });

  // <msub> -> base<sub>sub</sub>
  content = content.replace(/<msub[^>]*>([\s\S]*?)<\/msub>/gi, (_, inner) => {
    const parts = inner.match(/<[^>]+>([^<]*)<\/[^>]+>/g) || [];
    if (parts.length >= 2) {
      const base = parts[0].replace(/<[^>]+>([^<]*)<\/[^>]+>/, '$1');
      const sub = parts[1].replace(/<[^>]+>([^<]*)<\/[^>]+>/, '$1');
      return `${base}<sub>${sub}</sub>`;
    }
    return inner;
  });

  // <mrow> 제거
  content = content.replace(/<\/?mrow[^>]*>/gi, '');

  // 단순 태그 처리
  content = content.replace(/<mi[^>]*>([^<]*)<\/mi>/gi, '$1');
  content = content.replace(/<mn[^>]*>([^<]*)<\/mn>/gi, '$1');
  content = content.replace(/<mo[^>]*>([^<]*)<\/mo>/gi, '$1');
  content = content.replace(/<mtext[^>]*>([^<]*)<\/mtext>/gi, '$1');

  return content.trim();
}
