// src/features/upload/docx-clues.js — Đọc trực tiếp word/document.xml, word/numbering.xml, word/styles.xml,
// word/_rels/document.xml.rels và word/embeddings/oleObject*.bin từ tệp .docx (qua jszip + DOMParser/xmldom):
// - Chuyển OMML (<m:oMath>) & MathType OLE (<o:OLEObject> MTEF v3/v5) sang LaTeX ($...$/$$...$$)
// - Đọc đánh số tự động Word (word/numbering.xml) để sinh tiền tố "Câu N:" / "a)" / "A."
// - Tách riêng kênh dò dấu hiệu đáp án (từ XML gốc: highlight > color > underline) khỏi kênh định dạng hiển thị
//   (**đậm**, *nghiêng*, ++gạch chân++, ~sub~, ^sup^)
// - Phân tách 3 vai trò bảng: (a) khung tiêu đề & lưới phương án -> unwrap, (b) bảng đáp án -> giữ cấu trúc,
//   (c) bảng dữ liệu thật -> xuất GFM pipe table giữ trọn $math$ & định dạng ô
// - Lọc nhãn năng lực rò đầu câu (NT1..NT8, [TH2], [VD1]...)
import { convertOmmlNodeToLatex } from './omml-to-latex.js';
import { decodeMathTypeOleToLatex } from './mtef-to-latex.js';
import { isAnswerKeyHeadingLine } from './answer-key-parser.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const SYMBOL_FONT_MAP = {
  F0B4: '×', F0B8: '÷', F0B1: '±', F0A3: '≤', F0B3: '≥', F0B9: '≠', F0BB: '≈',
  F0A5: '∞', F0B0: '°', F0D6: '√', F0AE: '→', F0AC: '←', F0AB: '↔', F0DE: '⇒', F0DB: '⇔',
  F061: 'α', F062: 'β', F067: 'γ', F064: 'δ', F044: 'Δ', F06C: 'λ', F06D: 'μ', F070: 'π', F077: 'ω', F057: 'Ω',
};

const COMPETENCY_PREFIX_RE =
  /^((?:\*\*|__)?(?:câu|bài|question)\s*\d+(?:\*\*|__)?)\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*([:.)\-]?)\s*/i;

const COMPETENCY_AFTER_PUNCT_RE =
  /^((?:\*\*|__)?(?:câu|bài|question)\s*\d+\s*[:.)\-](?:\*\*|__)?)\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*/i;

const COMPETENCY_OPTION_RE =
  /^(\*?\s*(?:[A-F][.)]|[a-d][.):]))\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*/i;

function isHighlightAnswerColor(hexRaw) {
  const hex = String(hexRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return false;
  if (hex === '000000' || hex === 'FFFFFF' || hex === 'AUTO') return false;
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

function isTruthyVal(val) {
  if (val == null) return true;
  const s = String(val).trim().toLowerCase();
  return s !== '0' && s !== 'false' && s !== 'none';
}

function getLocalName(el) {
  if (!el) return '';
  if (el.localName) return String(el.localName);
  const raw = String(el.nodeName || '');
  const idx = raw.indexOf(':');
  return idx >= 0 ? raw.slice(idx + 1) : raw;
}

function getAttr(el, localName) {
  if (!el?.attributes) return null;
  for (let i = 0; i < el.attributes.length; i += 1) {
    const a = el.attributes[i];
    const name = a.localName || (a.name.includes(':') ? a.name.split(':').pop() : a.name);
    if (name === localName) return a.value;
  }
  return null;
}

function directChildrenByLocal(el, localName) {
  const out = [];
  if (!el?.childNodes) return out;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n.nodeType === 1 && getLocalName(n) === localName) out.push(n);
  }
  return out;
}

function firstChildByLocal(el, localName) {
  if (!el?.childNodes) return null;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n.nodeType === 1 && getLocalName(n) === localName) return n;
  }
  return null;
}

function findDescendantByLocal(el, localName) {
  if (!el?.childNodes) return null;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n.nodeType !== 1) continue;
    if (getLocalName(n) === localName) return n;
    const nested = findDescendantByLocal(n, localName);
    if (nested) return nested;
  }
  return null;
}

async function parseXmlString(xmlStr) {
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser().parseFromString(xmlStr, 'application/xml');
  }
  const xmldom = await import('@xmldom/xmldom');
  const Parser = xmldom.DOMParser || xmldom.default?.DOMParser;
  return new Parser().parseFromString(xmlStr, 'text/xml');
}

// ---------- 1. Đọc word/numbering.xml + word/styles.xml (Auto-Numbering Word) ----------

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

