// src/features/editor/doc.js — Bộ làm sạch & render nội dung TipTap JSON + KaTeX + Ảnh bucket riêng tư + Artifact sandbox.
// TUYỆT ĐỐI KHÔNG dùng innerHTML cho dữ liệu người dùng. Mọi văn bản đi qua createElement + textContent.
import { parseInlineMarkdown, markdownToDoc, hasMarkdownPipeTable } from './markdown-bridge.js';

const MAX_DEPTH = 12;
const MAX_NODES = 5000;
const MAX_LATEX_LEN = 2000;
const MAX_TEXT_LEN = 20000;
const MAX_ALT_LEN = 300;
const MAX_ARTIFACT_LEN = 200000;
const MAX_TABLE_ROWS = 80;
const MAX_TABLE_COLS = 20;
const MAX_COLSPAN = 20;
const MAX_ROWSPAN = 50;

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

const signedUrlCache = new Map();
let katexModPromise = null;

async function loadKatex() {
  if (!katexModPromise) {
    katexModPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css').catch(() => null),
    ]).then(([mod]) => mod.default || mod);
  }
  return katexModPromise;
}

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

function sanitizeMarks(rawMarks) {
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

export async function resolveStorageSignedUrl(bucket, path) {
  const safePath = isSafeStoragePath(path);
  if (!safePath) return null;
  const cacheKey = `${bucket}:${safePath}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }
  const sb = window.KV_SB;
  if (!sb) return null;
  try {
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(safePath, 3600);
    if (error || !data?.signedUrl) return null;
    signedUrlCache.set(cacheKey, {
      url: data.signedUrl,
      expiresAt: Date.now() + 50 * 60 * 1000,
    });
    return data.signedUrl;
  } catch {
    return null;
  }
}

function renderLatexInto(el, latex, displayMode, customKatex = null) {
  const raw = sanitizeLatex(latex);
  el.textContent = raw;
  if (!raw.trim()) return;

  const applyKatex = (katex) => {
    if (!katex || typeof katex.render !== 'function') return;
    try {
      el.replaceChildren();
      katex.render(raw, el, {
        displayMode: Boolean(displayMode),
        throwOnError: false,
        trust: false,
        strict: 'ignore',
      });
    } catch {
      el.textContent = raw;
    }
  };

  if (customKatex) {
    applyKatex(customKatex);
    return;
  }
  loadKatex()
    .then(applyKatex)
    .catch(() => {
      el.textContent = raw;
    });
}

function buildTextNodeWithDoc(docObj, node) {
  let cur = docObj.createTextNode(node.text || '');
  const marks = Array.isArray(node.marks) ? node.marks : [];
  for (const mark of marks) {
    if (mark.type === 'bold') {
      const strong = docObj.createElement('strong');
      strong.appendChild(cur);
      cur = strong;
    } else if (mark.type === 'italic') {
      const em = docObj.createElement('em');
      em.appendChild(cur);
      cur = em;
    } else if (mark.type === 'underline') {
      const u = docObj.createElement('u');
      u.appendChild(cur);
      cur = u;
    } else if (mark.type === 'subscript') {
      const sub = docObj.createElement('sub');
      sub.appendChild(cur);
      cur = sub;
    } else if (mark.type === 'superscript') {
      const sup = docObj.createElement('sup');
      sup.appendChild(cur);
      cur = sup;
    } else if (mark.type === 'code') {
      const code = docObj.createElement('code');
      code.className = 'kv-doc-inline-code';
      code.appendChild(cur);
      cur = code;
    } else if (mark.type === 'link') {
      const safeHref = isSafeHttpUrl(mark.attrs?.href);
      if (safeHref) {
        const a = docObj.createElement('a');
        a.className = 'kv-doc-link';
        a.setAttribute('href', safeHref);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        a.appendChild(cur);
        cur = a;
      }
    }
  }
  return cur;
}

export function renderDoc(rawDoc, container, options = {}) {
  if (!container) return { headings: [] };
  const docObj = options.docInstance || (typeof document !== 'undefined' ? document : null);
  if (!docObj) return { headings: [] };

  const clean = sanitizeDoc(rawDoc);
  container.replaceChildren();
  container.classList.add('kv-doc-view');

  const headings = [];
  let headingSeq = 0;

  function buildTextNode(node) {
    return buildTextNodeWithDoc(docObj, node);
  }

  function buildNode(node) {
    if (!node) return null;
    const { type } = node;

    if (type === 'text') return buildTextNode(node);
    if (type === 'hardBreak') return docObj.createElement('br');
    if (type === 'horizontalRule') {
      const hr = docObj.createElement('hr');
      hr.className = 'kv-doc-hr';
      return hr;
    }

    if (type === 'mathInline') {
      const span = docObj.createElement('span');
      span.className = 'kv-doc-math-inline';
      renderLatexInto(span, node.attrs?.latex || '', false, options.katex);
      return span;
    }

    if (type === 'mathBlock') {
      const block = docObj.createElement('div');
      block.className = 'kv-doc-math-block';
      renderLatexInto(block, node.attrs?.latex || '', true, options.katex);
      return block;
    }

    if (type === 'image') {
      const path = isSafeStoragePath(node.attrs?.path);
      if (!path) return null;
      const fig = docObj.createElement('figure');
      fig.className = 'kv-doc-figure';
      const img = docObj.createElement('img');
      img.className = 'kv-doc-img';
      img.alt = node.attrs?.alt || 'Hình minh họa bài học';
      img.loading = 'lazy';
      fig.appendChild(img);
      if (node.attrs?.alt) {
        const cap = docObj.createElement('figcaption');
        cap.className = 'kv-doc-caption';
        cap.textContent = node.attrs.alt;
        fig.appendChild(cap);
      }
      const resolver = options.resolveImageUrl || ((p) => resolveStorageSignedUrl('content-images', p));
      Promise.resolve(resolver(path)).then((url) => {
        const safe = isSafeHttpUrl(url);
        if (safe && img.isConnected !== false) {
          img.src = safe;
        } else {
          fig.classList.add('is-missing');
        }
      });
      return fig;
    }

    if (type === 'codeBlock') {
      const pre = docObj.createElement('pre');
      pre.className = 'kv-doc-pre';
      const code = docObj.createElement('code');
      const txt = Array.isArray(node.content)
        ? node.content.map((c) => (c.type === 'text' ? c.text : '')).join('')
        : '';
      code.textContent = txt;
      pre.appendChild(code);
      return pre;
    }

    if (type === 'table') {
      const rows = Array.isArray(node.content) ? node.content.filter((r) => r?.type === 'tableRow') : [];
      if (!rows.length) return null;

      const wrap = docObj.createElement('div');
      wrap.className = 'kv-doc-table-wrap';
      wrap.setAttribute('data-lenis-prevent', '');

      const tableEl = docObj.createElement('table');
      tableEl.className = 'kv-doc-table';

      const buildRowEl = (rowNode) => {
        const tr = docObj.createElement('tr');
        for (const cell of rowNode.content || []) {
          if (cell?.type !== 'tableHeader' && cell?.type !== 'tableCell') continue;
          const cellEl = docObj.createElement(cell.type === 'tableHeader' ? 'th' : 'td');
          const cs = Number(cell.attrs?.colspan) || 1;
          const rs = Number(cell.attrs?.rowspan) || 1;
          if (cs > 1) {
            cellEl.colSpan = cs;
            cellEl.setAttribute('colspan', String(cs));
          }
          if (rs > 1) {
            cellEl.rowSpan = rs;
            cellEl.setAttribute('rowspan', String(rs));
          }
          if (Array.isArray(cell.content)) {
            for (const child of cell.content) {
              const childEl = buildNode(child);
              if (childEl) cellEl.appendChild(childEl);
            }
          }
          tr.appendChild(cellEl);
        }
        return tr;
      };

      let headerRowCount = 0;
      while (
        headerRowCount < rows.length &&
        Array.isArray(rows[headerRowCount].content) &&
        rows[headerRowCount].content.some((c) => c?.type === 'tableHeader')
      ) {
        headerRowCount += 1;
      }

      if (headerRowCount > 0) {
        const thead = docObj.createElement('thead');
        for (let r = 0; r < headerRowCount; r += 1) {
          thead.appendChild(buildRowEl(rows[r]));
        }
        tableEl.appendChild(thead);
      }

      if (headerRowCount < rows.length) {
        const tbody = docObj.createElement('tbody');
        for (let r = headerRowCount; r < rows.length; r += 1) {
          tbody.appendChild(buildRowEl(rows[r]));
        }
        tableEl.appendChild(tbody);
      }

      wrap.appendChild(tableEl);
      return wrap;
    }

    let el = null;
    if (type === 'paragraph') {
      el = docObj.createElement('p');
      el.className = 'kv-doc-p';
    } else if (type === 'heading') {
      const lvl = node.attrs?.level === 3 ? 3 : 2;
      el = docObj.createElement(lvl === 3 ? 'h3' : 'h2');
      el.className = `kv-doc-h${lvl}`;
      headingSeq += 1;
      const hid = `kv-sec-${headingSeq}`;
      el.id = hid;
      const plain = extractPlainText(node).trim();
      if (plain) headings.push({ id: hid, level: lvl, text: plain });
    } else if (type === 'blockquote') {
      el = docObj.createElement('blockquote');
      el.className = 'kv-doc-quote';
    } else if (type === 'bulletList') {
      el = docObj.createElement('ul');
      el.className = 'kv-doc-ul';
    } else if (type === 'orderedList') {
      el = docObj.createElement('ol');
      el.className = 'kv-doc-ol';
    } else if (type === 'listItem') {
      el = docObj.createElement('li');
      el.className = 'kv-doc-li';
    } else {
      return null;
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        const childEl = buildNode(child);
        if (childEl) el.appendChild(childEl);
      }
    }
    return el;
  }

  for (const topNode of clean.content || []) {
    const built = buildNode(topNode);
    if (built) container.appendChild(built);
  }

  return { headings, sanitized: clean };
}

export function renderOptionContent(optionVal, container, options = {}) {
  if (!container) return;
  container.replaceChildren();
  if (optionVal && typeof optionVal === 'object' && optionVal.type === 'doc') {
    renderDoc(optionVal, container, options);
    return;
  }
  const docInst = options.docInstance || (typeof document !== 'undefined' ? document : null);
  if (!docInst) return;
  const text = typeof optionVal === 'string' ? optionVal : String(optionVal ?? '');
  if (!text) return;

  if (hasMarkdownPipeTable(text)) {
    renderDoc(markdownToDoc(text), container, options);
    return;
  }

  // Bảo toàn công thức $$...$$ hoặc \[...\] nhiều dòng trước khi tách dòng inline
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/\$\$((?:(?!\$\$)[\s\S]){1,1500}?)\$\$/g, (_, inner) => `$$${inner.replace(/\n+/g, ' ').trim()}$$`)
    .replace(/\\\[((?:(?!\\\])[\s\S]){1,1500}?)\\\]/g, (_, inner) => `\\[${inner.replace(/\n+/g, ' ').trim()}\\]`);

  const lines = normalized.split('\n');
  lines.forEach((line, idx) => {
    const inlineNodes = parseInlineMarkdown(line);
    for (const node of inlineNodes) {
      if (node.type === 'text') {
        const cleanMarks = sanitizeMarks(node.marks);
        container.appendChild(
          buildTextNodeWithDoc(docInst, cleanMarks ? { type: 'text', text: node.text, marks: cleanMarks } : { type: 'text', text: node.text })
        );
      } else if (node.type === 'mathInline') {
        const span = docInst.createElement('span');
        span.className = 'kv-doc-math-inline';
        renderLatexInto(span, node.attrs?.latex || '', false, options.katex);
        container.appendChild(span);
      } else if (node.type === 'hardBreak') {
        container.appendChild(docInst.createElement('br'));
      }
    }
    if (idx < lines.length - 1) {
      container.appendChild(docInst.createElement('br'));
    }
  });
}

export function renderArtifact(body, container, options = {}) {
  if (!container) return () => {};
  container.replaceChildren();
  const isFullscreen = Boolean(options?.fullscreen);
  const onLoad = typeof options?.onLoad === 'function' ? options.onLoad : null;

  const iframe = document.createElement('iframe');
  iframe.className = isFullscreen ? 'kv-artifact-frame is-fullscreen' : 'kv-artifact-frame';
  // TUYỆT ĐỐI KHÔNG thêm allow-same-origin
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('title', 'Nội dung tương tác');

  const handleLoad = onLoad ? () => onLoad(iframe) : null;
  if (handleLoad) {
    iframe.addEventListener('load', handleLoad, { once: true });
  }

  const rawHtml = typeof body?.html === 'string' ? body.html.slice(0, MAX_ARTIFACT_LEN) : '';
  iframe.srcdoc = rawHtml;

  if (isFullscreen) {
    container.append(iframe);
    return () => {
      if (handleLoad) iframe.removeEventListener('load', handleLoad);
    };
  }

  const notice = document.createElement('div');
  notice.className = 'kv-artifact-notice';
  notice.textContent = 'Nội dung HTML tương tác do người dùng đăng (chạy trong khung cô lập an toàn).';

  const onMessage = (e) => {
    if (e.source !== iframe.contentWindow) return;
    const hVal = Number(e.data?.height ?? e.data?.kvHeight);
    if (Number.isFinite(hVal) && hVal >= 220 && hVal <= 1200) {
      iframe.style.height = `${Math.round(hVal)}px`;
    }
  };
  window.addEventListener('message', onMessage);

  container.append(notice, iframe);
  return () => {
    if (handleLoad) iframe.removeEventListener('load', handleLoad);
    window.removeEventListener('message', onMessage);
  };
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
