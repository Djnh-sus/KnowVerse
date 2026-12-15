// src/features/upload/file-extract.js — Trích văn bản từ .md / .txt / .html / .docx / .json & chia đoạn ≤ 12.000 ký tự.
// Bảo toàn định dạng **đậm**, *nghiêng*, ++gạch chân++, ~sub~, ^sup^ và bảng GFM (giữ nguyên ô trống) trên cả .docx lẫn .html.
import { detectAndParseJsonInput } from './structure-scanner.js';
import {
  extractQuizFromDocxWithMeta,
  extractDocumentFromDocxWithMeta,
} from './docx-clues.js';
import { isAnswerKeyHeadingLine } from './answer-key-parser.js';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_CHARS = 60000;
export const MAX_CHUNK_CHARS = 12000;
export const MAX_CHUNKS = 5;

function isHtmlColorHighlight(styleStr) {
  const m = String(styleStr || '').match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
  if (!m) return false;
  const val = m[1].trim().toLowerCase();
  if (!val || val === 'black' || val === 'inherit' || val === 'initial' || val === 'currentcolor' || val === '#000' || val === '#000000') {
    return false;
  }
  if (/^(?:red|crimson|firebrick|darkred|blue|navy|green|teal|orange|purple|magenta)$/.test(val)) return true;
  const hex = val.match(/^#([0-9a-f]{6})$/);
  if (hex) {
    const r = parseInt(hex[1].slice(0, 2), 16);
    const g = parseInt(hex[1].slice(2, 4), 16);
    const b = parseInt(hex[1].slice(4, 6), 16);
    return Math.max(r, g, b) - Math.min(r, g, b) >= 38 && Math.min(r, g, b) <= 215;
  }
  const rgb = val.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
  if (rgb) {
    const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    return Math.max(r, g, b) - Math.min(r, g, b) >= 38 && Math.min(r, g, b) <= 215;
  }
  return false;
}

function inspectHtmlOptionClue(el, plainLine) {
  if (!el || typeof el.querySelectorAll !== 'function') return null;
  const text = String(plainLine || el.textContent || '').trim();
  const optMatch = text.match(/^\*?\s*([A-F])[.)]\s+/);
  if (!optMatch) return null;
  const labelToken = optMatch[1];
  const labelRe = new RegExp(`^\\*?\\s*${labelToken}(?:[.)]|\\b)`);

  const hasMatchInNodes = (selector, checkFull = false) => {
    const nodes = el.querySelectorAll(selector);
    for (const node of nodes) {
      const t = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (checkFull) {
        if (t.length >= text.length * 0.85) return true;
      } else if (labelRe.test(t) || t === labelToken || t === text) {
        return true;
      }
    }
    return false;
  };

  let color = isHtmlColorHighlight(el.getAttribute?.('style'));
  if (!color) {
    const styled = el.querySelectorAll('[style],[color]');
    for (const node of styled) {
      const t = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t || (!labelRe.test(t) && t !== labelToken && t.length < text.length * 0.5)) continue;
      if (isHtmlColorHighlight(node.getAttribute?.('style')) || isHtmlColorHighlight(`color:${node.getAttribute?.('color') || ''}`)) {
        color = true;
        break;
      }
    }
  }

  const underlineLabel = hasMatchInNodes('u', false);
  const underlineFull = hasMatchInNodes('u', true);

  return {
    label: labelToken,
    highlight: hasMatchInNodes('mark'),
    color,
    underline: underlineLabel || underlineFull,
    underlineFull,
    boldLabel: hasMatchInNodes('strong, b'),
    boldFull: hasMatchInNodes('strong, b', true),
  };
}

function stripUnderlineFromHtmlOptionLine(line, fullBody = false) {
  let s = String(line || '');
  // Gỡ ++ trên nhãn phương án: ++B.++ -> B.
  s = s.replace(/^(\*?\s*)\+\+([A-F][.)])\+\+/, '$1$2');
  s = s.replace(/^(\*?\s*)\+\+([A-F][.)]\s*[\s\S]+)\+\+$/, fullBody ? '$1$2' : '$1$2');
  if (fullBody) {
    s = s.replace(/^(\*?\s*[A-F][.)]\s+)\+\+([\s\S]+)\+\+$/, '$1$2');
  }
  return s;
}

function resolveHtmlOptionClues(entries) {
  const out = [];
  let group = [];

  const flush = () => {
    if (!group.length) return;
    let matchedTier = null;
    if (group.length >= 2 && !group.some((o) => /^\*\s*[A-F][.)]/.test(o.line))) {
      const tiers = ['highlight', 'color', 'underline'];
      for (const tier of tiers) {
        const hits = group.filter((o) => o.clue?.[tier] === true);
        if (hits.length === 1) {
          hits[0].marked = true;
          matchedTier = tier;
          break;
        }
      }
    }
    for (const o of group) {
      let line = o.line;
      if (o.marked && matchedTier === 'underline') {
        line = stripUnderlineFromHtmlOptionLine(line, Boolean(o.clue?.underlineFull));
      }
      out.push(o.marked && !line.startsWith('*') ? `*${line}` : line);
    }
    group = [];
  };

  for (const item of entries) {
    if (item.clue) {
      if (item.clue.label === 'A' && group.length >= 2) flush();
      group.push({ ...item, marked: false });
    } else {
      flush();
      out.push(item.line);
    }
  }
  flush();
  return out;
}

