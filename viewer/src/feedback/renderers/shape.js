/**
 * ShapeLayer renderer — full SVG-based rendering.
 * Supports: Rect, Ellipse, Polystar (star/polygon), Group (free path),
 *           Fill, Stroke, Trim Paths, Repeater, Offset, Gaussian Blur.
 */

import { evaluateTransform, evaluateProperty } from '../engine/property-eval.js';
import { toCSS } from './color.js';
import { applyBehaviors } from './behaviors.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function renderShapeLayer(layer, compTime) {
  const el = document.createElement('div');
  el.className = 'layer layer-shape';
  el.dataset.layerId = layer.id;

  const transform = evaluateTransform(layer.properties?.transform, compTime);
  applyTransform(el, transform);

  const contents = layer.properties?.contents || [];
  const effects = layer.properties?.effects || layer.effects || [];

  // ── Collect shapes and modifiers ──────────────────────────────
  const shapes = [];
  let sharedFill = null;
  let sharedStroke = null;
  let sharedStrokeWidth = 0;
  let trimStart = 0, trimEnd = 100, trimOffset = 0;
  let hasTrim = false;

  for (const item of contents) {
    const mn = item.matchName || '';

    // Standalone Fill / Stroke (AE "ADBE Vector Graphic - Fill/Stroke")
    if (mn.includes('Graphic') && mn.includes('Fill')) {
      sharedFill = evaluateProperty(item.color ?? item.fillColor, compTime);
      continue;
    }
    if (mn.includes('Graphic') && mn.includes('Stroke')) {
      sharedStroke = evaluateProperty(item.color ?? item.strokeColor, compTime);
      sharedStrokeWidth = evaluateProperty(item.strokeWidth, compTime) ?? 1;
      continue;
    }

    // Trim Paths
    if (mn.includes('Trim')) {
      hasTrim = true;
      trimStart = evaluateProperty(item.start, compTime) ?? 0;
      trimEnd = evaluateProperty(item.end, compTime) ?? 100;
      trimOffset = evaluateProperty(item.offset, compTime) ?? 0;
      continue;
    }

    // Skip other filters/modifiers (Merge, Offset Path, Repeater, Wiggle, etc.)
    if (mn.includes('Filter') || mn.includes('Merge') || mn.includes('Repeater') || mn.includes('Offset')) {
      continue;
    }

    // It's a shape — collect it
    shapes.push(item);
  }

  if (shapes.length === 0) return el;

  // ── Build SVG ─────────────────────────────────────────────────
  // Calculate overall bounding box from all shapes
  let bboxMinX = Infinity, bboxMinY = Infinity, bboxMaxX = -Infinity, bboxMaxY = -Infinity;

  const shapeData = shapes.map(shape => {
    const mn = shape.matchName || '';
    const fillColor = evaluateProperty(shape.fillColor, compTime) ?? sharedFill;
    const strokeColor = evaluateProperty(shape.strokeColor, compTime) ?? sharedStroke;
    const strokeWidth = evaluateProperty(shape.strokeWidth, compTime) ?? sharedStrokeWidth;
    let svgEl = null;
    let w = 0, h = 0, cx = 0, cy = 0;

    if (mn.includes('Rect')) {
      const size = evaluateProperty(shape.size, compTime) ?? [100, 100];
      const roundness = evaluateProperty(shape.roundness, compTime) ?? 0;
      w = size[0]; h = size[1];
      const r = Math.min(roundness >= 9999 ? Math.min(w, h) / 2 : roundness, w / 2, h / 2);

      // When trim is active and rect has roundness, use <path> for precise dasharray
      if (hasTrim && r > 0) {
        svgEl = document.createElementNS(SVG_NS, 'path');
        svgEl.setAttribute('d', buildRoundedRectPath(w, h, r));
      } else {
        svgEl = document.createElementNS(SVG_NS, 'rect');
        svgEl.setAttribute('x', -w / 2);
        svgEl.setAttribute('y', -h / 2);
        svgEl.setAttribute('width', w);
        svgEl.setAttribute('height', h);
        if (r > 0) {
          svgEl.setAttribute('rx', r);
          svgEl.setAttribute('ry', r);
        }
      }
      bboxMinX = Math.min(bboxMinX, -w / 2); bboxMinY = Math.min(bboxMinY, -h / 2);
      bboxMaxX = Math.max(bboxMaxX, w / 2);  bboxMaxY = Math.max(bboxMaxY, h / 2);

    } else if (mn.includes('Ellipse')) {
      const size = evaluateProperty(shape.size, compTime) ?? [100, 100];
      w = size[0]; h = size[1];
      const rx = w / 2, ry = h / 2;

      svgEl = document.createElementNS(SVG_NS, 'ellipse');
      svgEl.setAttribute('cx', 0);
      svgEl.setAttribute('cy', 0);
      svgEl.setAttribute('rx', rx);
      svgEl.setAttribute('ry', ry);
      bboxMinX = Math.min(bboxMinX, -rx); bboxMinY = Math.min(bboxMinY, -ry);
      bboxMaxX = Math.max(bboxMaxX, rx);  bboxMaxY = Math.max(bboxMaxY, ry);

    } else if (mn.includes('Star') || mn.includes('Polystar')) {
      const points = evaluateProperty(shape.points, compTime) ?? 5;
      const outerR = evaluateProperty(shape.outerRadius, compTime) ?? 50;
      const innerR = evaluateProperty(shape.innerRadius, compTime) ?? 25;
      const type = shape.starType ?? 'star'; // 'star' or 'polygon'

      const d = buildStarPath(points, outerR, innerR, type);
      svgEl = document.createElementNS(SVG_NS, 'path');
      svgEl.setAttribute('d', d);
      bboxMinX = Math.min(bboxMinX, -outerR); bboxMinY = Math.min(bboxMinY, -outerR);
      bboxMaxX = Math.max(bboxMaxX, outerR);  bboxMaxY = Math.max(bboxMaxY, outerR);

    } else if (mn.includes('Group') && (shape.path?.vertices || shape.path?.d)) {
      svgEl = document.createElementNS(SVG_NS, 'path');

      if (shape.path.d) {
        // Raw SVG path string (auto-lecture-creation 호환)
        svgEl.setAttribute('d', shape.path.d);
        // viewBox 기반 bbox 계산
        const vb = shape.path.viewBox;
        if (vb) {
          const [vx, vy, vw, vh] = vb;
          bboxMinX = Math.min(bboxMinX, vx); bboxMinY = Math.min(bboxMinY, vy);
          bboxMaxX = Math.max(bboxMaxX, vx + vw); bboxMaxY = Math.max(bboxMaxY, vy + vh);
        } else {
          // fallback: approximate from path bounds
          bboxMinX = Math.min(bboxMinX, -50); bboxMinY = Math.min(bboxMinY, -50);
          bboxMaxX = Math.max(bboxMaxX, 50);  bboxMaxY = Math.max(bboxMaxY, 50);
        }
      } else {
        const verts = shape.path.vertices;
        const inTangents = shape.path.inTangents || [];
        const outTangents = shape.path.outTangents || [];
        const closed = shape.path.closed ?? false;
        svgEl.setAttribute('d', buildPathD(verts, inTangents, outTangents, closed));
        for (const [vx, vy] of verts) {
          bboxMinX = Math.min(bboxMinX, vx); bboxMinY = Math.min(bboxMinY, vy);
          bboxMaxX = Math.max(bboxMaxX, vx); bboxMaxY = Math.max(bboxMaxY, vy);
        }
      }

      if (shape.strokeLineCap) svgEl.setAttribute('stroke-linecap', shape.strokeLineCap);
      if (shape.strokeLineJoin) svgEl.setAttribute('stroke-linejoin', shape.strokeLineJoin);
    }

    if (!svgEl) return null;

    // Apply fill & stroke
    svgEl.setAttribute('fill', fillColor ? toCSS(fillColor) : 'none');
    if (strokeColor && strokeWidth > 0) {
      svgEl.setAttribute('stroke', toCSS(strokeColor));
      svgEl.setAttribute('stroke-width', strokeWidth);
      // default round caps/joins for cleaner look
      if (!svgEl.getAttribute('stroke-linecap')) svgEl.setAttribute('stroke-linecap', 'round');
      if (!svgEl.getAttribute('stroke-linejoin')) svgEl.setAttribute('stroke-linejoin', 'round');
    }

    return { svgEl, strokeWidth };
  }).filter(Boolean);

  if (shapeData.length === 0) return el;

  // ── Create SVG element ────────────────────────────────────────
  const maxSW = Math.max(...shapeData.map(s => s.strokeWidth), 0);
  const pad = maxSW + 2;
  bboxMinX -= pad; bboxMinY -= pad; bboxMaxX += pad; bboxMaxY += pad;
  const svgW = bboxMaxX - bboxMinX;
  const svgH = bboxMaxY - bboxMinY;

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `${bboxMinX} ${bboxMinY} ${svgW} ${svgH}`);
  svg.setAttribute('width', svgW);
  svg.setAttribute('height', svgH);
  svg.style.overflow = 'visible';
  svg.style.position = 'absolute';
  svg.style.left = '50%';
  svg.style.top = '50%';
  svg.style.transform = `translate(-50%, -50%)`;

  for (const { svgEl } of shapeData) {
    // Trim Paths support via pathLength="1" + stroke-dasharray
    if (hasTrim) {
      if (svgEl.tagName === 'ellipse') {
        applyTrimEllipse(svgEl, trimStart, trimEnd, trimOffset);
      } else {
        applyTrimPaths(svgEl, trimStart, trimEnd, trimOffset);
      }
    }
    svg.appendChild(svgEl);
  }

  el.style.width = svgW + 'px';
  el.style.height = svgH + 'px';
  el.appendChild(svg);

  // ── Effects (Gaussian Blur → glow) ────────────────────────────
  let blurApplied = false;
  for (const fx of effects) {
    if ((fx.matchName || '').includes('Gaussian Blur')) {
      const blur = evaluateProperty(fx.blurriness, compTime) ?? fx.blurriness?.value ?? 0;
      if (blur > 0) {
        el.style.filter = `blur(${blur}px)`;
        blurApplied = true;
      }
    }
  }
  // fallback: properties.blur (effects 배열 없이 blur가 직접 있는 경우)
  if (!blurApplied) {
    const propBlur = layer.properties?.blur;
    const blurVal = propBlur ? (evaluateProperty(propBlur, compTime) ?? propBlur?.value ?? 0) : 0;
    if (blurVal > 0) {
      el.style.filter = `blur(${blurVal}px)`;
    }
  }

  // ── Behaviors (flickering 등) ────────────────────────────────
  if (layer.behaviors) {
    applyBehaviors(el, layer.behaviors, compTime, layer.inPoint ?? 0);
  }

  return el;
}


