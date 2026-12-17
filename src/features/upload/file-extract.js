// src/features/upload/file-extract.js — Trích văn bản từ .md / .txt / .html / .docx / .json & chia đoạn ≤ 12.000 ký tự.
// Bảo toàn định dạng **đậm**, *nghiêng*, ++gạch chân++, ~sub~, ^sup^ và bảng GFM (giữ nguyên ô trống) trên cả .docx lẫn .html.
import { detectAndParseJsonInput } from './scanner/json-importer.js';
import {
  extractQuizFromDocxWithMeta,
  extractDocumentFromDocxWithMeta,
} from './docx-clues.js';
import { isAnswerKeyHeadingLine } from './answer-key/key-set.js';
import { buildGfmTableLines } from './shared/quiz-tokens.js';
import {
  makePendingImagePlaceholder,
  sanitizeImageAlt,
  decodeDataImageUri,
  uploadExtractedImagesAndReplace,
} from './image-import.js';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_MEDIA_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_CHARS = 120000;
export const MAX_CHUNK_CHARS = 12000;
export const MAX_CHUNKS = 10;

const NAMED_COLOR_HEX = {
  red: 'FF0000',
  crimson: 'DC143C',
  firebrick: 'B22222',
  darkred: '8B0000',
  blue: '0000FF',
  navy: '000080',
  green: '008000',
  teal: '008080',
  orange: 'FFA500',
  purple: '800080',
  magenta: 'FF00FF',
};

