// src/features/upload/file-extract.js — Trích văn bản từ .md / .txt / .html / .docx / .json & chia đoạn ≤ 12.000 ký tự.
import { sanitizeDoc } from '../editor/doc.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_CHARS = 60000;
export const MAX_CHUNK_CHARS = 12000;
export const MAX_CHUNKS = 5;

export function extractTextFromHtml(htmlString) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(htmlString || ''), 'text/html');
  doc.querySelectorAll('script, style, iframe, object, embed, noscript, svg').forEach((el) => el.remove());

  const blocks = [];
  const blockTags = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TR', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE']);

  function walk(node, buf) {
    if (!node) return;
    if (node.nodeType === Node.TEXT_NODE) {
      buf.push(node.textContent || '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName;
    if (tag === 'BR') {
      buf.push('\n');
      return;
    }
    if (tag === 'TR') {
      const cells = [...node.children].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
      const line = cells.filter(Boolean).join(' | ');
      if (line) blocks.push(line);
      return;
    }
    if (blockTags.has(tag)) {
      const inner = [];
      for (const ch of node.childNodes) walk(ch, inner);
      const line = inner.join('').replace(/[ \t]+/g, ' ').trim();
      if (line) blocks.push(line);
      return;
    }
    for (const ch of node.childNodes) walk(ch, buf);
  }

  const rootBuf = [];
  if (doc.body) {
    for (const ch of doc.body.childNodes) walk(ch, rootBuf);
  }
  const leftover = rootBuf.join('').replace(/[ \t]+/g, ' ').trim();
  if (leftover) blocks.push(leftover);
  return blocks.join('\n\n').trim();
}

export async function extractFromFile(file, selectedKind) {
  if (!file) throw new Error('Chưa chọn tệp.');
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('Tệp quá lớn (tối đa 2 MB).');
  }

  const ext = (file.name.split('.').pop() || '').toLowerCase();

  // Loại artifact (HTML tương tác): không dùng AI, nhận nguyên file <= 200.000 ký tự
  if (selectedKind === 'artifact') {
    if (!['html', 'htm'].includes(ext)) {
      throw new Error('Nội dung HTML tương tác chỉ nhận tệp .html hoặc .htm.');
    }
    const html = await file.text();
    if (html.length > 200000) {
      throw new Error('File HTML quá lớn (tối đa 200.000 ký tự).');
    }
    return { mode: 'artifact', html, title: file.name.replace(/\.[^.]+$/, '') };
  }

  if (ext === 'json') {
    const raw = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('Tệp .json không đúng định dạng JSON.');
    }
    if (parsed?.type === 'doc' && Array.isArray(parsed.content)) {
      return {
        mode: 'direct_doc',
        title: file.name.replace(/\.[^.]+$/, ''),
        doc: sanitizeDoc(parsed),
      };
    }
    const qArr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : null;
    if (qArr && qArr.length > 0) {
      return {
        mode: 'direct_quiz',
        title: parsed?.title || file.name.replace(/\.[^.]+$/, ''),
        questions: qArr.slice(0, 200).map((q, i) => normalizeIncomingQuestion(q, i)),
      };
    }
    throw new Error('Tệp .json không khớp định dạng bài viết (type: "doc") hoặc mảng câu hỏi của KnowVerse.');
  }

  if (ext === 'md' || ext === 'txt') {
    const text = await file.text();
    return { mode: 'text', text: text.trim(), title: file.name.replace(/\.[^.]+$/, '') };
  }

  if (ext === 'html' || ext === 'htm') {
    const html = await file.text();
    if (selectedKind === 'summary') {
      if (html.length > 200000) {
        throw new Error('File HTML quá lớn (tối đa 200.000 ký tự).');
      }
      return { mode: 'artifact', html, title: file.name.replace(/\.[^.]+$/, '') };
    }
    const text = extractTextFromHtml(html);
    const hasInteractiveTags = /<(script|canvas|svg|style)\b/i.test(html);
    return { mode: 'text', text, hasInteractiveTags, title: file.name.replace(/\.[^.]+$/, '') };
  }

  if (ext === 'docx') {
    const arrayBuffer = await file.arrayBuffer();
    const mammothMod = await import('mammoth');
    const mammoth = mammothMod.default || mammothMod;
    const res = await mammoth.convertToHtml({ arrayBuffer });
    const text = extractTextFromHtml(res?.value || '');
    return { mode: 'text', text, title: file.name.replace(/\.[^.]+$/, '') };
  }

  throw new Error('Định dạng tệp chưa hỗ trợ. Hãy chọn .md, .txt, .html, .docx hoặc .json.');
}

export function chunkText(rawText, maxChars = MAX_CHUNK_CHARS, maxParts = MAX_CHUNKS) {
  const clean = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const paragraphs = clean.split(/\n{2,}/);
  const chunks = [];
  let current = '';

  const pushPiece = (piece) => {
    if (!piece) return;
    if (!current) {
      current = piece;
    } else if (current.length + 2 + piece.length <= maxChars) {
      current += `\n\n${piece}`;
    } else {
      chunks.push(current);
      current = piece;
    }
  };

  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      pushPiece(para);
    } else {
      let rest = para;
      while (rest.length > maxChars) {
        let cut = rest.lastIndexOf('\n', maxChars);
        if (cut < maxChars * 0.5) cut = rest.lastIndexOf(' ', maxChars);
        if (cut < maxChars * 0.5) cut = maxChars;
        pushPiece(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) pushPiece(rest);
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, maxParts);
}
