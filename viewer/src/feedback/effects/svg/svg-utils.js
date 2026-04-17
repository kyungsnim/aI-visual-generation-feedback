/**
 * SVG 유틸리티 -- 네임스페이스 요소 생성, stroke 길이 계산 등.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * SVG 네임스페이스 요소를 생성한다.
 */
export function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value);
  }
  return el;
}

/**
 * SVG 내부에 defs를 확보한다. 없으면 생성.
 */
export function ensureDefs(svg) {
  let defs = svg.querySelector('defs');
  if (!defs) {
    defs = document.createElementNS(SVG_NS, 'defs');
    svg.insertBefore(defs, svg.firstChild);
  }
  return defs;
}

/**
 * SVG 콘텐츠를 <g>로 감싼다.
 * defs, style, metadata는 제외하고 나머지 자식만 이동.
 */
export function wrapContent(svg, attrs = {}) {
  const wrapper = createSvgElement('g', attrs);
  const skip = new Set(['defs', 'style', 'metadata', 'text']);
  const textEls = [];
  const children = Array.from(svg.childNodes);
  for (const child of children) {
    if (child.nodeType !== 1) continue;
    const tag = child.tagName?.toLowerCase();
    if (skip.has(tag)) {
      if (tag === 'text') textEls.push(child);
      continue;
    }
    wrapper.appendChild(child);
  }
  svg.appendChild(wrapper);
  // text는 필터 바깥에 배치 (블러 방지)
  for (const t of textEls) {
    svg.appendChild(t);
  }
  return wrapper;
}

/**
 * 요소의 stroke 총 길이를 계산한다.
 */
export function getStrokeLength(el) {
  try {
    if (typeof el.getTotalLength === 'function') {
      return el.getTotalLength();
    }

    const tag = el.tagName.toLowerCase();
    if (tag === 'rect') {
      const w = parseFloat(el.getAttribute('width') || 0);
      const h = parseFloat(el.getAttribute('height') || 0);
      return (w + h) * 2;
    }
    if (tag === 'circle') {
      const r = parseFloat(el.getAttribute('r') || 0);
      return 2 * Math.PI * r;
    }
    if (tag === 'ellipse') {
      const rx = parseFloat(el.getAttribute('rx') || 0);
      const ry = parseFloat(el.getAttribute('ry') || 0);
      return 2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2);
    }
    if (tag === 'line') {
      const x1 = parseFloat(el.getAttribute('x1') || 0);
      const y1 = parseFloat(el.getAttribute('y1') || 0);
      const x2 = parseFloat(el.getAttribute('x2') || 0);
      const y2 = parseFloat(el.getAttribute('y2') || 0);
      return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
    }
  } catch {
    // 측정 실패
  }
  return 0;
}
