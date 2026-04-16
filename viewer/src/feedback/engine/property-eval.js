/**
 * Property evaluator — interpolates keyframed values at a given comp time.
 *
 * AE property structure: { value, keyframes: [{ time, value, inInterpolation, outInterpolation }] }
 */

export function evaluateProperty(prop, compTime) {
  if (prop === null || prop === undefined) return null;

  // primitive value (string, number, boolean) — return directly
  if (typeof prop !== 'object') return prop;

  // array — return directly (e.g. [960, 540, 0])
  if (Array.isArray(prop)) return prop;

  const keyframes = prop.keyframes;
  if (!keyframes || keyframes.length === 0) {
    return prop.value;
  }

  // loop support: if last keyframe reached, wrap time back to cycle
  let time = compTime;
  if (prop.loop && keyframes.length >= 2 && time > keyframes[keyframes.length - 1].time) {
    const duration = keyframes[keyframes.length - 1].time - keyframes[0].time;
    if (duration > 0) {
      time = keyframes[0].time + ((time - keyframes[0].time) % duration);
    }
  }

  // before first keyframe
  if (time <= keyframes[0].time) {
    return keyframes[0].value;
  }

  // after last keyframe
  if (time >= keyframes[keyframes.length - 1].time) {
    return keyframes[keyframes.length - 1].value;
  }

  // find surrounding keyframes
  for (let i = 0; i < keyframes.length - 1; i++) {
    const kf0 = keyframes[i];
    const kf1 = keyframes[i + 1];

    if (time >= kf0.time && time <= kf1.time) {
      const interp = kf1.inInterpolation || kf0.outInterpolation || 'linear';
      const t = (time - kf0.time) / (kf1.time - kf0.time);

      if (interp === 'hold') {
        return kf0.value;
      }

      // AE-style ease: outEase/inEase influence → bezier control points
      const outInf = (kf0.outEase?.influence ?? 33.3) / 100;
      const inInf  = (kf1.inEase?.influence ?? 33.3) / 100;
      const hasEaseParams = kf0.outEase || kf1.inEase;
      const tension = kf1.tension ?? kf0.tension ?? 0;
      const eased = interp === 'bezier'
        ? (hasEaseParams ? easeInfluence(t, outInf, inInf) : easeBezier(t, tension))
        : t;
      return lerpValue(kf0.value, kf1.value, eased);
    }
  }

  return prop.value;
}

/**
 * Bezier easing with tension control.
 * tension: -1.0 (very loose/smooth) … 0 (default cubic) … 1.0 (very tight/snappy)
 *
 * Internally adjusts the cubic-bezier control points:
 *   P1 = (0.25 - tension*0.25, 0.0 + tension*0.4)
 *   P2 = (0.75 + tension*0.25, 1.0 - tension*0.4)
 * tension=0  → standard ease-in-out (0.25,0, 0.75,1) ≈ cubic approx
 * tension=-1 → very gentle curve  (0.50,-0.4, 0.50,1.4) — slow start/end
 * tension=1  → snappy curve       (0.00, 0.4, 1.00,0.6) — fast middle
 */
/**
 * AE-style easing using outgoing/incoming influence values.
 *
 * AE allows influence sum > 100% — control points can cross on the x-axis.
 * This creates an S-curve with stronger easing, NOT overshoot.
 * speed=0 means zero velocity at each keyframe (flat tangent).
 *
 * p1 = (outInf, 0)  — outgoing: how far the "slow start" extends
 * p2 = (1-inInf, 1)  — incoming: how far the "slow arrival" extends
 *
 * The y-values (0 and 1) stay clamped → no value overshoot.
 * Only x-control-points cross, which just makes the curve sharper.
 */
function easeInfluence(t, outInf, inInf) {
  // speed=0: p1y=0 (zero velocity out), p2y=1 (zero velocity in)
  // p1x=outInf, p2x=1-inInf — AE 그대로, x 교차 허용
  return cubicBezierY(t, outInf, 0, 1 - inInf, 1);
}

function easeBezier(t, tension = 0) {
  const tn = Math.max(-1, Math.min(1, tension));
  const p1x = 0.25 - tn * 0.25;
  const p1y = Math.max(0, 0.0 + tn * 0.4);   // clamp ≥ 0: 오버슈트 방지
  const p2x = 0.75 + tn * 0.25;
  const p2y = Math.min(1, 1.0 - tn * 0.4);   // clamp ≤ 1: 오버슈트 방지
  return cubicBezierY(t, p1x, p1y, p2x, p2y);
}

/**
 * Solve cubic-bezier(p1x,p1y,p2x,p2y) for y at given t-progress.
 * Uses Newton-Raphson to find the bezier parameter for the given x, then evaluates y.
 */
function cubicBezierY(x, p1x, p1y, p2x, p2y) {
  // find bezier parameter u where bezierX(u) ≈ x
  let u = x; // initial guess
  for (let i = 0; i < 8; i++) {
    const bx = bezierComponent(u, p1x, p2x) - x;
    if (Math.abs(bx) < 1e-6) break;
    const dx = bezierComponentDeriv(u, p1x, p2x);
    if (Math.abs(dx) < 1e-6) break;
    u -= bx / dx;
  }
  u = Math.max(0, Math.min(1, u));
  return bezierComponent(u, p1y, p2y);
}

function bezierComponent(t, p1, p2) {
  // B(t) = 3(1-t)²t·p1 + 3(1-t)t²·p2 + t³
  const t1 = 1 - t;
  return 3 * t1 * t1 * t * p1 + 3 * t1 * t * t * p2 + t * t * t;
}

function bezierComponentDeriv(t, p1, p2) {
  // B'(t) = 3(1-t)²·p1 + 6(1-t)t·(p2-p1) + 3t²·(1-p2)
  const t1 = 1 - t;
  return 3 * t1 * t1 * p1 + 6 * t1 * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

function lerpValue(a, b, t) {
  if (typeof a === 'number' && typeof b === 'number') {
    return a + (b - a) * t;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.map((v, i) => v + ((b[i] ?? v) - v) * t);
  }
  // non-interpolable
  return t < 0.5 ? a : b;
}

export function evaluateTransform(transformProps, compTime) {
  if (!transformProps) return {};

  return {
    position: evaluateProperty(transformProps.position, compTime) ?? [0, 0, 0],
    anchorPoint: evaluateProperty(transformProps.anchorPoint, compTime) ?? [0, 0, 0],
    scale: evaluateProperty(transformProps.scale, compTime) ?? [100, 100, 100],
    rotation: evaluateProperty(transformProps.rotation, compTime) ?? 0,
    opacity: evaluateProperty(transformProps.opacity, compTime) ?? 100,
    xRotation: evaluateProperty(transformProps.xRotation, compTime) ?? 0,
    yRotation: evaluateProperty(transformProps.yRotation, compTime) ?? 0,
    zRotation: evaluateProperty(transformProps.zRotation, compTime) ?? 0,
  };
}
