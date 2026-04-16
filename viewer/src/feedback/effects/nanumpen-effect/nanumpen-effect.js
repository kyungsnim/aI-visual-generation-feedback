import SkeletonUpper from './nanumpen-skeleton-data-upper.js';
import SkeletonLower from './nanumpen-skeleton-data-lower.js';
import SkeletonHangul from './nanumpen-skeleton-data-hangul.js';
import SkeletonNumSym from './nanumpen-skeleton-data-num-sym.js';
import { ensureFont } from '../../renderers/text.js';

const activeAnimations = new WeakMap();
const NANUMPEN_FAMILY_PATTERN = /nanumpen/i;
let maskSeq = 0;
let measureCanvas = null;
const pendingFontLoads = new Map();

const MERGED_STROKE_DATA = {
  ...SkeletonUpper,
  ...SkeletonLower,
  ...SkeletonHangul,
  ...SkeletonNumSym,
};

const FONT_WEIGHT_MAP = {
  thin: 100,
  extralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  heavy: 900,
  black: 900,
};

function toFiniteNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toFiniteCssNumber(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeFontWeight(value, fallback = 400) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = parseInt(value, 10);
  if (Number.isFinite(parsed)) return parsed;
  return FONT_WEIGHT_MAP[String(value ?? '').toLowerCase()] ?? fallback;
}

function getFontSpec(fontFamily, fontWeight, fontSize) {
  return `normal ${normalizeFontWeight(fontWeight)} ${fontSize}px ${fontFamily}`;
}

function getPrimaryFontFamily(fontFamily) {
  return String(fontFamily ?? '')
    .split(',')[0]
    .replace(/["']/g, '')
    .trim();
}

function isFontReady(fontSpec) {
  if (typeof document === 'undefined' || !document.fonts?.check) return true;
  return document.fonts.check(fontSpec);
}

function requestFontLoad(fontSpec, onReady) {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  const pendingEntry = pendingFontLoads.get(fontSpec);
  if (pendingEntry) {
    if (onReady) pendingEntry.callbacks.add(onReady);
    return pendingEntry.promise;
  }

  const callbacks = new Set();
  if (onReady) callbacks.add(onReady);

  const promise = document.fonts.load(fontSpec)
    .catch(() => null)
    .then(() => {
      if (!isFontReady(fontSpec)) return;
      callbacks.forEach((callback) => callback());
    })
    .finally(() => {
      pendingFontLoads.delete(fontSpec);
    });

  pendingFontLoads.set(fontSpec, { promise, callbacks });
  return promise;
}

function getNanumPenFontSpecFromLayer(layer) {
  const doc = layer?.properties?.textDocument || {};
  const fontFamily = String(doc.fontFamily ?? "'NanumPen', cursive");
  const fontWeight = normalizeFontWeight(doc.fontWeight, 500);
  const fontSize = Math.max(12, toFiniteCssNumber(doc.fontSize, 84));
  return getFontSpec(fontFamily, fontWeight, fontSize);
}

function getLayerFontFamily(layer, el) {
  const fromDoc = layer?.properties?.textDocument?.fontFamily;
  if (fromDoc) return String(fromDoc);
  return String(el?.style?.fontFamily ?? '');
}

function getLayerSourceText(layer, el) {
  const tc = layer?.textContent || {};
  return normalizeNanumPenText(tc.plainText ?? tc.sourceText ?? el?.textContent ?? '');
}

function normalizeNanumPenText(raw) {
  let text = String(raw ?? '');
  text = text.replace(/<[^>]*>/g, '');
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, '$1');
  text = text.replace(/\$([\s\S]*?)\$/g, '$1');
  text = text.replace(/\^/g, '');
  text = text.replace(/\\frac\s*\{([^}]*)\}\s*\{([^}]*)\}/g, '$1/$2');
  text = text.replace(/\\dfrac\s*\{([^}]*)\}\s*\{([^}]*)\}/g, '$1/$2');
  text = text.replace(/\\tfrac\s*\{([^}]*)\}\s*\{([^}]*)\}/g, '$1/$2');
  text = text.replace(/\\[a-zA-Z]+/g, '');
  text = text.replace(/[{}]/g, '');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function hasStrokeDataForText(text) {
  for (const char of text) {
    if (char === ' ') continue;
    if (MERGED_STROKE_DATA[char]?.strokes?.length) return true;
  }
  return false;
}

