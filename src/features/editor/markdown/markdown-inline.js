// src/features/editor/markdown/markdown-inline.js — Phân tích cú pháp nội dòng Markdown & LaTeX thành nút inline TipTap.
import { sanitizeLatex, isSafeHttpUrl } from '../doc/doc-sanitize.js';

function sameMarks(a, b) {
  if (!a?.length && !b?.length) return true;
  if ((a?.length || 0) !== (b?.length || 0)) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function pushText(out, text, marks) {
  if (!text) return;
  const cleanMarks = marks && marks.length ? [...marks] : undefined;
  const prev = out[out.length - 1];
  if (prev && prev.type === 'text' && sameMarks(prev.marks, cleanMarks)) {
    prev.text += text;
    return;
  }
  out.push(cleanMarks ? { type: 'text', text, marks: cleanMarks } : { type: 'text', text });
}

function findClosingParen(str, openIdx) {
  let depth = 0;
  for (let idx = openIdx; idx < str.length; idx += 1) {
    if (str[idx] === '(') depth += 1;
    else if (str[idx] === ')') {
      depth -= 1;
      if (depth === 0) return idx;
    }
  }
  return -1;
}

function findClosingSingleDelim(str, startIdx, delimChar) {
  for (let idx = startIdx; idx < str.length; idx += 1) {
    const ch = str[idx];
    if (ch === '\n' || ch === '$') return -1;
    if (ch === '\\' && idx + 1 < str.length) {
      idx += 1;
      continue;
    }
    if (ch === delimChar) {
      if (delimChar === '~' && str[idx + 1] === '~') {
        idx += 1;
        continue;
      }
      return idx;
    }
  }
  return -1;
}

function canAcceptScriptSpan(str, startIdx, endIdx, inner) {
  if (!inner || inner.length > 40) return false;
  if (/^\s|\s$/.test(inner)) return false;
  if (!/\s/.test(inner)) return true;
  // Nếu chứa khoảng trắng: chặn các biểu thức toán không bọc $ như "x^2 + y^2" hoặc "khoảng ~5 đến ~10"
  if (inner.length > 32 || /[=;\n$]/.test(inner)) return false;
  const nextChar = str[endIdx + 1] || '';
  if (/[A-Za-z0-9]/.test(nextChar)) return false;
  return true;
}

function tryMatchDelimitedMath(str, i, openDelim, closeDelim) {
  if (!str.startsWith(openDelim, i)) return null;
  if (openDelim === '$' && str[i + 1] === '$') return null;
  const end = str.indexOf(closeDelim, i + openDelim.length);
  if (end <= i + openDelim.length) return null;
  const raw = str.slice(i + openDelim.length, end);
  if (raw.includes('\n')) return null;
  const latex = sanitizeLatex(raw.trim());
  if (!latex) return null;
  return { node: { type: 'mathInline', attrs: { latex } }, nextIdx: end + closeDelim.length };
}

function tryMatchInlineCode(str, i) {
  if (str[i] !== '`') return null;
  const delim = str[i + 1] === '`' ? '``' : '`';
  const end = str.indexOf(delim, i + delim.length);
  if (end <= i + delim.length) return null;
  return { text: str.slice(i + delim.length, end), nextIdx: end + delim.length };
}

function tryMatchInlineLink(str, i, activeMarks, depth) {
  if (str[i] !== '[') return null;
  const closeBracket = str.indexOf(']', i + 1);
  if (closeBracket <= i + 1 || str[closeBracket + 1] !== '(') return null;
  const closeParen = findClosingParen(str, closeBracket + 1);
  if (closeParen <= closeBracket + 2) return null;
  const label = str.slice(i + 1, closeBracket);
  const rawUrl = str.slice(closeBracket + 2, closeParen).trim();
  const href = isSafeHttpUrl(rawUrl);
  const nextMarks = href ? [...activeMarks, { type: 'link', attrs: { href } }] : activeMarks;
  return {
    children: parseInlineMarkdown(label, nextMarks, depth + 1),
    nextIdx: closeParen + 1,
  };
}

function tryMatchWrappedMarks(str, i, activeMarks, depth) {
  const multiRules = [
    { delim: '***', marks: [{ type: 'bold' }, { type: 'italic' }] },
    { delim: '**', marks: [{ type: 'bold' }] },
    { delim: '++', marks: [{ type: 'underline' }] },
  ];
  for (const rule of multiRules) {
    if (!str.startsWith(rule.delim, i)) continue;
    const end = str.indexOf(rule.delim, i + rule.delim.length);
    if (end > i + rule.delim.length) {
      const inner = str.slice(i + rule.delim.length, end);
      return {
        nodes: parseInlineMarkdown(inner, [...activeMarks, ...rule.marks], depth + 1),
        nextIdx: end + rule.delim.length,
      };
    }
  }

  // Underline tag: <u>...</u>
  if (str.slice(i, i + 3).toLowerCase() === '<u>') {
    const end = str.toLowerCase().indexOf('</u>', i + 3);
    if (end > i + 3) {
      const inner = str.slice(i + 3, end);
      return {
        nodes: parseInlineMarkdown(inner, [...activeMarks, { type: 'underline' }], depth + 1),
        nextIdx: end + 4,
      };
    }
  }

  return null;
}

function tryMatchScriptOrItalic(str, i, activeMarks, depth) {
  const ch = str[i];
  if ((ch === '~' || ch === '^') && str[i + 1] !== ch && str[i + 1] !== ' ' && str[i + 1] !== '\n') {
    const end = findClosingSingleDelim(str, i + 1, ch);
    if (end > i + 1 && str[end + 1] !== ch) {
      const inner = str.slice(i + 1, end);
      if (canAcceptScriptSpan(str, i + 1, end, inner)) {
        const markType = ch === '~' ? 'subscript' : 'superscript';
        return {
          nodes: parseInlineMarkdown(inner, [...activeMarks, { type: markType }], depth + 1),
          nextIdx: end + 1,
        };
      }
    }
  }

  // Italic: *...*
  if (ch === '*' && str[i + 1] !== '*' && str[i + 1] !== ' ') {
    const end = str.indexOf('*', i + 1);
    if (end > i + 1 && str[end - 1] !== ' ') {
      const inner = str.slice(i + 1, end);
      return {
        nodes: parseInlineMarkdown(inner, [...activeMarks, { type: 'italic' }], depth + 1),
        nextIdx: end + 1,
      };
    }
  }

  return null;
}

export function parseInlineMarkdown(src, activeMarks = [], depth = 0) {
  const str = String(src || '');
  if (!str) return [];
  if (depth > 6) {
    return [{ type: 'text', text: str, ...(activeMarks.length ? { marks: [...activeMarks] } : {}) }];
  }

  const out = [];
  let i = 0;
  let buf = '';

  const flush = () => {
    if (buf) {
      pushText(out, buf, activeMarks);
      buf = '';
    }
  };

  while (i < str.length) {
    // Inline math: \(...\), \[...\] ưu tiên trước escape ký tự để không bị cắt mất cặp ngoặc LaTeX
    const bracketMath =
      tryMatchDelimitedMath(str, i, '\\(', '\\)') || tryMatchDelimitedMath(str, i, '\\[', '\\]');
    if (bracketMath) {
      flush();
      out.push(bracketMath.node);
      i = bracketMath.nextIdx;
      continue;
    }

    // Escaped character
    if (str[i] === '\\' && i + 1 < str.length && /[*_`\[\]()$\\+~^]/.test(str[i + 1])) {
      buf += str[i + 1];
      i += 2;
      continue;
    }

    // Inline math: $$...$$ (inline) & $...$
    const dollarMath =
      tryMatchDelimitedMath(str, i, '$$', '$$') || tryMatchDelimitedMath(str, i, '$', '$');
    if (dollarMath) {
      flush();
      out.push(dollarMath.node);
      i = dollarMath.nextIdx;
      continue;
    }

    // Inline code: ``...`` or `...`
    const codeHit = tryMatchInlineCode(str, i);
    if (codeHit) {
      flush();
      pushText(out, codeHit.text, [...activeMarks, { type: 'code' }]);
      i = codeHit.nextIdx;
      continue;
    }

    // Link: [label](https://...) — bỏ URL không an toàn (javascript:, data:, ...) chỉ giữ chữ hiển thị
    const linkHit = tryMatchInlineLink(str, i, activeMarks, depth);
    if (linkHit) {
      flush();
      for (const ch of linkHit.children) {
        if (ch.type === 'text') pushText(out, ch.text, ch.marks);
        else out.push(ch);
      }
      i = linkHit.nextIdx;
      continue;
    }

    // Bold+Italic, Bold, Underline (++, <u>)
    const wrappedHit = tryMatchWrappedMarks(str, i, activeMarks, depth);
    if (wrappedHit) {
      flush();
      out.push(...wrappedHit.nodes);
      i = wrappedHit.nextIdx;
      continue;
    }

    // Giữ nguyên ~~strikethrough~~ không để ký tự ~ thứ 2 kích hoạt subscript
    if (str.startsWith('~~', i)) {
      buf += '~~';
      i += 2;
      continue;
    }

    // Subscript (~sub~), Superscript (^sup^), Italic (*...*)
    const singleDelimHit = tryMatchScriptOrItalic(str, i, activeMarks, depth);
    if (singleDelimHit) {
      flush();
      out.push(...singleDelimHit.nodes);
      i = singleDelimHit.nextIdx;
      continue;
    }

    buf += str[i];
    i += 1;
  }

  flush();
  return out;
}
