// src/features/upload/docx/runs-and-markdown.js — Trích runs Word (style, symbol, OMML, MathType OLE) & xuất Markdown sạch.
import { convertOmmlNodeToLatex } from '../omml-to-latex.js';
import {
  makePendingImagePlaceholder,
  sanitizeImageAlt,
  guessImageMimeFromPath,
} from '../image-import.js';
import {
  getLocalName,
  getAttr,
  firstChildByLocal,
  findDescendantByLocal,
  findAllDescendantsByLocal,
  isTruthyXmlAttr,
} from '../shared/xml-dom.js';

const SYMBOL_FONT_MAP = {
  F0B4: '×', F0B8: '÷', F0B1: '±', F0A3: '≤', F0B3: '≥', F0B9: '≠', F0BB: '≈',
  F0A5: '∞', F0B0: '°', F0D6: '√', F0AE: '→', F0AC: '←', F0AB: '↔', F0DE: '⇒', F0DB: '⇔',
  F061: 'α', F062: 'β', F067: 'γ', F064: 'δ', F044: 'Δ', F06C: 'λ', F06D: 'μ', F070: 'π', F077: 'ω', F057: 'Ω',
};

const EMPTY_STYLE = {
  bold: false,
  italic: false,
  underline: false,
  color: false,
  colorHex: '',
  highlight: false,
  vertAlign: '',
};

function normalizeWordColorHex(hexRaw) {
  const hex = String(hexRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return '';
  if (hex === '000000' || hex === 'FFFFFF' || hex === 'AUTO') return '';
  return hex;
}

function isHighlightAnswerColor(hexRaw) {
  const hex = normalizeWordColorHex(hexRaw);
  if (!hex) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 38) return false;
  if (min > 215) return false;
  return true;
}

function isNonWhiteShading(fillRaw) {
  const hex = String(fillRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return false;
  if (hex === 'FFFFFF' || hex === '000000') return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 28) return false;
  if (min > 235) return false;
  return true;
}

function extractRunStyle(rPr) {
  if (!rPr) return { ...EMPTY_STYLE };
  const bEl = firstChildByLocal(rPr, 'b');
  // Không gộp w:bCs vì Word hay tự gắn ngầm lên run Latin khi copy/paste dù chữ không in đậm
  const bold = Boolean(bEl && isTruthyXmlAttr(getAttr(bEl, 'val')));

  const iEl = firstChildByLocal(rPr, 'i');
  const italic = Boolean(iEl && isTruthyXmlAttr(getAttr(iEl, 'val')));

  const uEl = firstChildByLocal(rPr, 'u');
  const underline = Boolean(uEl && isTruthyXmlAttr(getAttr(uEl, 'val')));

  const colorEl = firstChildByLocal(rPr, 'color');
  const colorHex = colorEl ? normalizeWordColorHex(getAttr(colorEl, 'val')) : '';
  const color = Boolean(colorHex && isHighlightAnswerColor(colorHex));

  const hlEl = firstChildByLocal(rPr, 'highlight');
  const hlVal = hlEl ? String(getAttr(hlEl, 'val') || '').toLowerCase() : '';
  const shdEl = firstChildByLocal(rPr, 'shd');
  const shdFill = shdEl ? getAttr(shdEl, 'fill') : '';
  const highlight = (Boolean(hlVal) && hlVal !== 'none') || isNonWhiteShading(shdFill);

  const vaEl = firstChildByLocal(rPr, 'vertAlign');
  const vertAlign = vaEl ? String(getAttr(vaEl, 'val') || '').toLowerCase() : '';

  return { bold, italic, underline, color, colorHex, highlight, vertAlign };
}

function mergeRunStyles(style, inheritedStyle) {
  if (!inheritedStyle) return style;
  return {
    bold: style.bold || inheritedStyle.bold,
    italic: style.italic || inheritedStyle.italic,
    underline: style.underline || inheritedStyle.underline,
    color: style.color || inheritedStyle.color,
    colorHex: style.colorHex || inheritedStyle.colorHex || '',
    highlight: style.highlight || inheritedStyle.highlight,
    vertAlign: style.vertAlign || inheritedStyle.vertAlign,
  };
}

function decodeWordSymbolNode(symEl) {
  const rawHex = String(getAttr(symEl, 'char') || '').trim().toUpperCase();
  if (!rawHex) return '';
  if (SYMBOL_FONT_MAP[rawHex]) return SYMBOL_FONT_MAP[rawHex];
  const code = Number.parseInt(rawHex, 16);
  if (Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff) {
    return String.fromCodePoint(code);
  }
  return '';
}

