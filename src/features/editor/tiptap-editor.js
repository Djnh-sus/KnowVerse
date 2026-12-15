// src/features/editor/tiptap-editor.js — Trình soạn thảo TipTap + KaTeX + upload ảnh content-images (dynamic import).
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { sanitizeDoc, renderDoc, sanitizeLatex } from './doc.js';
import { docToMarkdown, markdownToDoc } from './markdown-bridge.js';
import { h, clearEl } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

let tiptapPromise = null;
async function loadTipTapDeps() {
  if (!tiptapPromise) {
    tiptapPromise = Promise.all([
      import('@tiptap/core'),
      import('@tiptap/starter-kit'),
      import('@tiptap/extension-underline'),
      import('@tiptap/extension-link'),
      import('@tiptap/extension-table'),
      import('katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([core, starterKit, underline, link, tableMod, katexMod]) => ({
      Editor: core.Editor,
      Node: core.Node,
      Mark: core.Mark,
      StarterKit: starterKit.default || starterKit.StarterKit,
      Underline: underline.default || underline.Underline,
      Link: link.default || link.Link,
      Table: tableMod.Table,
      TableRow: tableMod.TableRow,
      TableHeader: tableMod.TableHeader,
      TableCell: tableMod.TableCell,
      katex: katexMod.default || katexMod,
    }));
  }
  return tiptapPromise;
}

export function plainTextToDoc(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  const content = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const inline = parseInlineMathText(trimmed);
    content.push({
      type: 'paragraph',
      content: inline.length ? inline : [{ type: 'text', text: trimmed }],
    });
  }
  return {
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph', content: [] }],
  };
}

export function parseInlineMathText(text) {
  const str = String(text || '');
  if (!str) return [];
  const out = [];
  const regex =
    /\$\$((?:(?!\$\$)[\s\S]){1,1500}?)\$\$|\$([^$\n]{1,1500}?)\$|\\\(((?:(?!\\\))[^\n]){1,1500}?)\\\)|\\\[((?:(?!\\\])[\s\S]){1,1500}?)\\\]/g;
  let lastIdx = 0;
  let match;
  while ((match = regex.exec(str)) !== null) {
    if (match.index > lastIdx) {
      out.push({ type: 'text', text: str.slice(lastIdx, match.index) });
    }
    const latex = (match[1] || match[2] || match[3] || match[4] || '').trim();
    if (latex) {
      out.push({ type: 'mathInline', attrs: { latex } });
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < str.length) {
    out.push({ type: 'text', text: str.slice(lastIdx) });
  }
  return out;
}

export function docToInlineText(doc) {
  if (!doc) return '';
  if (typeof doc === 'string') return doc;
  const parts = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'text' && typeof node.text === 'string') {
      parts.push(node.text);
    } else if (node.type === 'mathInline' && node.attrs?.latex) {
      parts.push(`$${node.attrs.latex}$`);
    } else if (node.type === 'mathBlock' && node.attrs?.latex) {
      parts.push(`\n$$${node.attrs.latex}$$\n`);
    } else if (node.type === 'hardBreak') {
      parts.push('\n');
    } else if (Array.isArray(node.content)) {
      node.content.forEach(walk);
      if (['tableCell', 'tableHeader'].includes(node.type)) {
        parts.push(' ');
      } else if (['paragraph', 'heading', 'listItem', 'blockquote', 'tableRow'].includes(node.type)) {
        parts.push('\n');
      }
    }
  };
  walk(doc);
  return parts.join('').replace(/\n{3,}/g, '\n\n').trim();
}

