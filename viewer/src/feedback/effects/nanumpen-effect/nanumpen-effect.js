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
  text = text.replace(/\\sqrt\s*\{([^}]*)\}/g, '\u221A$1');
  // 함수명은 텍스트로 변환
  text = text.replace(/\\(cos|sin|tan|cot|sec|csc|log|ln|exp|lim|max|min)\b/g, '$1');
  // 패스스루 명령은 인자 내용만 유지
  text = text.replace(/\\(?:overline|underline|bar|hat|vec|tilde|text|textrm|textit|textbf|mathrm|mathbf|mathit)\s*\{([^}]*)\}/g, '$1');
  // 단일 기호 변환 (nanumpen_test 전체 매핑)
  const symbolMap = {
    '\\pi': '\u03C0', '\\alpha': '\u03B1', '\\beta': '\u03B2', '\\gamma': '\u03B3',
    '\\theta': '\u03B8', '\\sigma': '\u03C3', '\\delta': '\u03B4', '\\lambda': '\u03BB',
    '\\times': '\u00D7', '\\div': '\u00F7', '\\pm': '\u00B1', '\\mp': '\u2213',
    '\\cdot': '\u00B7', '\\ast': '*',
    '\\leq': '\u2264', '\\le': '\u2264', '\\geq': '\u2265', '\\ge': '\u2265',
    '\\neq': '\u2260', '\\ne': '\u2260', '\\approx': '\u2248', '\\equiv': '\u2261',
    '\\sim': '\u223C', '\\simeq': '\u2243', '\\cong': '\u2245',
    '\\infty': '\u221E', '\\therefore': '\u2234', '\\because': '\u2235',
    '\\propto': '\u221D', '\\parallel': '\u2225', '\\perp': '\u22A5', '\\angle': '\u2220',
    '\\triangle': '\u25B3', '\\square': '\u25A1',
    '\\circ': '\u00B0', '\\deg': '\u00B0',
    '\\int': '\u222B', '\\iint': '\u222C', '\\oint': '\u222E',
    '\\rightarrow': '\u2192', '\\leftarrow': '\u2190', '\\uparrow': '\u2191', '\\downarrow': '\u2193',
    '\\to': '\u2192',
  };
  for (const [cmd, sym] of Object.entries(symbolMap)) {
    text = text.split(cmd).join(sym);
  }
  // 나머지 미지원 명령 제거
  text = text.replace(/\\[a-zA-Z]+/g, '');
  text = text.replace(/[{}]/g, '');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

// ── LaTeX 파싱 + SVG 생성 ────────────────────────────────────────

const LATEX_CMD_SYMBOL = {
  // 그리스 문자
  pi: '\u03C0', alpha: '\u03B1', beta: '\u03B2', gamma: '\u03B3',
  theta: '\u03B8', sigma: '\u03C3', delta: '\u03B4', lambda: '\u03BB',
  // 연산자
  times: '\u00D7', div: '\u00F7', pm: '\u00B1', mp: '\u2213',
  cdot: '\u00B7', ast: '*',
  // 관계 기호
  leq: '\u2264', le: '\u2264', geq: '\u2265', ge: '\u2265',
  neq: '\u2260', ne: '\u2260', approx: '\u2248', equiv: '\u2261',
  sim: '\u223C', simeq: '\u2243', cong: '\u2245',
  // 기타 기호
  infty: '\u221E', therefore: '\u2234', because: '\u2235',
  propto: '\u221D', parallel: '\u2225', perp: '\u22A5', angle: '\u2220',
  triangle: '\u25B3', square: '\u25A1',
  circ: '\u00B0', deg: '\u00B0',
  // 적분/미분
  int: '\u222B', iint: '\u222C', oint: '\u222E',
  // 화살표
  rightarrow: '\u2192', leftarrow: '\u2190', uparrow: '\u2191', downarrow: '\u2193',
  to: '\u2192',
};

// 여러 글자로 렌더링되는 LaTeX 함수명 (\cos -> "cos")
const LATEX_CMD_TEXT = {
  cos: 'cos', sin: 'sin', tan: 'tan',
  cot: 'cot', sec: 'sec', csc: 'csc',
  log: 'log', ln: 'ln', exp: 'exp',
  lim: 'lim', max: 'max', min: 'min',
  sup: 'sup', inf: 'inf',
};

