/**
 * TextLayer renderer — renders plain, math, and mixed text content.
 * Uses KaTeX for math rendering.
 */

import { evaluateTransform } from '../engine/property-eval.js';
import { toCSS } from './color.js';
import { applyBehaviors } from './behaviors.js';
import { renderMathInline } from './math.js';

// ── Motion Presets (matches data/theme/type1/07-emphasis.json) ──
const MOTION_PRESETS = {
  BounceRise: {
    splitBy: 'char', duration: 1.2, defaultDelay: 0.05,
    overshoot: true,
    from: { opacity: 0, rotation: -25, scale: 0, translateY: 50 },
    to:   { opacity: 1, rotation: 0, scale: 1.0, translateY: 0 },
    transformOrigin: 'center bottom',
  },
  CornerBurst: {
    splitBy: 'char', duration: 1.0, defaultDelay: 0.04,
    from: { translateX: 40, translateY: -120, scale: 0 },
    to:   { translateX: 0, translateY: 0, scale: 1.0 },
    easing: 'expoOut',
    transformOrigin: 'center center',
    wrapperFrom: { rotation: -20 },
    wrapperTo: { rotation: 0 },
  },
  CleanRise: {
    splitBy: 'char', duration: 0.8, defaultDelay: 0.07,
    from: { opacity: 0, scale: 0, translateY: 25 },
    to:   { opacity: 1, scale: 1.0, translateY: 0 },
    easing: 'expoOut',
    transformOrigin: 'center bottom',
  },
  SpinScatterIn: {
    splitBy: 'char', duration: 0.8, defaultDelay: 0.04,
    randomX: 50,
    randomOrder: true,
    randomRotation: 360,
    from: { opacity: 0, scale: 0, translateY: 80 },
    to:   { opacity: 1, scale: 1.0, translateY: 0 },
    easing: 'expoOut',
    transformOrigin: 'center center',
  },
  BlurFloatIn: {
    splitBy: 'none', duration: 0.7,
    from: { opacity: 0, translateY: 38, scale: 0.9, blur: 10 },
    to:   { opacity: 1, translateY: 0, scale: 1.0, blur: 0 },
    easing: 'expoOut',
  },
  SoftOvershoot: {
    splitBy: 'none', duration: 0.76,
    from: { opacity: 0, translateY: 22, scale: 0.45, blur: 6 },
    to:   { opacity: 1, translateY: 0, scale: 1.0, blur: 0 },
    easing: 'expoOut',
    scaleEasing: 'backOutStrong',
  },
  DiagonalRise: {
    splitBy: 'none', duration: 0.66,
    from: { opacity: 0, translateX: -24, translateY: 22, skewX: -6, blur: 8 },
    to:   { opacity: 1, translateX: 0, translateY: 0, skewX: 0, blur: 0 },
    easing: 'expoOut',
  },
  BounceDrop: {
    splitBy: 'char', duration: 0.8, defaultDelay: 0.04,
    from: { opacity: 0, translateY: -45 },
    to:   { opacity: 1, translateY: 0 },
    easing: 'backOut',
  },
  TwistGrow: {
    splitBy: 'char', duration: 0.7, defaultDelay: 0.04,
    from: { opacity: 0, scale: 0, rotation: -20 },
    to:   { opacity: 1, scale: 1.0, rotation: 0 },
    easing: 'expoOut',
    transformOrigin: 'center center',
  },
  FlipReveal: {
    splitBy: 'char', duration: 0.8, defaultDelay: 0.04,
    from: { opacity: 0, rotateX: 100 },
    to:   { opacity: 1, rotateX: 0 },
    easing: 'expoOut',
  },
  SmoothSlideUp: {
    splitBy: 'none', duration: 0.8,
    from: { opacity: 0, translateY: 24 },
    to:   { opacity: 1, translateY: 0 },
    easing: 'expoOut',
  },
  SoftDrop: {
    splitBy: 'none', duration: 0.5,
    from: { opacity: 0, translateY: -15 },
    to:   { opacity: 1, translateY: 0 },
    easing: 'easeOut',
  },
  DeepDown: {
    splitBy: 'none', duration: 1.2,
    from: { opacity: 0, translateY: -100 },
    to:   { opacity: 1, translateY: 0 },
    easing: 'expoOut',
  },
  SequentialFade: {
    splitBy: 'char', duration: 0.3, defaultDelay: 0.04,
    from: { opacity: 0 },
    to:   { opacity: 1 },
    easing: 'easeOut',
  },
  TypeOn: {
    splitBy: 'char', duration: 0.01, defaultDelay: 0.06,
    from: { opacity: 0 },
    to:   { opacity: 1 },
    easing: 'easeOut',
  },
  Popup: {
    splitBy: 'none', duration: 0.5,
    from: { opacity: 0, scale: 0 },
    to:   { opacity: 1, scale: 1.0 },
    easing: 'bounce',
  },
  HorizontalSplit: {
    splitBy: 'none', duration: 0.8,
    from: { clipInset: 50, scale: 1.08 },
    to:   { clipInset: 0, scale: 1.0 },
    easing: 'expoOut',
  },
  fadeIn: {
    splitBy: 'none', duration: 1.0,
    from: { opacity: 0 },
    to:   { opacity: 1 },
    easing: 'easeOut',
  },
  fadeOut: {
    splitBy: 'none', duration: 1.0,
    from: { opacity: 1 },
    to:   { opacity: 0 },
    easing: 'easeOut',
  },
};
// legacy aliases (기존 lecture 데이터 호환)
MOTION_PRESETS.microSlide = MOTION_PRESETS.BounceRise;
MOTION_PRESETS.rubberPop = MOTION_PRESETS.CornerBurst;
MOTION_PRESETS.layerPop = MOTION_PRESETS.CleanRise;
MOTION_PRESETS.spinIn = MOTION_PRESETS.SpinScatterIn;
MOTION_PRESETS.floatBloom = MOTION_PRESETS.BlurFloatIn;
MOTION_PRESETS.elasticPop = MOTION_PRESETS.SoftOvershoot;
MOTION_PRESETS.slideSpark = MOTION_PRESETS.DiagonalRise;
MOTION_PRESETS.letterDrop = MOTION_PRESETS.BounceDrop;
MOTION_PRESETS.letterScaleRotate = MOTION_PRESETS.TwistGrow;
MOTION_PRESETS.titleSwing = MOTION_PRESETS.FlipReveal;
MOTION_PRESETS.titleSlideUp = MOTION_PRESETS.SmoothSlideUp;
MOTION_PRESETS.tagReveal = MOTION_PRESETS.HorizontalSplit;
MOTION_PRESETS.scalePop = MOTION_PRESETS.Popup;
MOTION_PRESETS.dropIn = MOTION_PRESETS.SoftDrop;
MOTION_PRESETS.charFadeIn = MOTION_PRESETS.SequentialFade;
MOTION_PRESETS.driftDown = MOTION_PRESETS.DeepDown;
MOTION_PRESETS.typeOn = MOTION_PRESETS.TypeOn;
MOTION_PRESETS.charSlideUp = MOTION_PRESETS.BounceRise;

