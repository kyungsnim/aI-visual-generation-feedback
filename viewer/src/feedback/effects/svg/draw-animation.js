/**
 * SVG 드로잉 애니메이션 -- stroke-dasharray로 선이 그려지는 효과.
 *
 * 조정 가능한 파라미터:
 *   duration: 한 요소가 그려지는 시간 (초, 기본 1.8)
 *   stagger: 요소 간 시작 딜레이 (초, 기본 0.15)
 *   maxDelay: 전체 stagger 최대값 (초, 기본 3.0)
 *   easing: CSS easing 함수 (기본 "ease-in-out")
 *   textFadeDuration: 텍스트 fadeIn 시간 (초, 기본 0.4)
 *   textStagger: 텍스트 간 딜레이 (초, 기본 0.1)
 */

import { ensureDefs, getStrokeLength } from './svg-utils.js';

// 드로잉 대상 셀렉터
const STROKE_SELECTORS = 'path, line, polyline, polygon, circle, ellipse, rect';

// 기본 파라미터
const DEFAULTS = {
  // 요소별 드로잉 시간: stroke 길이에 비례 (긴 선 = 더 오래)
  minDuration: 0.15,      // 짧은 선 최소 시간
  maxDuration: 0.6,       // 긴 선 최대 시간
  gap: 0.05,              // 요소 간 대기 시간 (이전 완료 후)
  easing: 'ease-in-out',
  textFadeDuration: 0.4,
  textStagger: 0.15,
};

/**
 * SVG의 모든 stroke 요소에 순차 드로잉 애니메이션을 설정한다.
 * 이전 요소가 다 그려진 후 다음 요소가 시작된다 (트림패스 순차 방식).
 */
export function setupDrawAnimation(svg, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const elements = svg.querySelectorAll(STROKE_SELECTORS);
  if (!elements.length) return;

  _injectKeyframes(svg);

  // 각 요소의 stroke 길이를 먼저 수집
  const drawItems = [];
  elements.forEach((el) => {
    const len = getStrokeLength(el);
    if (len <= 0) return;
    drawItems.push({ el, len });
  });

  if (!drawItems.length) return;

  // 최대 길이 기준으로 각 요소의 duration 계산
  const maxLen = Math.max(...drawItems.map(d => d.len));

  let currentTime = 0;

  for (const item of drawItems) {
    const { el, len } = item;

    // 점선 요소는 드로잉 대신 fadeIn
    const existingDash = el.getAttribute('stroke-dasharray') || '';
    if (existingDash && existingDash !== 'none') {
      el.style.opacity = '0';
      el.style.animation = `svg-fade-in 0.5s ease ${currentTime}s forwards`;
      currentTime += 0.3 + cfg.gap;
      continue;
    }

    // 길이에 비례한 duration (짧은 선은 빨리, 긴 선은 느리게)
    const ratio = len / maxLen;
    const duration = cfg.minDuration + ratio * (cfg.maxDuration - cfg.minDuration);

    el.style.strokeDasharray = len;
    el.style.strokeDashoffset = len;
    el.style.animation = `svg-draw ${duration.toFixed(2)}s ${cfg.easing} ${currentTime.toFixed(2)}s forwards`;

    // 다음 요소는 이 요소가 끝난 후 시작
    currentTime += duration + cfg.gap;
  }

  // text 요소: 모든 선이 다 그려진 뒤 순차 fadeIn
  const texts = svg.querySelectorAll('text');
  if (texts.length) {
    currentTime += 0.2;
    texts.forEach((el, i) => {
      el.style.opacity = '0';
      const delay = currentTime + i * cfg.textStagger;
      el.style.animation = `svg-fade-in ${cfg.textFadeDuration}s ease ${delay.toFixed(2)}s forwards`;
    });
  }
}

/**
 * @keyframes를 SVG 내부에 주입한다.
 */
function _injectKeyframes(svg) {
  if (svg.querySelector('style[data-draw-anim]')) return;

  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.setAttribute('data-draw-anim', '');
  style.textContent = `
    @keyframes svg-draw {
      to { stroke-dashoffset: 0; }
    }
    @keyframes svg-fade-in {
      to { opacity: 1; }
    }
  `;

  const defs = ensureDefs(svg);
  defs.appendChild(style);
}
