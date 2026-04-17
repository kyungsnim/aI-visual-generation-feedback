/**
 * 크레용 SVG 필터 -- wobble + grain erosion으로 크레파스 질감을 만든다.
 *
 * 조정 가능한 파라미터:
 *   wobbleFrequency: 흔들림 빈도 (낮을수록 부드러운 곡선, 기본 0.035)
 *   wobbleScale: 흔들림 강도 (높을수록 불규칙, 기본 3)
 *   grainFrequency: 질감 밀도 (높을수록 미세한 알갱이, 기본 "1.8 1.2")
 *   grainSlope: 질감 강도 (높을수록 빈 공간 많음, 기본 3.5)
 *   grainIntercept: 질감 기준선 (낮을수록 많이 지워짐, 기본 -0.6)
 */

import { createSvgElement, ensureDefs, wrapContent } from './svg-utils.js';

const FILTER_ID = 'crayon-fx';

// 기본 크레용 파라미터
const DEFAULTS = {
  wobbleFrequency: 0.02,
  wobbleScale: 5,
  wobbleOctaves: 3,
  wobbleSeed: 10,
  grainFrequency: '0.7 0.5',
  grainOctaves: 4,
  grainSeed: 77,
  grainSlope: 4.0,
  grainIntercept: -0.7,
};

/**
 * SVG에 크레용 필터를 주입하고 콘텐츠에 적용한다.
 * @param {SVGElement} svg
 * @param {object} [options] - DEFAULTS 오버라이드
 */
export function injectCrayonFilter(svg, options = {}) {
  if (svg.querySelector(`#${FILTER_ID}`)) return;

  const cfg = { ...DEFAULTS, ...options };
  const defs = ensureDefs(svg);

  const filter = createSvgElement('filter', {
    id: FILTER_ID,
    x: '-5%', y: '-5%', width: '110%', height: '110%',
  });

  // wobble: 선을 살짝 흔들어 손그림 느낌
  filter.appendChild(createSvgElement('feTurbulence', {
    type: 'fractalNoise',
    baseFrequency: String(cfg.wobbleFrequency),
    numOctaves: String(cfg.wobbleOctaves),
    seed: String(cfg.wobbleSeed),
    result: 'wob',
  }));
  filter.appendChild(createSvgElement('feDisplacementMap', {
    in: 'SourceGraphic', in2: 'wob',
    scale: String(cfg.wobbleScale),
    xChannelSelector: 'R', yChannelSelector: 'G',
    result: 'wobbly',
  }));

  // grain: 크레파스가 종이 위에서 빠지는 질감
  filter.appendChild(createSvgElement('feTurbulence', {
    type: 'fractalNoise',
    baseFrequency: cfg.grainFrequency,
    numOctaves: String(cfg.grainOctaves),
    seed: String(cfg.grainSeed),
    result: 'tex',
  }));
  filter.appendChild(createSvgElement('feColorMatrix', {
    in: 'tex', type: 'luminanceToAlpha', result: 'texA',
  }));

  const transfer = createSvgElement('feComponentTransfer', {
    in: 'texA', result: 'mask',
  });
  transfer.appendChild(createSvgElement('feFuncA', {
    type: 'linear',
    slope: String(cfg.grainSlope),
    intercept: String(cfg.grainIntercept),
  }));
  filter.appendChild(transfer);

  filter.appendChild(createSvgElement('feComposite', {
    in: 'wobbly', in2: 'mask', operator: 'in',
  }));

  defs.appendChild(filter);

  // 콘텐츠를 필터가 적용된 <g>로 감싸기
  wrapContent(svg, { filter: `url(#${FILTER_ID})` });
}
