import { renderTextLayer } from '../renderers/text.js';
import { renderShapeLayer } from '../renderers/shape.js';
import { renderAVLayer } from '../renderers/av.js';
import {
  isScreenFxLayer,
  renderScreenFxLayer,
} from '../renderers/screen-fx.js';
import { evaluateProperty } from '../engine/property-eval.js';
import {
  isNanumPenLayer,
  syncNanumPenAnimation,
} from '../effects/nanumpen-effect/nanumpen-effect.js';

export function prepareTextLayerElement(layer, compTime, preservedEl = null) {
  const renderedEl = renderTextLayer(layer, compTime);
  if (!preservedEl) return renderedEl;

  preservedEl.className = renderedEl.className;
  preservedEl.style.cssText = renderedEl.style.cssText;
  return preservedEl;
}

export function hasAnimatedProperty(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => hasAnimatedProperty(item));
  if (Array.isArray(value.keyframes) && value.keyframes.length > 0) return true;
  return Object.values(value).some((item) => hasAnimatedProperty(item));
}

export function canReuseLayerContents(layer) {
  if (!layer) return false;
  if (layer.type === 'AVLayer') return true;
  if (layer.type === 'TextLayer') return !layer.textContent?.animator;
  if (layer.type === 'ShapeLayer') return !hasAnimatedProperty(layer.properties?.contents);
  return false;
}

export function syncLayerElement(existingEl, renderedEl, { preserveChildren = false } = {}) {
  if (!existingEl) return renderedEl;
  if (existingEl === renderedEl) return existingEl;

  if (existingEl.className !== renderedEl.className) {
    existingEl.className = renderedEl.className;
  }
  if (existingEl.style.cssText !== renderedEl.style.cssText) {
    existingEl.style.cssText = renderedEl.style.cssText;
  }
  if (!preserveChildren) {
    existingEl.replaceChildren(...Array.from(renderedEl.childNodes));
  }

  return existingEl;
}

export function syncLayerContainer(container, desiredEls) {
  const desiredSet = new Set(desiredEls);
  for (const child of Array.from(container.children)) {
    if (child.dataset?.layerId && !desiredSet.has(child)) {
      child.remove();
    }
  }
  for (const el of desiredEls) {
    container.appendChild(el);
  }
}

export function isStyledSegmentGroupLayer(layer) {
  const id = String(layer?.id || '');
  return Boolean(
    layer
      && layer.type === 'NullLayer'
      && (
        layer.groupRole === 'styled_segment_group'
        || layer.groupRole === 'source_group'
        || /-seg-group$/.test(id)
        || id === 'lyr.nul.source-group'
      )
  );
}

/** source_group은 DOM 재배치 대상이 아님 (파이프라인 위치 유지) */
function _isSegGroupForDomRelayout(layer) {
  const id = String(layer?.id || '');
  return Boolean(
    layer
      && layer.type === 'NullLayer'
      && layer.groupRole !== 'source_group'
      && id !== 'lyr.nul.source-group'
      && (
        layer.groupRole === 'styled_segment_group'
        || /-seg-group$/.test(id)
      )
  );
}

export function resolveStyledSegmentWorldPosition(runtime, layer, compTime) {
  const localPos = evaluateProperty(layer.properties?.transform?.position, compTime) ?? [0, 0, 0];
  const parent = runtime.layerStack?.getLayerById(layer.parentId);
  if (!isStyledSegmentGroupLayer(parent)) {
    return Array.isArray(localPos) ? localPos : [0, 0, 0];
  }

  const parentPos = evaluateProperty(parent.properties?.transform?.position, compTime) ?? [0, 0, 0];
  return [
    (parentPos[0] ?? 0) + (localPos[0] ?? 0),
    (parentPos[1] ?? 0) + (localPos[1] ?? 0),
    (parentPos[2] ?? 0) + (localPos[2] ?? 0),
  ];
}

