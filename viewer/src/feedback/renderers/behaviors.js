/**
 * Layer behavior effects — continuous/cyclic effects applied to any layer.
 * Used by text.js, shape.js renderers.
 */

/**
 * Apply all behaviors to a rendered DOM element.
 * @param {HTMLElement} el - rendered layer element
 * @param {Array} behaviors - layer.behaviors array
 * @param {number} compTime - current composition time
 * @param {number} layerInPoint - layer inPoint
 */
export function applyBehaviors(el, behaviors, compTime, layerInPoint) {
  if (!behaviors || !Array.isArray(behaviors)) return;

  for (const b of behaviors) {
    switch (b.type) {
      case 'flickering':
        applyFlickering(el, b, compTime, layerInPoint);
        break;
    }
  }
}

/**
 * Flickering — opacity cycles between min↔max.
 * AE 원본: op 30↔100, holdDuration ~4s, transitionDuration ~1s.
 *
 * 사이클: max(hold) → max→min(transition) → min(hold) → min→max(transition) → 반복
 */
function applyFlickering(el, b, compTime, layerInPoint) {
  const min = b.min ?? 30;
  const max = b.max ?? 100;
  const hold = b.holdDuration ?? 4.0;
  const transition = b.transitionDuration ?? 1.0;
  const cycle = (hold + transition) * 2; // full cycle: hold→trans→hold→trans

  const elapsed = compTime - layerInPoint;
  if (elapsed < 0) return;

  const phase = elapsed % cycle;
  let opacity;

  if (phase < hold) {
    // hold at max
    opacity = max;
  } else if (phase < hold + transition) {
    // transition max → min
    const t = (phase - hold) / transition;
    opacity = max + (min - max) * t;
  } else if (phase < hold * 2 + transition) {
    // hold at min
    opacity = min;
  } else {
    // transition min → max
    const t = (phase - hold * 2 - transition) / transition;
    opacity = min + (max - min) * t;
  }

  const currentOpacity = parseFloat(el.style.opacity);
  const base = isNaN(currentOpacity) ? 1 : currentOpacity;
  el.style.opacity = base * (opacity / 100);
}