async function parseNumberingContext(zip) {
  const abstractNums = new Map(); // abstractNumId -> Map(ilvl -> { start, numFmt, lvlText })
  const nums = new Map(); // numId -> { abstractNumId, overrides: Map(ilvl -> startOverride) }
  const styleNumPr = new Map(); // styleId -> { numId, ilvl }

  const numFile = zip.file('word/numbering.xml');
  if (numFile) {
    try {
      const doc = await parseXmlString(await numFile.async('string'));
      const root = doc?.documentElement;
      if (root) {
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
    } catch {
      // Bỏ qua nếu numbering.xml lỗi cấu trúc
    }
  }

  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    try {
      const sDoc = await parseXmlString(await stylesFile.async('string'));
      const root = sDoc?.documentElement;
      if (root) {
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
      }
    } catch {
      // Bỏ qua nếu styles.xml lỗi
    }
  }

  const counters = new Map(); // numId -> Map(ilvl -> currentValue)

  return {
    abstractNums,
    nums,
    styleNumPr,
    counters,
    resolvePrefix(pEl, plainText, mode = 'quiz') {
      const pPr = firstChildByLocal(pEl, 'pPr');
      if (!pPr) return '';
      let numPr = firstChildByLocal(pPr, 'numPr');
      let numId = null;
      let ilvl = 0;

      if (numPr) {
        const numIdEl = firstChildByLocal(numPr, 'numId');
        const ilvlEl = firstChildByLocal(numPr, 'ilvl');
        numId = numIdEl ? getAttr(numIdEl, 'val') : null;
        ilvl = Number(ilvlEl ? getAttr(ilvlEl, 'val') : 0) || 0;
      } else {
        const pStyle = firstChildByLocal(pPr, 'pStyle');
        const styleId = pStyle ? getAttr(pStyle, 'val') : null;
        if (styleId && styleNumPr.has(String(styleId))) {
          const inherited = styleNumPr.get(String(styleId));
          numId = inherited.numId;
          ilvl = inherited.ilvl;
        }
      }

      if (!numId || numId === '0') return '';
      const numDef = nums.get(String(numId));
      if (!numDef) return '';
      const lvlMap = abstractNums.get(numDef.abstractNumId);
      const lvlDef = lvlMap?.get(ilvl);
      if (!lvlDef) return '';

      if (lvlDef.numFmt === 'bullet') {
        return mode === 'doc' ? '- ' : '';
      }

      if (!counters.has(numId)) counters.set(numId, new Map());
      const lvlCounters = counters.get(numId);
      const startVal = numDef.overrides.has(ilvl) ? numDef.overrides.get(ilvl) : lvlDef.start;
      const nextVal = lvlCounters.has(ilvl) ? lvlCounters.get(ilvl) + 1 : startVal;
      lvlCounters.set(ilvl, nextVal);
      // Reset các cấp con sâu hơn khi cấp cha tăng
      for (const existingLvl of Array.from(lvlCounters.keys())) {
        if (existingLvl > ilvl) lvlCounters.delete(existingLvl);
      }

      let rendered = lvlDef.lvlText || '%1.';
      rendered = rendered.replace(/%([1-9])/g, (_, dStr) => {
        const targetLvl = Number(dStr) - 1;
        const targetDef = lvlMap?.get(targetLvl) || lvlDef;
        const val = lvlCounters.get(targetLvl) ?? (numDef.overrides.get(targetLvl) ?? targetDef.start);
        return formatNumValue(val, targetDef.numFmt);
      }).trim();

      if (!rendered) return '';
      const trimmedPlain = String(plainText || '').trim();

      if (mode === 'quiz') {
        // Chỉ chèn tiền tố khớp mẫu đề thi (Câu N: / Bài N. / A. / a) / N. / PHẦN I) và không trùng tiền tố đã gõ tay
        const isQuestionNum = /^(?:câu|bài|question)\s*\d+\s*[:.)\-]?$/i.test(rendered);
        const isOptionLabel = /^(?:[A-F][.)]|[a-d][.):])$/.test(rendered);
        const isSectionRoman = /^(?:phần\s+)?[IVX]+[.)]?$/i.test(rendered);
        const isPlainNumber = /^\d+[.)]$/.test(rendered);

        if (isQuestionNum) {
          if (/^(?:câu|bài|question)\s*\d+/i.test(trimmedPlain)) return '';
          return `${rendered} `;
        }
        if (isOptionLabel) {
          if (/^(?:\*?\s*[A-F][.)]|[a-d][.):])\s+/i.test(trimmedPlain)) return '';
          return `${rendered} `;
        }
        if (isSectionRoman && /^(?:phần|part)\s+/i.test(rendered)) {
          if (/^(?:phần|part)\s+/i.test(trimmedPlain)) return '';
          return `${rendered} `;
        }
        if (isPlainNumber) {
          if (/^(?:câu|bài|\d+[.)]|phần|part)/i.test(trimmedPlain)) return '';
          return `${rendered} `;
        }
        return '';
      }

      // Mode tài liệu (article/summary)
      if (/^\d+[.)]$/.test(rendered)) return `${rendered.replace(/\)$/, '.')} `;
      return `${rendered} `;
    },
  };
}