function getMeasureContext() {
  if (!measureCanvas) measureCanvas = document.createElement('canvas');
  return measureCanvas.getContext('2d');
}

function measureTextMetrics(fontSize, fontFamily, fontWeight) {
  const ctx = getMeasureContext();
  const family = String(fontFamily || "'NanumPen', cursive");
  ctx.font = `${fontWeight} ${fontSize}px ${family}`;

  const probe = ctx.measureText('Hg힣');
  const ascent = Math.max(1, probe.actualBoundingBoxAscent || fontSize * 0.85);
  const descent = Math.max(1, probe.actualBoundingBoxDescent || fontSize * 0.22);
  const spaceWidth = Math.max(2, ctx.measureText(' ').width || fontSize * 0.33);

  return { ctx, ascent, descent, spaceWidth };
}

function measureCharacterWidths(text, fontSize, fontFamily, fontWeight) {
  const chars = [...text];
  const host = document.createElement('div');
  host.style.position = 'absolute';
  host.style.left = '-99999px';
  host.style.top = '-99999px';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';
  host.style.whiteSpace = 'pre';
  host.style.fontFamily = fontFamily;
  host.style.fontSize = `${fontSize}px`;
  host.style.fontWeight = String(fontWeight);

  document.body.appendChild(host);

  const widths = chars.map((char) => {
    const span = document.createElement('span');
    span.style.display = 'inline-block';
    span.style.whiteSpace = 'pre';
    span.textContent = char === ' ' ? '\u00A0' : char;
    host.appendChild(span);
    return Math.max(2, span.getBoundingClientRect().width || 0);
  });

  host.remove();
  return widths;
}