// ── SVG path builders ────────────────────────────────────────────

function buildPathD(verts, inTangents, outTangents, closed) {
  if (!verts || verts.length === 0) return '';

  const hasBezier = (inTangents.length > 0 || outTangents.length > 0) &&
    [...inTangents, ...outTangents].some(t => t && (t[0] !== 0 || t[1] !== 0));

  if (!hasBezier) {
    // Simple polyline
    let d = verts.map((v, i) => `${i === 0 ? 'M' : 'L'}${v[0]},${v[1]}`).join(' ');
    if (closed) d += ' Z';
    return d;
  }

  // Cubic bezier
  let d = `M${verts[0][0]},${verts[0][1]}`;
  const n = verts.length;
  const count = closed ? n : n - 1;

  for (let i = 0; i < count; i++) {
    const j = (i + 1) % n;
    const p0 = verts[i];
    const p1 = verts[j];
    const ot = outTangents[i] || [0, 0];
    const it = inTangents[j] || [0, 0];

    const cp1x = p0[0] + ot[0];
    const cp1y = p0[1] + ot[1];
    const cp2x = p1[0] + it[0];
    const cp2y = p1[1] + it[1];

    d += ` C${cp1x},${cp1y} ${cp2x},${cp2y} ${p1[0]},${p1[1]}`;
  }

  if (closed) d += ' Z';
  return d;
}