// ---------- 2. Đọc word/_rels/document.xml.rels & giải mã MathType OLE ----------

async function loadOleEquationsMap(zip) {
  const oleByRelId = new Map(); // rId -> { ok, latex, partial, reason, target }
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  if (!relsEntry) return oleByRelId;

  try {
    const relsDoc = await parseXmlString(await relsEntry.async('string'));
    const rels = relsDoc?.documentElement ? directChildrenByLocal(relsDoc.documentElement, 'Relationship') : [];
    for (const rel of rels) {
      const id = getAttr(rel, 'Id');
      const target = getAttr(rel, 'Target') || '';
      if (!id || !/embeddings\//i.test(target)) continue;
      const fullPath = target.startsWith('word/') ? target : `word/${target.replace(/^\/+/, '')}`;
      const oleFile = zip.file(fullPath);
      if (!oleFile) continue;
      const bytes = await oleFile.async('uint8array');
      const decoded = decodeMathTypeOleToLatex(bytes);
      oleByRelId.set(id, { ...decoded, target: fullPath });
    }
  } catch {
    // Bỏ qua nếu rels hỏng
  }
  return oleByRelId;
}

// ---------- 3. Trích runs nguyên thủy (Style + OMML + MathType OLE) ----------

function extractRunStyle(rPr) {
  if (!rPr) {
    return { bold: false, italic: false, underline: false, color: false, highlight: false, vertAlign: '' };
  }
  const bEl = firstChildByLocal(rPr, 'b');
  // Không gộp w:bCs vì Word hay tự gắn ngầm lên run Latin khi copy/paste dù chữ không in đậm
  const bold = Boolean(bEl && isTruthyVal(getAttr(bEl, 'val')));

  const iEl = firstChildByLocal(rPr, 'i');
  const italic = Boolean(iEl && isTruthyVal(getAttr(iEl, 'val')));

  const uEl = firstChildByLocal(rPr, 'u');
  const underline = Boolean(uEl && isTruthyVal(getAttr(uEl, 'val')));

  const colorEl = firstChildByLocal(rPr, 'color');
  const color = Boolean(colorEl && isHighlightAnswerColor(getAttr(colorEl, 'val')));

  const hlEl = firstChildByLocal(rPr, 'highlight');
  const hlVal = hlEl ? String(getAttr(hlEl, 'val') || '').toLowerCase() : '';
  const shdEl = firstChildByLocal(rPr, 'shd');
  const shdFill = shdEl ? getAttr(shdEl, 'fill') : '';
  const highlight = (Boolean(hlVal) && hlVal !== 'none') || isNonWhiteShading(shdFill);

  const vaEl = firstChildByLocal(rPr, 'vertAlign');
  const vertAlign = vaEl ? String(getAttr(vaEl, 'val') || '').toLowerCase() : '';

  return { bold, italic, underline, color, highlight, vertAlign };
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
    runs.push({ text: ' ', isMath: false, bold: false, italic: false, underline: false, color: false, highlight: false, vertAlign: '' });
  }
  const wrapped = display ? `$$${latex}$$` : `$${latex}$`;
  runs.push({ text: wrapped, isMath: true, bold: false, italic: false, underline: false, color: false, highlight: false, vertAlign: '' });
}

function emitOleObjectNode(objEl, runs, ctx) {
  const oleEl = findDescendantByLocal(objEl, 'OLEObject');
  if (!oleEl) return;
  const progId = String(getAttr(oleEl, 'ProgID') || '');
  const rId = getAttr(oleEl, 'id');
  const isMathType = /equation/i.test(progId) || (rId && ctx.oleByRelId.has(rId));
  if (!isMathType) return;

  const entry = rId ? ctx.oleByRelId.get(rId) : null;
  if (entry?.ok && entry.latex) {
    pushMathRun(runs, entry.latex, false);
    ctx.meta.mathtypeDecodedCount += 1;
    if (entry.partial) {
      ctx.meta.mathtypeWarnings.push(`Công thức MathType (${entry.target.split('/').pop()}) chỉ giải mã một phần.`);
    }
  } else {
    runs.push({
      text: '[Công thức cần kiểm tra]',
      isMath: false,
      bold: false,
      italic: false,
      underline: false,
      color: false,
      highlight: false,
      vertAlign: '',
    });
    const label = entry?.target ? entry.target.split('/').pop() : rId || 'OLE';
    ctx.meta.mathtypeWarnings.push(`Không giải mã được công thức MathType (${label}).`);
  }
}

