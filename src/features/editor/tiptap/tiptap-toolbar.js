// src/features/editor/tiptap/tiptap-toolbar.js — Thanh công cụ định dạng, thanh thao tác bảng & chuyển chế độ cho TipTap.
import { h } from '../../../ui/dom.js';
import { openMathPrompt } from './math-prompt-modal.js';
import { openLinkPrompt } from './link-prompt-modal.js';

function populateTableBar(tableBar, editor, syncActiveButtons) {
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

  return tableActionButtons;
}

export function mountTipTapToolbar({ toolbar, tableBar, editor, katex, fileInput, getViewMode, setViewMode }) {
  const tbButtons = [];
  const formatButtons = [];

  const syncActiveButtons = () => {
    for (const item of tbButtons) {
      if (typeof item.isActiveFn === 'function') {
        item.btn.classList.toggle('is-active', Boolean(item.isActiveFn()));
      }
    }
    const disableFmt = getViewMode() !== 'visual';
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
  };

  const tableActionButtons = populateTableBar(tableBar, editor, syncActiveButtons);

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

  addBtn(
    'Liên kết',
    'Chèn hoặc sửa liên kết (http/https)',
    async () => {
      const prev = editor.getAttributes('link')?.href || '';
      const nextHref = await openLinkPrompt({ initialHref: prev });
      if (nextHref === null) return;
      if (!nextHref) {
        editor.chain().focus().unsetLink().run();
        return;
      }
      editor.chain().focus().setLink({ href: nextHref }).run();
    },
    () => editor.isActive('link')
  );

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
      if (getViewMode() === 'preview') setViewMode('visual');
      fileInput.click();
    },
    null,
    { formatOnly: false }
  );

  // Nhóm chuyển chế độ: Trực quan (Word) <-> Markdown <-> Xem trước
  toolbar.appendChild(h('span', { style: { flex: '1 1 8px' } }));
  addBtn('Trực quan', 'Chế độ soạn trực quan kiểu Word', () => setViewMode('visual'), () => getViewMode() === 'visual', { formatOnly: false });
  addBtn('Markdown', 'Chế độ soạn trực tiếp cú pháp Markdown', () => setViewMode('markdown'), () => getViewMode() === 'markdown', { formatOnly: false });
  addBtn('Xem trước', 'Xem trước hiển thị thực tế', () => setViewMode('preview'), () => getViewMode() === 'preview', { formatOnly: false });

  syncActiveButtons();
  return { syncActiveButtons };
}
