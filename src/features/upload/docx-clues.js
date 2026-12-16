// src/features/upload/docx-clues.js — Facade trích xuất đề thi & tài liệu từ .docx (XML/OMML/MathType/numbering/tables).
export {
  extractQuizFromDocxWithMeta,
  extractQuizTextFromDocx,
  extractDocumentFromDocxWithMeta,
  extractDocumentMarkdownFromDocx,
} from './docx/tables-and-extractors.js';
