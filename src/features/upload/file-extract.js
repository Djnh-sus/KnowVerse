// src/features/upload/file-extract.js — Trích văn bản từ .md / .txt / .html / .docx / .json & chia đoạn ≤ 12.000 ký tự.
import { detectAndParseJsonInput } from './structure-scanner.js';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_CHARS = 60000;
export const MAX_CHUNK_CHARS = 12000;
export const MAX_CHUNKS = 5;

function detectUnderlinedOrMarkedOption(el) {
  if (!el || typeof el.querySelectorAll !== 'function') return false;
  const text = (el.textContent || '').trim();
  const optMatch = text.match(/^([A-F])[.)]\s+/);
  if (!optMatch) return false;
  const labelToken = optMatch[1];

  // Trong Word (.docx), giáo viên hay gạch chân (<u>) hoặc bôi đậm riêng nhãn A./B./C./D. đáp án đúng
  const emphasized = el.querySelectorAll('u, mark');
  for (const node of emphasized) {
    const t = (node.textContent || '').trim();
    if (new RegExp(`^${labelToken}[.)]?\\b`).test(t) || t === text) {
      return true;
    }
  }
  return false;
}

export function extractTextFromHtml(htmlString, { preserveAnswerClues = false } = {}) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(htmlString || ''), 'text/html');
  doc.querySelectorAll('script, style, iframe, object, embed, noscript, svg').forEach((el) => el.remove());

  const blocks = [];
  const blockTags = new Set([
    'P',
    'DIV',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'LI',
    'TR',
    'BLOCKQUOTE',
    'PRE',
    'SECTION',
    'ARTICLE',
  ]);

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
      let line = inner.join('').replace(/[ \t]+/g, ' ').trim();
      if (!line) return;

      if (tag === 'H1' || tag === 'H2') {
        if (!/^#{1,3}\s+/.test(line)) line = `## ${line}`;
      } else if (tag === 'H3' || tag === 'H4') {
        if (!/^#{1,3}\s+/.test(line)) line = `### ${line}`;
      } else if (preserveAnswerClues && detectUnderlinedOrMarkedOption(node) && !line.startsWith('*')) {
        line = `*${line}`;
      }

      blocks.push(line);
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
  return blocks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function extractFromFile(file, selectedKind) {
  if (!file) throw new Error('Chưa chọn tệp.');
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('Tệp quá lớn (tối đa 2 MB).');
  }

  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const baseTitle = file.name.replace(/\.[^.]+$/, '');

  // Loại artifact (HTML tương tác): không dùng AI, nhận nguyên file <= 200.000 ký tự
  if (selectedKind === 'artifact') {
    if (!['html', 'htm'].includes(ext)) {
      throw new Error('Nội dung HTML tương tác chỉ nhận tệp .html hoặc .htm.');
    }
    const html = await file.text();
    if (html.length > 200000) {
      throw new Error('File HTML quá lớn (tối đa 200.000 ký tự).');
    }
    return { mode: 'artifact', html, title: baseTitle };
  }

  if (ext === 'json') {
    const raw = await file.text();
    const parsed = detectAndParseJsonInput(raw, selectedKind);
    if (parsed.matched) {
      if (parsed.mode === 'direct_doc') {
        return {
          mode: 'direct_doc',
          title: parsed.title || baseTitle,
          doc: parsed.doc,
          rawText: raw,
          diagnostics: parsed.diagnostics,
        };
      }
      if (parsed.mode === 'direct_quiz') {
        return {
          mode: 'direct_quiz',
          title: parsed.title || baseTitle,
          questions: parsed.questions,
          rawItems: parsed.rawItems || [],
          rawText: raw,
          diagnostics: parsed.diagnostics,
        };
      }
    }
    throw new Error('Tệp .json không chứa bài viết hợp lệ hoặc danh sách câu hỏi có thể nhận diện.');
  }

  if (ext === 'md' || ext === 'txt') {
    const text = (await file.text()).trim();
    // Nếu người dùng lưu JSON trong file .txt/.md cũng tự nhận diện luôn
    const jsonHit = detectAndParseJsonInput(text, selectedKind);
    if (jsonHit.matched) {
      if (jsonHit.mode === 'direct_doc') {
        return { mode: 'direct_doc', title: jsonHit.title || baseTitle, doc: jsonHit.doc, rawText: text, diagnostics: jsonHit.diagnostics };
      }
      if (jsonHit.mode === 'direct_quiz') {
        return {
          mode: 'direct_quiz',
          title: jsonHit.title || baseTitle,
          questions: jsonHit.questions,
          rawItems: jsonHit.rawItems || [],
          rawText: text,
          diagnostics: jsonHit.diagnostics,
        };
      }
    }
    return { mode: 'text', text, title: baseTitle };
  }

  if (ext === 'html' || ext === 'htm') {
    const html = await file.text();
    if (selectedKind === 'summary') {
      if (html.length > 200000) {
        throw new Error('File HTML quá lớn (tối đa 200.000 ký tự).');
      }
      return { mode: 'artifact', html, title: baseTitle };
    }
    const text = extractTextFromHtml(html, { preserveAnswerClues: selectedKind === 'quiz' });
    const hasInteractiveTags = /<(script|canvas|svg|style)\b/i.test(html);
    return { mode: 'text', text, hasInteractiveTags, title: baseTitle };
  }

  if (ext === 'docx') {
    const arrayBuffer = await file.arrayBuffer();
    const mammothMod = await import('mammoth');
    const mammoth = mammothMod.default || mammothMod;
    const res = await mammoth.convertToHtml({ arrayBuffer });
    const text = extractTextFromHtml(res?.value || '', { preserveAnswerClues: selectedKind === 'quiz' });
    return { mode: 'text', text, title: baseTitle };
  }

  throw new Error('Định dạng tệp chưa hỗ trợ. Hãy chọn .md, .txt, .html, .docx hoặc .json.');
}

export function chunkText(rawText, maxChars = MAX_CHUNK_CHARS, maxParts = MAX_CHUNKS) {
  const clean = String(rawText || '').replace(/\r\n?/g, '\n').trim();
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
