/**
 * SVG 크레용 효과 -- 진입점.
 *
 * 크레파스 질감 필터 + 드로잉 애니메이션을 인라인 SVG에 후처리로 적용한다.
 *
 * 파일 구조 (effects/svg/):
 *   crayon-effect.js   -- 이 파일 (진입점)
 *   crayon-filter.js   -- 크레용 SVG 필터 (wobble + grain)
 *   draw-animation.js  -- stroke-dasharray 드로잉 애니메이션
 *   svg-utils.js       -- SVG DOM 유틸리티
 */

import { injectCrayonFilter } from './crayon-filter.js';
import { setupDrawAnimation } from './draw-animation.js';

// 이미 처리된 SVG 추적
const _injected = new WeakSet();

// stroke 두께 배율
const STROKE_SCALE = 2.5;
// 최소 stroke 두께
const MIN_STROKE_WIDTH = 3;

/**
 * SVG에 크레용 효과를 적용한다.
 * - 크레용 필터 (wobble + grain)
 * - stroke 두껍게
 * - 텍스트 폰트를 NanumPen으로 교체
 * - 드로잉 애니메이션
 */
export function applyCrayonEffect(svg, options = {}) {
  if (!svg || _injected.has(svg)) return;
  _injected.add(svg);

  requestAnimationFrame(() => {
    _thickenStrokes(svg);
    _applyNanumPenFont(svg);
    injectCrayonFilter(svg, options.filter);
    setupDrawAnimation(svg, options.animation);
  });
}

/**
 * 모든 stroke 요소의 두께를 키운다.
 */
function _thickenStrokes(svg) {
  const els = svg.querySelectorAll('path, line, polyline, polygon, circle, ellipse, rect');
  for (const el of els) {
    const current = parseFloat(el.getAttribute('stroke-width') || el.style.strokeWidth || 0);
    if (current <= 0) continue;

    // 점선 요소는 두께만 키우고 dasharray 비율도 함께 조정
    const dasharray = el.getAttribute('stroke-dasharray') || el.style.strokeDasharray || '';
    const thick = Math.max(current * STROKE_SCALE, MIN_STROKE_WIDTH);
    el.setAttribute('stroke-width', thick);
    el.style.strokeLinecap = 'round';
    el.style.strokeLinejoin = 'round';

    if (dasharray && dasharray !== 'none') {
      // dasharray 값도 같은 비율로 키워서 점선 비율 유지
      const ratio = thick / current;
      const scaled = dasharray.split(/[\s,]+/).map(v => (parseFloat(v) * ratio).toFixed(1)).join(' ');
      el.setAttribute('stroke-dasharray', scaled);
    }
  }
}

/**
 * 모든 text 요소의 폰트를 NanumPen으로 교체한다.
 */
function _applyNanumPenFont(svg) {
  const texts = svg.querySelectorAll('text');
  for (const t of texts) {
    t.setAttribute('font-family', "'NanumPen', 'Chalkboard SE', 'Comic Sans MS', cursive");
    t.style.fontFamily = "'NanumPen', 'Chalkboard SE', 'Comic Sans MS', cursive";
    t.setAttribute('font-weight', 'bold');
    const currentSize = parseFloat(t.getAttribute('font-size') || t.style.fontSize || 16);
    t.setAttribute('font-size', currentSize * 1.5);
  }
}
