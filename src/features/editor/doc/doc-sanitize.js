// src/features/editor/doc/doc-sanitize.js — Hàm thuần làm sạch, kiểm tra an toàn URL/Storage/LaTeX/TipTap Doc và trích văn bản thuần.
// 0 import từ markdown-bridge.js để cắt hoàn toàn vòng phụ thuộc.

export const MAX_DEPTH = 12;
export const MAX_NODES = 5000;
export const MAX_LATEX_LEN = 2000;
export const MAX_TEXT_LEN = 20000;
export const MAX_ALT_LEN = 300;
export const MAX_ARTIFACT_LEN = 200000;
export const MAX_TABLE_ROWS = 80;
export const MAX_TABLE_COLS = 20;
export const MAX_COLSPAN = 20;
export const MAX_ROWSPAN = 50;

const ALLOWED_BLOCKS = new Set([
  'doc',
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'codeBlock',
  'horizontalRule',
  'mathBlock',
  'image',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
]);

const ALLOWED_INLINES = new Set(['text', 'hardBreak', 'mathInline']);
const ALLOWED_MARKS = new Set(['bold', 'italic', 'underline', 'subscript', 'superscript', 'code', 'link']);

// Đường dẫn ảnh trong bucket content-images: <uid>/<tên-file>, cấm .., cấm scheme URL
const SAFE_STORAGE_PATH_RE = /^[a-zA-Z0-9_-]{8,64}\/[a-zA-Z0-9._-]{1,140}$/;

export function isSafeHttpUrl(rawHref) {
  if (typeof rawHref !== 'string') return null;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function isSafeStoragePath(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const clean = rawPath.trim();
  if (!clean || clean.includes('..') || clean.includes('//') || clean.includes(':')) return null;
  if (!SAFE_STORAGE_PATH_RE.test(clean)) return null;
  return clean;
}

export function sanitizeMarks(rawMarks) {
  if (!Array.isArray(rawMarks)) return undefined;
  const out = [];
  for (const m of rawMarks) {
    if (!m || typeof m !== 'object') continue;
    const type = String(m.type || '');
    if (!ALLOWED_MARKS.has(type)) continue;
    if (type === 'link') {
      const safeHref = isSafeHttpUrl(m.attrs?.href);
      if (!safeHref) continue;
      out.push({ type: 'link', attrs: { href: safeHref } });
    } else {
      out.push({ type });
    }
  }
  return out.length ? out : undefined;
}

export function sanitizeLatex(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .slice(0, MAX_LATEX_LEN)
    .replace(/\\(?:href|url|htmlClass|htmlId|htmlStyle|htmlData)\s*\{[^}]*\}/gi, '')
    .replace(/javascript\s*:/gi, '');
}

