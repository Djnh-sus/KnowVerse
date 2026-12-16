// src/features/editor/tiptap-editor.js — Facade trình soạn thảo TipTap + KaTeX + upload ảnh content-images (dynamic import).
import { sanitizeDoc, renderDoc } from './doc.js';
import { docToMarkdown, markdownToDoc } from './markdown-bridge.js';
import { h, clearEl } from '../../ui/dom.js';
import { buildCustomNodes } from './tiptap/tiptap-extensions.js';
import { uploadContentImage, bindEditorImageUpload } from './tiptap/image-upload.js';
import { mountTipTapToolbar } from './tiptap/tiptap-toolbar.js';

export { uploadContentImage };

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

function createEditorShellDom() {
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
  return { shell, toolbar, tableBar, editorWrap, mdArea, markdownWrap, previewWrap, fileInput };
}

export async function mountRichEditor(hostEl, { initialDoc = null, onUpdate = null } = {}) {
  clearEl(hostEl);
  hostEl.appendChild(h('p', { className: 'kv-app-meta' }, 'Đang khởi tạo trình soạn thảo...'));

  const { Editor, Node, Mark, StarterKit, Underline, Link, Table, TableRow, TableHeader, TableCell, katex } =
    await loadTipTapDeps();
  const { Subscript, Superscript, MathInline, MathBlock, ContentImage } = buildCustomNodes(Node, Mark, katex);

  clearEl(hostEl);
  const { shell, toolbar, tableBar, editorWrap, mdArea, markdownWrap, previewWrap, fileInput } =
    createEditorShellDom();
  hostEl.appendChild(shell);

  let viewMode = 'visual'; // 'visual' | 'markdown' | 'preview'
  let mdSyncTimer = 0;
  let mdDirty = false;
  let syncActiveButtons = () => {};

  const editor = new Editor({
    element: editorWrap,
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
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
    content: sanitizeDoc(initialDoc),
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

  ({ syncActiveButtons } = mountTipTapToolbar({
    toolbar,
    tableBar,
    editor,
    katex,
    fileInput,
    getViewMode: () => viewMode,
    setViewMode,
  }));

  bindEditorImageUpload(fileInput, {
    getViewMode: () => viewMode,
    editor,
    mdArea,
    onMarkdownInserted: (doc) => {
      mdDirty = true;
      onUpdate?.(doc);
    },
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
