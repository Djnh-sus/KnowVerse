// src/features/upload/mtef/templates.js — Render các template MTEF (selector 0..39) sang LaTeX.

import { FENCE_PAIR_BY_SELECTOR, LARGE_OP_MAP } from './tables.js';

const STRETCH_CONTENT_RE = /\\(?:frac|int|iint|iiint|oint|sum|prod|begin|sqrt|lim)/;

function normalizeFenceChar(raw, fallback) {
  const t = String(raw || '').trim();
  if (!t) return fallback;
  if (t === '{') return '\\{';
  if (t === '}') return '\\}';
  return t;
}

function extractMultiRows(slot0) {
  if (slot0?.kind === 'pile' && Array.isArray(slot0.rows) && slot0.rows.length >= 2) {
    return slot0.rows;
  }
  if (slot0?.kind === 'matrix' && slot0.cols === 1 && Array.isArray(slot0.rows) && slot0.rows.length >= 2) {
    return slot0.rows;
  }
  return null;
}

function wrapFence(leftTok, rightTok, inner, hasLeft, hasRight, isMultiRow = false, rows = null) {
  if (isMultiRow && Array.isArray(rows) && rows.length >= 2) {
    if (leftTok === '\\{' && hasLeft && !hasRight) {
      return `\\begin{cases} ${rows.join(' \\\\ ')} \\end{cases}`;
    }
    const l = hasLeft ? `\\left${leftTok}` : '\\left.';
    const r = hasRight ? `\\right${rightTok}` : '\\right.';
    return `${l}\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}${r}`;
  }
  const needsStretch = STRETCH_CONTENT_RE.test(inner);
  if (!needsStretch && hasLeft && hasRight && leftTok === '(' && rightTok === ')') {
    return `(${inner})`;
  }
  if (!needsStretch && hasLeft && hasRight && leftTok === '[' && rightTok === ']') {
    return `[${inner}]`;
  }
  const l = hasLeft ? (needsStretch ? `\\left${leftTok}` : leftTok) : (needsStretch ? '\\left.' : '');
  const r = hasRight ? (needsStretch ? `\\right${rightTok}` : rightTok) : (needsStretch ? '\\right.' : '');
  return `${l}${inner}${r}`;
}

function renderArrowTemplate(variation, slotText) {
  const top = slotText(0);
  const bot = slotText(1);
  const arrowSym = slotText(2);
  const isLeft = arrowSym.includes('leftarrow') || ((variation & 0x02) !== 0 && (variation & 0x01) === 0);
  const isBoth = arrowSym.includes('leftrightarrow') || (variation & 0x03) === 0x03;
  if (!top && !bot) return isBoth ? '\\leftrightarrow ' : isLeft ? '\\leftarrow ' : '\\to ';
  const cmd = isBoth ? '\\xleftrightarrow' : isLeft ? '\\xleftarrow' : '\\xrightarrow';
  return bot ? `${cmd}[${bot}]{${top}}` : `${cmd}{${top}}`;
}

function renderIntegralTemplate(variation, slotText) {
  const body = slotText(0);
  const lower = slotText(1);
  const upper = slotText(2);
  const countBits = variation & 0x03;
  const isLoop = (variation & 0x04) !== 0;

  let op = '\\int';
  if (isLoop) op = countBits === 2 ? '\\oiint' : '\\oint';
  else if (countBits === 2) op = '\\iint';
  else if (countBits === 3) op = '\\iiint';

  let out = op;
  if (lower) out += `_{${lower}}`;
  if (upper) out += `^{${upper}}`;
  return body ? `${out} ${body}` : out;
}

function renderLargeOpTemplate(selector, slotText) {
  const body = slotText(0);
  const lower = slotText(1);
  const upper = slotText(2);
  const customOp = slotText(3);
  const op = LARGE_OP_MAP[selector] || customOp || '\\sum';

  let out = op;
  if (lower) out += `_{${lower}}`;
  if (upper) out += `^{${upper}}`;
  return body ? `${out} ${body}` : out;
}

function renderLimitTemplate(slotText) {
  const main = slotText(0) || '\\lim';
  const lower = slotText(1);
  const upper = slotText(2);
  let out = /^lim$/i.test(main) ? '\\lim' : main;
  if (lower) out += `_{${lower}}`;
  if (upper) out += `^{${upper}}`;
  return out;
}

function renderHorizBraceTemplate(selector, variation, slotText) {
  const main = slotText(0);
  const note = slotText(1);
  const isTop = (variation & 0x01) !== 0;

  if (selector === 24) {
    if (isTop) return note ? `\\overbrace{${main}}^{${note}}` : `\\overbrace{${main}}`;
    return note ? `\\underbrace{${main}}_{${note}}` : `\\underbrace{${main}}`;
  }
  return isTop
    ? (note ? `\\overset{${note}}{\\overbrace{${main}}}` : `\\overbrace{${main}}`)
    : (note ? `\\underset{${note}}{\\underbrace{${main}}}` : `\\underbrace{${main}}`);
}

