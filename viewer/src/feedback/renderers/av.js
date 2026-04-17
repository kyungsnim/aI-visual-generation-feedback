/**
 * AVLayer renderer — renders footage (SVG, images, videos).
 */

import { evaluateTransform } from '../engine/property-eval.js';
import { applyCrayonEffect } from '../effects/svg/crayon-effect.js';

/** Cache: src URL → HTMLImageElement (loaded or loading) */
const _imgCache = new Map();
/** Cache: src URL → raster content trim box */
const _imgTrimCache = new Map();
/** Cache: src URL → HTMLVideoElement */
const _vidCache = new Map();
/** Cache: src URL → SVG markup string (fetched once) */
const _svgCache = new Map();
/** Set of src URLs currently being fetched */
const _svgFetching = new Set();
/** Set of src URLs that failed to load */
const _failedSrcs = new Set();

function fitInlineSvgToContent(svg) {
  if (!svg) return;

  // Defer until the SVG is connected so getBBox() can measure rendered content.
  requestAnimationFrame(() => {
    try {
      if (!svg.isConnected || typeof svg.getBBox !== 'function') return;

      const bbox = svg.getBBox();
      if (!bbox || bbox.width <= 0 || bbox.height <= 0) return;
      const minX = Number.isFinite(bbox.x) ? bbox.x : 0;
      const minY = Number.isFinite(bbox.y) ? bbox.y : 0;
      // Keep only a hairline pad so strokes do not clip, but remove visible whitespace.
      const pad = Math.max(0.5, Math.max(bbox.width, bbox.height) * 0.005);
      const width = bbox.width + pad * 2;
      const height = bbox.height + pad * 2;

      svg.setAttribute('viewBox', `${minX - pad} ${minY - pad} ${width} ${height}`);
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.style.overflow = 'visible';
    } catch {
      // Leave the original viewBox untouched when bbox measurement is unavailable.
    }
  });
}

function getCachedImage(src, alt) {
  if (_imgCache.has(src)) return _imgCache.get(src).cloneNode(true);
  const img = document.createElement('img');
  if (/^https?:/i.test(src)) {
    img.crossOrigin = 'anonymous';
  }
  img.src = src;
  img.alt = alt || '';
  img.style.width = '100%';
  img.style.height = '100%';
  img.style.display = 'block';
  img.style.objectFit = 'contain';
  img.onerror = () => { _failedSrcs.add(src); };
  _imgCache.set(src, img);
  return img.cloneNode(true);
}

function trimRasterImageToContent(img, src) {
  if (!img || !src) return;

  const apply = (trim) => {
    if (!trim || !trim.hasTrim) {
      img.style.position = '';
      img.style.left = '';
      img.style.top = '';
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = 'contain';
      return;
    }

    const scaleX = trim.fullWidth / trim.contentWidth;
    const scaleY = trim.fullHeight / trim.contentHeight;
    const leftPct = -(trim.left / trim.contentWidth) * 100;
    const topPct = -(trim.top / trim.contentHeight) * 100;

    img.style.position = 'absolute';
    img.style.left = `${leftPct}%`;
    img.style.top = `${topPct}%`;
    img.style.width = `${scaleX * 100}%`;
    img.style.height = `${scaleY * 100}%`;
    img.style.maxWidth = 'none';
    img.style.maxHeight = 'none';
    img.style.objectFit = 'fill';
  };

  const analyze = () => {
    if (_imgTrimCache.has(src)) {
      apply(_imgTrimCache.get(src));
      return;
    }

    try {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        _imgTrimCache.set(src, null);
        apply(null);
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        _imgTrimCache.set(src, null);
        apply(null);
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height).data;

      let minX = width;
      let minY = height;
      let maxX = -1;
      let maxY = -1;

      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const alpha = pixels[(y * width + x) * 4 + 3];
          if (alpha <= 8) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }

      if (maxX < minX || maxY < minY) {
        _imgTrimCache.set(src, null);
        apply(null);
        return;
      }

      const contentWidth = maxX - minX + 1;
      const contentHeight = maxY - minY + 1;
      const hasTrim = contentWidth < width || contentHeight < height;
      const trim = {
        left: minX,
        top: minY,
        contentWidth,
        contentHeight,
        fullWidth: width,
        fullHeight: height,
        hasTrim,
      };
      _imgTrimCache.set(src, trim);
      apply(trim);
    } catch {
      // Cross-origin or decode failures fall back to normal contain rendering.
      _imgTrimCache.set(src, null);
      apply(null);
    }
  };

  if (img.complete && img.naturalWidth > 0) {
    analyze();
  } else {
    img.addEventListener('load', analyze, { once: true });
  }
}