function extractHtmlColorHex(styleStr) {
  const m = String(styleStr || '').match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
  if (!m) return '';
  const val = m[1].trim().toLowerCase();
  if (!val || val === 'black' || val === 'inherit' || val === 'initial' || val === 'currentcolor' || val === '#000' || val === '#000000') {
    return '';
  }
  if (NAMED_COLOR_HEX[val]) return NAMED_COLOR_HEX[val];
  const hex3 = val.match(/^#([0-9a-f]{3})$/);
  if (hex3) {
    const s = hex3[1];
    return `${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`.toUpperCase();
  }
  const hex6 = val.match(/^#([0-9a-f]{6})$/);
  if (hex6) {
    const r = parseInt(hex6[1].slice(0, 2), 16);
    const g = parseInt(hex6[1].slice(2, 4), 16);
    const b = parseInt(hex6[1].slice(4, 6), 16);
    if (Math.max(r, g, b) - Math.min(r, g, b) >= 38 && Math.min(r, g, b) <= 215) {
      return hex6[1].toUpperCase();
    }
    return '';
  }
  const rgb = val.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
  if (rgb) {
    const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (Math.max(r, g, b) - Math.min(r, g, b) >= 38 && Math.min(r, g, b) <= 215) {
      return [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase();
    }
  }
  return '';
}

function inspectHtmlOptionClue(el, plainLine) {
  if (!el || typeof el.querySelectorAll !== 'function') return null;
  const text = String(plainLine || el.textContent || '').trim();
  const optMatch = text.match(/^\*?\s*([A-F])[.)](?:\s+|$)/);
  if (!optMatch) return null;
  const labelToken = optMatch[1];
  const labelRe = new RegExp(`^\\*?\\s*${labelToken}(?:[.)]|\\b)`);

  const hasMatchInNodes = (selector, checkFull = false) => {
    const nodes = el.querySelectorAll(selector);
    for (const node of nodes) {
      const t = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (checkFull) {
        if (t.length >= text.length * 0.68) return true;
      } else if (labelRe.test(t) || t === labelToken || t === text) {
        return true;
      }
    }
    return false;
  };

  let colorHex = extractHtmlColorHex(el.getAttribute?.('style'));
  if (!colorHex) {
    const styled = el.querySelectorAll('[style],[color]');
    for (const node of styled) {
      const t = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t || (!labelRe.test(t) && t !== labelToken && t.length < text.length * 0.45)) continue;
      const hitHex =
        extractHtmlColorHex(node.getAttribute?.('style')) ||
        extractHtmlColorHex(`color:${node.getAttribute?.('color') || ''}`);
      if (hitHex) {
        colorHex = hitHex;
        break;
      }
    }
  }

  const underlineLabel = hasMatchInNodes('u', false);
  const underlineFull = hasMatchInNodes('u', true);

  return {
    label: labelToken,
    highlight: hasMatchInNodes('mark'),
    color: Boolean(colorHex),
    colorHex,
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
      const hlHits = group.filter((o) => o.clue?.highlight === true);
      if (hlHits.length === 1) {
        hlHits[0].marked = true;
        matchedTier = 'highlight';
      }
      if (!matchedTier) {
        const buckets = new Map();
        for (const o of group) {
          const k = o.clue?.colorHex || 'DEFAULT';
          const arr = buckets.get(k) || [];
          arr.push(o);
          buckets.set(k, arr);
        }
        if (buckets.size === 2) {
          let uniqueOpt = null;
          let maj = 0;
          for (const [k, arr] of buckets.entries()) {
            if (arr.length === 1 && k !== 'DEFAULT') uniqueOpt = arr[0];
            else if (arr.length >= 2) maj = arr.length;
          }
          if (uniqueOpt && maj >= group.length - 1) {
            uniqueOpt.marked = true;
            matchedTier = 'color';
          }
        }
      }
      if (!matchedTier) {
        const ulHits = group.filter((o) => o.clue?.underline === true);
        if (ulHits.length === 1) {
          ulHits[0].marked = true;
          matchedTier = 'underline';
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

function pushHtmlImagePlaceholder(imgEl, extractedImages) {
  if (!imgEl || !Array.isArray(extractedImages)) return '';
  const src = String(imgEl.getAttribute?.('src') || '').trim();
  if (!src || !/^data:image\//i.test(src)) return '';
  const decoded = decodeDataImageUri(src);
  if (!decoded) return '';
  const idx = extractedImages.length + 1;
  const placeholder = makePendingImagePlaceholder(idx);
  const alt = sanitizeImageAlt(imgEl.getAttribute?.('alt') || imgEl.getAttribute?.('title'), 'Hình minh họa');
  extractedImages.push({
    placeholder,
    dedupeKey: decoded.dedupeKey,
    alt,
    mimeType: decoded.mimeType,
    fileName: `html-image-${idx}.${decoded.ext || 'png'}`,
    bytes: decoded.bytes,
    oversize: Boolean(decoded.oversize),
  });
  return ` ${placeholder} `;
}

function serializeHtmlInlineNode(node, extractedImages = null) {
  if (!node) return '';
  if (node.nodeType === 3) return node.textContent || '';
  if (node.nodeType !== 1) return '';
  const tag = node.tagName;
  if (tag === 'BR') return '\n';
  if (tag === 'IMG') return pushHtmlImagePlaceholder(node, extractedImages);

  let inner = '';
  for (const ch of node.childNodes) {
    inner += serializeHtmlInlineNode(ch, extractedImages);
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

function emitHtmlTable(tableEl, blockEntries, { preserveAnswerClues, afterAnswerKeyHeading, extractedImages = null }) {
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
        const hasImg = Boolean(cell.querySelector?.('img[src^="data:image/"]'));
        if (!plain && !hasImg) continue;
        nonEmpty += 1;
        cellNodes.push(cell);
        if (/^(?:\*?\s*[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))\s*/i.test(plain)) optCells += 1;
      }
    }
    if (nonEmpty >= 2 && optCells >= 2 && optCells / nonEmpty >= 0.5) {
      for (const cell of cellNodes) {
        const plain = (cell.textContent || '').replace(/\s+/g, ' ').trim();
        const md = serializeHtmlInlineNode(cell, extractedImages).replace(/[ \t]+/g, ' ').trim();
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
      const md = serializeHtmlInlineNode(cell, extractedImages)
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

  // Bảng đáp án -> pipe giữ cấu trúc; bảng dữ liệu thật -> GFM pipe table hợp lệ
  const tableLines = buildGfmTableLines(expandedRows, {
    maxCols: 20,
    plainPipeRows: afterAnswerKeyHeading,
  });
  for (const line of tableLines) {
    blockEntries.push({ line, clue: null });
  }
}

export function extractTextFromHtml(htmlString, { preserveAnswerClues = false, extractedImages = null } = {}) {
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
    'FIGURE',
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
    if (tag === 'IMG') {
      const ph = pushHtmlImagePlaceholder(node, extractedImages);
      if (ph) buf.push(ph);
      return;
    }
    if (tag === 'TABLE') {
      emitHtmlTable(node, blockEntries, { preserveAnswerClues, afterAnswerKeyHeading, extractedImages });
      return;
    }
    if (tag === 'TR') {
      const cells = [...node.children].map((c) =>
        serializeHtmlInlineNode(c, extractedImages).replace(/\s+/g, ' ').trim()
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
      let line = serializeHtmlInlineNode(node, extractedImages).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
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
      buf.push(serializeHtmlInlineNode(node, extractedImages));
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

export async function extractFromFile(file, selectedKind, options = {}) {
  if (!file) throw new Error('Chưa chọn tệp.');
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const isMediaContainer = ext === 'docx' || ext === 'html' || ext === 'htm';
  const maxBytes = isMediaContainer && selectedKind !== 'artifact' ? MAX_MEDIA_FILE_BYTES : MAX_FILE_BYTES;
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`Tệp quá lớn (tối đa ${maxMb} MB).`);
  }

  const baseTitle = file.name.replace(/\.[^.]+$/, '');
  const shouldUploadImages = options.uploadImages !== false;
  const finalizeExtractedImages = async (rawText, extractedImages) => {
    if (!shouldUploadImages || !Array.isArray(extractedImages) || !extractedImages.length) {
      return { text: rawText, imageWarnings: [], uploadedImageCount: 0 };
    }
    const { text, report } = await uploadExtractedImagesAndReplace({
      text: rawText,
      assets: extractedImages,
      onProgress: options.onImageProgress,
      signal: options.signal,
    });
    return {
      text,
      imageWarnings: report.warnings || [],
      uploadedImageCount: report.uploadedCount || 0,
    };
  };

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
    const extractedImages = [];
    const rawText = extractTextFromHtml(html, { preserveAnswerClues: selectedKind === 'quiz', extractedImages });
    const imgOut = await finalizeExtractedImages(rawText, extractedImages);
    const hasInteractiveTags = /<(script|canvas|svg|style)\b/i.test(html);
    return {
      mode: 'text',
      text: imgOut.text,
      hasInteractiveTags,
      title: baseTitle,
      imageWarnings: imgOut.imageWarnings,
      uploadedImageCount: imgOut.uploadedImageCount,
    };
  }

  if (ext === 'docx') {
    const arrayBuffer = await file.arrayBuffer();
    if (selectedKind === 'quiz') {
      const xmlRes = await extractQuizFromDocxWithMeta(arrayBuffer);
      if (xmlRes?.text && xmlRes.text.trim()) {
        const imgOut = await finalizeExtractedImages(xmlRes.text, xmlRes.extractedImages);
        return {
          mode: 'text',
          text: imgOut.text,
          title: baseTitle,
          tables: xmlRes.tables || [],
          mathtypeWarnings: xmlRes.diagnostics?.mathtypeWarnings || [],
          imageWarnings: imgOut.imageWarnings,
          uploadedImageCount: imgOut.uploadedImageCount,
          diagnostics: xmlRes.diagnostics || {},
        };
      }
    } else {
      const docRes = await extractDocumentFromDocxWithMeta(arrayBuffer);
      if (docRes?.text && docRes.text.trim()) {
        const imgOut = await finalizeExtractedImages(docRes.text, docRes.extractedImages);
        return {
          mode: 'text',
          text: imgOut.text,
          title: baseTitle,
          mathtypeWarnings: docRes.diagnostics?.mathtypeWarnings || [],
          imageWarnings: imgOut.imageWarnings,
          uploadedImageCount: imgOut.uploadedImageCount,
          diagnostics: docRes.diagnostics || {},
        };
      }
    }
    const mammothMod = await import('mammoth');
    const mammoth = mammothMod.default || mammothMod;
    const res = await mammoth.convertToHtml({ arrayBuffer });
    const extractedImages = [];
    const rawText = extractTextFromHtml(res?.value || '', { preserveAnswerClues: selectedKind === 'quiz', extractedImages });
    const imgOut = await finalizeExtractedImages(rawText, extractedImages);
    return {
      mode: 'text',
      text: imgOut.text,
      title: baseTitle,
      imageWarnings: imgOut.imageWarnings,
      uploadedImageCount: imgOut.uploadedImageCount,
    };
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