function collectParagraphRuns(el, runs, inheritedStyle, ctx) {
  if (!el?.childNodes) return;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const ch = el.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const ln = getLocalName(ch);
    if (ln === 'pPr' || ln === 'drawing') continue;

    if (ln === 'r') {
      const style = extractRunStyle(firstChildByLocal(ch, 'rPr'));
      const merged = inheritedStyle
        ? {
            bold: style.bold || inheritedStyle.bold,
            italic: style.italic || inheritedStyle.italic,
            underline: style.underline || inheritedStyle.underline,
            color: style.color || inheritedStyle.color,
            highlight: style.highlight || inheritedStyle.highlight,
            vertAlign: style.vertAlign || inheritedStyle.vertAlign,
          }
        : style;

      let buf = '';
      const flushBuf = () => {
        if (buf) {
          runs.push({ text: buf, isMath: false, ...merged });
          buf = '';
        }
      };

      for (let k = 0; k < ch.childNodes.length; k += 1) {
        const rChild = ch.childNodes[k];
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
        } else if (rln === 'object') {
          flushBuf();
          emitOleObjectNode(rChild, runs, ctx);
        }
      }
      flushBuf();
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

function extractParagraphRuns(pEl, ctx) {
  const runs = [];
  collectParagraphRuns(pEl, runs, null, ctx);
  return runs;
}

// ---------- 4. Tách kênh dò manh mối (XML thô) & chuyển runs -> Markdown sạch ----------

function buildCharStyleMap(runs) {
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

function sliceCharsToRuns(fullText, charStyles, start, end) {
  const out = [];
  for (let i = start; i < end && i < fullText.length; i += 1) {
    const ch = fullText[i];
    const st = charStyles[i] || { isMath: false, bold: false, italic: false, underline: false, color: false, highlight: false, vertAlign: '' };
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
        highlight: Boolean(st.highlight),
        vertAlign: st.vertAlign || '',
      });
    }
  }
  return out;
}

function formatRunsToMarkdown(runs, { stripLeadingPrefixMarks = false, stripUnderlineMode = 'none', labelPrefixEnd = 0 } = {}) {
  if (!Array.isArray(runs) || !runs.length) return '';

  // Chuyển sang mức ký tự để cắt ranh giới tiền tố nhãn/gạch chân chính xác rồi gộp lại thành runs đồng nhất
  const { fullText, charStyles } = buildCharStyleMap(runs);
  if (!fullText.trim()) return '';

  const leadTrim = fullText.length - fullText.trimStart().length;
  const trimmedFull = fullText.trim();

  // Xác định ranh giới tiền tố "Câu N:" (kèm dấu chấm/hai chấm/nhãn năng lực) hoặc "A." / "a)" để không bọc **/* trùm qua ranh giới tách câu
  let prefixEndAbs = leadTrim + labelPrefixEnd;
  if (stripLeadingPrefixMarks && labelPrefixEnd === 0) {
    const mStem = trimmedFull.match(
      /^(?:(?:câu|bài|question)\s*\d+\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))*\s*[:.)\-]?\s*)/i
    );
    const mOpt = trimmedFull.match(/^(?:\*?\s*(?:[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))\s*)/);
    if (mStem) prefixEndAbs = leadTrim + mStem[0].length;
    else if (mOpt) prefixEndAbs = leadTrim + mOpt[0].length;
  }

  // Gộp lại các run với style hiệu dụng (không bọc $math$ trong mọi mark)
  const coalesced = [];
  for (let i = 0; i < fullText.length; i += 1) {
    const ch = fullText[i];
    const st = charStyles[i];
    const inPrefix = i < prefixEndAbs;
    const isMath = Boolean(st?.isMath);
    let bold = !isMath && Boolean(st?.bold);
    let italic = !isMath && Boolean(st?.italic);
    let underline = !isMath && Boolean(st?.underline);
    let vertAlign = !isMath ? (st?.vertAlign || '') : '';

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

  let out = '';
  for (const r of coalesced) {
    if (r.isMath) {
      out += r.text;
      continue;
    }
    const m = r.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const lead = m ? m[1] : '';
    const core = m ? m[2] : r.text;
    const trail = m ? m[3] : '';
    if (!core) {
      out += r.text;
      continue;
    }

    let wrapped = core;
    if (r.vertAlign === 'subscript' && !core.includes('\n') && core.length <= 24 && !/\s/.test(core)) {
      wrapped = `~${wrapped}~`;
    } else if (r.vertAlign === 'superscript' && !core.includes('\n') && core.length <= 24 && !/\s/.test(core)) {
      wrapped = `^${wrapped}^`;
    }
    if (r.underline) wrapped = `++${wrapped}++`;
    if (r.bold && r.italic) wrapped = `***${wrapped}***`;
    else if (r.bold) wrapped = `**${wrapped}**`;
    else if (r.italic) wrapped = `*${wrapped}*`;

    out += `${lead}${wrapped}${trail}`;
  }

  return out.replace(/[ \t]+/g, ' ').trim();
}