function createMaskedSvg(text, options = {}) {
  const fontSize = Math.max(16, toFiniteNumber(options.fontSize, 84));
  const color = String(options.color ?? '#ffffff');
  const fontFamily = String(options.fontFamily ?? "'NanumPen', cursive");
  const fontWeight = String(options.fontWeight ?? '500');
  const letterSpacing = toFiniteNumber(options.letterSpacing, 0);
  const scale = fontSize / 55;
  const strokeWidth = clamp(toFiniteNumber(options.strokeWidth, fontSize * 0.2), 1.6, 42);
  const paddingX = Math.max(6, Math.round(fontSize * 0.1));
  const paddingY = Math.max(6, Math.round(fontSize * 0.18));

  const { ctx, ascent, descent, spaceWidth } = measureTextMetrics(fontSize, fontFamily, fontWeight);
  const baseline = paddingY + ascent;
  const contentHeight = ascent + descent;

  const chars = [...text];
  const charWidths = measureCharacterWidths(text, fontSize, fontFamily, fontWeight);
  const charInfos = chars.map((char, idx) => {
    const measuredWidth = charWidths[idx];
    const fallbackWidth = char === ' ' ? spaceWidth : (ctx.measureText(char).width || spaceWidth);
    const width = char === ' '
      ? Math.max(spaceWidth, measuredWidth ?? 0)
      : Math.max(2, measuredWidth ?? fallbackWidth);
    return {
      char,
      width,
      strokeData: MERGED_STROKE_DATA[char] ?? null,
    };
  });

  const totalTextWidth = charInfos.reduce((sum, info, idx) => {
    const spacing = idx === charInfos.length - 1 ? 0 : letterSpacing;
    return sum + info.width + spacing;
  }, 0);
  const width = Math.max(1, totalTextWidth + paddingX * 2);
  const height = Math.max(1, contentHeight + paddingY * 2);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('nanumpen-handwriting-svg');
  svg.setAttribute('width', `${width}`);
  svg.setAttribute('height', `${height}`);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');

  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  svg.appendChild(defs);

  const maskId = `nanumpen-mask-${Date.now()}-${maskSeq++}`;
  const mask = document.createElementNS('http://www.w3.org/2000/svg', 'mask');
  mask.setAttribute('id', maskId);
  mask.setAttribute('maskUnits', 'userSpaceOnUse');
  mask.setAttribute('x', '0');
  mask.setAttribute('y', '0');
  mask.setAttribute('width', `${width}`);
  mask.setAttribute('height', `${height}`);

  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', `${width}`);
  bg.setAttribute('height', `${height}`);
  bg.setAttribute('fill', 'black');
  mask.appendChild(bg);

  const revealGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  revealGroup.setAttribute('fill', 'none');
  revealGroup.setAttribute('stroke', 'white');
  revealGroup.setAttribute('stroke-linecap', 'round');
  revealGroup.setAttribute('stroke-linejoin', 'round');
  mask.appendChild(revealGroup);
  defs.appendChild(mask);

  const fillText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    fillText.setAttribute('x', `${paddingX}`);
    fillText.setAttribute('y', `${baseline}`);
    fillText.setAttribute('fill', color);
    fillText.setAttribute('font-family', fontFamily);
    fillText.setAttribute('font-size', `${fontSize}`);
    fillText.setAttribute('font-weight', fontWeight);
    fillText.setAttribute('mask', `url(#${maskId})`);
    fillText.setAttribute('style', `white-space: pre; letter-spacing: ${letterSpacing}px;`);
    fillText.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    fillText.textContent = text;
    svg.appendChild(fillText);

  const strokes = [];
  const charMaskFills = [];
  let xOffset = paddingX;

  charInfos.forEach((info, idx) => {
    const spacing = idx === charInfos.length - 1 ? 0 : letterSpacing;

    if (info.char !== ' ') {
      const charFill = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      charFill.setAttribute('x', `${xOffset}`);
      charFill.setAttribute('y', `${baseline}`);
      charFill.setAttribute('fill', 'white');
      charFill.setAttribute('font-family', fontFamily);
      charFill.setAttribute('font-size', `${fontSize}`);
      charFill.setAttribute('font-weight', fontWeight);
      charFill.setAttribute('style', 'white-space: pre; opacity: 0;');
      charFill.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      charFill.textContent = info.char;
      mask.appendChild(charFill);
      charMaskFills.push({ charIndex: idx, node: charFill });

      if (info.strokeData?.strokes?.length) {
        const skeletonWidth = info.strokeData.width * scale;
        const xCorrection = (info.width - skeletonWidth) * 0.5;
        const yCorrection = baseline - 50 * scale;

        info.strokeData.strokes.forEach((stroke) => {
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', String(stroke.path ?? ''));
          path.setAttribute('transform', `translate(${xOffset + xCorrection}, ${yCorrection}) scale(${scale})`);
          path.setAttribute('fill', 'none');
          path.setAttribute('stroke', 'white');
          path.setAttribute('stroke-width', String(strokeWidth / scale));
          path.setAttribute('stroke-linecap', 'round');
          path.setAttribute('stroke-linejoin', 'round');
          path.style.opacity = '0';
          path.style.visibility = 'hidden';
          revealGroup.appendChild(path);

          strokes.push({
            path,
            duration: Math.max(0.06, toFiniteNumber(stroke.duration, 0.2)),
            charIndex: idx,
          });
        });
      } else {
        strokes.push({
          path: null,
          duration: Math.max(0.14, (info.width / Math.max(fontSize, 1)) * 0.22),
          charIndex: idx,
          isFallback: true,
        });
      }
    }

    xOffset += info.width + spacing;
  });

  return { svg, strokes, charMaskFills };
}