function getCachedVideo(src) {
  if (_vidCache.has(src)) return _vidCache.get(src).cloneNode(true);
  const video = document.createElement('video');
  video.src = src;
  video.muted = true;
  video.playsInline = true;
  video.style.width = '100%';
  video.style.height = '100%';
  video.style.display = 'block';
  video.style.objectFit = 'contain';
  _vidCache.set(src, video);
  return video.cloneNode(true);
}

export function renderAVLayer(layer, compTime, footageItems = []) {
  const el = document.createElement('div');
  el.className = 'layer layer-av';
  el.dataset.layerId = layer.id;

  const transform = evaluateTransform(layer.properties?.transform, compTime);
  applyTransform(el, transform);

  // find source footage item (id or itm_id)
  const lookupId = layer.sourceItemId || layer.source;
  const footage = footageItems.find(
    f => (f.id || f.itm_id) === lookupId
  );

  if (!footage) {
    el.style.width = '200px';
    el.style.height = '150px';
    el.style.backgroundColor = 'rgba(0, 255, 136, 0.1)';
    el.style.border = '1px dashed rgba(0, 255, 136, 0.3)';
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
    el.style.fontSize = '12px';
    el.style.color = 'rgba(0, 255, 136, 0.5)';
    el.textContent = layer.sourceItemId || 'missing';
    return el;
  }

  // footage 크기: layout의 size → [w, h]
  const layerSize = layer.size;
  const fW = Array.isArray(layerSize) ? layerSize[0] : (layer.width || footage.width);
  const fH = Array.isArray(layerSize) ? layerSize[1] : (layer.height || footage.height);
  if (fW) el.style.width = fW + 'px';
  if (fH) el.style.height = fH + 'px';

  const src = footage.link || footage.source || footage.file?.path || '';
  // layer id에 "-visual"이 포함되고 src가 .svg로 끝나면 강제 svg 취급
  const isForceSvg = layer.id?.includes('-visual') && src?.toLowerCase().endsWith('.svg');
  const kind = isForceSvg ? 'svg' : deriveMediaKind(footage);
  console.log('[av]', layer.id, 'kind:', kind, 'src:', src?.substring(0, 60), 'forced:', isForceSvg);

  // If this src already failed, show placeholder immediately
  if (_failedSrcs.has(src)) {
    el.style.width = '200px';
    el.style.height = '150px';
    el.style.border = '1px dashed rgba(0, 255, 136, 0.3)';
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
    el.style.fontSize = '11px';
    el.style.color = 'rgba(0, 255, 136, 0.5)';
    el.textContent = footage.name || footage.id || 'failed';
    return el;
  }

  if (kind === 'svg') {
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
    if (src) {
      // 캐시된 SVG markup이 있으면 즉시 삽입 (네트워크 요청 없음)
      if (_svgCache.has(src)) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(_svgCache.get(src), 'image/svg+xml');
        const svg = doc.querySelector('svg');
        if (svg) {
          svg.style.width = '100%';
          svg.style.height = '100%';
          svg.removeAttribute('width');
          svg.removeAttribute('height');
          el.appendChild(svg);
          fitInlineSvgToContent(svg);
          applyCrayonEffect(svg);
        }
        return el;
      }

      // 이미 fetch 중이면 중복 요청 방지 — img fallback으로 표시
      if (_svgFetching.has(src)) {
        const img = document.createElement('img');
        img.src = src;
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'contain';
        el.appendChild(img);
        return el;
      }

      // 첫 fetch — 결과를 캐시에 저장
      _svgFetching.add(src);
      console.log('[av] fetching SVG:', src);
      // same-origin 먼저 시도, 실패하면 cors 시도
      const fetchSvg = (url) =>
        fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
          .catch(() => fetch(url, { mode: 'cors' }).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); }));
      fetchSvg(src)
        .then(svgText => {
          _svgCache.set(src, svgText);
          _svgFetching.delete(src);
          const parser = new DOMParser();
          const doc = parser.parseFromString(svgText, 'image/svg+xml');
          const svg = doc.querySelector('svg');
          if (svg) {
            svg.style.width = '100%';
            svg.style.height = '100%';
            svg.removeAttribute('width');
            svg.removeAttribute('height');
            el.appendChild(svg);
            fitInlineSvgToContent(svg);
            applyCrayonEffect(svg);
          } else {
            throw new Error('no <svg> element');
          }
        })
        .catch(() => {
          _svgFetching.delete(src);
          // fallback: try as <img>
          const img = document.createElement('img');
          img.src = src;
          img.alt = footage.name || footage.id || '';
          img.style.width = '100%';
          img.style.height = '100%';
          img.style.objectFit = 'contain';
          img.onerror = () => {
            _failedSrcs.add(src);
            el.textContent = footage.name || footage.id || 'svg';
            el.style.border = '1px dashed rgba(0, 255, 136, 0.3)';
            el.style.padding = '8px';
            el.style.color = 'rgba(0, 255, 136, 0.5)';
            el.style.fontSize = '11px';
          };
          el.appendChild(img);
        });
    }
  } else if (kind === 'image') {
    const img = getCachedImage(src, footage.name || footage.id || '');
    el.style.overflow = 'hidden';
    trimRasterImageToContent(img, src);
    img.onerror = () => {
      _failedSrcs.add(src);
      el.textContent = footage.name || footage.id || 'image';
      el.style.border = '1px dashed rgba(0, 255, 136, 0.3)';
      el.style.padding = '8px';
      el.style.color = 'rgba(0, 255, 136, 0.5)';
      el.style.fontSize = '11px';
    };
    el.appendChild(img);
  } else if (kind === 'video') {
    const video = getCachedVideo(src);
    el.appendChild(video);
  } else {
    el.textContent = footage.name || footage.id || 'asset';
    el.style.color = 'rgba(0, 255, 136, 0.5)';
  }

  // apply enter/exit transition
  const inPoint = layer.inPoint ?? 0;
  const outPoint = layer.outPoint ?? Infinity;
  const transition = layer.transition;
  if (transition) {
    applyAVTransition(el, transition, compTime, inPoint, outPoint);
  }

  return el;
}