export function resolveRenderableLayer(runtime, layer, compTime) {
  const parent = runtime.layerStack?.getLayerById(layer.parentId);
  if (!isStyledSegmentGroupLayer(parent)) return layer;

  const worldPosition = resolveStyledSegmentWorldPosition(runtime, layer, compTime);
  return {
    ...layer,
    properties: {
      ...layer.properties,
      transform: {
        ...layer.properties?.transform,
        position: {
          value: worldPosition,
          keyframes: [],
        },
      },
    },
  };
}

export function getStyledSegmentIndex(layerId = '') {
  const match = /-seg(\d+)$/.exec(layerId);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function layoutStyledSegmentGroups(runtime, active, compTime) {
  const groups = active.filter((layer) => _isSegGroupForDomRelayout(layer));
  if (!groups.length) return;

  const elementLookup = new Map();
  for (const el of runtime.stage.children) {
    if (el.dataset?.layerId) elementLookup.set(el.dataset.layerId, el);
  }

  for (const group of groups) {
    const parentPos = evaluateProperty(group.properties?.transform?.position, compTime) ?? [0, 0, 0];
    const children = active
      .filter((layer) => layer.parentId === group.id && layer.type === 'TextLayer')
      .sort((a, b) => getStyledSegmentIndex(a.id) - getStyledSegmentIndex(b.id));

    const measured = children.map((layer) => {
      const el = elementLookup.get(layer.id);
      if (!el) return null;
      const width = Math.max(el.offsetWidth || 0, el.scrollWidth || 0);
      const height = Math.max(el.offsetHeight || 0, el.scrollHeight || 0);
      return width > 0 || height > 0 ? { layer, el, width, height } : null;
    }).filter(Boolean);

    if (!measured.length) continue;

    const totalWidth = measured.reduce((sum, item) => sum + item.width, 0);
    let cursorX = -totalWidth / 2;

    for (const item of measured) {
      const localPos = evaluateProperty(item.layer.properties?.transform?.position, compTime) ?? [0, 0, 0];
      const worldX = (parentPos[0] ?? 0) + cursorX + item.width / 2;
      const worldY = (parentPos[1] ?? 0) + (localPos[1] ?? 0);
      item.el.style.left = `${worldX}px`;
      item.el.style.top = `${worldY}px`;
      cursorX += item.width;
    }
  }
}

/**
 * source_group 자식 레이어를 왼쪽 정렬 + 세로 스택으로 재배치.
 * 그룹 전체 블록의 center_x = parentPos.x (= 960)
 */
export function layoutSourceGroups(runtime, active, compTime) {
  const groups = active.filter((layer) => {
    const id = String(layer?.id || '');
    return layer?.type === 'NullLayer'
      && (layer.groupRole === 'source_group' || id === 'lyr.nul.source-group');
  });
  if (!groups.length) return;

  const elementLookup = new Map();
  for (const el of runtime.stage.children) {
    if (el.dataset?.layerId) elementLookup.set(el.dataset.layerId, el);
  }

  for (const group of groups) {
    const parentPos = evaluateProperty(group.properties?.transform?.position, compTime) ?? [0, 0, 0];
    const children = active
      .filter((layer) => layer.parentId === group.id && layer.type === 'TextLayer');

    const measured = children.map((layer) => {
      const el = elementLookup.get(layer.id);
      if (!el) return null;
      const width = Math.max(el.offsetWidth || 0, el.scrollWidth || 0);
      const height = Math.max(el.offsetHeight || 0, el.scrollHeight || 0);
      const localPos = evaluateProperty(layer.properties?.transform?.position, compTime) ?? [0, 0, 0];
      return width > 0 || height > 0 ? { layer, el, width, height, localY: localPos[1] ?? 0 } : null;
    }).filter(Boolean);

    if (!measured.length) continue;

    // 가장 넓은 자식의 폭 = 블록 폭
    const maxWidth = Math.max(...measured.map(m => m.width));
    // 블록 왼쪽 끝 = parentPos.x - maxWidth/2
    const blockLeft = (parentPos[0] ?? 0) - maxWidth / 2;

    for (const item of measured) {
      // 왼쪽 정렬: left edge = blockLeft, center = blockLeft + width/2
      const worldX = blockLeft + item.width / 2;
      const worldY = (parentPos[1] ?? 0) + item.localY;
      item.el.style.left = `${worldX}px`;
      item.el.style.top = `${worldY}px`;
    }
  }
}

export function renderFrame(runtime, compTime) {
  if (!runtime.layerStack) return;

  const preservedEls = new Map(runtime._nanumpenElements);
  for (const el of preservedEls.values()) {
    if (el.parentNode) el.parentNode.removeChild(el);
  }
  runtime._nanumpenElements.clear();

  const stageEls = [];
  const uiEls = [];
  const bgEls = [];

  const active = runtime.layerStack.getActiveLayers(compTime);
  const activeLayerIds = new Set();
  runtime._lastActiveLayerIds = active.map((layer) => layer.id).filter(Boolean);
  runtime._lastActiveMarker = runtime._findActiveMarker(runtime.currentComp?.markers || [], compTime);

  const compRole = runtime.currentComp?.role || 'body';
  runtime.sfx.syncTo(active, compTime, compRole);

  const camId = runtime.currentComp?.metadata?.primaryCameraLayerId;
  const camLayer = runtime.layerStack.getCameraLayer(camId);
  const camView = runtime.camera.evaluate(camLayer, compTime);
  runtime._lastActiveCameraMarker = runtime._findActiveMarker(camLayer?.markers || [], compTime);

  const sorted = [...active].sort((a, b) => (b.index ?? 0) - (a.index ?? 0));
  const isFullscreenMode = runtime.videoMode === 'fullscreen' || runtime.videoMode === 'fullscreen-overlay';

  for (const layer of sorted) {
    if (layer.type === 'AVLayer' && isFullscreenMode) {
      const footage = runtime.footageItems.find((item) => (item.id || item.itm_id) === layer.sourceItemId);
      if (footage && isVideoFootage(footage)) {
        handleFullscreenVideo(runtime, layer, footage, compTime);
        continue;
      }
    }

    if (runtime.videoMode === 'fullscreen-overlay' && runtime._fullscreenVideoLayerId
      && layer.parentId === runtime._fullscreenVideoLayerId) {
      const resolvedLayer = resolveRenderableLayer(runtime, layer, compTime);
      let overlayEl = null;
      if (resolvedLayer.type === 'TextLayer') {
        overlayEl = prepareTextLayerElement(resolvedLayer, compTime, preservedEls.get(layer.id));
      } else if (resolvedLayer.type === 'ShapeLayer') {
        overlayEl = renderShapeLayer(resolvedLayer, compTime);
      }
      if (overlayEl && runtime._fullscreenVideoEl) {
        overlayEl.style.pointerEvents = 'auto';
        overlayEl.style.cursor = 'pointer';
        overlayEl.dataset.layerId = layer.id;
        overlayEl._layerData = layer;
        runtime._fullscreenVideoEl.appendChild(overlayEl);

        if (layer.type === 'TextLayer' && isNanumPenLayer(layer, overlayEl)) {
          preservedEls.delete(layer.id);
          if (syncNanumPenAnimation(overlayEl, layer, compTime, { speedScale: 0.3 })) {
            runtime._nanumpenElements.set(layer.id, overlayEl);
          }
        }
      }
      continue;
    }

    const renderLayer = resolveRenderableLayer(runtime, layer, compTime);
    let el = null;
    const cachedEl = preservedEls.get(layer.id) || runtime._layerElCache.get(layer.id)?.el || null;

    if (isScreenFxLayer(renderLayer)) {
      const renderedEl = renderScreenFxLayer(renderLayer, compTime, {
        stageEl: runtime.board,
        viewportEl: runtime.viewport,
      });
      el = cachedEl
        ? syncLayerElement(cachedEl, renderedEl, { preserveChildren: false })
        : renderedEl;
      if (el) {
        el.style.pointerEvents = 'none';
        el.dataset.layerId = layer.id;
        el._layerData = layer;
        const target = layer.threeD ? stageEls : uiEls;
        target.push(el);
        runtime._layerElCache.set(layer.id, { el });
        activeLayerIds.add(layer.id);
      }
      continue;
    }

    switch (renderLayer.type) {
      case 'TextLayer': {
        if (cachedEl && canReuseLayerContents(renderLayer)) {
          el = prepareTextLayerElement(renderLayer, compTime, cachedEl);
        } else {
          const renderedEl = prepareTextLayerElement(renderLayer, compTime, preservedEls.get(layer.id));
          el = cachedEl
            ? syncLayerElement(cachedEl, renderedEl, { preserveChildren: false })
            : renderedEl;
        }
        break;
      }
      case 'ShapeLayer': {
        const renderedEl = renderShapeLayer(renderLayer, compTime);
        el = cachedEl
          ? syncLayerElement(cachedEl, renderedEl, { preserveChildren: canReuseLayerContents(renderLayer) })
          : renderedEl;
        break;
      }
      case 'AVLayer': {
        const renderedEl = renderAVLayer(renderLayer, compTime, runtime.footageItems);
        el = cachedEl
          ? syncLayerElement(cachedEl, renderedEl, { preserveChildren: true })
          : renderedEl;
        break;
      }
      case 'CameraLayer':
      case 'NullLayer':
        continue;
      default:
        continue;
    }

    if (el) {
      el.style.pointerEvents = 'auto';
      el.style.cursor = 'pointer';
      el.dataset.layerId = layer.id;
      el._layerData = layer;
      // index 기반 CSS z-index: 낮은 index = 앞(위), 높은 index = 뒤(아래)
      const zIdx = 10000 - (layer.index ?? 0);
      el.style.zIndex = zIdx;

      const isBG = (layer.id || '').includes('bg-orbit');
      const isUI = !isBG && layer.parentId === 'lyr.nul.ui';
      const target = isBG ? bgEls : isUI ? uiEls : stageEls;
      target.push(el);
      runtime._layerElCache.set(layer.id, { el });
      activeLayerIds.add(layer.id);

      if (layer.type === 'TextLayer' && isNanumPenLayer(layer, el)) {
        preservedEls.delete(layer.id);
        if (syncNanumPenAnimation(el, layer, compTime, { speedScale: 0.3 })) {
          runtime._nanumpenElements.set(layer.id, el);
        }
      }
    }
  }

  syncLayerContainer(runtime.stage, stageEls);
  syncLayerContainer(runtime.uiOverlay, uiEls);
  syncLayerContainer(runtime.bgLayer, bgEls);
  layoutStyledSegmentGroups(runtime, active, compTime);
  layoutSourceGroups(runtime, active, compTime);
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      layoutStyledSegmentGroups(runtime, active, compTime);
      layoutSourceGroups(runtime, active, compTime);
    });
  }

  for (const [layerId, entry] of runtime._layerElCache.entries()) {
    if (!activeLayerIds.has(layerId) && entry?.el?.parentNode) {
      entry.el.remove();
    }
  }

  if (runtime._fullscreenVideoEl && !sorted.some((layer) =>
    layer.type === 'AVLayer' && layer.id === runtime._fullscreenVideoLayerId)) {
    removeFullscreenVideo(runtime);
  }

  if (runtime.camMode) {
    runtime.camera.applyToBoard(runtime.board, camView);
  } else {
    runtime.board.style.transform = '';
  }

  if (runtime.previewMode && camView) {
    runtime._updateCamPreview(camView);
    runtime._schedulePreviewSync();
  }
  if (runtime.fullscreenMode) {
    runtime._syncFullscreen();
  }
  runtime._lastCamView = camView;
  runtime.inspector?.update(active);
}