function buildAnimationState(el, layer, options = {}, onFontReady) {
  const sourceText = getLayerSourceText(layer, el);
  if (!sourceText || !hasStrokeDataForText(sourceText)) return null;

  const doc = layer.properties?.textDocument || {};
  const computed = window.getComputedStyle(el);
  const fontSize = Math.max(12, toFiniteCssNumber(computed.fontSize, doc.fontSize || 84));
  const color = doc.fillColor ?? computed.color ?? '#ffffff';
  const fontFamily = doc.fontFamily ?? computed.fontFamily ?? "'NanumPen', cursive";
  const fontWeight = normalizeFontWeight(doc.fontWeight ?? computed.fontWeight, 500);
  const speedScale = clamp(toFiniteNumber(options.speedScale, 0.72), 0.05, 2.5);
  const overlap = clamp(toFiniteNumber(options.overlap, 0.85), 0, 0.98);
  const letterSpacingPx = toFiniteCssNumber(computed.letterSpacing, 0);
  const strokeWidth = toFiniteNumber(options.strokeWidth, fontSize * 0.2);
  const fontSpec = getFontSpec(fontFamily, fontWeight, fontSize);
  const primaryFamily = getPrimaryFontFamily(fontFamily);

  if (!isFontReady(fontSpec)) {
    Promise.resolve(ensureFont(primaryFamily, fontWeight)).then(() => {
      requestFontLoad(fontSpec, onFontReady);
    });
    return null;
  }

  const signature = JSON.stringify({
    sourceText,
    fontSize,
    color,
    fontFamily,
    fontWeight,
    speedScale,
    overlap,
    letterSpacingPx,
    strokeWidth,
  });

  const existing = activeAnimations.get(el);
  if (existing?.signature === signature) return existing;
  if (existing) resetNanumPenAnimation(el);

  const { svg, strokes, charMaskFills } = createMaskedSvg(sourceText, {
    fontSize,
    color,
    fontFamily,
    fontWeight,
    strokeWidth,
    letterSpacing: letterSpacingPx,
  });
  if (!strokes.length) return null;

  const originalHtml = el.innerHTML;
  const originalInlineColor = el.style.color;
  el.innerHTML = '';
  el.style.color = 'transparent';
  el.appendChild(svg);

  let cumulativeDelay = 0;
  let lastDuration = 0;
  const charEndTimes = new Map();

  const schedule = strokes.map((stroke) => {
    const pathLength = stroke.path ? stroke.path.getTotalLength() : 0;
    const strokeDuration = Math.max(55, stroke.duration * 1000 * speedScale);
    const startAt = cumulativeDelay;
    const endAt = startAt + strokeDuration;

    const prevEnd = charEndTimes.get(stroke.charIndex) ?? 0;
    if (endAt > prevEnd) charEndTimes.set(stroke.charIndex, endAt);

    cumulativeDelay += strokeDuration * overlap;
    lastDuration = strokeDuration;

    if (stroke.path) {
      stroke.path.style.strokeDasharray = `${pathLength} ${pathLength}`;
      stroke.path.style.strokeDashoffset = `${pathLength}`;
    }

    return {
      path: stroke.path,
      charIndex: stroke.charIndex,
      pathLength,
      startAt,
      endAt,
    };
  });

  const reveals = charMaskFills.map((entry) => ({
    node: entry.node,
    revealAt: Math.max(0, (charEndTimes.get(entry.charIndex) ?? 0) - 28),
  }));

  const state = {
    signature,
    originalHtml,
    originalInlineColor,
    schedule,
    reveals,
    totalDurationMs: cumulativeDelay + lastDuration * 0.15 + 110,
    rafId: null,
  };

  activeAnimations.set(el, state);
  return state;
}