function buildCustomNodes(Node, Mark, katex) {
  const Subscript = Mark.create({
    name: 'subscript',
    excludes: 'superscript',
    parseHTML() {
      return [{ tag: 'sub' }];
    },
    renderHTML({ HTMLAttributes }) {
      return ['sub', HTMLAttributes, 0];
    },
    addCommands() {
      return {
        toggleSubscript:
          () =>
          ({ commands }) =>
            commands.toggleMark(this.name),
      };
    },
  });

  const Superscript = Mark.create({
    name: 'superscript',
    excludes: 'subscript',
    parseHTML() {
      return [{ tag: 'sup' }];
    },
    renderHTML({ HTMLAttributes }) {
      return ['sup', HTMLAttributes, 0];
    },
    addCommands() {
      return {
        toggleSuperscript:
          () =>
          ({ commands }) =>
            commands.toggleMark(this.name),
      };
    },
  });

  const MathInline = Node.create({
    name: 'mathInline',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes() {
      return { latex: { default: '' } };
    },
    parseHTML() {
      return [{ tag: 'span[data-kv-math-inline]' }];
    },
    renderHTML({ node }) {
      return ['span', { 'data-kv-math-inline': node.attrs.latex || '' }, `$${node.attrs.latex || ''}$`];
    },
    addNodeView() {
      return ({ node }) => {
        const span = document.createElement('span');
        span.className = 'kv-doc-math-inline';
        span.contentEditable = 'false';
        span.style.cursor = 'pointer';
        span.style.padding = '1px 4px';
        span.style.borderRadius = '6px';
        span.style.background = 'rgba(255,255,255,0.08)';
        const clean = sanitizeLatex(node.attrs.latex || '');
        try {
          katex.render(clean || '\\text{...}', span, { throwOnError: false, trust: false, displayMode: false });
        } catch {
          span.textContent = clean;
        }
        return { dom: span };
      };
    },
  });

  const MathBlock = Node.create({
    name: 'mathBlock',
    group: 'block',
    atom: true,
    addAttributes() {
      return { latex: { default: '' } };
    },
    parseHTML() {
      return [{ tag: 'div[data-kv-math-block]' }];
    },
    renderHTML({ node }) {
      return ['div', { 'data-kv-math-block': node.attrs.latex || '' }, `$$${node.attrs.latex || ''}$$`];
    },
    addNodeView() {
      return ({ node }) => {
        const div = document.createElement('div');
        div.className = 'kv-doc-math-block';
        div.contentEditable = 'false';
        const clean = sanitizeLatex(node.attrs.latex || '');
        try {
          katex.render(clean || '\\text{...}', div, { throwOnError: false, trust: false, displayMode: true });
        } catch {
          div.textContent = clean;
        }
        return { dom: div };
      };
    },
  });

  const ContentImage = Node.create({
    name: 'image',
    group: 'block',
    atom: true,
    addAttributes() {
      return {
        path: { default: '' },
        alt: { default: '' },
      };
    },
    parseHTML() {
      return [{ tag: 'figure[data-kv-img-path]' }];
    },
    renderHTML({ node }) {
      return ['figure', { 'data-kv-img-path': node.attrs.path || '' }, node.attrs.alt || 'Hình ảnh'];
    },
    addNodeView() {
      return ({ node }) => {
        const fig = document.createElement('figure');
        fig.className = 'kv-doc-figure';
        fig.contentEditable = 'false';
        const img = document.createElement('img');
        img.className = 'kv-doc-img';
        img.alt = String(node.attrs.alt || '');
        const cap = document.createElement('figcaption');
        cap.className = 'kv-app-meta';
        cap.textContent = node.attrs.alt || node.attrs.path || 'Hình ảnh đính kèm';
        fig.append(img, cap);

        const sb = window.KV_SB;
        if (sb && node.attrs.path) {
          sb.storage
            .from('content-images')
            .createSignedUrl(node.attrs.path, 3600)
            .then(({ data }) => {
              if (data?.signedUrl && img.isConnected) img.src = data.signedUrl;
            })
            .catch(() => {});
        }
        return { dom: fig };
      };
    },
  });

  return { Subscript, Superscript, MathInline, MathBlock, ContentImage };
}

function openMathPrompt(displayMode = false, katex = null) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    openOverlay({
      title: displayMode ? 'Chèn khối công thức (LaTeX)' : 'Chèn công thức inline (LaTeX)',
      subtitle: 'Ví dụ: \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} hoặc E = mc^2',
      size: 'narrow',
      onClose: () => done(null),
      renderBody(body, modal) {
        const input = h('textarea', {
          className: 'kv-app-textarea',
          rows: 3,
          placeholder: 'Nhập công thức LaTeX...',
        });
        const preview = h('div', { className: 'kv-doc-math-block' });
        const updatePrev = () => {
          clearEl(preview);
          const clean = sanitizeLatex(input.value.trim());
          if (!clean) {
            preview.textContent = 'Xem trước công thức tại đây';
            return;
          }
          try {
            if (katex) katex.render(clean, preview, { throwOnError: false, trust: false, displayMode });
            else preview.textContent = clean;
          } catch {
            preview.textContent = clean;
          }
        };
        input.addEventListener('input', updatePrev);
        updatePrev();

        const cancelBtn = h(
          'button',
          { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
          'Hủy'
        );
        const okBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary',
            onClick: () => {
              const val = sanitizeLatex(input.value.trim());
              if (!val) {
                input.focus();
                return;
              }
              done(val);
              modal.close();
            },
          },
          'Chèn công thức'
        );

        body.appendChild(
          h('div', { className: 'kv-app-stack' }, input, preview, h('div', { className: 'kv-app-actions-end' }, cancelBtn, okBtn))
        );
        requestAnimationFrame(() => input.focus());
      },
    });
  });
}

