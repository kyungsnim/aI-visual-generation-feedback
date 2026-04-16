/**
 * Screen FX renderer — preset-driven full-screen overlay effects.
 * Based on auto-lecture-creation's original implementations:
 *   - lecture-screen-effects.js (vignette, screenshot)
 *   - lecture-sticker-effects.js (sticker peel)
 *   - timeline-eraser-effect.js (eraser wipe)
 */

// ── Presets (mirrors data/theme/type1/07-emphasis.json → screen_fx) ──

const SCREEN_FX_PRESETS = {
  vignetteWarning: {
    type: 'vignette',
    color: 'rgba(255, 60, 60, 0.35)',
    innerRadius: 50,
    fadeInDuration: 0.15,
    holdDuration: 0.2,
    fadeOutDuration: 0.3,
  },
  vignetteSuccess: {
    type: 'vignette',
    color: 'rgba(60, 200, 100, 0.25)',
    innerRadius: 50,
    fadeInDuration: 0.15,
    holdDuration: 0.2,
    fadeOutDuration: 0.3,
  },
  screenshot: {
    type: 'screenshot',
    flashDuration: 0.1,
    zoomScale: 1.03,
    rotation: -1.5,
    effectDuration: 0.2,
  },
  stickerSpeech:    { type: 'sticker', stickerType: 'speech',    size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  stickerV:         { type: 'sticker', stickerType: 'v',         size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  stickerThumbsup:  { type: 'sticker', stickerType: 'thumbsup',  size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  stickerBad:       { type: 'sticker', stickerType: 'bad',       size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  stickerSmile:     { type: 'sticker', stickerType: 'smile',     size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  stickerParty:     { type: 'sticker', stickerType: 'party',     size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  stickerClap:      { type: 'sticker', stickerType: 'clap',      size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  stickerTag:       { type: 'sticker', stickerType: 'tag',       size: 100, peelDuration: 0.7, peelRatio: 0.75, rotation: 0 },
  eraserWipe: {
    type: 'eraser_wipe',
    duration: 4.0,
    sweepCount: 12,
    brushSize: 240,
    eraseColor: null, // null = 자동으로 배경색 감지
  },
};


// ── Public entry ───────────────────────────────────────────────────

export function resetScreenFxState() {
  // reserved for future per-comp screen FX state reset
}

export function isScreenFxLayer(layer) {
  return !!(layer.screenFxPreset || (layer.id && layer.id.startsWith('lyr.shp.fx-')));
}

export function renderScreenFxLayer(layer, compTime, ctx) {
  const presetName = layer.screenFxPreset;
  const basePreset = SCREEN_FX_PRESETS[presetName];
  if (!basePreset) return null;
  // layer에 screenFxParams가 있으면 프리셋 위에 오버라이드
  const preset = layer.screenFxParams
    ? { ...basePreset, ...layer.screenFxParams }
    : basePreset;

  const inPoint = layer.inPoint ?? 0;
  const outPoint = layer.outPoint ?? Infinity;
  const elapsed = compTime - inPoint;
  if (elapsed < 0) return null;

  // screenshot이 outPoint를 넘었으면 viewport transform 복원
  if (compTime > outPoint && preset.type === 'screenshot') {
    if (ctx?.viewportEl) ctx.viewportEl.style.transform = '';
    return null;
  }

  switch (preset.type) {
    case 'vignette':    return renderVignette(layer, elapsed, preset);
    case 'screenshot':  return renderScreenshot(layer, elapsed, preset, ctx);
    case 'sticker':     return renderSticker(layer, elapsed, preset);
    case 'eraser_wipe': return renderEraserWipe(layer, elapsed, preset, ctx);
    default:            return null;
  }
}


// ── Easing ─────────────────────────────────────────────────────────

function easeOutQuad(t) { return 1 - Math.pow(1 - t, 2); }
function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }


// ── 1. Vignette ────────────────────────────────────────────────────
// Based on: auto-lecture-creation/lecture-screen-effects.js

function renderVignette(layer, elapsed, p) {
  const totalDuration = p.fadeInDuration + p.holdDuration + p.fadeOutDuration;
  if (elapsed > totalDuration) return null;

  let opacity;
  if (elapsed < p.fadeInDuration) {
    opacity = easeOut(elapsed / p.fadeInDuration);
  } else if (elapsed < p.fadeInDuration + p.holdDuration) {
    opacity = 1;
  } else {
    const t = (elapsed - p.fadeInDuration - p.holdDuration) / p.fadeOutDuration;
    opacity = 1 - easeInOut(t);
  }

  const el = document.createElement('div');
  el.className = 'layer layer-screen-fx fx-vignette';
  el.dataset.layerId = layer.id;
  el.style.cssText = `
    position: absolute;
    left: 0; top: 0;
    width: 1920px; height: 1080px;
    pointer-events: none;
    opacity: ${opacity};
    background: radial-gradient(
      ellipse at center,
      transparent ${p.innerRadius}%,
      ${p.color} 100%
    );
  `;
  return el;
}


// ── 2. Screenshot flash ────────────────────────────────────────────
// Based on: auto-lecture-creation/lecture-screen-effects.js

function renderScreenshot(layer, elapsed, p, ctx) {
  // Phase 1: flash (0 ~ flashDuration)
  // Phase 2: zoom+rotate then return (0 ~ effectDuration*2)
  const totalDuration = Math.max(p.flashDuration, p.effectDuration * 2);
  if (elapsed > totalDuration) {
    // 효과 끝 — viewport transform 복원
    if (ctx?.viewportEl) {
      ctx.viewportEl.style.transform = '';
    }
    return null;
  }

  // Flash overlay
  let flashOpacity = 0;
  if (elapsed < p.flashDuration / 2) {
    flashOpacity = easeOut(elapsed / (p.flashDuration / 2));
  } else if (elapsed < p.flashDuration) {
    flashOpacity = 1 - easeInOut((elapsed - p.flashDuration / 2) / (p.flashDuration / 2));
  }

  const el = document.createElement('div');
  el.className = 'layer layer-screen-fx fx-screenshot';
  el.dataset.layerId = layer.id;
  el.style.cssText = `
    position: absolute;
    left: 0; top: 0;
    width: 1920px; height: 1080px;
    pointer-events: none;
    opacity: ${flashOpacity};
    background: rgba(255, 255, 255, 0.2);
  `;

  // Viewport zoom + rotation (원본: screenContainer에 scale+rotate 적용 후 복귀)
  const vpEl = ctx?.viewportEl;
  if (vpEl) {
    if (elapsed < p.effectDuration) {
      const t = easeOut(elapsed / p.effectDuration);
      const scale = 1 + (p.zoomScale - 1) * t;
      const rot = p.rotation * t;
      vpEl.style.transform = `scale(${scale}) rotate(${rot}deg)`;
    } else if (elapsed < p.effectDuration * 2) {
      const t = easeOut((elapsed - p.effectDuration) / p.effectDuration);
      const scale = p.zoomScale - (p.zoomScale - 1) * t;
      const rot = p.rotation * (1 - t);
      vpEl.style.transform = `scale(${scale}) rotate(${rot}deg)`;
    } else {
      vpEl.style.transform = '';
    }
  }

  return el;
}


// ── 3. Sticker (Peel effect) ──────────────────────────────────────
// Based on: auto-lecture-creation/lecture-sticker-effects.js
// Original: left-side peel with back layer, scale 1.5→1, opacity 0.85→1

function renderSticker(layer, elapsed, p) {
  if (elapsed <= 0) return null;

  const position = layer.properties?.transform?.position?.value ?? [960, 540, 0];
  const [cx, cy] = position;
  const size = p.size;
  const dur = p.peelDuration;
  const initialTx = size * p.peelRatio;

  // Fade out: outPoint 전 0.5초부터
  const fadeOutDur = 0.5;
  const inPoint = layer.inPoint ?? 0;
  const outPoint = layer.outPoint ?? Infinity;
  const totalDur = outPoint - inPoint;
  const timeToEnd = totalDur - elapsed;
  let fadeOutAlpha = 1;
  if (timeToEnd < fadeOutDur && timeToEnd >= 0) {
    fadeOutAlpha = timeToEnd / fadeOutDur;
  }

  // Animation progress
  const progress = Math.min(elapsed / dur, 1);
  const ease = easeOutQuad(progress);

  // Scale: 1.5 → 1
  const scale = 1.5 - 0.5 * ease;

  // Opacity: 0.85 → 1 (first 300ms equivalent)
  const opacityProgress = Math.min(elapsed / 0.3, 1);
  const opacity = (0.85 + 0.15 * easeOutQuad(opacityProgress)) * fadeOutAlpha;

  // Peel: tx goes from initialTx → 0
  const tx = initialTx * (1 - ease);
  const d = tx >> 1;

  const svgContent = STICKER_SVGS[p.stickerType] || STICKER_SVGS.speech;
  const rotation = p.rotation ?? 0;

  // Build DOM matching original structure
  const wrapper = document.createElement('div');
  wrapper.className = 'layer layer-screen-fx fx-sticker';
  wrapper.dataset.layerId = layer.id;
  wrapper.style.cssText = `
    position: absolute;
    left: ${cx - size / 2}px; top: ${cy - size / 2}px;
    width: ${size}px; height: ${size}px;
    pointer-events: none;
    opacity: ${opacity};
    transform: scale(${scale}) rotate(${rotation}deg);
    transform-origin: center center;
    overflow: hidden;
  `;

  if (progress >= 1) {
    // Fully unpeeled — simple render with fade out
    const front = document.createElement('div');
    front.style.cssText = `width: ${size}px; height: ${size}px;`;
    front.innerHTML = svgContent;
    const svg = front.querySelector('svg');
    if (svg) { svg.style.width = '100%'; svg.style.height = '100%'; }
    wrapper.style.opacity = String(fadeOutAlpha);
    wrapper.style.transform = rotation ? `rotate(${rotation}deg)` : 'none';
    wrapper.appendChild(front);
    return wrapper;
  }

  // Mask — visible area
  const mask = document.createElement('div');
  mask.style.cssText = `
    position: relative;
    width: ${size - d}px; height: ${size}px;
    overflow: hidden;
    transform: translate(${d}px, 0px);
  `;

  // Move — image position inside mask
  const move = document.createElement('div');
  move.style.cssText = `
    position: relative;
    width: ${size}px; height: ${size}px;
    overflow: hidden;
    transform: translate(${-d}px, 0px);
  `;

  // Front face
  const front = document.createElement('div');
  front.style.cssText = `position: relative; width: ${size}px; height: ${size}px;`;
  front.innerHTML = svgContent;
  const svg1 = front.querySelector('svg');
  if (svg1) { svg1.style.width = '100%'; svg1.style.height = '100%'; }

  // Back face (flipped, darkened)
  const back = document.createElement('div');
  back.style.cssText = `
    position: absolute;
    width: ${size}px; height: ${size}px;
    left: 0; top: 0; z-index: 3;
    transform: translate(${-size + tx}px, 0px);
    overflow: hidden;
  `;
  const backImg = document.createElement('div');
  backImg.innerHTML = svgContent;
  backImg.style.cssText = `
    position: absolute; right: 0; top: 0;
    width: ${size}px; height: ${size}px;
    transform: scaleX(-1);
    opacity: 0.85;
    filter: brightness(0.2) saturate(0.3);
  `;
  const svg2 = backImg.querySelector('svg');
  if (svg2) { svg2.style.width = '100%'; svg2.style.height = '100%'; }
  back.appendChild(backImg);

  move.appendChild(front);
  move.appendChild(back);
  mask.appendChild(move);
  wrapper.appendChild(mask);

  return wrapper;
}


// ── Sticker SVGs ──────────────────────────────────────────────────

const STICKER_SVGS = {
  speech: `<svg viewBox="0 0 118 111" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M58.7227 1.34473C90.7449 1.34488 116.1 21.4861 116.1 45.6729C116.1 59.3558 108.037 71.6945 95.1777 79.8857L94.3789 80.3945L94.5889 81.3184C96.188 88.3648 99.7319 98.5068 107.613 108.917C91.1988 105.353 80.4975 97.0208 73.7188 89.1133L73.2109 88.5205L72.4434 88.668C67.9205 89.5402 63.3259 89.9856 58.7197 90C26.6985 89.9989 1.34473 69.859 1.34473 45.6729C1.34476 21.486 26.7003 1.34473 58.7227 1.34473Z" fill="#455F61" stroke="#8CF0F7" stroke-width="2.68957"/>
</svg>`,

  v: `<svg viewBox="0 0 92 135" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M81.6507 65.4638C80.6013 64.4244 79.3957 63.5534 78.077 62.8821L76.4434 57.3778L43.7211 57.1505L42.4672 61.5791C40.3571 62.0669 38.402 63.0685 36.778 64.4937L22.0301 48.4434C20.3446 49.1885 18.9121 50.4025 17.9055 51.9389C16.8989 53.4752 16.3611 55.2683 16.3572 57.1018V60.9987L0.0205078 77.9095L0.0858536 86.7912L40.8621 130.343C40.8621 130.343 83.8194 68.285 83.9215 68.4068C83.4028 67.4975 81.8345 65.5531 81.6507 65.4638Z" fill="#62D2FB"/>
<path d="M71.8037 61.3397H44.9258C44.0763 61.3397 43.2499 61.4222 42.4467 61.5873L42.1486 60.4588L28.7811 9.86423C28.7811 9.86423 27.0821 1.92026 35.0707 0.235665C43.0593 -1.45299 44.7583 6.48692 44.7583 6.48692L57.407 53.4485C59.1869 53.5504 60.964 53.6953 62.7368 53.8828L71.1543 11.2119C71.1543 11.2119 71.9221 3.12992 80.0578 3.889C88.1893 4.65214 87.4215 12.7341 87.4215 12.7341L78.9877 58.0395L78.0851 62.8863C76.1431 61.8863 73.9908 61.3564 71.8037 61.3397ZM7.82526 53.2212H8.5114C12.8365 53.2212 16.3367 56.704 16.3367 61.0028V77.9137C16.3372 78.9354 16.1352 79.9471 15.7422 80.8912C15.3492 81.8353 14.7728 82.6932 14.0461 83.4158C13.3194 84.1385 12.4566 84.7117 11.5069 85.1028C10.5573 85.4939 9.53937 85.6953 8.5114 85.6953H7.82526C6.79729 85.6953 5.77939 .4939 4.82972 85.1028C3.88005 84.7117 3.01722 84.1385 2.29052 83.4158C1.56383 82.6932 0.987507 81.8353 0.594491 80.8912C0.201475 79.9471 -0.000535453 78.9354 1.0659e-06 77.9137V61.0028C1.0659e-06 56.704 3.50013 53.2212 7.82526 53.2212ZM36.0795 65.2366L35.8508 65.4883C33.8246 67.6793 32.6919 70.5416 32.6733 73.5175C32.6733 73.7732 32.7264 74.0168 32.7468 74.2684C32.9265 77.0206 34.0047 79.513 35.7201 81.4696C35.4213 81.9842 35.0666 82.4648 34.6623 82.9025C33.9109 83.7738 32.9796 84.4743 31.9317 84.9562C30.8838 85.438 29.7438 85.6901 28.5891 85.6953C26.4228 85.6953 24.3451 84.8399 22.8133 83.3174C21.2814 81.7949 20.4208 79.7299 20.4208 77.5767V53.2212C20.4208 51.431 21.0212 49.7911 22.0096 48.4475C22.7646 47.4152 23.7538 46.5744 24.897 45.9932C26.0402 45.4121 27.3051 45.107 28.5891 45.1027C30.7555 45.1027 32.8332 45.958 34.365 47.4805C35.8969 49.003 36.7575 51.068 36.7575 53.2212V64.4978C36.5083 64.7211 36.3123 64.9971 36.0795 65.2366Z" fill="#25475D"/>
<path d="M8.4215 89.754C10.4063 89.7544 12.3601 89.2642 14.1068 88.3274C15.8535 87.3906 17.3384 86.0367 18.4277 84.3877C18.93 85.1305 19.5345 85.7922 20.188 86.4051C25.0277 90.9312 32.5793 90.643 37.2067 86.056C37.8275 85.439 38.4442 84.8179 38.9179 84.0751L38.9057 84.0629C39.7266 84.5297 40.8416 85.6947 44.9257 85.6947H55.2873C53.7449 86.8881 52.3421 88.2497 51.1051 89.754C46.0897 95.7089 42.8837 104.392 42.8837 114.11C42.8837 114.648 43.0988 115.164 43.4818 115.545C43.8647 115.925 44.3842 116.139 44.9257 116.139C45.4673 116.139 45.9868 115.925 46.3697 115.545C46.7527 115.164 46.9678 114.648 46.9678 114.11C46.9678 103.767 50.8723 94.7266 56.6759 89.754C59.6655 87.1926 63.1452 85.6947 66.8781 85.6947C69.7901 86.0154 70.3374 81.6355 67.3886 81.6355H44.9257C42.7594 81.6355 40.6817 80.7801 39.1499 79.2576C37.618 77.7351 36.7574 75.6701 36.7574 73.517C36.7574 71.3638 37.618 69.2988 39.1499 67.7763C40.6817 66.2538 42.7594 65.3984 44.9257 65.3984H77.5991C81.1033 65.3984 84.3788 67.8178 85.4121 71.1423L89.8515 85.6947C90.2722 87.0546 91.8079 93.2896 91.5301 94.5886C91.5301 114.11 72.3509 134.406 49.0099 134.406C22.3117 134.406 0.63708 113.172 0.0571289 86.7745L0.114307 86.8151C2.2699 88.7026 5.04225 89.7471 7.91506 89.754H8.4215Z" fill="#25475D"/>
</svg>`,

  thumbsup: `<svg viewBox="0 0 111 124" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M110.035 60.7432C110.035 59.0146 109.623 57.3924 108.932 55.9181C104.324 41.0511 82.7482 42.1371 52.0587 41.4119C46.9278 41.2916 49.8627 35.2328 51.6635 21.9329C52.8354 13.2827 47.2577 0 37.8825 0C22.4243 0 37.2948 12.1933 23.6271 42.3467C16.3242 58.4578 0 49.4331 0 65.6164V102.454C0 108.754 0.618601 114.809 9.47835 115.806C18.0666 116.771 16.1352 122.892 28.5244 122.892H90.5357C93.5731 122.888 96.485 121.68 98.6324 119.532C100.78 117.384 101.987 114.472 101.99 111.434C101.99 108.815 101.073 106.43 99.5914 104.499C103.097 102.537 105.502 98.8319 105.502 94.536C105.502 91.9242 104.588 89.5391 103.111 87.6111C106.626 85.6522 109.039 81.944 109.039 77.6413C109.039 74.5174 107.774 71.6856 105.736 69.6133C107.072 68.5519 108.152 67.2035 108.896 65.6681C109.641 64.1327 110.03 62.4495 110.035 60.7432Z" fill="#FAF336" fill-opacity="0.3"/>
<path d="M91.0461 52.5713H68.7639C68.7639 52.5713 61.7004 53.4058 61.7007 60.4741C61.701 67.5424 67.3076 69.554 67.3076 69.554C67.3076 69.554 62.0079 72.9662 62.0079 78.2909C62.0079 83.6156 67.3075 86.6304 67.3075 86.6304C67.3075 86.6304 63.1629 88.1548 63.3115 94.6471C63.4601 101.139 68.7639 103.87 68.7639 103.87C68.7639 103.87 64.598 106.222 65.1291 112.898C65.6601 119.573 70.2279 121.212 70.2279 121.212C70.2279 121.212 87.8679 121.948 92.4196 121.212C96.9712 120.476 99.0245 116.826 99.0245 116.826" stroke="#FAF336" stroke-width="3.58609" stroke-linecap="round"/>
<path d="M67.4102 69.6452C67.4102 69.6452 96.8675 70.7031 101.765 69.3971C106.663 68.0912 107.409 64.7793 107.409 64.7793" stroke="#FAF336" stroke-width="3.58609" stroke-linecap="round"/>
<path d="M67.504 87.0123C67.504 87.0123 95.9297 88.3182 100.734 87.0123C105.539 85.7063 106.649 81.5986 106.649 81.5986" stroke="#FAF336" stroke-width="3.58609" stroke-linecap="round"/>
<path d="M68.2344 104.073C68.2344 104.073 92.3997 104.82 97.2974 103.514C102.195 102.208 102.941 98.8965 102.941 98.8965" stroke="#FAF336" stroke-width="3.58609" stroke-linecap="round"/>
</svg>`,

  bad: `<svg viewBox="0 0 108 108" fill="none" xmlns="http://www.w3.org/2000/svg">
<circle opacity="0.3" cx="53.7914" cy="53.7914" r="53.7914" fill="#E5265D"/>
<path d="M88.0835 81.0236C88.0835 81.0236 78.9362 66.9033 54.1277 66.9033C29.3191 66.9033 20.1718 81.0236 20.1718 81.0236" stroke="#F655AB" stroke-width="3.79902" stroke-linecap="round"/>
<ellipse cx="43.2552" cy="40.7595" rx="4.71368" ry="16.9138" fill="#993E5B"/>
<ellipse cx="64.6053" cy="40.7595" rx="4.71368" ry="16.9138" fill="#993E5B"/>
</svg>`,

  smile: `<svg viewBox="0 0 108 108" fill="none" xmlns="http://www.w3.org/2000/svg">
<circle opacity="0.3" cx="53.7914" cy="53.7914" r="53.7914" fill="#93DA6A"/>
<path d="M20.2412 60.723C20.2412 60.723 29.3913 85.9551 54.2074 85.9551C79.0236 85.9551 88.1737 60.723 88.1737 60.723" stroke="url(#paint0_linear_279_218)" stroke-width="3.46734" stroke-linecap="round"/>
<ellipse cx="43.2547" cy="40.7595" rx="4.71368" ry="16.9138" fill="#748C65"/>
<ellipse cx="64.6053" cy="40.7595" rx="4.71368" ry="16.9138" fill="#748C65"/>
<defs>
<linearGradient id="paint0_linear_279_218" x1="53.8958" y1="85.9551" x2="53.8958" y2="60.723" gradientUnits="userSpaceOnUse">
<stop stop-color="#8FF654"/>
<stop offset="1" stop-color="#D2FC6D"/>
</linearGradient>
</defs>
</svg>`,

  party: `<svg viewBox="0 0 118 123" fill="none" xmlns="http://www.w3.org/2000/svg">
<circle opacity="0.3" cx="56.096" cy="73.6751" r="48.9905" fill="#93DA6A"/>
<ellipse cx="46.5" cy="56.3759" rx="4.29298" ry="15.4042" fill="#748C65"/>
<ellipse cx="65.9448" cy="56.3759" rx="4.29298" ry="15.4042" fill="#748C65"/>
<path d="M86.6894 116.117C88.6645 116.117 90.2656 113.601 90.2656 110.498C90.2656 107.394 88.6645 104.878 86.6894 104.878C84.7144 104.878 83.1133 107.394 83.1133 110.498C83.1133 113.601 84.7144 116.117 86.6894 116.117Z" fill="#62D2FB" fill-opacity="0.980392"/>
<path d="M107.157 57.6041C110.157 55.4927 112.062 53.033 111.412 52.1101C110.762 51.1873 107.804 52.1507 104.805 54.262C101.805 56.3734 99.9007 58.8331 100.55 59.756C101.2 60.6789 104.158 59.7154 107.157 57.6041Z" fill="#FAF336"/>
<path d="M15.6929 114.955C16.8724 114.181 16.3229 111.259 14.4656 108.428C12.6082 105.597 10.1463 103.929 8.96679 104.703C7.78726 105.477 8.33674 108.399 10.1941 111.23C12.0514 114.061 14.5133 115.729 15.6929 114.955Z" fill="#FAF336"/>
<path d="M8.23011 94.9841C11.6075 94.7449 14.2645 93.4101 14.1648 92.0029C14.0651 90.5957 11.2465 89.6488 7.86912 89.8881C4.49178 90.1273 1.83472 91.4621 1.9344 92.8693C2.03409 94.2765 4.85278 95.2234 8.23011 94.9841Z" fill="#62D2FB"/>
<path d="M7.15229 23.5476C11.1024 23.5476 14.3046 21.2604 14.3046 18.4389C14.3046 15.6174 11.1024 13.3301 7.15229 13.3301C3.20219 13.3301 0 15.6174 0 18.4389C0 21.2604 3.20219 23.5476 7.15229 23.5476Z" fill="#62D2FB"/>
<path d="M37.2407 33.0182C38.9166 31.3423 38.496 28.2046 36.3014 26.0101C34.1067 23.8155 30.9691 23.395 29.2932 25.071C27.6173 26.7469 28.0379 29.8845 30.2326 32.0791C32.4272 34.2737 35.5649 34.6941 37.2407 33.0182Z" fill="#FAF336"/>
<path d="M59.1575 24.8733C62.906 21.972 64.8527 18.2091 63.5056 16.4688C62.1586 14.7284 58.0279 15.6696 54.2794 18.5709C50.5309 21.4722 48.5842 25.2351 49.9312 26.9754C51.2783 28.7158 55.409 27.7746 59.1575 24.8733Z" fill="#FAF336"/>
<path d="M96.2389 54.256L99.8151 54.7669L100.735 51.1907L101.246 49.1472L80.7082 46.2863C90.0062 53.3364 95.6259 54.256 96.2389 54.256ZM112.689 3.78125L104.413 8.48133L102.369 9.60526L110.952 10.8314C111.565 8.27698 112.689 3.78125 112.689 3.78125ZM94.3997 14.101L85.9192 18.9032L108.091 22.0707L109.522 16.2467L94.3997 14.101ZM70.1841 27.7925H70.082L105.333 32.9013L106.661 27.486L77.9495 23.399L70.1841 27.7925ZM73.1472 39.5427L102.574 43.7319L104.004 38.2144L68.5493 33.1056C68.958 34.2296 70.1841 36.4774 73.1472 39.5427Z" fill="#617655"/>
<path d="M77.9507 23.3986L106.662 27.4856L108.093 22.0703L85.9204 18.9028L77.9507 23.3986ZM110.34 13.0788C110.34 13.0788 110.647 11.6484 110.851 10.9331L102.269 9.70703L94.2988 14.2028L109.421 16.3484L110.34 13.0788ZM67.1201 29.4269L68.244 32.6965C68.2849 32.8805 68.3564 33.0542 68.4484 33.2074L103.903 38.3162L105.232 32.9009L69.981 27.8943L67.1201 29.4269ZM80.3008 45.9794C80.4029 46.0815 80.6073 46.1837 80.7095 46.2859L101.247 49.249L102.575 43.8337L73.1485 39.6445C75.3861 41.9128 77.777 44.0278 80.3008 45.9794Z" fill="#A1F75A"/>
<path d="M112.588 9.80886C115.297 9.80886 117.492 7.61307 117.492 4.90443C117.492 2.19579 115.297 0 112.588 0C109.879 0 107.684 2.19579 107.684 4.90443C107.684 7.61307 109.879 9.80886 112.588 9.80886Z" fill="url(#paint0_linear_284_274)"/>
<path d="M61.6519 89.4558L93.6902 89.4558C99.5323 89.4558 108.005 85.4786 108.005 77.9425C108.005 70.4064 101.824 68.3232 98.7342 68.2236C96.2421 68.2236 91.2579 70.25 91.2579 75.5504C91.2579 79.7371 94.0989 81.2324 97.538 81.2324C99.6313 81.2324 101.76 80.0082 101.76 76.4965C101.76 74.2787 99.7245 73.1466 98.4176 73.0066" stroke="#A1F75A" stroke-width="3.15721" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M51.5361 83.4816C51.7826 81.8311 53.4364 78.5303 58.0798 78.5303C62.7233 78.5303 63.7324 81.8311 63.6565 83.4816C63.3978 89.1103 56.3731 88.9437 56.3731 88.9437C59.0664 88.9816 64.4531 90.2638 64.4531 95.0891C64.4531 99.1291 60.3229 100.381 58.0798 100.381C55.8986 100.419 51.5361 99.4478 51.5361 95.2598" stroke="url(#paint1_linear_284_274)" stroke-width="3.15721" stroke-linecap="round" stroke-linejoin="round"/>
<defs>
<linearGradient id="paint0_linear_284_274" x1="112.543" y1="-8.71837e-10" x2="112.543" y2="9.80886" gradientUnits="userSpaceOnUse">
<stop stop-color="#8FF654"/>
<stop offset="1" stop-color="#D2FC6D"/>
</linearGradient>
<linearGradient id="paint1_linear_284_274" x1="57.9354" y1="78.5303" x2="57.9354" y2="100.382" gradientUnits="userSpaceOnUse">
<stop stop-color="#8FF654"/>
<stop offset="1" stop-color="#D2FC6D"/>
</linearGradient>
</defs>
</svg>`,

  clap: `<svg viewBox="0 0 117 126" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M46.4272 85.65C45.4993 86.5392 44.552 85.505 44.552 85.505C44.552 85.505 28.6327 69.0348 27.6082 68.3098C26.1583 67.2756 23.0653 65.6711 20.0206 68.8801C18.7544 70.214 16.686 73.1717 20.6392 77.8498C21.4898 78.8551 46.2822 104.372 47.7224 105.745C47.7224 105.745 59.1665 116.619 66.0484 120.678C67.9622 121.809 70.108 122.998 72.6114 123.82C75.1052 124.641 77.9179 125.192 80.8755 125.163C83.8332 125.163 86.8972 124.554 89.7873 123.462C92.6773 122.36 95.3643 120.765 97.8001 118.938C98.3994 118.475 98.9986 118.001 99.5689 117.508L101.202 116.126C102.343 115.15 103.396 114.135 104.411 113.081C106.451 110.993 108.287 108.78 109.901 106.508C111.506 104.227 112.869 101.869 113.942 99.5299C115.015 97.1908 115.769 94.842 116.203 92.6189C116.667 90.4055 116.783 88.3177 116.687 86.5102C116.648 84.6931 116.271 83.1369 115.952 81.8997C115.595 80.6625 115.227 79.7346 114.928 79.1257C114.638 78.5168 114.483 78.1881 114.483 78.1881C114.077 77.0959 113.7 76.052 113.342 75.1145C112.376 72.4661 111.264 69.4891 110.104 66.4347C109.612 65.1395 109.389 64.5499 109.389 64.5499L109.399 64.5692C105.146 53.4247 100.574 41.9323 100.574 41.9323C99.8782 39.9122 97.4038 39.2259 95.5867 40.5598C90.3769 44.397 88.8304 49.9258 90.7538 55.7832L95.664 68.7545C96.3502 70.2043 94.5234 71.9055 93.2669 70.9099C89.3233 67.7782 80.9625 59.1081 80.9625 59.1081C77.2316 55.6092 56.1605 34.5091 54.7396 33.2235C51.9076 30.6428 48.3506 29.338 45.6733 31.3581C42.9476 33.4072 42.213 36.5485 44.9097 39.9315C45.6443 40.8497 66.9473 62.8391 66.9473 62.8391C68.1942 64.1149 66.7637 65.9418 65.4008 64.7142C65.4008 64.7142 38.8976 37.7084 37.6991 36.4422C34.9831 33.5715 30.6722 32.9819 28.1494 35.3983C25.6847 37.7664 25.791 41.6037 28.5457 44.5807C29.4253 45.5279 48.0897 64.7819 55.5709 72.669C56.0735 73.2007 56.4601 73.9062 55.7449 74.5925C55.7352 74.6022 55.0103 75.4141 54.0437 74.3992C52.0139 72.2824 31.7257 51.6366 30.5949 50.5154C28.0045 47.954 24.5538 46.7651 21.8281 49.3265C19.3344 51.6656 18.9768 55.6865 21.9054 58.4992L46.4852 83.8812C46.5045 83.8909 47.2971 84.8188 46.4272 85.65Z" fill="#73598B"/>
<path d="M37.3319 79.5417C36.8293 80.7209 35.5437 80.1313 35.5437 80.1313C35.5437 80.1313 14.4726 71.1519 13.2451 70.8813C11.5053 70.4947 8.0353 70.224 6.47913 74.3609C5.83153 76.0814 5.07761 79.6094 10.5387 82.3834C11.7179 82.9827 44.4748 96.8336 46.3403 97.5488C46.3403 97.5488 61.1094 103.116 69.0352 104.17C71.239 104.46 73.6844 104.73 76.3038 104.508C78.9231 104.295 81.7262 103.715 84.4326 102.527C87.1583 101.376 89.739 99.6173 91.9718 97.4908C94.2045 95.3547 96.0603 92.8416 97.5875 90.2126C97.9645 89.5553 98.3318 88.8884 98.6604 88.2118L99.6366 86.3077C100.304 84.9641 100.883 83.611 101.415 82.2578C102.488 79.5417 103.31 76.787 103.919 74.0613C104.508 71.3356 104.846 68.6389 104.924 66.0581C105.001 63.4774 104.779 61.0223 104.324 58.8089C103.899 56.5858 103.184 54.6237 102.391 52.9902C101.647 51.3277 100.69 50.0518 99.9266 49.0273C99.1147 48.0317 98.4188 47.3165 97.9065 46.8718C97.4039 46.4272 97.1332 46.1856 97.1332 46.1856C96.3406 45.335 95.577 44.5231 94.8908 43.7982C92.9673 41.7297 90.7829 39.4293 88.5308 37.0709C87.5739 36.0657 87.1389 35.621 87.1389 35.621L87.1583 35.6404C78.8941 27.0283 70.2144 18.2229 70.2144 18.2229C68.7935 16.628 66.2418 16.9663 65.0916 18.8995C61.786 24.4669 62.5109 30.1503 66.5608 34.7995L76.1298 44.8421C77.3283 45.9053 76.3037 48.1864 74.7572 47.7611C69.9051 46.4079 58.8379 41.6717 58.8379 41.6717C54.0341 39.9029 26.4097 28.6618 24.6022 28.0238C20.9873 26.748 17.208 26.9316 15.5262 29.8313C13.8154 32.7793 14.3566 35.9593 18.1649 38.0278C19.1991 38.5884 47.3745 50.5545 47.3745 50.5545C49.0176 51.2407 48.4087 53.4831 46.6786 52.8839C46.6786 52.8839 11.7566 38.3177 10.1617 37.6122C6.54679 36.0173 2.34223 37.1579 0.960047 40.3669C-0.383478 43.5082 1.21135 47.0072 4.90363 48.6696C6.07317 49.2013 30.7689 59.6788 40.7245 64.0284C41.3914 64.3183 42.0197 64.8209 41.6331 65.7392C41.6331 65.7488 41.2755 66.7831 39.9899 66.2225C37.2932 65.0626 10.5774 53.9278 9.09852 53.3382C5.71554 51.985 2.08126 52.2363 0.55409 55.6482C-0.837763 58.7702 0.39944 62.6172 4.18837 64.067L36.7036 77.8889C36.7036 77.8889 37.8055 78.4398 37.3319 79.5417Z" fill="#73598B"/>
<path d="M94.4363 64.9073C95.5285 67.4397 97.2683 69.2762 94.6682 71.161C91.1306 73.7224 83.891 64.946 80.9914 61.9979C77.3861 58.3153 73.8774 54.4201 70.2045 50.7858C65.2074 45.8273 58.3544 39.1 53.4733 34.0062C47.8189 28.1102 42.1645 35.1468 44.8418 40.6175C45.0932 41.1588 45.4604 41.6904 45.9341 42.251C47.3839 43.9038 48.9497 45.4407 50.4866 47.0162C50.5059 47.0355 62.5203 58.5376 66.4542 62.5102C68.2424 64.366 67.2758 66.6568 66.1353 65.6226C64.9947 64.5883 57.2815 57.6967 53.7826 54.1301C48.2828 48.524 41.2656 41.5261 34.9829 36.297C31.4259 33.3296 23.0651 39.3417 30.9523 47.0838C31.2519 47.3835 54.5172 70.1847 57.4652 73.0941C58.4221 74.0317 56.8852 75.0176 56.8852 75.0176C56.2473 75.5782 31.1843 51.8103 30.2467 50.8728C25.1143 45.721 16.2799 52.0907 23.5098 59.4655C26.1485 62.1526 34.5093 70.7453 39.9414 76.3611C41.7392 78.2266 46.1564 82.2281 48.8048 84.5382C49.3557 85.0215 48.0025 85.5918 47.6739 86.0364C47.1906 86.7033 29.2028 70.4167 27.347 68.9282C23.2198 65.6226 16.0672 71.4413 20.2621 77.0377C22.4175 79.9084 37.3993 94.0782 39.5644 96.137C50.8055 106.818 52.961 109.466 66.6379 119.141C68.3777 120.378 73.3362 124.206 71.8767 123.587C52.671 115.352 35.7658 96.2916 21.1513 82.9724C16.8791 79.0771 13.5928 71.8279 18.6479 66.9951C20.6391 65.1006 22.0019 64.6946 24.5827 64.8493C24.5827 64.8493 24.428 64.6657 22.1759 62.2686C20.0011 59.9585 14.9943 52.9992 19.6435 48.5047C23.2971 44.9671 27.3857 46.5136 27.0764 46.1656C23.6064 42.019 24.0317 37.4279 26.9894 34.6538C30.5464 31.3095 35.3792 31.1645 41.6522 37.6405C41.2656 36.4806 40.3667 33.6196 43.363 30.9036C49.1624 25.6261 54.0725 29.415 65.1204 41.3038C74.3027 51.1531 88.5402 65.6805 88.5402 65.6805C89.3521 66.4055 91.4689 68.9475 92.7931 68.1453C93.5664 67.6717 92.3485 66.2508 91.0726 63.3318C86.4911 52.8832 86.3945 43.8072 96.6304 40.0666C97.2876 39.4577 92.7448 43.4399 91.3723 47.9248C90.0481 52.2356 91.9232 59.0596 94.4363 64.9073Z" fill="#BC73FF"/>
<path d="M94.272 1.34473L88.0764 20.7823M37.4477 20.2701L27.1055 7.96569M47.4033 1.34473L45.1126 19.2842M105.31 18.9749L93.3731 28.5632" stroke="#BC73FF" stroke-width="2.68957" stroke-miterlimit="10" stroke-linecap="round"/>
</svg>`,

  tag: `<svg viewBox="0 0 106 114" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M9.76465 10.3535H43.8936C46.7813 10.3535 49.2042 10.6674 51.0195 12.4854L51.0283 12.4941L100.721 61.3838C104.64 65.3113 104.708 71.655 100.813 75.5557H100.812L66.7441 109.723L66.7373 109.729C65.8264 110.656 64.7403 111.392 63.542 111.895C62.3436 112.397 61.0572 112.655 59.7578 112.655C58.4584 112.655 57.172 112.397 55.9736 111.895C54.7753 111.392 53.6892 110.656 52.7783 109.729L52.7734 109.726L3.48145 60.0332L3.47754 60.0293L3.31152 59.8574C1.64448 58.0644 1.34476 55.7074 1.34473 52.9199V18.7734C1.34473 15.8768 2.14493 13.8209 3.47852 12.4873C4.8121 11.1537 6.86797 10.3535 9.76465 10.3535ZM18.1592 20.7549C16.4576 20.7553 14.825 21.4313 13.6221 22.6348C13.0265 23.2306 12.5547 23.9384 12.2324 24.7168C11.9102 25.4953 11.7439 26.3303 11.7441 27.1729C11.7444 28.0152 11.9108 28.8497 12.2334 29.6279C12.556 30.4061 13.0292 31.1134 13.625 31.709C14.2207 32.3043 14.9279 32.7764 15.7061 33.0986C16.4845 33.4209 17.3196 33.5871 18.1621 33.5869C19.0046 33.5867 19.8389 33.4202 20.6172 33.0977C21.3954 32.7751 22.1027 32.3028 22.6982 31.707C23.9012 30.5035 24.5766 28.8706 24.5762 27.1689C24.5757 25.4675 23.8997 23.8357 22.6963 22.6328C21.4929 21.43 19.8607 20.7546 18.1592 20.7549Z" fill="#815B46" stroke="#FF9860" stroke-width="2.68957"/>
<path d="M20.9178 27.8331C20.6643 28.0868 20.3633 28.2881 20.0319 28.4255C19.7006 28.5629 19.3454 28.6337 18.9867 28.6338C18.2623 28.634 17.5675 28.3465 17.0551 27.8345C16.5427 27.3224 16.2547 26.6278 16.2544 25.9034C16.2541 25.179 16.5417 24.4841 17.0537 23.9717L40.2247 0.800684C40.4783 0.546963 40.7793 0.345665 41.1107 0.208283C41.442 0.0709017 41.7971 0.000126961 42.1558 1.70657e-07C42.5145 -0.000126619 42.8697 0.070397 43.2012 0.207544C43.5326 0.344692 43.8338 0.545777 44.0875 0.799319C44.3412 1.05286 44.5425 1.35389 44.6799 1.68523C44.8173 2.01657 44.888 2.37172 44.8882 2.73041C44.8883 3.0891 44.8178 3.4443 44.6806 3.77574C44.5435 4.10717 44.3424 4.40835 44.0889 4.66207L20.9178 27.8331Z" fill="#9E6E54"/>
</svg>`,

};


// ── 4. Eraser Wipe ─────────────────────────────────────────────────
// Based on: auto-lecture-creation/timeline-eraser-effect.js

// ── 4. Eraser Wipe (Alpha Matte + 45° diagonal zigzag) ────────────
// Based on: auto-lecture-creation/epic2prime-eraser-animation.js
// Applies CSS mask to stage so content actually disappears.

function renderEraserWipe(layer, elapsed, p, ctx) {
  const rawProgress = Math.min(elapsed / p.duration, 1);
  if (rawProgress <= 0) return null;
  // easing: 처음 천천히 → 중반 가속 → 끝 마무리
  const progress = easeInOut(rawProgress);

  const W = 1920, H = 1080;
  const brushSize = p.brushSize;
  const sweepCount = p.sweepCount;
  const padding = 80;

  // Bounding box = full viewport
  const box = { x: -padding, y: -padding, width: W + padding * 2, height: H + padding * 2 };

  // Calculate 45° diagonal zigzag paths
  const paths = _calculateZigzagPaths(box, sweepCount, brushSize);
  paths.forEach(pa => {
    pa.length = Math.hypot(pa.endX - pa.startX, pa.endY - pa.startY);
  });
  const totalLength = paths.reduce((sum, pa) => sum + pa.length, 0);

  // Create mask canvas (white = visible, erased = transparent)
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = W;
  maskCanvas.height = H;
  const maskCtx = maskCanvas.getContext('2d');
  if (!maskCtx) return null;

  // Fill white (everything visible)
  maskCtx.fillStyle = 'white';
  maskCtx.fillRect(0, 0, W, H);

  // Erase with destination-out
  maskCtx.globalCompositeOperation = 'destination-out';
  maskCtx.lineCap = 'round';
  maskCtx.lineJoin = 'round';
  maskCtx.strokeStyle = 'white';
  maskCtx.lineWidth = brushSize;

  const targetLength = progress * totalLength;
  let drawn = 0;

  for (const path of paths) {
    const pathStart = drawn;
    const pathEnd = drawn + path.length;

    if (targetLength > pathStart) {
      const toRatio = Math.min(1, (targetLength - pathStart) / path.length);
      const toX = path.startX + (path.endX - path.startX) * toRatio;
      const toY = path.startY + (path.endY - path.startY) * toRatio;

      maskCtx.beginPath();
      maskCtx.moveTo(path.startX, path.startY);
      maskCtx.lineTo(toX, toY);
      maskCtx.stroke();
    }

    drawn += path.length;
    if (targetLength <= pathEnd) break;
  }

  // Apply mask to stage via ctx
  if (ctx?.stageEl) {
    const dataUrl = maskCanvas.toDataURL('image/png');
    ctx.stageEl.style.webkitMaskImage = `url("${dataUrl}")`;
    ctx.stageEl.style.maskImage = `url("${dataUrl}")`;
    ctx.stageEl.style.webkitMaskSize = '100% 100%';
    ctx.stageEl.style.maskSize = '100% 100%';
    ctx.stageEl.style.webkitMaskRepeat = 'no-repeat';
    ctx.stageEl.style.maskRepeat = 'no-repeat';

    // eraser 완료 후에도 mask 유지 — comp 전환 시 _loadComp에서 리셋
    if (progress >= 1) {
      ctx._eraserCleanup = true;
    }
  }

  // Return empty element (visual is handled via mask on stage)
  const el = document.createElement('div');
  el.className = 'layer layer-screen-fx fx-eraser';
  el.dataset.layerId = layer.id;
  el.style.cssText = 'position:absolute; width:0; height:0; pointer-events:none;';
  return el;
}

function _calculateZigzagPaths(box, sweepCount, brushSize) {
  const paths = [];
  const diagonal = Math.hypot(box.width, box.height);
  const spacing = brushSize * 0.5;
  const actualSweeps = Math.max(sweepCount, Math.ceil(diagonal / spacing));

  const startOffset = -Math.max(box.width, box.height);
  const endOffset = Math.max(box.width, box.height) * 2;
  const step = (endOffset - startOffset) / actualSweeps;

  for (let i = 0; i < actualSweeps; i++) {
    const offset = startOffset + step * (i + 0.5);
    const isEven = i % 2 === 0;
    let startX, startY, endX, endY;

    if (isEven) {
      startX = box.x + offset; startY = box.y;
      endX = box.x; endY = box.y + offset;
      if (startX < box.x) { startY = box.y + (box.x - startX); startX = box.x; }
      if (startX > box.x + box.width) { startX = box.x + box.width; startY = box.y + offset - box.width; }
      if (endY > box.y + box.height) { endX = box.x + (endY - box.y - box.height); endY = box.y + box.height; }
      if (endY < box.y) { endY = box.y; endX = box.x + offset; }
    } else {
      startX = box.x; startY = box.y + offset;
      endX = box.x + offset; endY = box.y;
      if (startY > box.y + box.height) { startX = box.x + (startY - box.y - box.height); startY = box.y + box.height; }
      if (startY < box.y) { startY = box.y; startX = box.x + offset; }
      if (endX > box.x + box.width) { endY = box.y + (endX - box.x - box.width); endX = box.x + box.width; }
      if (endX < box.x) { endX = box.x; endY = box.y + offset; }
    }

    const length = Math.hypot(endX - startX, endY - startY);
    if (length > 10) {
      paths.push({ startX, startY, endX, endY, length });
    }
  }

  return paths;
}
