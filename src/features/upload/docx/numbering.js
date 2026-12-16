// src/features/upload/docx/numbering.js — Đọc word/numbering.xml + word/styles.xml (Auto-Numbering Word).
import {
  getAttr,
  directChildrenByLocal,
  firstChildByLocal,
  parseXmlDoc,
} from '../shared/xml-dom.js';

function toRoman(num, upper = true) {
  const table = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'],
    [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let n = Math.max(1, Math.min(3999, Math.trunc(num)));
  let out = '';
  for (const [v, sym] of table) {
    while (n >= v) {
      out += sym;
      n -= v;
    }
  }
  return upper ? out : out.toLowerCase();
}

function formatNumValue(val, numFmt) {
  const n = Math.max(1, Math.trunc(Number(val) || 1));
  switch (numFmt) {
    case 'lowerLetter':
      return String.fromCharCode(96 + (((n - 1) % 26) + 1));
    case 'upperLetter':
      return String.fromCharCode(64 + (((n - 1) % 26) + 1));
    case 'lowerRoman':
      return toRoman(n, false);
    case 'upperRoman':
      return toRoman(n, true);
    case 'bullet':
      return '•';
    case 'none':
      return '';
    case 'decimalZero':
      return n < 10 ? `0${n}` : String(n);
    default:
      return String(n);
  }
}

function parseAbstractNumDefinitions(root, abstractNums) {
  for (const absEl of directChildrenByLocal(root, 'abstractNum')) {
    const absId = getAttr(absEl, 'abstractNumId');
    if (absId == null) continue;
    const lvlMap = new Map();
    for (const lvlEl of directChildrenByLocal(absEl, 'lvl')) {
      const ilvl = Number(getAttr(lvlEl, 'ilvl') || 0);
      const startEl = firstChildByLocal(lvlEl, 'start');
      const fmtEl = firstChildByLocal(lvlEl, 'numFmt');
      const txtEl = firstChildByLocal(lvlEl, 'lvlText');
      lvlMap.set(ilvl, {
        start: Number(startEl ? getAttr(startEl, 'val') : 1) || 1,
        numFmt: String(fmtEl ? getAttr(fmtEl, 'val') : 'decimal') || 'decimal',
        lvlText: String(txtEl ? getAttr(txtEl, 'val') : '%1.'),
      });
    }
    abstractNums.set(String(absId), lvlMap);
  }
}

function parseConcreteNumDefinitions(root, nums) {
  for (const numEl of directChildrenByLocal(root, 'num')) {
    const numId = getAttr(numEl, 'numId');
    const absRef = firstChildByLocal(numEl, 'abstractNumId');
    const abstractNumId = absRef ? getAttr(absRef, 'val') : null;
    if (numId == null || abstractNumId == null) continue;
    const overrides = new Map();
    for (const ov of directChildrenByLocal(numEl, 'lvlOverride')) {
      const ilvl = Number(getAttr(ov, 'ilvl') || 0);
      const soEl = firstChildByLocal(ov, 'startOverride');
      if (soEl) {
        const v = Number(getAttr(soEl, 'val'));
        if (Number.isFinite(v)) overrides.set(ilvl, v);
      }
    }
    nums.set(String(numId), { abstractNumId: String(abstractNumId), overrides });
  }
}

async function loadNumberingXml(zip, abstractNums, nums) {
  const numFile = zip.file('word/numbering.xml');
  if (!numFile) return;
  try {
    const doc = await parseXmlDoc(await numFile.async('string'));
    const root = doc?.documentElement;
    if (!root) return;
    parseAbstractNumDefinitions(root, abstractNums);
    parseConcreteNumDefinitions(root, nums);
  } catch {
    // Bỏ qua nếu numbering.xml lỗi cấu trúc
  }
}

async function loadStyleNumberingMap(zip, styleNumPr) {
  const stylesFile = zip.file('word/styles.xml');
  if (!stylesFile) return;
  try {
    const sDoc = await parseXmlDoc(await stylesFile.async('string'));
    const root = sDoc?.documentElement;
    if (!root) return;
    for (const st of directChildrenByLocal(root, 'style')) {
      const styleId = getAttr(st, 'styleId');
      const pPr = firstChildByLocal(st, 'pPr');
      const numPr = pPr ? firstChildByLocal(pPr, 'numPr') : null;
      if (!styleId || !numPr) continue;
      const numIdEl = firstChildByLocal(numPr, 'numId');
      const ilvlEl = firstChildByLocal(numPr, 'ilvl');
      const numId = numIdEl ? getAttr(numIdEl, 'val') : null;
      if (numId && numId !== '0') {
        styleNumPr.set(String(styleId), {
          numId: String(numId),
          ilvl: Number(ilvlEl ? getAttr(ilvlEl, 'val') : 0) || 0,
        });
      }
    }
  } catch {
    // Bỏ qua nếu styles.xml lỗi
  }
}

function readParagraphNumberingRef(pEl, styleNumPr) {
  const pPr = firstChildByLocal(pEl, 'pPr');
  if (!pPr) return null;
  const numPr = firstChildByLocal(pPr, 'numPr');
  if (numPr) {
    const numIdEl = firstChildByLocal(numPr, 'numId');
    const ilvlEl = firstChildByLocal(numPr, 'ilvl');
    const numId = numIdEl ? getAttr(numIdEl, 'val') : null;
    const ilvl = Number(ilvlEl ? getAttr(ilvlEl, 'val') : 0) || 0;
    return numId && numId !== '0' ? { numId: String(numId), ilvl } : null;
  }

  const pStyle = firstChildByLocal(pPr, 'pStyle');
  const styleId = pStyle ? getAttr(pStyle, 'val') : null;
  if (styleId && styleNumPr.has(String(styleId))) {
    const inherited = styleNumPr.get(String(styleId));
    if (inherited.numId && inherited.numId !== '0') {
      return { numId: inherited.numId, ilvl: inherited.ilvl };
    }
  }
  return null;
}

function advanceLevelCounter(counters, numId, ilvl, numDef, lvlDef) {
  if (!counters.has(numId)) counters.set(numId, new Map());
  const lvlCounters = counters.get(numId);
  const startVal = numDef.overrides.has(ilvl) ? numDef.overrides.get(ilvl) : lvlDef.start;
  const nextVal = lvlCounters.has(ilvl) ? lvlCounters.get(ilvl) + 1 : startVal;
  lvlCounters.set(ilvl, nextVal);
  // Reset các cấp con sâu hơn khi cấp cha tăng
  for (const existingLvl of Array.from(lvlCounters.keys())) {
    if (existingLvl > ilvl) lvlCounters.delete(existingLvl);
  }
  return lvlCounters;
}

function renderNumberingText(lvlDef, lvlMap, numDef, lvlCounters) {
  const template = lvlDef.lvlText || '%1.';
  return template
    .replace(/%([1-9])/g, (_, dStr) => {
      const targetLvl = Number(dStr) - 1;
      const targetDef = lvlMap?.get(targetLvl) || lvlDef;
      const val = lvlCounters.get(targetLvl) ?? (numDef.overrides.get(targetLvl) ?? targetDef.start);
      return formatNumValue(val, targetDef.numFmt);
    })
    .trim();
}

function formatQuizAutoPrefix(rendered, trimmedPlain) {
  // Chỉ chèn tiền tố khớp mẫu đề thi (Câu N: / Bài N. / A. / a) / N. / PHẦN I) và không trùng tiền tố đã gõ tay
  const isQuestionNum = /^(?:câu|bài|question)\s*\d+\s*[:.)\-]?$/i.test(rendered);
  const isOptionLabel = /^(?:[A-F][.)]|[a-d][.):])$/.test(rendered);
  const isSectionRoman = /^(?:phần\s+)?[IVX]+[.)]?$/i.test(rendered);
  const isPlainNumber = /^\d+[.)]$/.test(rendered);

  if (isQuestionNum) {
    return /^(?:câu|bài|question)\s*\d+/i.test(trimmedPlain) ? '' : `${rendered} `;
  }
  if (isOptionLabel) {
    return /^(?:\*?\s*[A-F][.)]|[a-d][.):])\s+/i.test(trimmedPlain) ? '' : `${rendered} `;
  }
  if (isSectionRoman && /^(?:phần|part)\s+/i.test(rendered)) {
    return /^(?:phần|part)\s+/i.test(trimmedPlain) ? '' : `${rendered} `;
  }
  if (isPlainNumber) {
    return /^(?:câu|bài|\d+[.)]|phần|part)/i.test(trimmedPlain) ? '' : `${rendered} `;
  }
  return '';
}