function stripCompetencyTagsFromLine(line) {
  let s = String(line || '');
  s = s.replace(COMPETENCY_PREFIX_RE, (_, qPrefix, punct) => `${qPrefix}${punct || '.'} `);
  s = s.replace(COMPETENCY_AFTER_PUNCT_RE, '$1 ');
  s = s.replace(COMPETENCY_OPTION_RE, '$1 ');
  return s.replace(/[ \t]{2,}/g, ' ').trim();
}

function measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, labelRegex) {
  let labelBold = false;
  let labelUnderline = false;
  let labelColor = false;
  let labelHighlight = false;

  for (let i = labelStart; i < labelEnd; i += 1) {
    const st = segStyles[i];
    if (!st) continue;
    const ch = segText[i];
    if (labelRegex.test(ch)) {
      if (st.bold) labelBold = true;
      if (st.underline) labelUnderline = true;
      if (st.color) labelColor = true;
      if (st.highlight) labelHighlight = true;
    }
  }

  let bodyNonSpace = 0;
  let bodyBold = 0;
  let bodyUnderline = 0;
  let bodyColor = 0;
  let bodyHighlight = 0;

  for (let i = bodyStart; i < bodyEnd; i += 1) {
    const ch = segText[i];
    if (!ch || /\s/.test(ch)) continue;
    bodyNonSpace += 1;
    const st = segStyles[i];
    if (!st) continue;
    if (st.bold) bodyBold += 1;
    if (st.underline) bodyUnderline += 1;
    if (st.color) bodyColor += 1;
    if (st.highlight) bodyHighlight += 1;
  }

  const ratio = (n) => (bodyNonSpace > 0 ? n / bodyNonSpace : 0);
  const underlineBodyRatio = ratio(bodyUnderline);
  return {
    highlight: labelHighlight || ratio(bodyHighlight) >= 0.45,
    color: labelColor || ratio(bodyColor) >= 0.45,
    underline: labelUnderline || underlineBodyRatio >= 0.85,
    underlineOnLabel: labelUnderline,
    underlineBodyRatio,
    boldLabel: labelBold || ratio(bodyBold) >= 0.6,
    boldFull: bodyNonSpace > 0 && ratio(bodyBold) >= 0.75,
  };
}

function evaluateMcqSegmentClues(segText, segStyles) {
  const leadSpaces = segText.length - segText.trimStart().length;
  const trimmed = segText.trim();
  const labelMatch = trimmed.match(/^\*?\s*([A-F])([.)])(\s*)/);
  if (!labelMatch) return null;

  const labelStart = leadSpaces + (trimmed.startsWith('*') ? trimmed.indexOf(labelMatch[1]) : 0);
  const labelEnd = Math.min(segStyles.length, labelStart + 2);
  const bodyStart = Math.min(segStyles.length, labelStart + labelMatch[0].length);
  const bodyEnd = leadSpaces + trimmed.length;
  const flags = measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, /[A-F]/i);
  return { kind: 'mcq', label: labelMatch[1], labelLen: labelMatch[0].length, text: trimmed, ...flags };
}

function evaluateTfSegmentClues(segText, segStyles) {
  const leadSpaces = segText.length - segText.trimStart().length;
  const trimmed = segText.trim();
  const m = trimmed.match(/^(?:[-*+•]\s*)?(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([a-d])([.):]))(\s*)/);
  if (!m) return null;
  const letter = m[1] || m[2];
  const letterIdx = trimmed.indexOf(letter);
  const labelStart = leadSpaces + Math.max(0, letterIdx);
  const labelEnd = Math.min(segStyles.length, labelStart + 2);
  const bodyStart = Math.min(segStyles.length, leadSpaces + m[0].length);
  const bodyEnd = leadSpaces + trimmed.length;
  const flags = measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, /[a-d]/);
  return { kind: 'tf', label: letter, labelLen: m[0].length, text: trimmed, ...flags };
}

