// src/features/upload/docx/tables-and-extractors.js — Phân loại 3 vai trò bảng DOCX & 4 bộ trích xuất đề thi/tài liệu.
import { isAnswerKeyHeadingLine } from '../answer-key/key-set.js';
import {
  getLocalName,
  getAttr,
  directChildrenByLocal,
  firstChildByLocal,
  parseXmlDoc,
  loadOleEquationsMap,
  loadDocxImagesMap,
} from '../shared/xml-dom.js';
import { buildGfmTableLines, isStandalonePageNumberLine } from '../shared/quiz-tokens.js';
import { parseNumberingContext, resolveNumberingPrefix } from './numbering.js';
import {
  extractParagraphRuns,
  getPlainParagraphText,
  buildCharStyleMap,
  formatRunsToMarkdown,
} from './runs-and-markdown.js';
import { splitInlineSegmentsWithStyles, resolveQuestionOptionClues } from './option-clues.js';

function escapePipeOutsideMath(text) {
  const s = String(text || '');
  if (!s.includes('|')) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('$$', i)) {
      const end = s.indexOf('$$', i + 2);
      if (end > i + 2) {
        out += s.slice(i, end + 2);
        i = end + 2;
        continue;
      }
    }
    if (s[i] === '$' && s[i + 1] !== '$') {
      const end = s.indexOf('$', i + 1);
      if (end > i + 1) {
        out += s.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    if (s[i] === '|') {
      out += '\\|';
      i += 1;
      continue;
    }
    out += s[i];
    i += 1;
  }
  return out;
}