function pushMathRun(runs, latex, display = false) {
  if (!latex) return;
  const prevRun = runs[runs.length - 1];
  if (prevRun && (prevRun.isMath || prevRun.text.endsWith('$'))) {
    runs.push({ text: ' ', isMath: false, ...EMPTY_STYLE });
  }
  const wrapped = display ? `$$${latex}$$` : `$${latex}$`;
  runs.push({ text: wrapped, isMath: true, ...EMPTY_STYLE });
}

function pushImageTokenRun(runs, assetMeta, ctx) {
  if (!assetMeta || !ctx?.extractedImages) return;
  const idx = ctx.extractedImages.length + 1;
  const placeholder = makePendingImagePlaceholder(idx);
  ctx.extractedImages.push({
    placeholder,
    dedupeKey: assetMeta.target || assetMeta.fileName || placeholder,
    alt: sanitizeImageAlt(assetMeta.alt, 'Hình minh họa'),
    mimeType: guessImageMimeFromPath(assetMeta.fileName || assetMeta.target),
    fileName: assetMeta.fileName || `image-${idx}.png`,
    bytes: assetMeta.bytes,
  });
  const prevRun = runs[runs.length - 1];
  if (prevRun && prevRun.text && !/\s$/.test(prevRun.text)) {
    runs.push({ text: ' ', isMath: false, ...EMPTY_STYLE });
  }
  runs.push({ text: placeholder, isMath: true, ...EMPTY_STYLE });
}

function extractDrawingAlt(drawingEl) {
  const docPr = findDescendantByLocal(drawingEl, 'docPr');
  if (!docPr) return '';
  const descr = String(getAttr(docPr, 'descr') || '').trim();
  const title = String(getAttr(docPr, 'title') || '').trim();
  const name = String(getAttr(docPr, 'name') || '').trim();
  const candidate = descr || title || name;
  // Bỏ qua tên tự sinh chung chung kiểu "Picture 1" nếu không có mô tả thực
  if (!candidate || /^picture\s*\d*$/i.test(candidate)) return '';
  return candidate;
}

function emitDrawingOrPictImages(containerEl, runs, ctx) {
  if (!containerEl || !ctx?.imageByRelId?.size) return;
  const seenLocal = new Set();
  const altHint = extractDrawingAlt(containerEl);

  const blips = findAllDescendantsByLocal(containerEl, 'blip');
  for (const blip of blips) {
    const rId = getAttr(blip, 'embed') || getAttr(blip, 'link');
    if (!rId || seenLocal.has(rId)) continue;
    const imgEntry = ctx.imageByRelId.get(rId);
    if (!imgEntry) continue;
    seenLocal.add(rId);
    pushImageTokenRun(runs, { ...imgEntry, alt: altHint }, ctx);
  }

  const vmlImgs = findAllDescendantsByLocal(containerEl, 'imagedata');
  for (const vImg of vmlImgs) {
    const rId = getAttr(vImg, 'id') || getAttr(vImg, 'relid');
    if (!rId || seenLocal.has(rId)) continue;
    const imgEntry = ctx.imageByRelId.get(rId);
    if (!imgEntry) continue;
    seenLocal.add(rId);
    const vTitle = String(getAttr(vImg, 'title') || '').trim();
    pushImageTokenRun(runs, { ...imgEntry, alt: altHint || vTitle }, ctx);
  }
}

function emitOleObjectNode(objEl, runs, ctx) {
  const oleEl = findDescendantByLocal(objEl, 'OLEObject');
  if (!oleEl) {
    emitDrawingOrPictImages(objEl, runs, ctx);
    return;
  }
  const progId = String(getAttr(oleEl, 'ProgID') || '');
  const rId = getAttr(oleEl, 'id');
  const isMathType = /equation/i.test(progId) || (rId && ctx.oleByRelId.has(rId));
  if (!isMathType) {
    emitDrawingOrPictImages(objEl, runs, ctx);
    return;
  }

  const entry = rId ? ctx.oleByRelId.get(rId) : null;
  if (entry?.ok && entry.latex) {
    pushMathRun(runs, entry.latex, false);
    ctx.meta.mathtypeDecodedCount += 1;
    if (entry.partial) {
      ctx.meta.mathtypeWarnings.push(`Công thức MathType (${entry.target.split('/').pop()}) chỉ giải mã một phần.`);
    }
  } else {
    runs.push({ text: '[Công thức cần kiểm tra]', isMath: false, ...EMPTY_STYLE });
    const label = entry?.target ? entry.target.split('/').pop() : rId || 'OLE';
    ctx.meta.mathtypeWarnings.push(`Không giải mã được công thức MathType (${label}).`);
  }
}