function splitInlineSegmentsWithStyles(fullText, charStyles) {
  const trimmed = fullText.trim();
  if (!trimmed) return [];
  const allRuns = sliceCharsToRuns(fullText, charStyles, 0, fullText.length);

  if (/^(?:đáp án|đa|key|chọn đáp án|kết quả|giải thích|lời giải|hướng dẫn)\b/i.test(trimmed)) {
    return [{ text: trimmed, runs: allRuns, clue: null }];
  }

  // Kiểm tra dòng phương án Trắc nghiệm (A..F)
  const mcqRegex = /(?:^|[\s\t])(\*?\s*[A-F][.)])\s+/g;
  const hits = [];
  let m;
  while ((m = mcqRegex.exec(fullText)) !== null) {
    const fullStart = m.index + (m[0].startsWith(m[1]) ? 0 : m[0].indexOf(m[1]));
    const labelChar = m[1].replace(/[^A-F]/g, '');
    hits.push({ idx: fullStart, label: labelChar });
  }

  if (hits.length === 1 && hits[0].idx <= fullText.length - fullText.trimStart().length + 2) {
    return [{ text: trimmed, runs: allRuns, clue: evaluateMcqSegmentClues(fullText, charStyles) }];
  }

  if (hits.length >= 2) {
    const seq = [];
    for (const hit of hits) {
      const pos = LETTERS.indexOf(hit.label);
      if (seq.length === 0) {
        if (pos <= 2) seq.push(hit);
      } else if (pos === LETTERS.indexOf(seq[seq.length - 1].label) + 1) {
        seq.push(hit);
      }
    }
    if (seq.length >= 2) {
      const out = [];
      const prefix = fullText.slice(0, seq[0].idx).trim();
      if (prefix) {
        out.push({ text: prefix, runs: sliceCharsToRuns(fullText, charStyles, 0, seq[0].idx), clue: null });
      }
      for (let i = 0; i < seq.length; i += 1) {
        const start = seq[i].idx;
        const end = i + 1 < seq.length ? seq[i + 1].idx : fullText.length;
        const sliceTxt = fullText.slice(start, end);
        const sliceStyles = charStyles.slice(start, end);
        const segTrim = sliceTxt.trim();
        if (segTrim) {
          out.push({
            text: segTrim,
            runs: sliceCharsToRuns(fullText, charStyles, start, end),
            clue: evaluateMcqSegmentClues(sliceTxt, sliceStyles),
          });
        }
      }
      return out;
    }
  }

  // Kiểm tra dòng ý Đúng/Sai (a..d)
  const tfClue = evaluateTfSegmentClues(fullText, charStyles);
  if (tfClue) return [{ text: trimmed, runs: allRuns, clue: tfClue }];

  return [{ text: trimmed, runs: allRuns, clue: null }];
}

function isQuestionBoundaryText(text) {
  const t = String(text || '').trim();
  return (
    /^(?:câu|bài|question)\s*\d+\s*(?:\([^)]*\))?\s*[:.)\-]?/i.test(t) ||
    /^\[?(?:câu|bài)\s*\d+\]?/i.test(t) ||
    /^(?:phần|part)\s+[IVX0-9]+\b/i.test(t) ||
    isAnswerKeyHeadingLine(t)
  );
}

function serializeOptionEntry(entry, { stripUnderlineMode = 'none' } = {}) {
  if (entry.preformatted) return entry.text;
  const formatted = entry.runs
    ? formatRunsToMarkdown(entry.runs, {
        stripLeadingPrefixMarks: true,
        stripUnderlineMode,
        labelPrefixEnd: entry.clue?.labelLen || 0,
      })
    : entry.text;
  return stripCompetencyTagsFromLine(formatted || entry.text);
}

function flushMcqOptionGroup(group, resultLines) {
  if (!group.length) return;
  let matchedTier = null;
  if (group.length >= 2) {
    const hasStarAlready = group.some((o) => /^\*\s*[A-F][.)]/.test(o.text));
    if (!hasStarAlready) {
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
  }
  for (const o of group) {
    const stripUnderlineMode =
      o.marked && matchedTier === 'underline'
        ? o.clue?.underlineBodyRatio >= 0.85
          ? 'all'
          : 'label'
        : 'none';
    const rendered = serializeOptionEntry(o, { stripUnderlineMode });
    resultLines.push(o.marked && !rendered.startsWith('*') ? `*${rendered}` : rendered);
  }
}

function flushTfOptionGroup(group, resultLines) {
  if (!group.length) return;
  const hasExplicit = group.some((o) => /(\[đúng\]|\(đúng\)|\[sai\]|\(sai\)|\(đ\)|\(s\))/i.test(o.text));
  let matchedTier = null;

  if (!hasExplicit && group.length === 4) {
    const tiers = ['highlight', 'color', 'underline'];
    for (const tier of tiers) {
      const hits = group.filter((o) => o.clue?.[tier] === true);
      if (hits.length >= 1 && hits.length <= 3) {
        matchedTier = tier;
        break;
      }
    }
  }

  for (const o of group) {
    const isHit = Boolean(matchedTier && o.clue?.[matchedTier] === true);
    const stripUnderlineMode =
      isHit && matchedTier === 'underline'
        ? o.clue?.underlineBodyRatio >= 0.85
          ? 'all'
          : 'label'
        : 'none';
    const rendered = serializeOptionEntry(o, { stripUnderlineMode });
    if (matchedTier) {
      const tag = isHit ? ' [Đúng]' : ' [Sai]';
      resultLines.push(`${rendered}${tag}`);
    } else {
      resultLines.push(rendered);
    }
  }
}

