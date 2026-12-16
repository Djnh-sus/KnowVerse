// src/features/editor/doc.js — Facade tương thích ngược cho bộ làm sạch & render nội dung TipTap JSON + KaTeX + Ảnh bucket riêng tư + Artifact sandbox.
export {
  isSafeHttpUrl,
  isSafeStoragePath,
  sanitizeLatex,
  sanitizeMarks,
  sanitizeDoc,
  extractPlainText,
} from './doc/doc-sanitize.js';

export {
  resolveStorageSignedUrl,
  renderDoc,
  renderOptionContent,
  renderArtifact,
} from './doc/doc-render.js';