/* ── AV Transition presets ── */

const AV_TRANSITIONS = {
  Popup: {
    duration: 0.5,
    from: { opacity: 0, scale: 0 },
    to:   { opacity: 1, scale: 1 },
    easing: 'bounce',
  },
  VerticalSplit: {
    duration: 0.8,
    from: { clipInsetY: 50, scale: 1.08 },
    to:   { clipInsetY: 0, scale: 1.0 },
    easing: 'expoOut',
  },
  fadeIn: {
    duration: 1.0,
    from: { opacity: 0 },
    to:   { opacity: 1 },
    easing: 'easeOut',
  },
  fadeOut: {
    duration: 0.8,
    from: { opacity: 1 },
    to:   { opacity: 0 },
    easing: 'easeOut',
  },
};

function applyAVTransition(el, transition, compTime, inPoint, outPoint) {
  // enter transition
  if (transition.enter) {
    const names = Array.isArray(transition.enter) ? transition.enter : [transition.enter];
    for (const name of names) {
      const preset = AV_TRANSITIONS[name];
      if (!preset) continue;
      const elapsed = compTime - inPoint;
      const t = Math.max(0, Math.min(1, elapsed / preset.duration));
      const eased = _avEasing(t, preset.easing);
      _avApplyProps(el, preset.from, preset.to, eased);
    }
  }

  // exit transition
  if (transition.exit) {
    const names = Array.isArray(transition.exit) ? transition.exit : [transition.exit];
    for (const name of names) {
      const preset = AV_TRANSITIONS[name];
      if (!preset) continue;
      const remaining = outPoint - compTime;
      const t = Math.max(0, Math.min(1, 1 - remaining / preset.duration));
      if (t <= 0) continue;
      const eased = _avEasing(t, preset.easing);
      _avApplyProps(el, preset.from, preset.to, eased);
    }
  }
}