export function isVideoFootage(footage) {
  const type = (footage.type || '').toLowerCase();
  const link = (footage.link || footage.source || footage.file?.path || '').toLowerCase();
  if (type.includes('video') || link.match(/\.(mp4|webm|mov)$/)) return true;
  if (footage.mediaKind === 'video') return true;
  return false;
}

export function handleFullscreenVideo(runtime, layer, footage, compTime) {
  const layerId = layer.id;
  const src = footage.link || footage.source || footage.file?.path || '';
  if (!src) return;

  // create overlay once
  if (runtime._fullscreenVideoLayerId !== layerId || !runtime._fullscreenVideoEl) {
    removeFullscreenVideo(runtime);

    const isOverlayMode = runtime.videoMode === 'fullscreen-overlay';
    const overlay = document.createElement('div');
    overlay.className = 'fullscreen-video-overlay';
    overlay.style.cssText = `
      position: absolute; inset: 0; z-index: 9999;
      background: #000; display: flex;
      align-items: center; justify-content: center;
    `;

    const video = document.createElement('video');
    video.src = src;
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    const videoOpacity = isOverlayMode ? runtime.videoOpacity : 1.0;
    video.style.cssText = `width: 100%; height: 100%; object-fit: contain; opacity: ${videoOpacity};`;
    video.addEventListener('ended', () => {
      removeFullscreenVideo(runtime);
    });

    overlay.appendChild(video);
    runtime.viewport.appendChild(overlay);

    runtime._fullscreenVideoEl = overlay;
    runtime._fullscreenVideoLayerId = layerId;
  }

  // apply transition every frame
  applyFullscreenTransition(runtime._fullscreenVideoEl, layer, compTime);
}