function tableLooksLikeOptionsGrid(rows, ctx) {
  let optCells = 0;
  let totalNonEmpty = 0;
  for (const tr of rows) {
    for (const tc of directChildrenByLocal(tr, 'tc')) {
      const txt = directChildrenByLocal(tc, 'p').map((p) => getPlainParagraphText(p, ctx)).filter(Boolean).join(' ').trim();
      if (!txt) continue;
      totalNonEmpty += 1;
      if (/^(?:\*?\s*[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))(?:\s+|$|\[\[KV_PENDING_IMG_)/i.test(txt)) optCells += 1;
    }
  }
  return totalNonEmpty >= 2 && optCells >= 2 && optCells / totalNonEmpty >= 0.5;
}

function tableLooksLikeExamHeaderBanner(rows, ctx) {
  if (rows.length > 6) return false;
  const joined = rows
    .flatMap((tr) =>
      directChildrenByLocal(tr, 'tc').map((tc) =>
        directChildrenByLocal(tc, 'p').map((p) => getPlainParagraphText(p, ctx)).filter(Boolean).join(' ')
      )
    )
    .join(' ')
    .trim();
  return /(?:sở\s+giáo\s+dục|sở\s+gd\s*&?\s*đt|trường\s+thpt|đề\s+kiểm\s+tra|đề\s+ôn\s+tập|họ\s+và\s+tên|họ\s+tên\s*:|thời\s+gian\s+làm\s+bài)/i.test(
    joined
  );
}

function buildStructuredParsedTable(rows, ctx, lineIndex) {
  const rawRows = [];
  for (const tr of rows) {
    const row = [];
    for (const tc of directChildrenByLocal(tr, 'tc')) {
      const tcPr = firstChildByLocal(tc, 'tcPr');
      const gsEl = tcPr ? firstChildByLocal(tcPr, 'gridSpan') : null;
      const vmEl = tcPr ? firstChildByLocal(tcPr, 'vMerge') : null;
      const colspan = Math.max(1, Number(gsEl ? getAttr(gsEl, 'val') : 1) || 1);
      const vMerge = vmEl ? (getAttr(vmEl, 'val') === 'restart' ? 'restart' : 'continue') : null;
      const paragraphs = directChildrenByLocal(tc, 'p')
        .map((p) => getPlainParagraphText(p, ctx))
        .filter(Boolean);
      row.push({
        text: paragraphs.join('\n').trim(),
        paragraphs,
        colspan,
        rowspan: 1,
        vMerge,
      });
    }
    rawRows.push(row);
  }
  return { rawRows, lineIndex };
}

function buildGfmPipeTableLines(rows, ctx) {
  const expandedRows = [];

  for (const tr of rows) {
    const rowCells = [];
    for (const tc of directChildrenByLocal(tr, 'tc')) {
      const tcPr = firstChildByLocal(tc, 'tcPr');
      const gsEl = tcPr ? firstChildByLocal(tcPr, 'gridSpan') : null;
      const colspan = Math.max(1, Math.min(20, Number(gsEl ? getAttr(gsEl, 'val') : 1) || 1));

      const paras = directChildrenByLocal(tc, 'p')
        .map((p) => {
          const runs = extractParagraphRuns(p, ctx);
          return formatRunsToMarkdown(runs, { stripLeadingPrefixMarks: false, stripUnderlineMode: 'none' });
        })
        .filter(Boolean);
      const cellMd = escapePipeOutsideMath(paras.join('<br>').replace(/\n+/g, '<br>').trim());
      rowCells.push(cellMd);
      for (let k = 1; k < colspan; k += 1) rowCells.push('');
    }
    if (rowCells.some(Boolean)) {
      expandedRows.push(rowCells);
    }
  }

  return buildGfmTableLines(expandedRows, { maxCols: 20 });
}

function pushParagraphToEntries(pEl, lineEntries, ctx) {
  const runs = extractParagraphRuns(pEl, ctx);
  if (!runs.length) return;
  const rawPlain = runs.map((r) => r.text).join('');

  // Kiểm tra Word Auto-Numbering (word/numbering.xml) và chèn tiền tố "Câu N:" / "a)" / "A."
  const autoPrefix = resolveNumberingPrefix(ctx.numCtx, pEl, rawPlain, 'quiz');
  if (autoPrefix) {
    runs.unshift({
      text: autoPrefix,
      isMath: false,
      bold: false,
      italic: false,
      underline: false,
      color: false,
      colorHex: '',
      highlight: false,
      vertAlign: '',
    });
    ctx.meta.autoNumberedCount += 1;
  }

  const { fullText, charStyles } = buildCharStyleMap(runs);
  let segStart = 0;
  for (let i = 0; i <= fullText.length; i += 1) {
    if (i === fullText.length || fullText[i] === '\n') {
      const pieceText = fullText.slice(segStart, i);
      const pieceStyles = charStyles.slice(segStart, i);
      const pieceTrim = pieceText.trim();
      if (pieceTrim && !isStandalonePageNumberLine(pieceTrim)) {
        if (!ctx.afterAnswerKeyHeading && ctx.sawQuestion && isAnswerKeyHeadingLine(pieceTrim)) {
          ctx.afterAnswerKeyHeading = true;
        }
        if (/^(?:câu|question)\s*\d+/i.test(pieceTrim)) {
          ctx.sawQuestion = true;
        }
        const segs = splitInlineSegmentsWithStyles(pieceText, pieceStyles);
        for (const s of segs) lineEntries.push(s);
      }
      segStart = i + 1;
    }
  }
}

function unwrapTableParagraphs(rows, lineEntries, ctx) {
  for (const tr of rows) {
    for (const tc of directChildrenByLocal(tr, 'tc')) {
      for (const p of directChildrenByLocal(tc, 'p')) {
        pushParagraphToEntries(p, lineEntries, ctx);
      }
    }
  }
}

function pushTableToEntries(tblEl, lineEntries, ctx) {
  const rows = directChildrenByLocal(tblEl, 'tr');
  if (!rows.length) return;

  // Vai trò (a1): Bảng chỉ có 1 cột (khung viền đoạn văn) -> unwrap trực tiếp
  const maxDirectCells = rows.reduce((mx, tr) => Math.max(mx, directChildrenByLocal(tr, 'tc').length), 0);
  if (maxDirectCells <= 1) {
    unwrapTableParagraphs(rows, lineEntries, ctx);
    return;
  }

  // Vai trò (a2): Lưới phương án (1x4, 2x2, 1x5 có ô đệm) -> unwrap để giữ manh mối đáp án XML
  if (!ctx.afterAnswerKeyHeading && tableLooksLikeOptionsGrid(rows, ctx)) {
    unwrapTableParagraphs(rows, lineEntries, ctx);
    return;
  }

  // Vai trò (a3): Bảng khung tiêu đề đầu đề (1x2 SỞ GIÁO DỤC | ĐỀ KIỂM TRA...) -> unwrap dạng văn bản thường
  if (!ctx.afterAnswerKeyHeading && !ctx.sawQuestion && tableLooksLikeExamHeaderBanner(rows, ctx)) {
    for (const tr of rows) {
      for (const tc of directChildrenByLocal(tr, 'tc')) {
        for (const p of directChildrenByLocal(tc, 'p')) {
          const txt = getPlainParagraphText(p, ctx);
          if (txt) lineEntries.push({ text: txt, preformatted: true, clue: null });
        }
      }
    }
    return;
  }

  // Vai trò (b): Bảng đáp án (sau tiêu đề ĐÁP ÁN / HƯỚNG DẪN CHẤM) -> bảo toàn cấu trúc ô + xuất pipe giữ ô trống
  if (ctx.afterAnswerKeyHeading) {
    const parsedTbl = buildStructuredParsedTable(rows, ctx, lineEntries.length);
    ctx.meta.answerKeyTables.push(parsedTbl);
    for (const r of parsedTbl.rawRows) {
      const cells = r.map((c) => c.text.replace(/\s*\n+\s*/g, ' ').trim());
      if (cells.some(Boolean)) {
        lineEntries.push({ text: `| ${cells.join(' | ')} |`, preformatted: true, clue: null });
      }
    }
    return;
  }

  // Vai trò (c): Bảng dữ liệu nội dung thật (bảng xét dấu, bảng tần số, trình tự gen...) -> GFM pipe table
  const gfmLines = buildGfmPipeTableLines(rows, ctx);
  for (const ln of gfmLines) {
    lineEntries.push({ text: ln, preformatted: true, clue: null });
  }
}

function collectQuizBodyNodes(containerEl, lineEntries, ctx, depth = 0) {
  if (!containerEl || depth > 8) return;
  for (let i = 0; i < containerEl.childNodes.length; i += 1) {
    const ch = containerEl.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const ln = getLocalName(ch);
    if (ln === 'p') {
      pushParagraphToEntries(ch, lineEntries, ctx);
    } else if (ln === 'tbl') {
      pushTableToEntries(ch, lineEntries, ctx);
    } else if (ln === 'sdt') {
      const sdtContent = firstChildByLocal(ch, 'sdtContent');
      if (sdtContent) collectQuizBodyNodes(sdtContent, lineEntries, ctx, depth + 1);
    }
  }
}

async function loadDocxPackage(arrayBuffer) {
  if (!arrayBuffer) return null;
  const jszipMod = await import('jszip');
  const JSZip = jszipMod.default || jszipMod;
  const zip = await JSZip.loadAsync(arrayBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) return null;
  const xmlStr = await docEntry.async('string');
  if (!xmlStr) return null;
  const xmlDoc = await parseXmlDoc(xmlStr);
  const root = xmlDoc?.documentElement;
  const body = root ? firstChildByLocal(root, 'body') : null;
  if (!body) return null;
  const [numCtx, oleByRelId, imageByRelId] = await Promise.all([
    parseNumberingContext(zip),
    loadOleEquationsMap(zip),
    loadDocxImagesMap(zip),
  ]);
  return { zip, body, numCtx, oleByRelId, imageByRelId };
}

/**
 * Trích xuất đề thi từ .docx kèm metadata chẩn đoán (MathType decoded/warnings, autoNumberedCount, answerKeyTables, extractedImages).
 */
export async function extractQuizFromDocxWithMeta(arrayBuffer) {
  try {
    const pkg = await loadDocxPackage(arrayBuffer);
    if (!pkg) return null;

    const ctx = {
      numCtx: pkg.numCtx,
      oleByRelId: pkg.oleByRelId,
      imageByRelId: pkg.imageByRelId,
      extractedImages: [],
      afterAnswerKeyHeading: false,
      sawQuestion: false,
      meta: {
        mathtypeDecodedCount: 0,
        mathtypeWarnings: [],
        autoNumberedCount: 0,
        answerKeyTables: [],
      },
    };

    const lineEntries = [];
    collectQuizBodyNodes(pkg.body, lineEntries, ctx, 0);

    if (!lineEntries.length) return null;
    const resolvedLines = resolveQuestionOptionClues(lineEntries);
    const out = resolvedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!out) return null;

    return {
      text: out,
      tables: ctx.meta.answerKeyTables,
      extractedImages: ctx.extractedImages,
      diagnostics: {
        mathtypeDecodedCount: ctx.meta.mathtypeDecodedCount,
        mathtypeWarnings: ctx.meta.mathtypeWarnings,
        autoNumberedCount: ctx.meta.autoNumberedCount,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Trích xuất văn bản đề thi từ tệp .docx (tương thích ngược trả string | null).
 */
export async function extractQuizTextFromDocx(arrayBuffer) {
  const res = await extractQuizFromDocxWithMeta(arrayBuffer);
  return res?.text || null;
}

function getParagraphHeadingLevel(pEl) {
  const pPr = firstChildByLocal(pEl, 'pPr');
  if (!pPr) return 0;
  const pStyle = firstChildByLocal(pPr, 'pStyle');
  const styleVal = String(getAttr(pStyle, 'val') || '').toLowerCase();
  if (/heading\s*1|title/.test(styleVal)) return 2;
  if (/heading\s*2/.test(styleVal)) return 2;
  if (/heading\s*[3-6]|subtitle/.test(styleVal)) return 3;
  return 0;
}

function isParagraphListItem(pEl) {
  const pPr = firstChildByLocal(pEl, 'pPr');
  return Boolean(pPr && firstChildByLocal(pPr, 'numPr'));
}

function pushDocumentParagraph(pEl, blocks, ctx) {
  const runs = extractParagraphRuns(pEl, ctx);
  if (!runs.length) return;
  const rawPlain = runs.map((r) => r.text).join('');
  const md = formatRunsToMarkdown(runs, { stripLeadingPrefixMarks: false, stripUnderlineMode: 'none' });
  if (!md) return;

  const hLvl = getParagraphHeadingLevel(pEl);
  if (hLvl === 2) {
    blocks.push(`## ${md.replace(/^\*\*|\*\*$/g, '')}`);
    return;
  }
  if (hLvl === 3) {
    blocks.push(`### ${md.replace(/^\*\*|\*\*$/g, '')}`);
    return;
  }
  if (isParagraphListItem(pEl)) {
    const autoPrefix = resolveNumberingPrefix(ctx.numCtx, pEl, rawPlain, 'doc');
    if (autoPrefix && /^\d+\.\s*$/.test(autoPrefix)) {
      blocks.push(`${autoPrefix}${md.replace(/^\d+[.)]\s*/, '')}`);
    } else {
      blocks.push(`- ${md.replace(/^[-*•]\s*/, '')}`);
    }
    return;
  }
  blocks.push(md);
}

function pushDocumentTable(tblEl, blocks, ctx) {
  const rows = directChildrenByLocal(tblEl, 'tr');
  const gfmLines = buildGfmPipeTableLines(rows, ctx);
  if (gfmLines.length) {
    blocks.push(gfmLines.join('\n'));
    return;
  }
  for (const tr of rows) {
    const cells = directChildrenByLocal(tr, 'tc')
      .map((tc) =>
        directChildrenByLocal(tc, 'p')
          .map((p) => formatRunsToMarkdown(extractParagraphRuns(p, ctx)))
          .filter(Boolean)
          .join(' ')
          .trim()
      )
      .filter(Boolean);
    if (cells.length) blocks.push(cells.join(' — '));
  }
}

function walkDocumentContainer(containerEl, blocks, ctx, depth = 0) {
  if (!containerEl || depth > 8) return;
  for (let i = 0; i < containerEl.childNodes.length; i += 1) {
    const ch = containerEl.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const ln = getLocalName(ch);

    if (ln === 'p') {
      pushDocumentParagraph(ch, blocks, ctx);
    } else if (ln === 'tbl') {
      pushDocumentTable(ch, blocks, ctx);
    } else if (ln === 'sdt') {
      const sdtContent = firstChildByLocal(ch, 'sdtContent');
      if (sdtContent) walkDocumentContainer(sdtContent, blocks, ctx, depth + 1);
    }
  }
}

/**
 * Trích xuất tài liệu Lý thuyết / Tóm tắt từ .docx kèm metadata chẩn đoán (MathType warnings, GFM tables, định dạng).
 */
export async function extractDocumentFromDocxWithMeta(arrayBuffer) {
  try {
    const pkg = await loadDocxPackage(arrayBuffer);
    if (!pkg) return null;

    const ctx = {
      numCtx: pkg.numCtx,
      oleByRelId: pkg.oleByRelId,
      imageByRelId: pkg.imageByRelId,
      extractedImages: [],
      meta: {
        mathtypeDecodedCount: 0,
        mathtypeWarnings: [],
        autoNumberedCount: 0,
      },
    };

    const blocks = [];
    walkDocumentContainer(pkg.body, blocks, ctx, 0);

    const out = blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!out) return null;
    return {
      text: out,
      extractedImages: ctx.extractedImages,
      diagnostics: {
        mathtypeDecodedCount: ctx.meta.mathtypeDecodedCount,
        mathtypeWarnings: ctx.meta.mathtypeWarnings,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Trích xuất tài liệu Lý thuyết / Tóm tắt từ .docx sang Markdown sạch (giữ trọn công thức OMML/MathType -> LaTeX,
 * tiêu đề, danh sách, bảng GFM, đậm/nghiêng/gạch chân/chỉ số và thẻ HTML literal môn Tin học).
 */
export async function extractDocumentMarkdownFromDocx(arrayBuffer) {
  const res = await extractDocumentFromDocxWithMeta(arrayBuffer);
  return res?.text || null;
}