// 중괄호 인자를 받아 내용만 출력하는 LaTeX 명령 (\overline{BH} -> "BH")
const LATEX_CMD_PASSTHROUGH = new Set([
  'overline', 'underline', 'bar', 'hat', 'vec', 'tilde',
  'text', 'textrm', 'textit', 'textbf', 'mathrm', 'mathbf', 'mathit',
]);

// 특히 굵게 표시해야 하는 기호 (3x 볼드)
const HEAVY_SYMBOLS = new Set([
  '\u00B0',  // ° (도)
  '\u221A',  // √ (루트)
]);

// 시스템 폰트 유니코드 기호 -- NanumPen 대비 가늘어 보이므로 stroke로 볼드 보정
const BOLD_SYMBOLS = new Set([
  '\u03C0',  // π (파이)
  '\u03B1', '\u03B2', '\u03B3', '\u03B4', '\u03B8', '\u03C3', '\u03BB',  // 그리스 문자
  '\u00D7',  // x (곱셈)
  '\u00F7',  // / (나눗셈)
  '\u00B1',  // +- (플러스마이너스)
  '\u2213',  // -+ (마이너스플러스)
  '\u221E',  // 무한대
  '\u2264', '\u2265', '\u2260',  // <=, >=, !=
  '\u2248', '\u2261', '\u223C', '\u2243', '\u2245',  // 근사, 합동, 유사
  '\u2234', '\u2235',  // therefore, because
  '\u221D',  // 비례
  '\u2192', '\u2190', '\u2191', '\u2193',  // 화살표 4방향
  '\u25B3', '\u25A1', '\u2220', '\u22A5', '\u2225',  // 삼각형, 사각형, 각도, 수직, 평행
  '\u222B', '\u222C', '\u222E',  // 적분
]);

function containsLatex(text) {
  return /[\^_]/.test(text) || /\\[a-zA-Z]+/.test(text);
}

function getRawLatexText(layer, el) {
  const tc = layer?.textContent || {};
  let text = String(tc.sourceText ?? tc.plainText ?? el?.textContent ?? '');
  text = text.replace(/<[^>]*>/g, '');
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, '$1');
  text = text.replace(/\$([\s\S]*?)\$/g, '$1');
  return text.trim();
}

function extractBrace(text, pos) {
  if (text[pos] !== '{') return null;
  let depth = 0;
  for (let i = pos; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return { content: text.slice(pos + 1, i), length: i - pos + 1 };
    }
  }
  return null;
}

function parseLatexTokens(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      const cmd = text.slice(i);
      // \sqrt{...} -> 루트 기호 + 내용
      const sqrtMatch = cmd.match(/^\\sqrt/);
      if (sqrtMatch) {
        i += sqrtMatch[0].length;
        const b = extractBrace(text, i);
        if (b) {
          tokens.push({ type: 'char', char: '\u221A' });
          for (const ch of b.content) tokens.push({ type: 'char', char: ch });
          i += b.length;
        } else {
          tokens.push({ type: 'char', char: '\u221A' });
        }
        continue;
      }
      // \frac, \dfrac, \tfrac
      const fracMatch = cmd.match(/^\\(d|t)?frac/);
      if (fracMatch) {
        const cmdLen = fracMatch[0].length;
        const num = extractBrace(text, i + cmdLen);
        if (num) {
          const den = extractBrace(text, i + cmdLen + num.length);
          if (den) {
            tokens.push({ type: 'frac', style: fracMatch[1] || '', num: num.content, den: den.content });
            i += cmdLen + num.length + den.length;
            continue;
          }
        }
      }
      const symMatch = cmd.match(/^\\([a-zA-Z]+)/);
      if (symMatch) {
        const name = symMatch[1];
        // 단일 기호 (\pi, \circ 등)
        const symbol = LATEX_CMD_SYMBOL[name];
        if (symbol) {
          tokens.push({ type: 'char', char: symbol });
          i += symMatch[0].length;
          continue;
        }
        // 함수명 (\cos, \sin 등) -> 여러 글자 토큰
        const textVal = LATEX_CMD_TEXT[name];
        if (textVal) {
          for (const ch of textVal) tokens.push({ type: 'char', char: ch });
          i += symMatch[0].length;
          continue;
        }
        // 패스스루 (\overline{...}, \text{...} 등) -> 중괄호 내용만 출력
        if (LATEX_CMD_PASSTHROUGH.has(name)) {
          i += symMatch[0].length;
          const b = extractBrace(text, i);
          if (b) {
            for (const ch of b.content) tokens.push({ type: 'char', char: ch });
            i += b.length;
          }
          continue;
        }
        // 알 수 없는 명령 -> 스킵
        i += symMatch[0].length;
        continue;
      }
    }
    if (text[i] === '^') {
      if (text[i + 1] === '{') {
        const b = extractBrace(text, i + 1);
        if (b) { tokens.push({ type: 'sup', content: b.content, subTokens: parseLatexTokens(b.content) }); i += 1 + b.length; continue; }
      } else if (i + 1 < text.length && text[i + 1] !== ' ') {
        tokens.push({ type: 'sup', content: text[i + 1] }); i += 2; continue;
      }
    }
    if (text[i] === '_') {
      if (text[i + 1] === '{') {
        const b = extractBrace(text, i + 1);
        if (b) { tokens.push({ type: 'sub', content: b.content, subTokens: parseLatexTokens(b.content) }); i += 1 + b.length; continue; }
      } else if (i + 1 < text.length && text[i + 1] !== ' ') {
        tokens.push({ type: 'sub', content: text[i + 1] }); i += 2; continue;
      }
    }
    tokens.push({ type: 'char', char: text[i] });
    i++;
  }
  return tokens;
}