function collectRunElement(rEl, runs, inheritedStyle, ctx) {
  const merged = mergeRunStyles(extractRunStyle(firstChildByLocal(rEl, 'rPr')), inheritedStyle);
  let buf = '';

  const flushBuf = () => {
    if (buf) {
      runs.push({ text: buf, isMath: false, ...merged });
      buf = '';
    }
  };

  for (let k = 0; k < rEl.childNodes.length; k += 1) {
    const rChild = rEl.childNodes[k];
    if (rChild.nodeType !== 1) continue;
    const rln = getLocalName(rChild);
    if (rln === 't' || rln === 'delText') {
      buf += rChild.textContent || '';
    } else if (rln === 'sym') {
      buf += decodeWordSymbolNode(rChild);
    } else if (rln === 'tab') {
      buf += '   ';
    } else if (rln === 'br' || rln === 'cr') {
      buf += '\n';
    } else if (rln === 'drawing' || rln === 'pict') {
      flushBuf();
      emitDrawingOrPictImages(rChild, runs, ctx);
    } else if (rln === 'AlternateContent') {
      const choiceEl = firstChildByLocal(rChild, 'Choice') || firstChildByLocal(rChild, 'Fallback');
      if (choiceEl) {
        flushBuf();
        emitDrawingOrPictImages(choiceEl, runs, ctx);
      }
    } else if (rln === 'object') {
      flushBuf();
      emitOleObjectNode(rChild, runs, ctx);
    }
  }
  flushBuf();
}

function collectParagraphRuns(el, runs, inheritedStyle, ctx) {
  if (!el?.childNodes) return;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const ch = el.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const ln = getLocalName(ch);
    if (ln === 'pPr') continue;

    if (ln === 'drawing' || ln === 'pict') {
      emitDrawingOrPictImages(ch, runs, ctx);
      continue;
    }

    if (ln === 'r') {
      collectRunElement(ch, runs, inheritedStyle, ctx);
      continue;
    }

    if (ln === 'object') {
      emitOleObjectNode(ch, runs, ctx);
      continue;
    }

    if (ln === 'oMath' || ln === 'oMathPara') {
      const latex = convertOmmlNodeToLatex(ch);
      if (latex) pushMathRun(runs, latex, ln === 'oMathPara');
      continue;
    }

    if (ln === 'AlternateContent') {
      const choiceEl = firstChildByLocal(ch, 'Choice') || firstChildByLocal(ch, 'Fallback');
      if (choiceEl) collectParagraphRuns(choiceEl, runs, inheritedStyle, ctx);
      continue;
    }

    if (ln === 'hyperlink' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent' || ln === 'ins') {
      collectParagraphRuns(ch, runs, inheritedStyle, ctx);
    }
  }
}

export function extractParagraphRuns(pEl, ctx) {
  const runs = [];
  const pPr = firstChildByLocal(pEl, 'pPr');
  const paraRPr = pPr ? firstChildByLocal(pPr, 'rPr') : null;
  const paraInherited = paraRPr ? extractRunStyle(paraRPr) : null;
  collectParagraphRuns(pEl, runs, paraInherited, ctx);
  return runs;
}

export function getPlainParagraphText(pEl, ctx) {
  const probeCtx = ctx ? { ...ctx, extractedImages: null } : ctx;
  return extractParagraphRuns(pEl, probeCtx)
    .map((r) => r.text)
    .join('')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function buildCharStyleMap(runs) {
  let fullText = '';
  const charStyles = [];
  for (const r of runs) {
    for (let i = 0; i < r.text.length; i += 1) {
      fullText += r.text[i];
      charStyles.push(r);
    }
  }
  return { fullText, charStyles };
}

export function sliceCharsToRuns(fullText, charStyles, start, end) {
  const out = [];
  for (let i = start; i < end && i < fullText.length; i += 1) {
    const ch = fullText[i];
    const st = charStyles[i] || { isMath: false, ...EMPTY_STYLE };
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.isMath === Boolean(st.isMath) &&
      prev.bold === Boolean(st.bold) &&
      prev.italic === Boolean(st.italic) &&
      prev.underline === Boolean(st.underline) &&
      prev.vertAlign === (st.vertAlign || '')
    ) {
      prev.text += ch;
    } else {
      out.push({
        text: ch,
        isMath: Boolean(st.isMath),
        bold: Boolean(st.bold),
        italic: Boolean(st.italic),
        underline: Boolean(st.underline),
        color: Boolean(st.color),
        colorHex: st.colorHex || '',
        highlight: Boolean(st.highlight),
        vertAlign: st.vertAlign || '',
      });
    }
  }
  return out;
}