function wrapMarkHoistingSpaces(innerText, openMark, closeMark = openMark) {
  const s = String(innerText || '');
  const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const lead = m ? m[1] : '';
  const core = m ? m[2] : s;
  const trail = m ? m[3] : '';
  if (!core) return s;
  return `${lead}${openMark}${core}${closeMark}${trail}`;
}

function serializeHtmlInlineNode(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.textContent || '';
  if (node.nodeType !== 1) return '';
  const tag = node.tagName;
  if (tag === 'BR') return '\n';

  let inner = '';
  for (const ch of node.childNodes) {
    inner += serializeHtmlInlineNode(ch);
  }
  if (!inner) return '';

  if (tag === 'STRONG' || tag === 'B') return wrapMarkHoistingSpaces(inner, '**');
  if (tag === 'EM' || tag === 'I') return wrapMarkHoistingSpaces(inner, '*');
  if (tag === 'U') return wrapMarkHoistingSpaces(inner, '++');
  if (tag === 'CODE') return wrapMarkHoistingSpaces(inner, '`');
  if (tag === 'SUB') {
    const t = inner.trim();
    return t && !/\s/.test(t) && t.length <= 24 ? wrapMarkHoistingSpaces(inner, '~') : inner;
  }
  if (tag === 'SUP') {
    const t = inner.trim();
    return t && !/\s/.test(t) && t.length <= 24 ? wrapMarkHoistingSpaces(inner, '^') : inner;
  }
  return inner;
}

function escapePipeForCell(text) {
  return String(text || '').replace(/\|/g, '\\|');
}