function resolveQuestionOptionClues(lineEntries) {
  const resultLines = [];
  let optionGroup = [];
  let groupKind = null;

  const flush = () => {
    if (!optionGroup.length) return;
    if (groupKind === 'tf') flushTfOptionGroup(optionGroup, resultLines);
    else flushMcqOptionGroup(optionGroup, resultLines);
    optionGroup = [];
    groupKind = null;
  };

  for (const entry of lineEntries) {
    if (entry.clue && !isQuestionBoundaryText(entry.text)) {
      const nextKind = entry.clue.kind;
      if (groupKind && groupKind !== nextKind) flush();
      if (nextKind === 'mcq' && entry.clue.label === 'A' && optionGroup.length >= 2) flush();
      if (nextKind === 'tf' && entry.clue.label === 'a' && optionGroup.length >= 2) flush();
      groupKind = nextKind;
      optionGroup.push({ ...entry, marked: false });
    } else {
      flush();
      if (entry.preformatted) {
        if (entry.text) resultLines.push(entry.text);
      } else if (entry.runs) {
        const rendered = stripCompetencyTagsFromLine(
          formatRunsToMarkdown(entry.runs, { stripLeadingPrefixMarks: true, stripUnderlineMode: 'none' })
        );
        if (rendered) resultLines.push(rendered);
      } else if (entry.text) {
        resultLines.push(stripCompetencyTagsFromLine(entry.text));
      }
    }
  }
  flush();
  return resultLines;
}

// ---------- 5. Phân tách 3 vai trò bảng (Option grid / Answer table / Content GFM table) ----------

function getPlainParagraphText(pEl, ctx) {
  return extractParagraphRuns(pEl, ctx)
    .map((r) => r.text)
    .join('')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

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
      if (/^(?:\*?\s*[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))\s+/i.test(txt)) optCells += 1;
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
  let maxCols = 0;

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
      maxCols = Math.max(maxCols, rowCells.length);
      expandedRows.push(rowCells);
    }
  }

  if (expandedRows.length === 0 || maxCols < 2) return [];
  const colCount = Math.min(20, maxCols);
  const pad = (cells) => {
    const out = cells.slice(0, colCount);
    while (out.length < colCount) out.push('');
    return out;
  };

  const lines = [];
  const header = pad(expandedRows[0]);
  lines.push(`| ${header.join(' | ')} |`);
  lines.push(`| ${header.map(() => '---').join(' | ')} |`);
  for (let r = 1; r < expandedRows.length; r += 1) {
    lines.push(`| ${pad(expandedRows[r]).join(' | ')} |`);
  }
  return lines;
}