function layoutLatexTokens(tokens, fontSize, charWidthFn) {
  const items = [];
  let x = 0;
  for (const token of tokens) {
    switch (token.type) {
      case 'char': {
        const w = charWidthFn(token.char, fontSize);
        items.push({ kind: 'char', char: token.char, x, y: 0, size: fontSize, group: 'main' });
        x += w;
        break;
      }
      case 'sup': {
        const supSize = fontSize * 0.62;
        // subTokens가 있으면 파싱된 토큰 사용 (LaTeX 명령어 처리됨)
        const supChars = token.subTokens
          ? token.subTokens.filter(t => t.type === 'char').map(t => t.char)
          : [...token.content];
        for (const ch of supChars) {
          const w = charWidthFn(ch, supSize);
          items.push({ kind: 'char', char: ch, x, y: -fontSize * 0.38, size: supSize, group: 'sup' });
          x += w;
        }
        break;
      }
      case 'sub': {
        const subSize = fontSize * 0.62;
        const subChars = token.subTokens
          ? token.subTokens.filter(t => t.type === 'char').map(t => t.char)
          : [...token.content];
        for (const ch of subChars) {
          const w = charWidthFn(ch, subSize);
          items.push({ kind: 'char', char: ch, x, y: fontSize * 0.2, size: subSize, group: 'sub' });
          x += w;
        }
        break;
      }
      case 'frac': {
        const fracSize = token.style === 'd' ? fontSize * 0.78 : fontSize * 0.62;
        let numW = 0, denW = 0;
        for (const ch of token.num) numW += charWidthFn(ch, fracSize);
        for (const ch of token.den) denW += charWidthFn(ch, fracSize);
        const fracW = Math.max(numW, denW) + 10;
        const lineY = -fontSize * 0.08;
        const gap = fontSize * 0.08;

        // 분모 (아래) -- 애니메이션 순서 1
        const denX0 = x + (fracW - denW) / 2;
        let dx = denX0;
        for (const ch of token.den) {
          const w = charWidthFn(ch, fracSize);
          items.push({ kind: 'char', char: ch, x: dx, y: lineY + gap + fracSize * 0.85, size: fracSize, group: 'frac_den' });
          dx += w;
        }
        // 가로선 -- 애니메이션 순서 2
        items.push({ kind: 'line', x1: x + 1, x2: x + fracW - 1, y: lineY, group: 'frac_line' });
        // 분자 (위) -- 애니메이션 순서 3
        const numX0 = x + (fracW - numW) / 2;
        let nx = numX0;
        for (const ch of token.num) {
          const w = charWidthFn(ch, fracSize);
          items.push({ kind: 'char', char: ch, x: nx, y: lineY - gap - fracSize * 0.15, size: fracSize, group: 'frac_num' });
          nx += w;
        }
        x += fracW;
        break;
      }
    }
  }
  return { items, totalWidth: x };
}