export async function uploadContentImage(file) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id) throw new Error('not_authenticated');
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    throw new Error('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Ảnh quá lớn (tối đa 5 MB).');
  }

  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const safePath = `${me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await sb.storage.from('content-images').upload(safePath, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw error;
  return safePath;
}

export async function mountRichEditor(hostEl, { initialDoc = null, onUpdate = null } = {}) {
  clearEl(hostEl);
  const loadingMsg = h('p', { className: 'kv-app-meta' }, 'Đang khởi tạo trình soạn thảo...');
  hostEl.appendChild(loadingMsg);

  const { Editor, Node, Mark, StarterKit, Underline, Link, Table, TableRow, TableHeader, TableCell, katex } =
    await loadTipTapDeps();
  const { Subscript, Superscript, MathInline, MathBlock, ContentImage } = buildCustomNodes(Node, Mark, katex);

  clearEl(hostEl);

  const shell = h('div', { className: 'kv-editor-shell' });
  const toolbar = h('div', { className: 'kv-editor-toolbar' });
  const tableBar = h('div', { className: 'kv-tiptap-table-bar', hidden: true });
  const editorWrap = h('div', { className: 'kv-tiptap-wrap' });
  const mdArea = h('textarea', {
    className: 'kv-app-textarea',
    rows: 14,
    placeholder: 'Soạn bằng Markdown (## Tiêu đề, **đậm**, *nghiêng*, ~sub~, ^sup^, | bảng |, $công thức$)...',
    style: {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: '13.5px',
      lineHeight: '1.6',
      minHeight: '280px',
      borderRadius: '0',
      border: '0',
      background: 'transparent',
    },
  });
  const mdHint = h(
    'p',
    {
      className: 'kv-app-meta',
      style: {
        margin: 0,
        padding: '8px 14px',
        borderTop: '1px solid var(--line)',
        fontSize: '12px',
      },
    },
    'Hỗ trợ ##/### tiêu đề, **đậm**, *nghiêng*, ++gạch chân++, ~chỉ số dưới~, ^chỉ số trên^, `mã`, bảng | ... |, danh sách, trích dẫn, $LaTeX$, $$khối LaTeX$$ và ảnh tải lên.'
  );
  const markdownWrap = h('div', { hidden: true }, mdArea, mdHint);
  const previewWrap = h('div', { className: 'kv-app-card', hidden: true });
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp',
    hidden: true,
  });

  shell.append(toolbar, tableBar, editorWrap, markdownWrap, previewWrap, fileInput);
  hostEl.appendChild(shell);

  let viewMode = 'visual'; // 'visual' | 'markdown' | 'preview'
  let mdSyncTimer = 0;
  let mdDirty = false;

  const safeInitial = sanitizeDoc(initialDoc);
  const editor = new Editor({
    element: editorWrap,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
      }),
      Underline,
      Subscript,
      Superscript,
      Link.configure({
        openOnClick: false,
        autolink: false,
        protocols: ['http', 'https'],
        HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
      }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      MathInline,
      MathBlock,
      ContentImage,
    ],
    content: safeInitial,
    onUpdate: ({ editor: ed }) => {
      if (viewMode !== 'visual') return;
      onUpdate?.(sanitizeDoc(ed.getJSON()));
      syncActiveButtons();
    },
    onSelectionUpdate: () => syncActiveButtons(),
  });

  function flushMarkdownToEditor() {
    if (mdSyncTimer) {
      clearTimeout(mdSyncTimer);
      mdSyncTimer = 0;
    }
    const parsed = markdownToDoc(mdArea.value);
    mdDirty = false;
    editor.commands.setContent(parsed, false);
    return parsed;
  }

  function currentDoc() {
    if (viewMode === 'markdown') {
      return mdDirty ? flushMarkdownToEditor() : markdownToDoc(mdArea.value);
    }
    return sanitizeDoc(editor.getJSON());
  }

  mdArea.addEventListener('input', () => {
    mdDirty = true;
    if (mdSyncTimer) clearTimeout(mdSyncTimer);
    mdSyncTimer = setTimeout(() => {
      mdSyncTimer = 0;
      if (viewMode === 'markdown') {
        onUpdate?.(markdownToDoc(mdArea.value));
      }
    }, 150);
  });

  const tbButtons = [];
  const formatButtons = [];
  const addBtn = (label, title, action, isActiveFn = null, opts = {}) => {
    const btn = h(
      'button',
      {
        type: 'button',
        className: 'kv-tb-btn',
        title,
        onClick: async (e) => {
          e.preventDefault();
          await action(btn);
          syncActiveButtons();
        },
      },
      label
    );
    tbButtons.push({ btn, isActiveFn });
    if (opts.formatOnly !== false) formatButtons.push(btn);
    toolbar.appendChild(btn);
    return btn;
  };

  const tableActionButtons = [];
  const addTableBtn = (label, title, action, opts = {}) => {
    const btn = h(
      'button',
      {
        type: 'button',
        className: `kv-tb-btn${opts.danger ? ' is-danger' : ''}`,
        title,
        onClick: (e) => {
          e.preventDefault();
          action();
          syncActiveButtons();
        },
      },
      label
    );
    tableActionButtons.push({ btn, canRunFn: opts.canRunFn || null });
    tableBar.appendChild(btn);
    return btn;
  };

  tableBar.appendChild(h('span', { className: 'kv-tiptap-table-bar-lbl' }, 'Bảng:'));
  addTableBtn('Thêm hàng', 'Thêm 1 hàng bên dưới', () => editor.chain().focus().addRowAfter().run());
  addTableBtn('Xóa hàng', 'Xóa hàng hiện tại', () => editor.chain().focus().deleteRow().run());
  addTableBtn('Thêm cột', 'Thêm 1 cột bên phải', () => editor.chain().focus().addColumnAfter().run());
  addTableBtn('Xóa cột', 'Xóa cột hiện tại', () => editor.chain().focus().deleteColumn().run());
  addTableBtn('Gộp ô', 'Gộp các ô đang chọn', () => editor.chain().focus().mergeCells().run(), {
    canRunFn: () => editor.can().mergeCells(),
  });
  addTableBtn('Tách ô', 'Tách ô đã gộp', () => editor.chain().focus().splitCell().run(), {
    canRunFn: () => editor.can().splitCell(),
  });
  addTableBtn('Xóa bảng', 'Xóa toàn bộ bảng này', () => editor.chain().focus().deleteTable().run(), {
    danger: true,
  });

  function syncActiveButtons() {
    for (const item of tbButtons) {
      if (typeof item.isActiveFn === 'function') {
        item.btn.classList.toggle('is-active', Boolean(item.isActiveFn()));
      }
    }
    const disableFmt = viewMode !== 'visual';
    for (const b of formatButtons) {
      b.disabled = disableFmt;
      b.style.opacity = disableFmt ? '0.42' : '';
    }
    const inTable = !disableFmt && editor.isActive('table');
    tableBar.hidden = !inTable;
    if (inTable) {
      for (const item of tableActionButtons) {
        if (typeof item.canRunFn === 'function') {
          item.btn.disabled = !item.canRunFn();
        }
      }
    }
  }

  function setViewMode(nextMode) {
    if (nextMode === viewMode) return;
    if (viewMode === 'markdown') {
      const parsed = flushMarkdownToEditor();
      onUpdate?.(parsed);
    }

    viewMode = nextMode;
    editorWrap.hidden = viewMode !== 'visual';
    markdownWrap.hidden = viewMode !== 'markdown';
    previewWrap.hidden = viewMode !== 'preview';

    if (viewMode === 'markdown') {
      mdArea.value = docToMarkdown(editor.getJSON());
      mdDirty = false;
      requestAnimationFrame(() => mdArea.focus());
    } else if (viewMode === 'preview') {
      clearEl(previewWrap);
      renderDoc(sanitizeDoc(editor.getJSON()), previewWrap, { sb: window.KV_SB });
    } else {
      requestAnimationFrame(() => editor.commands.focus());
    }
    syncActiveButtons();
  }

  addBtn('H2', 'Tiêu đề mục lớn', () => editor.chain().focus().toggleHeading({ level: 2 }).run(), () => editor.isActive('heading', { level: 2 }));
  addBtn('H3', 'Tiêu đề mục nhỏ', () => editor.chain().focus().toggleHeading({ level: 3 }).run(), () => editor.isActive('heading', { level: 3 }));
  addBtn('B', 'In đậm', () => editor.chain().focus().toggleBold().run(), () => editor.isActive('bold'));
  addBtn('I', 'In nghiêng', () => editor.chain().focus().toggleItalic().run(), () => editor.isActive('italic'));
  addBtn('U', 'Gạch chân', () => editor.chain().focus().toggleUnderline().run(), () => editor.isActive('underline'));
  addBtn('x₂', 'Chỉ số dưới', () => editor.chain().focus().toggleSubscript().run(), () => editor.isActive('subscript'));
  addBtn('x²', 'Chỉ số trên', () => editor.chain().focus().toggleSuperscript().run(), () => editor.isActive('superscript'));
  addBtn('`code`', 'Mã nội dòng', () => editor.chain().focus().toggleCode().run(), () => editor.isActive('code'));
  addBtn('+ Bảng', 'Chèn bảng 3×3', () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), () => editor.isActive('table'));
  addBtn('• DS', 'Danh sách chấm', () => editor.chain().focus().toggleBulletList().run(), () => editor.isActive('bulletList'));
  addBtn('1. DS', 'Danh sách số', () => editor.chain().focus().toggleOrderedList().run(), () => editor.isActive('orderedList'));
  addBtn('❝', 'Trích dẫn', () => editor.chain().focus().toggleBlockquote().run(), () => editor.isActive('blockquote'));
  addBtn('</>', 'Khối mã', () => editor.chain().focus().toggleCodeBlock().run(), () => editor.isActive('codeBlock'));
  addBtn('—', 'Đường kẻ ngang', () => editor.chain().focus().setHorizontalRule().run());

  addBtn('Liên kết', 'Chèn liên kết (http/https)', () => {
    const prev = editor.getAttributes('link')?.href || '';
    const href = window.prompt('Nhập URL (chỉ hỗ trợ http:// hoặc https://, bỏ trống để gỡ link):', prev);
    if (href === null) return;
    const trimmed = href.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
      return;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      showToast('Chỉ chấp nhận liên kết bắt đầu bằng http:// hoặc https://');
      return;
    }
    editor.chain().focus().setLink({ href: trimmed }).run();
  }, () => editor.isActive('link'));

  addBtn('∑ $', 'Chèn công thức inline', async () => {
    const latex = await openMathPrompt(false, katex);
    if (latex) {
      editor.chain().focus().insertContent({ type: 'mathInline', attrs: { latex } }).run();
    }
  });

  addBtn('∑∑ $$', 'Chèn khối công thức', async () => {
    const latex = await openMathPrompt(true, katex);
    if (latex) {
      editor.chain().focus().insertContent({ type: 'mathBlock', attrs: { latex } }).run();
    }
  });

  addBtn(
    'Ảnh',
    'Tải ảnh lên (tối đa 5MB)',
    () => {
      if (viewMode === 'preview') setViewMode('visual');
      fileInput.click();
    },
    null,
    { formatOnly: false }
  );

  // Nhóm chuyển chế độ: Trực quan (Word) <-> Markdown <-> Xem trước
  const modeSpacer = h('span', { style: { flex: '1 1 8px' } });
  toolbar.appendChild(modeSpacer);
  addBtn('Trực quan', 'Chế độ soạn trực quan kiểu Word', () => setViewMode('visual'), () => viewMode === 'visual', { formatOnly: false });
  addBtn('Markdown', 'Chế độ soạn trực tiếp cú pháp Markdown', () => setViewMode('markdown'), () => viewMode === 'markdown', { formatOnly: false });
  addBtn('Xem trước', 'Xem trước hiển thị thực tế', () => setViewMode('preview'), () => viewMode === 'preview', { formatOnly: false });
  syncActiveButtons();

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      showToast('Đang tải ảnh lên...');
      const path = await uploadContentImage(file);
      const alt = file.name.replace(/\.[^.]+$/, '');
      if (viewMode === 'markdown') {
        const snippet = `\n![${alt.replace(/[\[\]]/g, '')}](kv-img:${path})\n`;
        const start = mdArea.selectionStart ?? mdArea.value.length;
        const end = mdArea.selectionEnd ?? mdArea.value.length;
        mdArea.value = mdArea.value.slice(0, start) + snippet + mdArea.value.slice(end);
        mdDirty = true;
        onUpdate?.(markdownToDoc(mdArea.value));
      } else {
        editor.chain().focus().insertContent({
          type: 'image',
          attrs: { path, alt },
        }).run();
      }
      showToast('Đã chèn ảnh vào bài.');
    } catch (err) {
      showToast(typeof err?.message === 'string' && !err.code ? err.message : translateError(err));
    }
  });

  return {
    getJSON() {
      return currentDoc();
    },
    setJSON(doc) {
      const clean = sanitizeDoc(doc);
      editor.commands.setContent(clean, false);
      if (viewMode === 'markdown') {
        mdArea.value = docToMarkdown(clean);
        mdDirty = false;
      } else if (viewMode === 'preview') {
        clearEl(previewWrap);
        renderDoc(clean, previewWrap, { sb: window.KV_SB });
      }
    },
    destroy() {
      if (mdSyncTimer) clearTimeout(mdSyncTimer);
      try {
        editor.destroy();
      } catch {
        // Bỏ qua
      }
    },
  };
}