function applyAnimationProgress(el, state, elapsedMs) {
  const elapsed = Math.max(0, elapsedMs);

  state.schedule.forEach((stroke) => {
    const { path, pathLength, startAt, endAt } = stroke;
    if (!path) return;
    const duration = Math.max(1, endAt - startAt);
    const progress = clamp((elapsed - startAt) / duration, 0, 1);
    const isVisible = elapsed >= startAt;

    path.style.transition = 'none';
    path.style.visibility = isVisible ? 'visible' : 'hidden';
    path.style.opacity = isVisible ? '1' : '0';
    path.style.strokeDasharray = `${pathLength} ${pathLength}`;
    path.style.strokeDashoffset = `${pathLength * (1 - progress)}`;
  });

  state.reveals.forEach(({ node, revealAt }) => {
    node.style.transition = 'none';
    node.style.opacity = elapsed >= revealAt ? '1' : '0';
  });

  if (elapsed < state.totalDurationMs) {
    el.classList.add('is-nanumpen-animating');
  } else {
    el.classList.remove('is-nanumpen-animating');
  }
}

function stopPlaybackLoop(state) {
  if (state?.rafId != null) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
}

export function resetNanumPenAnimation(el) {
  if (!el) return;
  const state = activeAnimations.get(el);
  if (!state) return;

  stopPlaybackLoop(state);
  if (state.originalHtml != null) el.innerHTML = state.originalHtml;
  if (state.originalInlineColor !== undefined) el.style.color = state.originalInlineColor;
  el.classList.remove('is-nanumpen-animating');
  activeAnimations.delete(el);
}

export function isNanumPenLayer(layer, el) {
  return NANUMPEN_FAMILY_PATTERN.test(getLayerFontFamily(layer, el));
}

export function primeNanumPenLayerFont(layer) {
  const fontFamily = String(layer?.properties?.textDocument?.fontFamily ?? '');
  if (!NANUMPEN_FAMILY_PATTERN.test(fontFamily)) return Promise.resolve();

  const primaryFamily = getPrimaryFontFamily(fontFamily);
  const fontWeight = normalizeFontWeight(layer?.properties?.textDocument?.fontWeight, 500);
  const fontSpec = getNanumPenFontSpecFromLayer(layer);
  if (isFontReady(fontSpec)) return Promise.resolve();

  return Promise.resolve(ensureFont(primaryFamily, fontWeight)).then(() => {
    if (isFontReady(fontSpec)) return null;
    return requestFontLoad(fontSpec);
  });
}

export function syncNanumPenAnimation(el, layer, compTime, options = {}) {
  if (!el) return false;

  if (!isNanumPenLayer(layer, el)) {
    resetNanumPenAnimation(el);
    return false;
  }

  const state = buildAnimationState(el, layer, options, () => {
    if (!el.isConnected) return;
    syncNanumPenAnimation(el, layer, compTime, options);
  });
  if (!state) {
    const fontSpec = getNanumPenFontSpecFromLayer(layer);
    if (!isFontReady(fontSpec)) {
      el.style.visibility = 'hidden';
      el.style.color = 'transparent';
      return false;
    }
    resetNanumPenAnimation(el);
    return false;
  }

  stopPlaybackLoop(state);
  el.style.visibility = '';
  const layerStart = toFiniteNumber(layer?.inPoint, 0);
  const elapsedMs = (toFiniteNumber(compTime, layerStart) - layerStart) * 1000;
  applyAnimationProgress(el, state, elapsedMs);
  return true;
}

export function playNanumPenEnterAnimation(el, layer, options = {}) {
  if (!syncNanumPenAnimation(el, layer, layer?.inPoint ?? 0, options)) return false;

  const state = activeAnimations.get(el);
  if (!state) return false;

  const layerStart = toFiniteNumber(layer?.inPoint, 0);
  const startedAt = performance.now();

  const step = (now) => {
    if (activeAnimations.get(el) !== state) return;

    const elapsedCompTime = layerStart + (now - startedAt) / 1000;
    syncNanumPenAnimation(el, layer, elapsedCompTime, options);

    if (now - startedAt < state.totalDurationMs) {
      state.rafId = requestAnimationFrame(step);
    } else {
      state.rafId = null;
      el.classList.remove('is-nanumpen-animating');
    }
  };

  state.rafId = requestAnimationFrame(step);
  return true;
}
