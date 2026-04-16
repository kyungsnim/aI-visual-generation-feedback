import { renderTextLayer } from '../renderers/text.js';
import {
  isNanumPenLayer,
  primeNanumPenLayerFont,
  syncNanumPenAnimation,
} from '../effects/nanumpen-effect/nanumpen-effect.js';

export function loadBundle(runtime, bundle) {
  runtime.bundle = bundle;
  const project = bundle.project || {};
  const items = project.items || [];

  const compositions = project.compositions || [];
  runtime.compItems = compositions.length > 0
    ? compositions
    : items.filter((item) => item.type === 'CompItem');

  runtime.footageItems = items.filter((item) => {
    const type = (item.type || '').toLowerCase();
    return type === 'footageitem' || type.startsWith('footage_') || type === 'svg'
      || type === 'image' || type === 'video';
  });

  if (runtime.compItems.length === 0) {
    alert('No compositions found in bundle.');
    return;
  }

  const themeConfig = project.metadata?.theme || {};
  runtime.videoMode = themeConfig.videoMode || 'inline';
  runtime.videoOpacity = themeConfig.videoOpacity ?? 1.0;

  runtime._buildGlobalTimeline();
  runtime._primeNanumPenFontsForBundle();
  runtime.controls.setComps(runtime.compItems, runtime.globalTimeline);
  runtime._buildGlobalMarkers();
  runtime.timeline.setDuration(runtime.totalDuration);
  runtime.audio.loadFromBundle(runtime.globalTimeline);
  runtime.sfx.loadPresets();
  runtime.timeline.pause();
  runtime._loadComp(0);
  runtime.timeline.seek(0);
  runtime.controls.updatePlayBtn(false);
}

export function primeNanumPenFontsForBundle(runtime) {
  const fontPromises = [];
  for (const comp of runtime.compItems) {
    for (const layer of runtime._getAllLayers(comp)) {
      if (layer.type !== 'TextLayer') continue;
      fontPromises.push(primeNanumPenLayerFont(layer));
    }
  }

  runtime._nanumpenFontsPending = fontPromises.length > 0;
  runtime._nanumpenFontsReadyPromise = Promise.allSettled(fontPromises).then(() => {
    runtime._nanumpenFontsPending = false;
    runtime._prewarmNanumPenAnimations();
    if (runtime.currentComp) runtime._onGlobalFrame(runtime.timeline.currentTime);
  });
}

export function prewarmNanumPenAnimations(runtime) {
  const host = document.createElement('div');
  host.style.position = 'absolute';
  host.style.left = '-99999px';
  host.style.top = '-99999px';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';
  document.body.appendChild(host);

  for (const comp of runtime.compItems) {
    for (const layer of runtime._getAllLayers(comp)) {
      if (layer.type !== 'TextLayer') continue;

      const el = renderTextLayer(layer, layer.inPoint ?? 0);
      if (!isNanumPenLayer(layer, el)) continue;

      host.appendChild(el);
      syncNanumPenAnimation(el, layer, layer.inPoint ?? 0, { speedScale: 0.3 });
      el.remove();
    }
  }

  host.remove();
}