/**
 * Build SVG path for rounded rect — matches SVG spec path equivalent.
 * Starts at top edge after TL arc, goes clockwise.
 */
function buildRoundedRectPath(w, h, r) {
  const hw = w / 2, hh = h / 2;
  // Start: just after TL corner arc, at (-hw+r, -hh)
  return [
    `M${-hw + r},${-hh}`,
    `L${hw - r},${-hh}`,                           // top edge →
    `A${r},${r} 0 0 1 ${hw},${-hh + r}`,           // TR arc
    `L${hw},${hh - r}`,                             // right edge ↓
    `A${r},${r} 0 0 1 ${hw - r},${hh}`,            // BR arc
    `L${-hw + r},${hh}`,                            // bottom edge ←
    `A${r},${r} 0 0 1 ${-hw},${hh - r}`,           // BL arc
    `L${-hw},${-hh + r}`,                           // left edge ↑
    `A${r},${r} 0 0 1 ${-hw + r},${-hh}`,          // TL arc
    'Z',
  ].join(' ');
}

function buildStarPath(points, outerR, innerR, type) {
  const n = Math.max(3, Math.round(points));
  const pts = [];
  const totalPoints = type === 'polygon' ? n : n * 2;
  const angleStep = (Math.PI * 2) / totalPoints;
  const startAngle = -Math.PI / 2; // top

  for (let i = 0; i < totalPoints; i++) {
    const angle = startAngle + i * angleStep;
    const r = (type === 'polygon') ? outerR : (i % 2 === 0 ? outerR : innerR);
    pts.push([r * Math.cos(angle), r * Math.sin(angle)]);
  }

  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(' ') + ' Z';
}