export function resolveNumberingPrefix(numCtx, pEl, plainText, mode = 'quiz') {
  if (!numCtx || !pEl) return '';
  const ref = readParagraphNumberingRef(pEl, numCtx.styleNumPr);
  if (!ref) return '';

  const numDef = numCtx.nums.get(ref.numId);
  if (!numDef) return '';
  const lvlMap = numCtx.abstractNums.get(numDef.abstractNumId);
  const lvlDef = lvlMap?.get(ref.ilvl);
  if (!lvlDef) return '';

  if (lvlDef.numFmt === 'bullet') {
    return mode === 'doc' ? '- ' : '';
  }

  const lvlCounters = advanceLevelCounter(numCtx.counters, ref.numId, ref.ilvl, numDef, lvlDef);
  const rendered = renderNumberingText(lvlDef, lvlMap, numDef, lvlCounters);
  if (!rendered) return '';

  if (mode === 'quiz') {
    return formatQuizAutoPrefix(rendered, String(plainText || '').trim());
  }

  // Mode tài liệu (article/summary)
  if (/^\d+[.)]$/.test(rendered)) return `${rendered.replace(/\)$/, '.')} `;
  return `${rendered} `;
}

export async function parseNumberingContext(zip) {
  const abstractNums = new Map(); // abstractNumId -> Map(ilvl -> { start, numFmt, lvlText })
  const nums = new Map(); // numId -> { abstractNumId, overrides: Map(ilvl -> startOverride) }
  const styleNumPr = new Map(); // styleId -> { numId, ilvl }
  const counters = new Map(); // numId -> Map(ilvl -> currentValue)

  await Promise.all([
    loadNumberingXml(zip, abstractNums, nums),
    loadStyleNumberingMap(zip, styleNumPr),
  ]);

  return { abstractNums, nums, styleNumPr, counters };
}