function renderDiracTemplate(slotText) {
  const left = slotText(0);
  const right = slotText(1);
  if (left && right) return `\\langle ${left} | ${right} \\rangle`;
  if (left) return `\\langle ${left} |`;
  return `| ${right} \\rangle`;
}

function renderVectorTemplate(variation, slotText) {
  const inner = slotText(0);
  if (inner.length <= 1) return `\\vec{${inner}}`;
  if ((variation & 0x02) !== 0 && (variation & 0x01) === 0) return `\\overrightarrow{${inner}}`;
  if ((variation & 0x01) !== 0 && (variation & 0x02) === 0) return `\\overleftarrow{${inner}}`;
  if ((variation & 0x03) === 0x03) return `\\overleftrightarrow{${inner}}`;
  return `\\overrightarrow{${inner}}`;
}

export function renderTemplate(selector, variation, slots, ctx) {
  const slotText = (idx) => (slots[idx]?.latex || '').trim();
  const multiRows = extractMultiRows(slots[0]);
  const isMultiRow = Boolean(multiRows);
  const hasL = (variation & 0x01) !== 0 || (variation & 0x03) === 0;
  const hasR = (variation & 0x02) !== 0 || (variation & 0x03) === 0;

  if (Object.prototype.hasOwnProperty.call(FENCE_PAIR_BY_SELECTOR, selector)) {
    const [leftTok, rightTok] = FENCE_PAIR_BY_SELECTOR[selector];
    return wrapFence(leftTok, rightTok, slotText(0), hasL, hasR, isMultiRow, multiRows);
  }

  // Bảng selector chuẩn MTEF v5 (Design Science Official Spec, xác thực trên 6.963 công thức Toán KHKT)
  switch (selector) {
    case 8: { // tmLBLB (khoảng mở [[ hoặc dấu ngoặc theo slot 1, 2)
      const l = normalizeFenceChar(slotText(1), '[');
      const r = normalizeFenceChar(slotText(2), '[');
      return wrapFence(l, r, slotText(0), true, true, isMultiRow, multiRows);
    }
    case 9: { // tmINTERVAL / tmOPEN: [a;b), (a;b], ]a;b], ]a;b[
      const l = normalizeFenceChar(slotText(1), '[');
      const r = normalizeFenceChar(slotText(2), ')');
      return wrapFence(l, r, slotText(0), Boolean(l), Boolean(r), isMultiRow, multiRows);
    }
    case 10: { // tmROOT
      const radicand = slotText(0);
      const deg = slotText(1);
      return deg ? `\\sqrt[${deg}]{${radicand}}` : `\\sqrt{${radicand}}`;
    }
    case 11: { // tmFRACT
      const num = slotText(0);
      const den = slotText(1);
      return (variation & 0x02) !== 0 ? `${num}/${den}` : `\\frac{${num}}{${den}}`;
    }
    case 12: // tmUBAR
      return `\\underline{${slotText(0)}}`;
    case 13: // tmOBAR
      return `\\overline{${slotText(0)}}`;
    case 14: // tmARROW
      return renderArrowTemplate(variation, slotText);
    case 15: // tmINTEG
      return renderIntegralTemplate(variation, slotText);
    case 16: // tmSUM
    case 17: // tmPROD
    case 18: // tmCOPROD
    case 19: // tmUNION
    case 20: // tmINTER
    case 21: // tmINTOP
    case 22: // tmSUMOP
      return renderLargeOpTemplate(selector, slotText);
    case 23: // tmLIM
      return renderLimitTemplate(slotText);
    case 24: // tmHBRACE
    case 25: // tmHBRACK
      return renderHorizBraceTemplate(selector, variation, slotText);
    case 26: // tmLDIV
      return `${slotText(1)}\\overline{)${slotText(0)}}`;
    case 27: // tmSUB
      return { attach: 'sub', sub: slotText(0) || slotText(1) };
    case 28: // tmSUP
      return { attach: 'sup', sup: slotText(1) || slotText(0) };
    case 29: // tmSUBSUP
      return { attach: 'subsup', sub: slotText(0), sup: slotText(1) };
    case 30: // tmDIRAC
      return renderDiracTemplate(slotText);
    case 31: // tmVEC
      return renderVectorTemplate(variation, slotText);
    case 32: // tmTILDE
      return `\\widetilde{${slotText(0)}}`;
    case 33: // tmHAT
      return `\\widehat{${slotText(0)}}`;
    case 34: // tmARC
      return `\\overset{\\frown}{${slotText(0)}}`;
    case 35: // tmJSTATUS
      return `\\overline{${slotText(0)}}`;
    case 36: // tmSTRIKE
      return `\\cancel{${slotText(0)}}`;
    case 37: // tmBOX
      return `\\boxed{${slotText(0)}}`;
    case 38: // tmOVER
      return `\\overset{${slotText(1)}}{${slotText(0)}}`;
    case 39: // tmUNDER
      return `\\underset{${slotText(1)}}{${slotText(0)}}`;
    default: {
      ctx.partial = true;
      ctx.reasons.add(`unknown_tmpl_${selector}`);
      return slots.map((x) => x.latex).filter(Boolean).join(' ');
    }
  }
}