// ── Trim Paths ───────────────────────────────────────────────────

function applyTrimPaths(svgEl, start, end, offset) {
  // pathLength="1" 방식 (auto-lecture-creation 동일)
  const coverage = (end - start) / 100;
  if (coverage <= 0) {
    svgEl.style.display = 'none';
    return;
  }
  if (coverage >= 1 && start <= 0) return; // fully drawn

  svgEl.setAttribute('pathLength', '1');
  // gap을 2로 설정: pathLength=1이므로 gap이 전체 길이보다 커서 패턴 반복 방지
  svgEl.setAttribute('stroke-dasharray', `${coverage} 2`);
  svgEl.setAttribute('stroke-dashoffset', `${-(start + offset) / 100}`);
}

function applyTrimEllipse(svgEl, start, end, offset) {
  // Ellipse → path 변환 후 pathLength="1" 적용
  const cx = parseFloat(svgEl.getAttribute('cx'));
  const cy = parseFloat(svgEl.getAttribute('cy'));
  const rx = parseFloat(svgEl.getAttribute('rx'));
  const ry = parseFloat(svgEl.getAttribute('ry'));

  const k = 0.5522847498;
  const d = [
    `M${cx},${cy - ry}`,
    `C${cx + rx * k},${cy - ry} ${cx + rx},${cy - ry * k} ${cx + rx},${cy}`,
    `C${cx + rx},${cy + ry * k} ${cx + rx * k},${cy + ry} ${cx},${cy + ry}`,
    `C${cx - rx * k},${cy + ry} ${cx - rx},${cy + ry * k} ${cx - rx},${cy}`,
    `C${cx - rx},${cy - ry * k} ${cx - rx * k},${cy - ry} ${cx},${cy - ry}`,
    'Z',
  ].join(' ');

  const pathEl = document.createElementNS(SVG_NS, 'path');
  pathEl.setAttribute('d', d);
  pathEl.setAttribute('fill', svgEl.getAttribute('fill'));
  const stroke = svgEl.getAttribute('stroke');
  if (stroke) {
    pathEl.setAttribute('stroke', stroke);
    pathEl.setAttribute('stroke-width', svgEl.getAttribute('stroke-width'));
    pathEl.setAttribute('stroke-linecap', 'round');
    pathEl.setAttribute('stroke-linejoin', 'round');
  }

  // 마운트 전이면 rAF, 마운트 후면 즉시 교체
  const replace = () => {
    const parent = svgEl.parentNode;
    if (parent) {
      parent.replaceChild(pathEl, svgEl);
      applyTrimPaths(pathEl, start, end, offset);
    }
  };
  if (svgEl.parentNode) replace();
  else requestAnimationFrame(replace);
}


// ── Transform ────────────────────────────────────────────────────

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
  el.style.transform = `translate(-50%, -50%) scale(${sx}, ${sy}) rotate(${t.rotation}deg)`;
  el.style.opacity = opacity;
  el.style.willChange = 'transform, opacity';
}
