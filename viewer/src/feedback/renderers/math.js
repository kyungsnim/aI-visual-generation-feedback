/**
 * Math renderer utility — wraps KaTeX rendering with fallback.
 */

export function renderMath(latex, options = {}) {
  const { displayMode = false } = options;

  if (!window.katex) {
    const span = document.createElement('span');
    span.className = 'math-fallback';
    span.textContent = latex;
    return span;
  }

  const span = document.createElement('span');
  span.className = 'math-rendered';
  try {
    span.innerHTML = window.katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      output: 'html',
    });
  } catch (e) {
    span.textContent = latex;
    span.className = 'math-fallback';
  }
  return span;
}

export function renderMathInline(text) {
  // replace $...$ patterns with rendered math
  const container = document.createElement('span');
  const parts = text.split(/(\$[^$]+\$)/g);

  for (const part of parts) {
    if (part.startsWith('$') && part.endsWith('$')) {
      const latex = part.slice(1, -1);
      container.appendChild(renderMath(latex));
    } else {
      const span = document.createElement('span');
      span.textContent = part;
      container.appendChild(span);
    }
  }

  return container;
}