function emitHtmlTable(tableEl, blockEntries, { preserveAnswerClues, afterAnswerKeyHeading }) {
  const trs = [...tableEl.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')];
  if (!trs.length) return;

  // Kiểm tra bảng lưới phương án (1x4, 2x2...) khi đang đọc đề
  if (preserveAnswerClues && !afterAnswerKeyHeading) {
    let optCells = 0;
    let nonEmpty = 0;
    const cellNodes = [];
    for (const tr of trs) {
      for (const cell of tr.children) {
        if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
        const plain = (cell.textContent || '').replace(/\s+/g, ' ').trim();
        if (!plain) continue;
        nonEmpty += 1;
        cellNodes.push(cell);
        if (/^(?:\*?\s*[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))\s+/i.test(plain)) optCells += 1;
      }
    }
    if (nonEmpty >= 2 && optCells >= 2 && optCells / nonEmpty >= 0.5) {
      for (const cell of cellNodes) {
        const plain = (cell.textContent || '').replace(/\s+/g, ' ').trim();
        const md = serializeHtmlInlineNode(cell).replace(/[ \t]+/g, ' ').trim();
        if (md) {
          blockEntries.push({ line: md, clue: inspectHtmlOptionClue(cell, plain) });
        }
      }
      return;
    }
  }

  // Xây dựng ma trận ô bảo toàn tuyệt đối ô trống & colspan
  const expandedRows = [];
  let maxCols = 0;
  for (const tr of trs) {
    const rowCells = [];
    for (const cell of tr.children) {
      if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
      const cs = Math.max(1, Math.min(20, Number(cell.getAttribute('colspan')) || 1));
      const md = serializeHtmlInlineNode(cell)
        .replace(/\u00a0/g, ' ')
        .replace(/\s*\n+\s*/g, '<br>')
        .replace(/[ \t]+/g, ' ')
        .trim();
      rowCells.push(afterAnswerKeyHeading ? md.replace(/<br>/g, ' ') : escapePipeForCell(md));
      for (let k = 1; k < cs; k += 1) rowCells.push('');
    }
    if (rowCells.some(Boolean)) {
      maxCols = Math.max(maxCols, rowCells.length);
      expandedRows.push(rowCells);
    }
  }

  if (!expandedRows.length) return;
  if (maxCols <= 1) {
    for (const r of expandedRows) {
      if (r[0]) blockEntries.push({ line: r[0], clue: null });
    }
    return;
  }

  const colCount = Math.min(20, maxCols);
  const pad = (r) => {
    const out = r.slice(0, colCount);
    while (out.length < colCount) out.push('');
    return out;
  };

  if (afterAnswerKeyHeading) {
    for (const r of expandedRows) {
      blockEntries.push({ line: `| ${pad(r).join(' | ')} |`, clue: null });
    }
    return;
  }

  // Bảng dữ liệu thật -> GFM pipe table hợp lệ
  const header = pad(expandedRows[0]);
  blockEntries.push({ line: `| ${header.join(' | ')} |`, clue: null });
  blockEntries.push({ line: `| ${header.map(() => '---').join(' | ')} |`, clue: null });
  for (let i = 1; i < expandedRows.length; i += 1) {
    blockEntries.push({ line: `| ${pad(expandedRows[i]).join(' | ')} |`, clue: null });
  }
}

export function extractTextFromHtml(htmlString, { preserveAnswerClues = false } = {}) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(htmlString || ''), 'text/html');
  doc.querySelectorAll('script, style, iframe, object, embed, noscript, svg').forEach((el) => el.remove());

  const blockEntries = [];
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
    'BLOCKQUOTE',
    'PRE',
    'SECTION',
    'ARTICLE',
  ]);
  let afterAnswerKeyHeading = false;
  let sawQuestion = false;

  function walk(node, buf) {
    if (!node) return;
    if (node.nodeType === 3) {
      buf.push(node.textContent || '');
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (tag === 'BR') {
      buf.push('\n');
      return;
    }
    if (tag === 'TABLE') {
      emitHtmlTable(node, blockEntries, { preserveAnswerClues, afterAnswerKeyHeading });
      return;
    }
    if (tag === 'TR') {
      const cells = [...node.children].map((c) =>
        serializeHtmlInlineNode(c).replace(/\s+/g, ' ').trim()
      );
      if (cells.some(Boolean)) {
        blockEntries.push({ line: `| ${cells.join(' | ')} |`, clue: null });
      }
      return;
    }
    if (blockTags.has(tag)) {
      // Nếu container chứa block con (vd DIV bọc nhiều P/TABLE), duyệt đệ quy xuống con để không làm phẳng bảng
      const hasNestedBlock = [...node.children].some((c) => blockTags.has(c.tagName) || c.tagName === 'TABLE' || c.tagName === 'UL' || c.tagName === 'OL');
      if (hasNestedBlock) {
        for (const ch of node.childNodes) walk(ch, buf);
        return;
      }

      const plainText = (node.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
      let line = serializeHtmlInlineNode(node).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
      if (!line) return;

      if (sawQuestion && isAnswerKeyHeadingLine(plainText)) afterAnswerKeyHeading = true;
      if (/^(?:câu|bài|question)\s*\d+/i.test(plainText)) sawQuestion = true;

      let clue = null;
      if (tag === 'H1' || tag === 'H2') {
        if (!/^#{1,3}\s+/.test(line)) line = `## ${line.replace(/^\*\*|\*\*$/g, '')}`;
      } else if (tag === 'H3' || tag === 'H4') {
        if (!/^#{1,3}\s+/.test(line)) line = `### ${line.replace(/^\*\*|\*\*$/g, '')}`;
      } else if (preserveAnswerClues && !afterAnswerKeyHeading) {
        clue = inspectHtmlOptionClue(node, plainText);
      }

      blockEntries.push({ line, clue });
      return;
    }
    if (tag === 'STRONG' || tag === 'B' || tag === 'EM' || tag === 'I' || tag === 'U' || tag === 'SUB' || tag === 'SUP' || tag === 'CODE') {
      buf.push(serializeHtmlInlineNode(node));
      return;
    }
    for (const ch of node.childNodes) walk(ch, buf);
  }

  const rootBuf = [];
  if (doc.body) {
    for (const ch of doc.body.childNodes) walk(ch, rootBuf);
  }
  const leftover = rootBuf.join('').replace(/[ \t]+/g, ' ').trim();
  if (leftover) blockEntries.push({ line: leftover, clue: null });
  const blocks = preserveAnswerClues ? resolveHtmlOptionClues(blockEntries) : blockEntries.map((e) => e.line);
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
      throw new Error('Tệp HTML quá lớn (tối đa 200.000 ký tự).');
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
        throw new Error('Tệp HTML quá lớn (tối đa 200.000 ký tự).');
      }
      return { mode: 'artifact', html, title: baseTitle };
    }
    const text = extractTextFromHtml(html, { preserveAnswerClues: selectedKind === 'quiz' });
    const hasInteractiveTags = /<(script|canvas|svg|style)\b/i.test(html);
    return { mode: 'text', text, hasInteractiveTags, title: baseTitle };
  }

  if (ext === 'docx') {
    const arrayBuffer = await file.arrayBuffer();
    if (selectedKind === 'quiz') {
      const xmlRes = await extractQuizFromDocxWithMeta(arrayBuffer);
      if (xmlRes?.text && xmlRes.text.trim()) {
        return {
          mode: 'text',
          text: xmlRes.text,
          title: baseTitle,
          tables: xmlRes.tables || [],
          mathtypeWarnings: xmlRes.diagnostics?.mathtypeWarnings || [],
          diagnostics: xmlRes.diagnostics || {},
        };
      }
    } else {
      const docRes = await extractDocumentFromDocxWithMeta(arrayBuffer);
      if (docRes?.text && docRes.text.trim()) {
        return {
          mode: 'text',
          text: docRes.text,
          title: baseTitle,
          mathtypeWarnings: docRes.diagnostics?.mathtypeWarnings || [],
          diagnostics: docRes.diagnostics || {},
        };
      }
    }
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