function detectLeadingPrefixEnd(fullText, stripLeadingPrefixMarks, labelPrefixEnd) {
  const leadTrim = fullText.length - fullText.trimStart().length;
  let prefixEndAbs = leadTrim + labelPrefixEnd;
  if (!stripLeadingPrefixMarks || labelPrefixEnd !== 0) return prefixEndAbs;

  const trimmedFull = fullText.trim();
  const mStem = trimmedFull.match(
    /^(?:(?:câu|bài|question)\s*\d+\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))*\s*[:.)\-]?\s*)/i
  );
  const mOpt = trimmedFull.match(/^(?:\*?\s*(?:[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))\s*)/);
  if (mStem) prefixEndAbs = leadTrim + mStem[0].length;
  else if (mOpt) prefixEndAbs = leadTrim + mOpt[0].length;
  return prefixEndAbs;
}

function coalesceStyledRuns(fullText, charStyles, prefixEndAbs, stripLeadingPrefixMarks, stripUnderlineMode) {
  const coalesced = [];
  for (let i = 0; i < fullText.length; i += 1) {
    const ch = fullText[i];
    const st = charStyles[i];
    const inPrefix = i < prefixEndAbs;
    const isMath = Boolean(st?.isMath);
    let bold = !isMath && Boolean(st?.bold);
    let italic = !isMath && Boolean(st?.italic);
    let underline = !isMath && Boolean(st?.underline);
    const vertAlign = !isMath ? (st?.vertAlign || '') : '';

    if (stripLeadingPrefixMarks && inPrefix) {
      bold = false;
      italic = false;
      underline = false;
    }
    if (stripUnderlineMode === 'all') {
      underline = false;
    } else if (stripUnderlineMode === 'label' && inPrefix) {
      underline = false;
    }

    const prev = coalesced[coalesced.length - 1];
    if (
      prev &&
      prev.isMath === isMath &&
      prev.bold === bold &&
      prev.italic === italic &&
      prev.underline === underline &&
      prev.vertAlign === vertAlign
    ) {
      prev.text += ch;
    } else {
      coalesced.push({ text: ch, isMath, bold, italic, underline, vertAlign });
    }
  }
  return coalesced;
}

function renderCoalescedRunToMarkdown(run) {
  if (run.isMath) return run.text;
  const m = run.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const lead = m ? m[1] : '';
  const core = m ? m[2] : run.text;
  const trail = m ? m[3] : '';
  if (!core) return run.text;

  let wrapped = core;
  if (run.vertAlign === 'subscript' && !core.includes('\n') && core.length <= 24 && !/\s/.test(core)) {
    wrapped = `~${wrapped}~`;
  } else if (run.vertAlign === 'superscript' && !core.includes('\n') && core.length <= 24 && !/\s/.test(core)) {
    wrapped = `^${wrapped}^`;
  }
  if (run.underline) wrapped = `++${wrapped}++`;
  if (run.bold && run.italic) wrapped = `***${wrapped}***`;
  else if (run.bold) wrapped = `**${wrapped}**`;
  else if (run.italic) wrapped = `*${wrapped}*`;

  return `${lead}${wrapped}${trail}`;
}

export function formatRunsToMarkdown(
  runs,
  { stripLeadingPrefixMarks = false, stripUnderlineMode = 'none', labelPrefixEnd = 0 } = {}
) {
  if (!Array.isArray(runs) || !runs.length) return '';

  // Chuyển sang mức ký tự để cắt ranh giới tiền tố nhãn/gạch chân chính xác rồi gộp lại thành runs đồng nhất
  const { fullText, charStyles } = buildCharStyleMap(runs);
  if (!fullText.trim()) return '';

  const prefixEndAbs = detectLeadingPrefixEnd(fullText, stripLeadingPrefixMarks, labelPrefixEnd);
  const coalesced = coalesceStyledRuns(
    fullText,
    charStyles,
    prefixEndAbs,
    stripLeadingPrefixMarks,
    stripUnderlineMode
  );

  let out = '';
  for (const r of coalesced) {
    out += renderCoalescedRunToMarkdown(r);
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}