export function sanitizeDoc(rawDoc) {
  if (!rawDoc || typeof rawDoc !== 'object' || rawDoc.type !== 'doc') {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }

  let count = 0;

  function clampSpan(raw, max) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 1;
    return Math.max(1, Math.min(max, Math.trunc(n)));
  }

  function walk(node, depth, inTableCell = false, parentType = null) {
    if (!node || typeof node !== 'object') return null;
    if (depth > MAX_DEPTH || count >= MAX_NODES) return null;

    const type = String(node.type || '');
    count += 1;

    if (type === 'text') {
      const text = typeof node.text === 'string' ? node.text.slice(0, MAX_TEXT_LEN) : '';
      if (!text) return null;
      const marks = sanitizeMarks(node.marks);
      return marks ? { type: 'text', text, marks } : { type: 'text', text };
    }

    if (type === 'hardBreak' || type === 'horizontalRule') {
      return { type };
    }

    if (type === 'mathInline' || type === 'mathBlock') {
      const latex = sanitizeLatex(node.attrs?.latex);
      return { type, attrs: { latex } };
    }

    if (type === 'image') {
      // Cấm tuyệt đối attrs.src URL ngoài; chỉ nhận attrs.path trong bucket content-images
      const safePath = isSafeStoragePath(node.attrs?.path);
      if (!safePath) return null;
      const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt.slice(0, MAX_ALT_LEN) : '';
      return { type: 'image', attrs: { path: safePath, alt } };
    }

    if (!ALLOWED_BLOCKS.has(type) && !ALLOWED_INLINES.has(type)) {
      // Node lạ (vd { type: 'script' }): nếu có text con hợp lệ thì hạ về văn bản thuần hoặc bỏ hẳn
      return null;
    }

    if (type === 'table') {
      if (inTableCell) return null;
      const cleanRows = [];
      if (Array.isArray(node.content) && depth < MAX_DEPTH) {
        for (const child of node.content) {
          if (cleanRows.length >= MAX_TABLE_ROWS || count >= MAX_NODES) break;
          if (!child || child.type !== 'tableRow') continue;
          const cleanRow = walk(child, depth + 1, false, 'table');
          if (cleanRow) cleanRows.push(cleanRow);
        }
      }
      if (!cleanRows.length) return null;
      return { type: 'table', content: cleanRows };
    }

    if (type === 'tableRow') {
      if (parentType !== 'table') return null;
      const cleanCells = [];
      if (Array.isArray(node.content) && depth < MAX_DEPTH) {
        for (const child of node.content) {
          if (cleanCells.length >= MAX_TABLE_COLS || count >= MAX_NODES) break;
          if (!child || (child.type !== 'tableHeader' && child.type !== 'tableCell')) continue;
          const cleanCell = walk(child, depth + 1, false, 'tableRow');
          if (cleanCell) cleanCells.push(cleanCell);
        }
      }
      if (!cleanCells.length) return null;
      return { type: 'tableRow', content: cleanCells };
    }

    if (type === 'tableHeader' || type === 'tableCell') {
      if (parentType !== 'tableRow') return null;
      const colspan = clampSpan(node.attrs?.colspan, MAX_COLSPAN);
      const rowspan = clampSpan(node.attrs?.rowspan, MAX_ROWSPAN);
      const cleanChildren = [];
      if (Array.isArray(node.content) && depth < MAX_DEPTH) {
        for (const child of node.content) {
          if (count >= MAX_NODES) break;
          const clean = walk(child, depth + 1, true, type);
          if (clean) cleanChildren.push(clean);
        }
      }
      return {
        type,
        attrs: { colspan, rowspan },
        content: cleanChildren.length ? cleanChildren : [{ type: 'paragraph' }],
      };
    }

    if (type === 'codeBlock') {
      let plain = '';
      if (Array.isArray(node.content)) {
        for (const child of node.content) {
          if (child && child.type === 'text' && typeof child.text === 'string') {
            plain += child.text;
          }
        }
      }
      plain = plain.slice(0, MAX_TEXT_LEN);
      return {
        type: 'codeBlock',
        content: plain ? [{ type: 'text', text: plain }] : [],
      };
    }

    const out = { type };
    if (type === 'heading') {
      const rawLevel = Number(node.attrs?.level);
      out.attrs = { level: rawLevel === 3 ? 3 : 2 };
    }

    if (Array.isArray(node.content) && depth < MAX_DEPTH) {
      const cleanChildren = [];
      for (const child of node.content) {
        if (count >= MAX_NODES) break;
        const clean = walk(child, depth + 1, inTableCell, type);
        if (clean) cleanChildren.push(clean);
      }
      if (cleanChildren.length) {
        out.content = cleanChildren;
      }
    }

    return out;
  }

  const sanitized = walk(rawDoc, 0, false, null);
  if (!sanitized || sanitized.type !== 'doc') {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }
  if (!Array.isArray(sanitized.content) || sanitized.content.length === 0) {
    sanitized.content = [{ type: 'paragraph' }];
  }
  return sanitized;
}

export function extractPlainText(node, limit = 300) {
  if (!node || typeof node !== 'object') return '';
  const chunks = [];
  let total = 0;
  function walk(n) {
    if (!n || total >= limit) return;
    if (n.type === 'text' && typeof n.text === 'string') {
      chunks.push(n.text);
      total += n.text.length;
    } else if ((n.type === 'mathInline' || n.type === 'mathBlock') && typeof n.attrs?.latex === 'string') {
      chunks.push(n.attrs.latex);
      total += n.attrs.latex.length;
    } else if (Array.isArray(n.content)) {
      for (const c of n.content) walk(c);
    }
  }
  walk(node);
  return chunks.join(' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}
