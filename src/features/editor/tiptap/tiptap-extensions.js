// src/features/editor/tiptap/tiptap-extensions.js — Các Mark & Node tùy chỉnh cho TipTap (Sub/Sup, Math bấm sửa trực tiếp, Ảnh cache LRU an toàn).
import { sanitizeLatex, isSafeStoragePath, resolveStorageSignedUrl } from '../doc.js';
import { openMathPrompt } from './math-prompt-modal.js';

function renderMathElement(el, rawLatex, katex, displayMode) {
  const clean = sanitizeLatex(rawLatex || '');
  try {
    katex.render(clean || '\\text{...}', el, { throwOnError: false, trust: false, displayMode });
  } catch {
    el.textContent = clean;
  }
}

function createMathNodeView({ node, getPos, editor, katex, displayMode }) {
  const el = document.createElement(displayMode ? 'div' : 'span');
  el.className = displayMode ? 'kv-doc-math-block' : 'kv-doc-math-inline';
  el.contentEditable = 'false';
  el.style.cursor = 'pointer';
  el.title = 'Nhấp để sửa công thức LaTeX';
  if (!displayMode) {
    el.style.padding = '1px 4px';
    el.style.borderRadius = '6px';
    el.style.background = 'rgba(255,255,255,0.08)';
  }

  let currentNode = node;
  let promptOpen = false;
  renderMathElement(el, currentNode.attrs?.latex, katex, displayMode);

  const onClick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (promptOpen || editor?.isEditable === false) return;
    promptOpen = true;
    try {
      const nextLatex = await openMathPrompt(displayMode, katex, {
        initialLatex: currentNode.attrs?.latex || '',
      });
      if (!nextLatex) return;
      const pos = typeof getPos === 'function' ? getPos() : null;
      if (typeof pos === 'number' && editor?.view && !editor.isDestroyed) {
        const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
          ...currentNode.attrs,
          latex: nextLatex,
        });
        editor.view.dispatch(tr);
        editor.commands.focus();
      }
    } finally {
      promptOpen = false;
    }
  };
  el.addEventListener('click', onClick);

  return {
    dom: el,
    update(updatedNode) {
      if (updatedNode.type !== currentNode.type) return false;
      currentNode = updatedNode;
      renderMathElement(el, currentNode.attrs?.latex, katex, displayMode);
      return true;
    },
    destroy() {
      el.removeEventListener('click', onClick);
    },
  };
}

function createContentImageNodeView({ node }) {
  const fig = document.createElement('figure');
  fig.className = 'kv-doc-figure';
  fig.contentEditable = 'false';
  const img = document.createElement('img');
  img.className = 'kv-doc-img';
  const cap = document.createElement('figcaption');
  cap.className = 'kv-app-meta';
  fig.append(img, cap);

  let currentNode = node;
  let loadSeq = 0;

  const syncImage = (targetNode) => {
    const safePath = isSafeStoragePath(targetNode.attrs?.path);
    const altText = String(targetNode.attrs?.alt || '');
    img.alt = altText;
    cap.textContent = altText || safePath || 'Hình ảnh đính kèm';

    if (!safePath) {
      img.removeAttribute('src');
      return;
    }
    const seq = ++loadSeq;
    resolveStorageSignedUrl('content-images', safePath)
      .then((signedUrl) => {
        if (seq !== loadSeq || !img.isConnected) return;
        if (signedUrl) img.src = signedUrl;
      })
      .catch(() => {});
  };

  syncImage(currentNode);

  return {
    dom: fig,
    update(updatedNode) {
      if (updatedNode.type !== currentNode.type) return false;
      const pathChanged = updatedNode.attrs?.path !== currentNode.attrs?.path;
      const altChanged = updatedNode.attrs?.alt !== currentNode.attrs?.alt;
      currentNode = updatedNode;
      if (pathChanged || altChanged) syncImage(currentNode);
      return true;
    },
  };
}

export function buildCustomNodes(Node, Mark, katex) {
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
      return ({ node, getPos, editor }) =>
        createMathNodeView({ node, getPos, editor, katex, displayMode: false });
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
      return ({ node, getPos, editor }) =>
        createMathNodeView({ node, getPos, editor, katex, displayMode: true });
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
      return ({ node }) => createContentImageNodeView({ node });
    },
  });

  return { Subscript, Superscript, MathInline, MathBlock, ContentImage };
}
