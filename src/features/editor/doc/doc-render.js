// src/features/editor/doc/doc-render.js — Render an toàn TipTap JSON + KaTeX + Ảnh bucket riêng tư + Artifact sandbox.
// TUYỆT ĐỐI KHÔNG dùng innerHTML cho dữ liệu người dùng. Mọi văn bản đi qua createElement + textContent.
import { createScopedCache } from '../../../app/data-cache.js';
import { parseInlineMarkdown, markdownToDoc, hasMarkdownPipeTable } from '../markdown-bridge.js';
import {
  MAX_ARTIFACT_LEN,
  isSafeHttpUrl,
  isSafeStoragePath,
  sanitizeLatex,
  sanitizeMarks,
  sanitizeDoc,
  extractPlainText,
} from './doc-sanitize.js';

const SIGNED_URL_CACHE_MAX = 150;
const SIGNED_URL_CACHE_TTL_MS = 50 * 60 * 1000;
const signedUrlCache = createScopedCache('doc-signed-urls', {
  maxEntries: SIGNED_URL_CACHE_MAX,
  ttlMs: SIGNED_URL_CACHE_TTL_MS,
});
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

export async function resolveStorageSignedUrl(bucket, path) {
  const safePath = isSafeStoragePath(path);
  if (!safePath) return null;
  const cacheKey = `${bucket}:${safePath}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && !cached.isStale && cached.value) {
    return cached.value;
  }
  const sb = window.KV_SB;
  if (!sb) return null;
  try {
    return await signedUrlCache.fetchDeduped(
      cacheKey,
      async () => {
        const { data, error } = await sb.storage.from(bucket).createSignedUrl(safePath, 3600);
        if (error || !data?.signedUrl) return null;
        return data.signedUrl;
      },
      { shouldCache: (val) => typeof val === 'string' && val.length > 0 }
    );
  } catch {
    return null;
  }
}

const TALL_INLINE_LATEX_RE =
  /(?:\\(?:frac|tfrac|cfrac|dfrac|int|iint|iiint|oint|sum|prod|coprod|lim|limsup|liminf|binom|tbinom)(?![A-Za-z])|\\begin\{(?:cases|dcases|matrix|pmatrix|bmatrix|vmatrix|Vmatrix|aligned|array)\})/;

export function prepareLatexForDisplay(rawLatex, displayMode = false) {
  const raw = sanitizeLatex(rawLatex);
  if (!raw.trim() || displayMode) return raw;
  if (/\\(?:displaystyle|textstyle)(?![A-Za-z])/.test(raw)) return raw;
  if (TALL_INLINE_LATEX_RE.test(raw)) {
    return `\\displaystyle ${raw}`;
  }
  return raw;
}

function renderLatexInto(el, latex, displayMode, customKatex = null) {
  const raw = prepareLatexForDisplay(latex, displayMode);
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

const OPTION_IMG_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;

function buildOptionImageFigure(docInst, rawAlt, rawRef, options) {
  const cleanRef = String(rawRef || '').trim().replace(/^kv-img:/i, '');
  const safePath = isSafeStoragePath(cleanRef);
  if (!safePath) return null;

  const fig = docInst.createElement('figure');
  fig.className = 'kv-doc-figure kv-q-opt-figure';
  const img = docInst.createElement('img');
  img.className = 'kv-doc-img kv-q-opt-img';
  img.alt = String(rawAlt || '').trim() || 'Hình minh họa phương án';
  img.loading = 'lazy';
  fig.appendChild(img);

  const resolver = options.resolveImageUrl || ((p) => resolveStorageSignedUrl('content-images', p));
  Promise.resolve(resolver(safePath)).then((url) => {
    const safe = isSafeHttpUrl(url);
    if (safe && img.isConnected !== false) {
      img.src = safe;
    } else {
      fig.classList.add('is-missing');
    }
  });
  return fig;
}

function appendInlineMarkdownSegment(segment, container, docInst, options) {
  if (!segment) return;
  const inlineNodes = parseInlineMarkdown(segment);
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
    if (line.includes('![') && line.includes('](')) {
      OPTION_IMG_RE.lastIndex = 0;
      let lastIdx = 0;
      let matched = false;
      let m;
      while ((m = OPTION_IMG_RE.exec(line)) !== null) {
        const fig = buildOptionImageFigure(docInst, m[1], m[2], options);
        if (!fig) continue;
        matched = true;
        const before = line.slice(lastIdx, m.index);
        if (before) appendInlineMarkdownSegment(before, container, docInst, options);
        container.appendChild(fig);
        lastIdx = m.index + m[0].length;
      }
      if (matched) {
        const after = line.slice(lastIdx);
        if (after) appendInlineMarkdownSegment(after, container, docInst, options);
      } else {
        appendInlineMarkdownSegment(line, container, docInst, options);
      }
    } else {
      appendInlineMarkdownSegment(line, container, docInst, options);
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