function createLatexMaskedSvg(rawText, options) {
  const fontSize = Math.max(16, toFiniteNumber(options.fontSize, 84));
  const color = String(options.color ?? '#ffffff');
  const fontFamily = String(options.fontFamily ?? "'NanumPen', cursive");
  const fontWeight = String(options.fontWeight ?? '500');
  const strokeWidth = clamp(toFiniteNumber(options.strokeWidth, fontSize * 0.2), 1.6, 42);
  const paddingX = Math.max(8, Math.round(fontSize * 0.15));
  const paddingY = Math.max(12, Math.round(fontSize * 0.3));

  const tokens = parseLatexTokens(rawText);

  // 문자 너비 측정
  const widthCache = new Map();
  function charWidthFn(ch, size) {
    const key = `${ch}_${size}`;
    if (widthCache.has(key)) return widthCache.get(key);
    const host = document.createElement('span');
    host.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-family:${fontFamily};font-size:${size}px;font-weight:${fontWeight};display:inline-block;`;
    host.textContent = ch === ' ' ? '\u00A0' : ch;
    document.body.appendChild(host);
    const w = Math.max(2, host.getBoundingClientRect().width);
    host.remove();
    widthCache.set(key, w);
    return w;
  }

  const { items, totalWidth } = layoutLatexTokens(tokens, fontSize, charWidthFn);
  if (!items.length) return { svg: null, strokes: [], charMaskFills: [] };

  // baseline 계산
  const { ascent, descent } = measureTextMetrics(fontSize, fontFamily, fontWeight);
  const baseline = paddingY + ascent;
  const svgW = Math.max(1, totalWidth + paddingX * 2);
  const svgH = Math.max(1, ascent + descent + paddingY * 2 + fontSize * 0.5);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('nanumpen-handwriting-svg');
  svg.setAttribute('width', `${svgW}`);
  svg.setAttribute('height', `${svgH}`);
  svg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
  svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');

  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  svg.appendChild(defs);

  const maskId = `nanumpen-latex-mask-${Date.now()}-${maskSeq++}`;
  const mask = document.createElementNS('http://www.w3.org/2000/svg', 'mask');
  mask.setAttribute('id', maskId);
  mask.setAttribute('maskUnits', 'userSpaceOnUse');
  mask.setAttribute('x', '0'); mask.setAttribute('y', '0');
  mask.setAttribute('width', `${svgW}`); mask.setAttribute('height', `${svgH}`);

  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('x', '0'); bg.setAttribute('y', '0');
  bg.setAttribute('width', `${svgW}`); bg.setAttribute('height', `${svgH}`);
  bg.setAttribute('fill', 'black');
  mask.appendChild(bg);

  const revealGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  revealGroup.setAttribute('fill', 'none');
  revealGroup.setAttribute('stroke', 'white');
  revealGroup.setAttribute('stroke-linecap', 'round');
  revealGroup.setAttribute('stroke-linejoin', 'round');
  mask.appendChild(revealGroup);
  defs.appendChild(mask);

  const maskedGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  maskedGroup.setAttribute('mask', `url(#${maskId})`);
  svg.appendChild(maskedGroup);

  const strokes = [];
  const charMaskFills = [];
  let charIdx = 0;

  for (const item of items) {
    if (item.kind === 'char') {
      const cx = paddingX + item.x;
      const cy = baseline + item.y;
      const scale = item.size / 55;

      // 보이는 텍스트
      const isSmall = item.group !== 'main';
      const fillText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      fillText.setAttribute('x', `${cx}`);
      fillText.setAttribute('y', `${cy}`);
      fillText.setAttribute('fill', color);
      fillText.setAttribute('font-family', fontFamily);
      fillText.setAttribute('font-size', `${item.size}`);
      fillText.setAttribute('font-weight', fontWeight);
      // 작은 글자(위첨자/분수), 유니코드 기호는 stroke로 두께 보정
      const isHeavySymbol = HEAVY_SYMBOLS.has(item.char);
      const isSymbol = !isHeavySymbol && BOLD_SYMBOLS.has(item.char);
      if (isSmall || isSymbol || isHeavySymbol) {
        const sw = isHeavySymbol
          ? Math.max(3.6, fontSize * 0.135)
          : isSymbol && !isSmall
            ? Math.max(1.2, fontSize * 0.045)
            : Math.max(0.8, fontSize * 0.03);
        fillText.setAttribute('stroke', color);
        fillText.setAttribute('stroke-width', `${sw}`);
        fillText.setAttribute('stroke-linejoin', 'round');
        fillText.setAttribute('paint-order', 'stroke');
      }
      fillText.textContent = item.char;
      maskedGroup.appendChild(fillText);

      // 마스크 내 문자 채우기
      const charFill = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      charFill.setAttribute('x', `${cx}`);
      charFill.setAttribute('y', `${cy}`);
      charFill.setAttribute('fill', 'white');
      charFill.setAttribute('font-family', fontFamily);
      charFill.setAttribute('font-size', `${item.size}`);
      charFill.setAttribute('font-weight', fontWeight);
      charFill.setAttribute('style', 'opacity: 0;');
      charFill.textContent = item.char;
      mask.appendChild(charFill);
      charMaskFills.push({ charIndex: charIdx, node: charFill });

      // 스트로크 데이터
      const localStrokeWidth = clamp(item.size * 0.2, 1.6, 42);
      if (item.char !== ' ' && MERGED_STROKE_DATA[item.char]?.strokes?.length) {
        const sd = MERGED_STROKE_DATA[item.char];
        const skeletonW = sd.width * scale;
        const xCorr = (charWidthFn(item.char, item.size) - skeletonW) * 0.5;
        const yCorr = cy - 50 * scale;

        for (const s of sd.strokes) {
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', String(s.path ?? ''));
          path.setAttribute('transform', `translate(${cx + xCorr}, ${yCorr}) scale(${scale})`);
          path.setAttribute('fill', 'none');
          path.setAttribute('stroke', 'white');
          path.setAttribute('stroke-width', String(localStrokeWidth / scale));
          path.setAttribute('stroke-linecap', 'round');
          path.setAttribute('stroke-linejoin', 'round');
          path.style.opacity = '0';
          path.style.visibility = 'hidden';
          revealGroup.appendChild(path);
          strokes.push({ path, duration: Math.max(0.06, toFiniteNumber(s.duration, 0.2)), charIndex: charIdx });
        }
      } else if (item.char !== ' ') {
        strokes.push({ path: null, duration: 0.14, charIndex: charIdx, isFallback: true });
      }
      charIdx++;

    } else if (item.kind === 'line') {
      // 분수 가로선
      const lx1 = paddingX + item.x1;
      const lx2 = paddingX + item.x2;
      const ly = baseline + item.y;

      // 보이는 선 (NanumPen 필기 두께에 맞춤)
      const visLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      visLine.setAttribute('x1', `${lx1}`); visLine.setAttribute('y1', `${ly}`);
      visLine.setAttribute('x2', `${lx2}`); visLine.setAttribute('y2', `${ly}`);
      visLine.setAttribute('stroke', color);
      visLine.setAttribute('stroke-width', `${Math.max(2.5, fontSize * 0.065)}`);
      visLine.setAttribute('stroke-linecap', 'round');
      maskedGroup.appendChild(visLine);

      // 마스크 내 선
      const maskLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      maskLine.setAttribute('x1', `${lx1}`); maskLine.setAttribute('y1', `${ly}`);
      maskLine.setAttribute('x2', `${lx2}`); maskLine.setAttribute('y2', `${ly}`);
      maskLine.setAttribute('stroke', 'white');
      maskLine.setAttribute('stroke-width', `${Math.max(4, fontSize * 0.1)}`);
      maskLine.setAttribute('stroke-linecap', 'round');
      maskLine.style.opacity = '0';
      maskLine.style.visibility = 'hidden';
      revealGroup.appendChild(maskLine);

      const lineLen = lx2 - lx1;
      strokes.push({ path: maskLine, duration: 0.15, charIndex: charIdx, isLine: true });
      charMaskFills.push({ charIndex: charIdx, node: maskLine });
      charIdx++;
    }
  }

  return { svg, strokes, charMaskFills };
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
  const tc = layer?.textContent || {};
  const isLatex = (tc.kind === 'math' || tc.kind === 'mixed') && containsLatex(tc.sourceText ?? '');
  const sourceText = isLatex ? getRawLatexText(layer, el) : getLayerSourceText(layer, el);
  if (!sourceText) return null;
  if (!isLatex && !hasStrokeDataForText(sourceText)) return null;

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
    isLatex,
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

  const svgOpts = { fontSize, color, fontFamily, fontWeight, strokeWidth, letterSpacing: letterSpacingPx };
  const { svg, strokes, charMaskFills } = isLatex
    ? createLatexMaskedSvg(sourceText, svgOpts)
    : createMaskedSvg(sourceText, svgOpts);
  if (!svg || !strokes.length) return null;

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
