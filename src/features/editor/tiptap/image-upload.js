// src/features/editor/tiptap/image-upload.js — Kiểm tra an toàn & tải ảnh lên bucket content-images cho TipTap.
import { getMe } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { isSafeStoragePath } from '../doc.js';
import { markdownToDoc } from '../markdown-bridge.js';
import { showToast } from '../../../ui/toast.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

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
  const rawPath = `${me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const safePath = isSafeStoragePath(rawPath);
  if (!safePath) {
    throw new Error('Đường dẫn tệp ảnh không hợp lệ.');
  }

  const { error } = await sb.storage.from('content-images').upload(safePath, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw error;
  return safePath;
}

export function bindEditorImageUpload(fileInput, { getViewMode, editor, mdArea, onMarkdownInserted }) {
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      showToast('Đang tải ảnh lên...');
      const path = await uploadContentImage(file);
      const safePath = isSafeStoragePath(path);
      if (!safePath) throw new Error('Đường dẫn ảnh không hợp lệ.');
      const alt = file.name.replace(/\.[^.]+$/, '');
      if (getViewMode() === 'markdown') {
        const snippet = `\n![${alt.replace(/[\[\]]/g, '')}](kv-img:${safePath})\n`;
        const start = mdArea.selectionStart ?? mdArea.value.length;
        const end = mdArea.selectionEnd ?? mdArea.value.length;
        mdArea.value = mdArea.value.slice(0, start) + snippet + mdArea.value.slice(end);
        onMarkdownInserted?.(markdownToDoc(mdArea.value));
      } else {
        editor
          .chain()
          .focus()
          .insertContent({
            type: 'image',
            attrs: { path: safePath, alt },
          })
          .run();
      }
      showToast('Đã chèn ảnh vào bài.');
    } catch (err) {
      showToast(typeof err?.message === 'string' && !err.code ? err.message : translateError(err));
    }
  });
}