/* ── Dynamic font loading ── */

const loadedFonts = new Set();
const loadingFonts = new Map();
const failedFonts = new Set();

const FONT_WEIGHT_MAP = {
  SCDream: w => `SCDream${Math.round(w / 100)}.otf`,
  NanumSquareNeo: w => {
    const m = { 300: 'Lt', 400: 'Rg', 700: 'Bd', 800: 'Eb', 900: 'Hv' };
    return `NanumSquareNeoOTF-${m[w] || 'Rg'}.otf`;
  },
  SourceHanSansK: w => {
    const m = { 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 700: 'Bold', 900: 'Heavy' };
    return `SourceHanSansK-${m[w] || 'Regular'}.otf`;
  },
};

const SINGLE_FILE_FONTS = {
  NanumMyeongjo: 'NanumMyeongjo.otf',
  NanumOkbi: 'NanumOkbi.ttf',
  NanumPen: 'NanumPen.otf',
  Naturaly: 'Naturaly.otf',
};

function waitForFontPaint() {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(resolve);
    });
  });
}

function getPrimaryFontFamily(family) {
  return String(family ?? '')
    .split(',')[0]
    .replace(/["']/g, '')
    .trim();
}

function getFontUrl(primaryFamily, weight) {
  if (SINGLE_FILE_FONTS[primaryFamily]) {
    return {
      key: primaryFamily,
      url: `/public/assets/fonts/${SINGLE_FILE_FONTS[primaryFamily]}`,
    };
  }

  if (FONT_WEIGHT_MAP[primaryFamily]) {
    const file = FONT_WEIGHT_MAP[primaryFamily](weight);
    return {
      key: `${primaryFamily}-${weight}`,
      url: `/public/assets/fonts/${primaryFamily}/${file}`,
    };
  }

  return null;
}

async function loadFontFace(primaryFamily, weight, url) {
  const face = new FontFace(primaryFamily, `url(${url})`, { weight: String(weight) });
  const loadedFace = await face.load();
  document.fonts.add(loadedFace);
  await waitForFontPaint();
  return loadedFace;
}

export function ensureFont(family, weight = 400) {
  const primaryFamily = getPrimaryFontFamily(family);
  if (!primaryFamily) return Promise.resolve(null);
  const fontConfig = getFontUrl(primaryFamily, weight);
  if (!fontConfig) return Promise.resolve(null);
  const { key, url } = fontConfig;

  if (loadedFonts.has(key)) return Promise.resolve(null);
  if (failedFonts.has(key)) return Promise.resolve(null);
  if (loadingFonts.has(key)) return loadingFonts.get(key);

  const promise = loadFontFace(primaryFamily, weight, url)
    .then((loadedFace) => {
      if (loadedFace) {
        loadedFonts.add(key);
        return loadedFace;
      }
      failedFonts.add(key);
      return null;
    })
    .finally(() => {
      loadingFonts.delete(key);
    });

  loadingFonts.set(key, promise);
  return promise;
}

export function renderTextLayer(layer, compTime) {
  const el = document.createElement('div');
  el.className = 'layer layer-text';
  el.dataset.layerId = layer.id;

  const transform = evaluateTransform(layer.properties?.transform, compTime);
  const justification = layer.properties?.textDocument?.justification || 'center';
  // 워터마크 레이어만 justification 기반 정렬 적용 (일반 텍스트는 항상 center)
  const _lid = layer.id || '';
  const isWatermark = layer.parentId === 'lyr.nul.ui' && (_lid.includes('wm-') || _lid.includes('watermark-'));
  applyTransform(el, transform, isWatermark ? justification : 'center');

  // render text content
  const tc = layer.textContent || {};
  const doc = layer.properties?.textDocument || {};

  applyTextStyle(el, doc);

  // fallback: derive latex from sourceText if missing
  if (tc.kind === 'math' && !tc.latex && tc.sourceText) {
    tc.latex = tc.sourceText.replace(/\$/g, '').trim();
  }

  if (tc.kind === 'math' && tc.latex) {
    try {
      el.innerHTML = window.katex?.renderToString(tc.latex, {
        displayMode: tc.displayMode === 'display',
        throwOnError: false,
      }) || tc.plainText || tc.sourceText || '';
    } catch {
      el.textContent = tc.plainText || tc.sourceText || '';
    }
  } else if (tc.kind === 'mixed' && tc.segments) {
    el.innerHTML = '';
    for (const seg of tc.segments) {
      if (seg.type === 'math' && seg.latex) {
        const span = document.createElement('span');
        try {
          span.innerHTML = window.katex?.renderToString(seg.latex, { throwOnError: false }) || seg.plainText || seg.latex;
        } catch {
          span.textContent = seg.plainText || seg.latex;
        }
        el.appendChild(span);
      } else {
        const span = document.createElement('span');
        span.textContent = seg.text || '';
        el.appendChild(span);
      }
    }
  } else {
    const text = tc.plainText || tc.sourceText || layer.name || '';
    if (tc.animator) {
      renderAnimatedText(el, text, tc.animator, layer.inPoint ?? 0, compTime);
    } else if (text.includes('$')) {
      el.appendChild(renderMathInline(text));
    } else {
      el.textContent = text;
    }
  }

  // behaviors (flickering 등)
  if (layer.behaviors) {
    applyBehaviors(el, layer.behaviors, compTime, layer.inPoint ?? 0);
  }

  return el;
}

const WEIGHT_NAME_MAP = {
  thin: 100, extralight: 200, light: 300, regular: 400, medium: 500,
  semibold: 600, bold: 700, extrabold: 800, heavy: 900, black: 900,
};

function normalizeWeight(w) {
  if (!w) return 400;
  if (typeof w === 'number') return w;
  const n = parseInt(w, 10);
  if (!isNaN(n)) return n;
  return WEIGHT_NAME_MAP[String(w).toLowerCase()] || 400;
}

function applyTextStyle(el, doc) {
  const weight = normalizeWeight(doc.fontWeight);
  ensureFont(doc.fontFamily, weight);
  if (doc.fontFamily) el.style.fontFamily = doc.fontFamily + ', sans-serif';
  if (doc.fontSize) el.style.fontSize = doc.fontSize + 'px';
  el.style.fontWeight = weight;
  if (doc.leading) el.style.lineHeight = doc.leading + 'px';
  if (doc.fillColor) {
    el.style.color = toCSS(doc.fillColor);
  }
  if (doc.justification) {
    el.style.textAlign = doc.justification === 'center' ? 'center'
      : doc.justification === 'right' ? 'right' : 'left';
  }
}

// ── Animator Preset Renderer ─────────────────────────────────────

function renderAnimatedText(el, text, animator, layerInPoint, compTime) {
  const { preset, delay } = animator;

  let presetDef = MOTION_PRESETS[preset];
  if (presetDef === null) presetDef = MOTION_PRESETS['microSlide']; // legacy alias
  if (!presetDef) {
    el.textContent = text;
    return;
  }

  const { splitBy, duration, from, to, easing, defaultDelay, transformOrigin, scaleEasing, wrapperFrom, wrapperTo } = presetDef;
  const actualDelay = delay ?? defaultDelay ?? 0.04;

  // ── overshoot: AE Overshoot 공식 (Frequency:100, Decay:50) ──
  if (presetDef.overshoot) {
    const units = [...text];
    el.innerHTML = '';
    el.style.whiteSpace = 'pre';

    const totalChars = [...text].length;
    const randomXRange = presetDef.randomX || 0;
    const randomRotRange = presetDef.randomRotation || 0;
    // 글자별 고정 랜덤값 (매 프레임 동일하도록 인덱스 기반 시드)
    const randomXs = units.map((_, i) => randomXRange ? (Math.sin(i * 9.1 + 3.7) * randomXRange) : 0);
    const randomRots = units.map((_, i) => randomRotRange ? (Math.sin(i * 7.3 + 1.2) > 0 ? 1 : -1) * (randomRotRange * 0.7 + Math.abs(Math.sin(i * 5.9 + 2.1)) * randomRotRange * 0.3) : 0);

    // 랜덤 순서: 글자별 등장 순서 셔플
    let orderOffsets;
    if (presetDef.randomOrder) {
      // 시드 기반 셔플 (매 프레임 동일)
      orderOffsets = units.map((_, i) => Math.sin(i * 13.7 + 5.3) * 0.5 + 0.5); // 0~1
      const maxOffset = Math.max(...orderOffsets);
      const minOffset = Math.min(...orderOffsets);
      const range = maxOffset - minOffset || 1;
      orderOffsets = orderOffsets.map(v => ((v - minOffset) / range) * totalChars * actualDelay);
    }

    for (let i = 0; i < units.length; i++) {
      const unitInPoint = presetDef.randomOrder
        ? layerInPoint + orderOffsets[i]
        : layerInPoint + i * actualDelay;
      const elapsed = compTime - unitInPoint;

      const span = document.createElement('span');
      span.style.display = 'inline-block';
      if (transformOrigin) span.style.transformOrigin = transformOrigin;

      // 뒤쪽 글자일수록 더 극적 (intensity 0.5 → 1.5)
      const progress = totalChars > 1 ? i / (totalChars - 1) : 0;
      const intensity = 0.5 + progress * 1.0;

      const dur = duration || 0.933;
      if (elapsed <= 0) {
        span.style.opacity = 0;
        const transforms = [];
        const fromXInit = ((from.translateX || 0) * intensity) + (randomXs[i] || 0);
        if (fromXInit !== 0) transforms.push(`translateX(${fromXInit}px)`);
        if (from.translateY !== undefined) transforms.push(`translateY(${from.translateY * intensity}px)`);
        if (from.scale !== undefined) transforms.push(`scale(${from.scale})`);
        if (from.scaleY !== undefined) transforms.push(`scaleY(${from.scaleY})`);
        const fromRotInit = ((from.rotation || 0) * intensity) + (randomRots[i] || 0);
        if (fromRotInit !== 0) transforms.push(`rotate(${fromRotInit}deg)`);
        if (transforms.length) span.style.transform = transforms.join(' ');
      } else if (elapsed >= dur) {
        span.style.opacity = 1;
      } else {
        span.style.opacity = 1;

        // 뒤쪽 글자: decay 낮춤 → 더 오래 튕김
        const charDecay = 6 + (1 - progress) * 4; // 앞: 10(빨리 안착), 뒤: 6(오래 튕김)

        const transforms = [];
        if (from.translateX !== undefined || randomXs[i] !== 0) {
          const fromX = (from.translateX || 0) * intensity + randomXs[i];
          const toX = to.translateX || 0;
          const val = _overshootWithDecay(elapsed, fromX, toX - fromX, dur, charDecay);
          transforms.push(`translateX(${val}px)`);
        }
        if (from.translateY !== undefined) {
          const val = _overshootWithDecay(elapsed, from.translateY * intensity, (to.translateY - from.translateY) * intensity, dur, charDecay);
          transforms.push(`translateY(${val}px)`);
        }
        if (from.scaleY !== undefined) {
          const val = _overshootWithDecay(elapsed, from.scaleY, to.scaleY - from.scaleY, dur, charDecay);
          transforms.push(`scaleY(${val})`);
        }
        if (from.scale !== undefined) {
          const val = _overshootWithDecay(elapsed, from.scale, to.scale - from.scale, dur, charDecay);
          transforms.push(`scale(${val})`);
        }
        if (from.rotation !== undefined || randomRots[i] !== 0) {
          const fromRot = (from.rotation || 0) * intensity + randomRots[i];
          const toRot = to.rotation || 0;
          const val = _overshootWithDecay(elapsed, fromRot, toRot - fromRot, dur, charDecay);
          transforms.push(`rotate(${val}deg)`);
        }
        if (transforms.length) span.style.transform = transforms.join(' ');
      }

      span.textContent = units[i];
      el.appendChild(span);
    }
    return;
  }

  // ── splitBy: "none" → 전체 텍스트에 효과 적용 (wrapper span 사용, 위치 보존) ──
  if (splitBy === 'none') {
    const wrapper = document.createElement('span');
    wrapper.style.display = 'inline-block';
    if (transformOrigin) wrapper.style.transformOrigin = transformOrigin;
    wrapper.textContent = text;

    const elapsed = compTime - layerInPoint;
    const dur = duration || 0.001;
    const rawT = Math.max(0, Math.min(1, elapsed / dur));

    // mid 키프레임 지원 (0% → mid.at% → 100%)
    const mid = presetDef.mid;
    if (mid && mid.at) {
      const midAt = mid.at;
      if (rawT <= midAt) {
        const segT = _applyEasing(rawT / midAt, easing);
        const sT = scaleEasing ? _applyEasing(rawT / midAt, scaleEasing) : undefined;
        _applyAnimProps(wrapper, from, mid, segT, sT);
      } else {
        const segT = _applyEasing((rawT - midAt) / (1 - midAt), easing);
        const sT = scaleEasing ? _applyEasing((rawT - midAt) / (1 - midAt), scaleEasing) : undefined;
        _applyAnimProps(wrapper, mid, to, segT, sT);
      }
    } else {
      const t = _applyEasing(rawT, easing);
      const sT = scaleEasing ? _applyEasing(rawT, scaleEasing) : undefined;
      _applyAnimProps(wrapper, from, to, t, sT);
    }

    el.innerHTML = '';
    el.appendChild(wrapper);
    return;
  }

  // ── splitBy: "char" | "word" → 단위별 스태거 ──
  const units = splitBy === 'char' ? [...text] : text.split(' ');

  el.innerHTML = '';
  el.style.whiteSpace = 'pre';

  // 랜덤 X / 랜덤 순서 / 랜덤 회전
  const rXRange = presetDef.randomX || 0;
  const rRotRange = presetDef.randomRotation || 0;
  const rXs = units.map((_, i) => rXRange ? Math.sin(i * 9.1 + 3.7) * rXRange : 0);
  const rRots = units.map((_, i) => rRotRange ? (Math.sin(i * 7.3 + 1.2) > 0 ? 1 : -1) * (rRotRange * 0.7 + Math.abs(Math.sin(i * 5.9 + 2.1)) * rRotRange * 0.3) : 0);
  let orderOffsets = null;
  if (presetDef.randomOrder) {
    const raw = units.map((_, i) => Math.sin(i * 13.7 + 5.3) * 0.5 + 0.5);
    const mn = Math.min(...raw), mx = Math.max(...raw), rng = mx - mn || 1;
    orderOffsets = raw.map(v => ((v - mn) / rng) * units.length * actualDelay);
  }

  // tracking (letter-spacing) 애니메이션
  if (presetDef.trackingFrom !== undefined) {
    const elapsed = compTime - layerInPoint;
    const dur = duration || 0.001;
    const rawT = Math.max(0, Math.min(1, elapsed / dur));
    const trkT = 1 - Math.pow(1 - rawT, 5); // power4.out
    const tracking = presetDef.trackingFrom * (1 - trkT);
    el.style.letterSpacing = tracking + 'px';
  }

  // wrapperFrom/wrapperTo: 전체 텍스트에 걸리는 transform (rotation 등)
  let container = el;
  if (wrapperFrom && wrapperTo) {
    const wrapper = document.createElement('span');
    wrapper.style.display = 'inline-block';
    if (presetDef.wrapperTransformOrigin) wrapper.style.transformOrigin = presetDef.wrapperTransformOrigin;
    const elapsed = compTime - layerInPoint;
    const dur = duration || 0.001;
    const rawT = Math.max(0, Math.min(1, elapsed / dur));
    const wt = _applyEasing(rawT, easing);
    _applyAnimProps(wrapper, wrapperFrom, wrapperTo, wt);
    el.appendChild(wrapper);
    container = wrapper;
  }

  for (let i = 0; i < units.length; i++) {
    const unitInPoint = orderOffsets
      ? layerInPoint + orderOffsets[i]
      : layerInPoint + i * actualDelay;
    const elapsed = compTime - unitInPoint;
    const dur = duration || 0.001;
    const rawT = Math.max(0, Math.min(1, elapsed / dur));
    const t = _applyEasing(rawT, easing);

    const span = document.createElement('span');
    span.style.display = 'inline-block';
    if (transformOrigin) span.style.transformOrigin = transformOrigin;

    // 글자별 랜덤 from 합성
    let charFrom = from, charTo = to;
    if (rXs[i] !== 0 || rRots[i] !== 0) {
      charFrom = { ...from };
      charTo = { ...to };
      if (rXs[i] !== 0) { charFrom.translateX = (from.translateX || 0) + rXs[i]; charTo.translateX = 0; }
      if (rRots[i] !== 0) { charFrom.rotation = (from.rotation || 0) + rRots[i]; charTo.rotation = 0; }
    }

    const sT = scaleEasing ? _applyEasing(rawT, scaleEasing) : undefined;
    _applyAnimProps(span, charFrom, charTo, t, sT);

    span.textContent = units[i];
    container.appendChild(span);

    if (splitBy === 'word' && i < units.length - 1) {
      container.appendChild(document.createTextNode(' '));
    }
  }
}

function _overshootWithDecay(t, b, c, d, decay) {
  const frequency = 10;
  const ts = t / d;
  return b + c * (1 - Math.exp(-decay * ts) * Math.cos(frequency * ts));
}

/** 애니메이션 속성 적용 (opacity, translateX, translateY, scale, rotation) */
function _applyAnimProps(el, from, to, t, scaleT) {
  if (from.opacity !== undefined) {
    el.style.opacity = from.opacity + (to.opacity - from.opacity) * t;
  }

  const transforms = [];
  if (from.translateX !== undefined) {
    const tx = from.translateX + (to.translateX - from.translateX) * t;
    transforms.push(`translateX(${tx}px)`);
  }
  if (from.translateY !== undefined) {
    const ty = from.translateY + (to.translateY - from.translateY) * t;
    transforms.push(`translateY(${ty}px)`);
  }
  if (from.scale !== undefined) {
    const st = scaleT !== undefined ? scaleT : t;
    const sc = from.scale + (to.scale - from.scale) * st;
    transforms.push(`scale(${sc})`);
  }
  if (from.scaleY !== undefined) {
    const st = scaleT !== undefined ? scaleT : t;
    const sy = from.scaleY + (to.scaleY - from.scaleY) * st;
    transforms.push(`scaleY(${sy})`);
  }
  if (from.skewX !== undefined) {
    const sk = from.skewX + (to.skewX - from.skewX) * t;
    transforms.push(`skewX(${sk}deg)`);
  }
  if (from.rotation !== undefined) {
    const rot = from.rotation + (to.rotation - from.rotation) * t;
    transforms.push(`rotate(${rot}deg)`);
  }
  if (from.rotateX !== undefined) {
    const rx = from.rotateX + (to.rotateX - from.rotateX) * t;
    transforms.push(`perspective(800px) rotateX(${rx}deg)`);
  }
  if (transforms.length > 0) {
    el.style.transform = transforms.join(' ');
  }
  if (from.blur !== undefined) {
    const bl = from.blur + (to.blur - from.blur) * t;
    el.style.filter = bl > 0.1 ? `blur(${bl}px)` : '';
  }
  if (from.clipInset !== undefined) {
    const ci = from.clipInset + (to.clipInset - from.clipInset) * t;
    el.style.clipPath = ci > 0.1 ? `inset(0 ${ci}% 0 ${ci}%)` : '';
  }
}

function _applyEasing(t, easing) {
  switch (easing) {
    case 'bezier': return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'easeOut': return 1 - Math.pow(1 - t, 3);
    case 'backOut': return _easeBackOut(t, 1.7);
    case 'backOut15': return _easeBackOut(t, 1.5);
    case 'backOutStrong': return _easeBackOut(t, 2.5);
    case 'expoOut': return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
    case 'power3Out': return 1 - Math.pow(1 - t, 4);
    case 'settleBack': return _easeSettleBack(t);
    case 'bounce': return _easeBounce(t);
    default: return t;
  }
}

/** Back.out — overshoot 후 수렴 */
function _easeBackOut(t, s) {
  const t1 = t - 1;
  return t1 * t1 * ((s + 1) * t1 + s) + 1;
}

/** settleBack: 빠르게 목표 도달 → 미세 오버슈트(+1.2%) → 안착 (v10 데이터 재현) */
function _easeSettleBack(t) {
  if (t < 0.46) {
    // 0→1.0 빠르게 도달 (expoOut)
    const p = t / 0.46;
    return 1 - Math.pow(1 - p, 3);
  }
  if (t < 0.65) {
    // 1.0→1.012 미세 오버슈트
    const p = (t - 0.46) / 0.19;
    return 1 + 0.012 * Math.sin(p * Math.PI);
  }
  // 1.012→1.0 안착
  const p = (t - 0.65) / 0.35;
  return 1 + 0.012 * (1 - p) * Math.sin(Math.PI);
}

/** 오버슈트 바운스: 0→1.1→1.0 */
function _easeBounce(t) {
  if (t < 0.6) {
    const p = t / 0.6;
    return 1.1 * (1 - Math.pow(1 - p, 3));
  }
  const p = (t - 0.6) / 0.4;
  return 1.1 - 0.1 * p;
}

function applyTransform(el, t, justification = 'center') {
  const [x, y] = t.position;
  const [ax, ay] = t.anchorPoint || [0, 0, 0];
  const [sx, sy] = [t.scale[0] / 100, t.scale[1] / 100];
  const opacity = Math.max(0, Math.min(t.opacity / 100, 1));
  const hasAnchor = ax !== 0 || ay !== 0;

  el.style.position = 'absolute';
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  if (hasAnchor) {
    const ox = ax - x, oy = ay - y;
    el.style.transformOrigin = `calc(50% + ${ox}px) calc(50% + ${oy}px)`;
  }
  // justification에 따라 수평 정렬 기준점 변경
  // left: position.x = 텍스트 좌측 끝, right: position.x = 텍스트 우측 끝
  const tx = justification === 'left' ? '0%' : justification === 'right' ? '-100%' : '-50%';
  el.style.transform = `translate(${tx}, -50%) scale(${sx}, ${sy}) rotate(${t.rotation}deg)`;
  el.style.opacity = opacity;
  el.style.willChange = 'transform, opacity';
  // left/right 정렬 워터마크 텍스트는 줄바꿈 방지
  if (justification !== 'center') {
    el.style.whiteSpace = 'nowrap';
  }

  // rotation이 있으면 글자 위쪽이 바운딩 박스 밖으로 나가므로 여유 패딩 추가
  if (t.rotation && t.rotation !== 0) {
    el.style.padding = '0.3em 0.2em';
  }
}