function pushParagraphToEntries(pEl, lineEntries, ctx) {
  const runs = extractParagraphRuns(pEl, ctx);
  if (!runs.length) return;
  const rawPlain = runs.map((r) => r.text).join('');

  // Kiểm tra Word Auto-Numbering (word/numbering.xml) và chèn tiền tố "Câu N:" / "a)" / "A."
  const autoPrefix = ctx.numCtx.resolvePrefix(pEl, rawPlain, 'quiz');
  if (autoPrefix) {
    runs.unshift({
      text: autoPrefix,
      isMath: false,
      bold: false,
      italic: false,
      underline: false,
      color: false,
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
      if (pieceText.trim()) {
        if (!ctx.afterAnswerKeyHeading && ctx.sawQuestion && isAnswerKeyHeadingLine(pieceText.trim())) {
          ctx.afterAnswerKeyHeading = true;
        }
        if (/^(?:câu|bài|question)\s*\d+/i.test(pieceText.trim())) {
          ctx.sawQuestion = true;
        }
        const segs = splitInlineSegmentsWithStyles(pieceText, pieceStyles);
        for (const s of segs) lineEntries.push(s);
      }
      segStart = i + 1;
    }
  }
}

function pushTableToEntries(tblEl, lineEntries, ctx) {
  const rows = directChildrenByLocal(tblEl, 'tr');
  if (!rows.length) return;

  // Vai trò (a1): Bảng chỉ có 1 cột (khung viền đoạn văn) -> unwrap trực tiếp
  const maxDirectCells = rows.reduce((mx, tr) => Math.max(mx, directChildrenByLocal(tr, 'tc').length), 0);
  if (maxDirectCells <= 1) {
    for (const tr of rows) {
      for (const tc of directChildrenByLocal(tr, 'tc')) {
        for (const p of directChildrenByLocal(tc, 'p')) {
          pushParagraphToEntries(p, lineEntries, ctx);
        }
      }
    }
    return;
  }

  // Vai trò (a2): Lưới phương án (1x4, 2x2, 1x5 có ô đệm) -> unwrap để giữ manh mối đáp án XML
  if (!ctx.afterAnswerKeyHeading && tableLooksLikeOptionsGrid(rows, ctx)) {
    for (const tr of rows) {
      for (const tc of directChildrenByLocal(tr, 'tc')) {
        for (const p of directChildrenByLocal(tc, 'p')) {
          pushParagraphToEntries(p, lineEntries, ctx);
        }
      }
    }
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

async function loadDocxPackage(arrayBuffer) {
  if (!arrayBuffer) return null;
  const jszipMod = await import('jszip');
  const JSZip = jszipMod.default || jszipMod;
  const zip = await JSZip.loadAsync(arrayBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) return null;
  const xmlStr = await docEntry.async('string');
  if (!xmlStr) return null;
  const xmlDoc = await parseXmlString(xmlStr);
  const root = xmlDoc?.documentElement;
  const body = root ? firstChildByLocal(root, 'body') : null;
  if (!body) return null;
  const [numCtx, oleByRelId] = await Promise.all([parseNumberingContext(zip), loadOleEquationsMap(zip)]);
  return { zip, body, numCtx, oleByRelId };
}

/**
 * Trích xuất đề thi từ .docx kèm metadata chẩn đoán (MathType decoded/warnings, autoNumberedCount, answerKeyTables).
 */
export async function extractQuizFromDocxWithMeta(arrayBuffer) {
  try {
    const pkg = await loadDocxPackage(arrayBuffer);
    if (!pkg) return null;

    const ctx = {
      numCtx: pkg.numCtx,
      oleByRelId: pkg.oleByRelId,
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
    for (let i = 0; i < pkg.body.childNodes.length; i += 1) {
      const ch = pkg.body.childNodes[i];
      if (ch.nodeType !== 1) continue;
      const ln = getLocalName(ch);
      if (ln === 'p') {
        pushParagraphToEntries(ch, lineEntries, ctx);
      } else if (ln === 'tbl') {
        pushTableToEntries(ch, lineEntries, ctx);
      } else if (ln === 'sdt') {
        const sdtContent = firstChildByLocal(ch, 'sdtContent');
        if (sdtContent) {
          for (let j = 0; j < sdtContent.childNodes.length; j += 1) {
            const inner = sdtContent.childNodes[j];
            if (inner.nodeType !== 1) continue;
            const iln = getLocalName(inner);
            if (iln === 'p') pushParagraphToEntries(inner, lineEntries, ctx);
            else if (iln === 'tbl') pushTableToEntries(inner, lineEntries, ctx);
          }
        }
      }
    }

    if (!lineEntries.length) return null;
    const resolvedLines = resolveQuestionOptionClues(lineEntries);
    const out = resolvedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!out) return null;

    return {
      text: out,
      tables: ctx.meta.answerKeyTables,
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
      meta: {
        mathtypeDecodedCount: 0,
        mathtypeWarnings: [],
        autoNumberedCount: 0,
      },
    };

    const blocks = [];
    for (let i = 0; i < pkg.body.childNodes.length; i += 1) {
      const ch = pkg.body.childNodes[i];
      if (ch.nodeType !== 1) continue;
      const ln = getLocalName(ch);

      if (ln === 'p') {
        const runs = extractParagraphRuns(ch, ctx);
        if (!runs.length) continue;
        const rawPlain = runs.map((r) => r.text).join('');
        const md = formatRunsToMarkdown(runs, { stripLeadingPrefixMarks: false, stripUnderlineMode: 'none' });
        if (!md) continue;
        const hLvl = getParagraphHeadingLevel(ch);
        if (hLvl === 2) {
          blocks.push(`## ${md.replace(/^\*\*|\*\*$/g, '')}`);
        } else if (hLvl === 3) {
          blocks.push(`### ${md.replace(/^\*\*|\*\*$/g, '')}`);
        } else if (isParagraphListItem(ch)) {
          const autoPrefix = ctx.numCtx.resolvePrefix(ch, rawPlain, 'doc');
          if (autoPrefix && /^\d+\.\s*$/.test(autoPrefix)) {
            blocks.push(`${autoPrefix}${md.replace(/^\d+[.)]\s*/, '')}`);
          } else {
            blocks.push(`- ${md.replace(/^[-*•]\s*/, '')}`);
          }
        } else {
          blocks.push(md);
        }
      } else if (ln === 'tbl') {
        const rows = directChildrenByLocal(ch, 'tr');
        const gfmLines = buildGfmPipeTableLines(rows, ctx);
        if (gfmLines.length) {
          blocks.push(gfmLines.join('\n'));
        } else {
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
      }
    }

    const out = blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!out) return null;
    return {
      text: out,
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