function applyFullscreenTransition(overlay, layer, compTime) {
  const transition = layer.transition;
  if (!transition) return;

  const inPoint = layer.inPoint ?? 0;
  const outPoint = layer.outPoint ?? Infinity;
  const elapsed = compTime - inPoint;
  const remaining = outPoint - compTime;

  // reset
  overlay.style.opacity = '';
  overlay.style.clipPath = '';

  // enter
  if (transition.enter) {
    const names = Array.isArray(transition.enter) ? transition.enter : [transition.enter];
    let opacity = 1;
    let clipY = 0;
    for (const name of names) {
      const p = _FS_PRESETS[name];
      if (!p) continue;
      const t = _fsEase(Math.max(0, Math.min(1, elapsed / p.duration)), p.easing);
      if (p.from.opacity !== undefined) {
        opacity = Math.min(opacity, p.from.opacity + (p.to.opacity - p.from.opacity) * t);
      }
      if (p.from.clipInsetY !== undefined) {
        const ci = p.from.clipInsetY + (p.to.clipInsetY - p.from.clipInsetY) * t;
        clipY = Math.max(clipY, ci);
      }
    }
    if (opacity < 1) overlay.style.opacity = opacity;
    if (clipY > 0.1) overlay.style.clipPath = `inset(${clipY}% 0 ${clipY}% 0)`;
  }

  // exit
  if (transition.exit) {
    const names = Array.isArray(transition.exit) ? transition.exit : [transition.exit];
    for (const name of names) {
      const p = _FS_PRESETS[name];
      if (!p) continue;
      const t = Math.max(0, Math.min(1, 1 - remaining / p.duration));
      if (t <= 0) continue;
      const eased = _fsEase(t, p.easing);
      if (p.from.clipInset !== undefined) {
        const ci = p.from.clipInset + (p.to.clipInset - p.from.clipInset) * eased;
        overlay.style.clipPath = ci > 0.1 ? `inset(0 ${ci}% 0 ${ci}%)` : '';
      }
      if (p.from.opacity !== undefined) {
        const val = p.from.opacity + (p.to.opacity - p.from.opacity) * eased;
        overlay.style.opacity = val;
      }
    }
  }
}

const _FS_PRESETS = {
  VerticalSplit: {
    duration: 0.8,
    from: { clipInsetY: 50 },
    to:   { clipInsetY: 0 },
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

function _fsEase(t, easing) {
  switch (easing) {
    case 'easeOut': return 1 - Math.pow(1 - t, 3);
    case 'expoOut': return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
    default: return t;
  }
}

export function removeFullscreenVideo(runtime) {
  if (!runtime._fullscreenVideoEl) return;
  const video = runtime._fullscreenVideoEl.querySelector('video');
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  runtime._fullscreenVideoEl.remove();
  runtime._fullscreenVideoEl = null;
  runtime._fullscreenVideoLayerId = null;
}