function _avApplyProps(el, from, to, t) {
  if (from.opacity !== undefined) {
    const val = from.opacity + (to.opacity - from.opacity) * t;
    const cur = parseFloat(el.dataset.avOpacity ?? el.style.opacity) || 1;
    el.dataset.avOpacity = Math.min(cur, val);
    el.style.opacity = el.dataset.avOpacity;
  }

  if (from.scale !== undefined) {
    const sc = from.scale + (to.scale - from.scale) * t;
    const cur = parseFloat(el.dataset.avScale ?? '1');
    el.dataset.avScale = cur * sc;
    // rebuild transform: keep base transform, append combined scale
    if (!el.dataset.avBaseTransform) {
      el.dataset.avBaseTransform = el.style.transform || '';
    }
    el.style.transform = `${el.dataset.avBaseTransform} scale(${el.dataset.avScale})`;
  }

  if (from.clipInset !== undefined) {
    const ci = from.clipInset + (to.clipInset - from.clipInset) * t;
    el.style.clipPath = ci > 0.1 ? `inset(0 ${ci}% 0 ${ci}%)` : '';
  }
  if (from.clipInsetY !== undefined) {
    const ci = from.clipInsetY + (to.clipInsetY - from.clipInsetY) * t;
    el.style.clipPath = ci > 0.1 ? `inset(${ci}% 0 ${ci}% 0)` : '';
  }
}

function _avEasing(t, easing) {
  switch (easing) {
    case 'easeOut': return 1 - Math.pow(1 - t, 3);
    case 'expoOut': return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
    case 'bounce': return _avBounce(t);
    default: return t;
  }
}

function _avBounce(t) {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) { const t2 = t - 1.5 / 2.75; return 7.5625 * t2 * t2 + 0.75; }
  if (t < 2.5 / 2.75) { const t2 = t - 2.25 / 2.75; return 7.5625 * t2 * t2 + 0.9375; }
  const t2 = t - 2.625 / 2.75; return 7.5625 * t2 * t2 + 0.984375;
}

/**
 * Derive media kind from footage type/link.
 * Supports: footage_svg_geometry, footage_image, footage_video, svg, etc.
 */
function deriveMediaKind(footage) {
  const type = (footage.type || '').toLowerCase();
  const link = (footage.link || footage.source || footage.file?.path || '').toLowerCase();

  if (type.includes('svg') || type === 'svg' || link.endsWith('.svg')) return 'svg';
  if (type.includes('image') || link.match(/\.(png|jpg|jpeg|gif|webp)$/)) return 'image';
  if (type.includes('video') || link.match(/\.(mp4|webm|mov)$/)) return 'video';
  if (footage.mediaKind) return footage.mediaKind;
  return 'unknown';
}

function applyTransform(el, t) {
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
  el.style.transform = `translate(-50%, -50%) scale(${sx}, ${sy})`;
  el.style.opacity = opacity;
}
