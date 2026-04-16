/**
 * Color utility — hex와 [r,g,b,a] 배열 모두 CSS 색상으로 변환.
 */

export function toCSS(color) {
  if (!color) return 'transparent';

  // hex 문자열 (#RGB, #RRGGBB, #RRGGBBAA)
  if (typeof color === 'string') {
    return color;
  }

  // [r, g, b] 또는 [r, g, b, a] 배열 (0.0~1.0 범위)
  if (Array.isArray(color)) {
    const r = Math.round((color[0] ?? 0) * 255);
    const g = Math.round((color[1] ?? 0) * 255);
    const b = Math.round((color[2] ?? 0) * 255);
    const a = color[3] ?? 1;
    return a < 1
      ? `rgba(${r}, ${g}, ${b}, ${a})`
      : `rgb(${r}, ${g}, ${b})`;
  }

  return 'transparent';
}
