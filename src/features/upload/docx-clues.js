// src/features/upload/docx-clues.js — Đọc sâu word/document.xml từ tệp .docx (qua jszip có sẵn từ mammoth)
// để bảo toàn bảng đáp án nhiều cột, công thức OMML dạng chữ và dấu hiệu đáp án đúng
// (highlight, màu chữ nổi bật, gạch chân, in đậm chỉ cần ở nhãn A/B/C/D hoặc cả phương án).

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function isHighlightAnswerColor(hexRaw) {
  const hex = String(hexRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return false;
  if (hex === '000000' || hex === 'FFFFFF' || hex === 'AUTO') return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  // Bỏ qua các tông xám trung tính (chữ đen nhạt / xám)
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 38) return false;
  // Bỏ qua màu quá nhạt gần trắng
  if (min > 215) return false;
  return true;
}

function isNonWhiteShading(fillRaw) {
  const hex = String(fillRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!hex || hex === 'AUTO' || hex === 'NONE' || hex === 'FFFFFF' || hex === '000000') return false;
  return /^[0-9A-F]{6}$/.test(hex);
}

function isTruthyVal(val) {
  if (val == null) return true; // Trong OOXML, <w:b/> không có w:val nghĩa là true
  const s = String(val).trim().toLowerCase();
  return s !== '0' && s !== 'false' && s !== 'none';
}

function getAttr(el, localName) {
  if (!el || !el.attributes) return null;
  for (let i = 0; i < el.attributes.length; i += 1) {
    const a = el.attributes[i];
    const name = a.localName || (a.name.includes(':') ? a.name.split(':').pop() : a.name);
    if (name === localName) return a.value;
  }
  return null;
}

function directChildrenByLocal(el, localName) {
  const out = [];
  if (!el || !el.childNodes) return out;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n.nodeType !== 1) continue;
    const ln = n.localName || (n.nodeName.includes(':') ? n.nodeName.split(':').pop() : n.nodeName);
    if (ln === localName) out.push(n);
  }
  return out;
}

function firstChildByLocal(el, localName) {
  if (!el || !el.childNodes) return null;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n.nodeType !== 1) continue;
    const ln = n.localName || (n.nodeName.includes(':') ? n.nodeName.split(':').pop() : n.nodeName);
    if (ln === localName) return n;
  }
  return null;
}

function extractRunStyle(rPr) {
  if (!rPr) {
    return { bold: false, underline: false, color: false, highlight: false };
  }
  const bEl = firstChildByLocal(rPr, 'b');
  const bCsEl = firstChildByLocal(rPr, 'bCs');
  const bold = (bEl ? isTruthyVal(getAttr(bEl, 'val')) : false) || (bCsEl ? isTruthyVal(getAttr(bCsEl, 'val')) : false);

  const uEl = firstChildByLocal(rPr, 'u');
  const underline = Boolean(uEl && isTruthyVal(getAttr(uEl, 'val')));

  const colorEl = firstChildByLocal(rPr, 'color');
  const color = Boolean(colorEl && isHighlightAnswerColor(getAttr(colorEl, 'val')));

  const hlEl = firstChildByLocal(rPr, 'highlight');
  const hlVal = hlEl ? String(getAttr(hlEl, 'val') || '').toLowerCase() : '';
  const shdEl = firstChildByLocal(rPr, 'shd');
  const shdFill = shdEl ? getAttr(shdEl, 'fill') : '';
  const highlight = (Boolean(hlVal) && hlVal !== 'none') || isNonWhiteShading(shdFill);

  return { bold, underline, color, highlight };
}

function extractOmmlText(node) {
  if (!node) return '';
  let out = '';
  const walk = (el) => {
    if (!el || !el.childNodes) return;
    for (let i = 0; i < el.childNodes.length; i += 1) {
      const ch = el.childNodes[i];
      if (ch.nodeType === 3) {
        out += ch.nodeValue || '';
        continue;
      }
      if (ch.nodeType !== 1) continue;
      const ln = ch.localName || (ch.nodeName.includes(':') ? ch.nodeName.split(':').pop() : ch.nodeName);
      if (ln === 'f') {
        const num = firstChildByLocal(ch, 'num');
        const den = firstChildByLocal(ch, 'den');
        out += `(${extractOmmlText(num)})/(${extractOmmlText(den)})`;
        continue;
      }
      if (ln === 'sSup') {
        const e = firstChildByLocal(ch, 'e');
        const sup = firstChildByLocal(ch, 'sup');
        out += `${extractOmmlText(e)}^(${extractOmmlText(sup)})`;
        continue;
      }
      if (ln === 'sSub') {
        const e = firstChildByLocal(ch, 'e');
        const sub = firstChildByLocal(ch, 'sub');
        out += `${extractOmmlText(e)}_${extractOmmlText(sub)}`;
        continue;
      }
      if (ln === 'rad') {
        const e = firstChildByLocal(ch, 'e');
        out += `√(${extractOmmlText(e)})`;
        continue;
      }
      walk(ch);
    }
  };
  walk(node);
  return out;
}

function extractParagraphRuns(pEl) {
  const runs = [];
  const walk = (el, inheritedStyle = null) => {
    if (!el || !el.childNodes) return;
    for (let i = 0; i < el.childNodes.length; i += 1) {
      const ch = el.childNodes[i];
      if (ch.nodeType !== 1) continue;
      const ln = ch.localName || (ch.nodeName.includes(':') ? ch.nodeName.split(':').pop() : ch.nodeName);
      if (ln === 'pPr') continue;
      if (ln === 'r') {
        const style = extractRunStyle(firstChildByLocal(ch, 'rPr'));
        const merged = inheritedStyle
          ? {
              bold: style.bold || inheritedStyle.bold,
              underline: style.underline || inheritedStyle.underline,
              color: style.color || inheritedStyle.color,
              highlight: style.highlight || inheritedStyle.highlight,
            }
          : style;
        let text = '';
        for (let k = 0; k < ch.childNodes.length; k += 1) {
          const rChild = ch.childNodes[k];
          if (rChild.nodeType !== 1) continue;
          const rln = rChild.localName || (rChild.nodeName.includes(':') ? rChild.nodeName.split(':').pop() : rChild.nodeName);
          if (rln === 't' || rln === 'delText') {
            text += rChild.textContent || '';
          } else if (rln === 'tab') {
            text += '   ';
          } else if (rln === 'br' || rln === 'cr') {
            text += '\n';
          }
        }
        if (text) runs.push({ text, ...merged });
        continue;
      }
      if (ln === 'oMath' || ln === 'oMathPara') {
        const mathTxt = extractOmmlText(ch);
        if (mathTxt) {
          runs.push({ text: mathTxt, bold: false, underline: false, color: false, highlight: false });
        }
        continue;
      }
      if (ln === 'hyperlink' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent' || ln === 'ins') {
        walk(ch, inheritedStyle);
      }
    }
  };
  walk(pEl);
  return runs;
}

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

function evaluateOptionSegmentClues(segText, segStyles) {
  const leadSpaces = segText.length - segText.trimStart().length;
  const trimmed = segText.trim();
  const labelMatch = trimmed.match(/^\*?\s*([A-F])([.)])(\s*)/);
  if (!labelMatch) return null;

  const labelStart = leadSpaces + (trimmed.startsWith('*') ? trimmed.indexOf(labelMatch[1]) : 0);
  const labelEnd = Math.min(segStyles.length, labelStart + 2); // chữ cái A/B/C/D + dấu . hoặc )
  const bodyStart = Math.min(segStyles.length, labelStart + labelMatch[0].length);
  const bodyEnd = leadSpaces + trimmed.length;

  let labelBold = false;
  let labelUnderline = false;
  let labelColor = false;
  let labelHighlight = false;

  for (let i = labelStart; i < labelEnd; i += 1) {
    const st = segStyles[i];
    if (!st) continue;
    // Chỉ kiểm tra ký tự chữ cái nhãn (A..F) hoặc dấu ./)
    const ch = segText[i];
    if (/[A-F]/i.test(ch)) {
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

  return {
    label: labelMatch[1],
    text: trimmed,
    highlight: labelHighlight || ratio(bodyHighlight) >= 0.45,
    color: labelColor || ratio(bodyColor) >= 0.45,
    underline: labelUnderline || ratio(bodyUnderline) >= 0.45,
    boldLabel: labelBold || ratio(bodyBold) >= 0.6,
    boldFull: bodyNonSpace > 0 && ratio(bodyBold) >= 0.75,
  };
}

function splitInlineMcqSegmentsWithStyles(fullText, charStyles) {
  const trimmed = fullText.trim();
  if (!trimmed) return [];
  if (/^(?:đáp án|đa|key|chọn đáp án|kết quả|giải thích|lời giải|hướng dẫn)\b/i.test(trimmed)) {
    return [{ text: trimmed, clue: null }];
  }

  const mcqRegex = /(?:^|[\s\t])(\*?\s*[A-F][.)])\s+/g;
  const hits = [];
  let m;
  while ((m = mcqRegex.exec(fullText)) !== null) {
    const fullStart = m.index + (m[0].startsWith(m[1]) ? 0 : m[0].indexOf(m[1]));
    const labelChar = m[1].replace(/[^A-F]/g, '');
    hits.push({ idx: fullStart, label: labelChar });
  }

  // Trường hợp 1 phương án đơn trên 1 dòng: "A. ..."
  if (hits.length === 1 && hits[0].idx <= fullText.length - fullText.trimStart().length + 2) {
    const clue = evaluateOptionSegmentClues(fullText, charStyles);
    return [{ text: trimmed, clue }];
  }

  // Trường hợp nhiều phương án nằm chung 1 dòng: "A. ...   B. ...   C. ...   D. ..."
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
      if (prefix) out.push({ text: prefix, clue: null });
      for (let i = 0; i < seq.length; i += 1) {
        const start = seq[i].idx;
        const end = i + 1 < seq.length ? seq[i + 1].idx : fullText.length;
        const sliceTxt = fullText.slice(start, end);
        const sliceStyles = charStyles.slice(start, end);
        const segTrim = sliceTxt.trim();
        if (segTrim) {
          out.push({ text: segTrim, clue: evaluateOptionSegmentClues(sliceTxt, sliceStyles) });
        }
      }
      return out;
    }
  }

  return [{ text: trimmed, clue: null }];
}

function isQuestionBoundaryText(text) {
  const t = String(text || '').trim();
  return (
    /^(?:câu|bài|question)\s*\d+\s*(?:\([^)]*\))?\s*[:.)\-]?/i.test(t) ||
    /^\[?(?:câu|bài)\s*\d+\]?/i.test(t) ||
    /^(?:phần|part)\s+[IVX0-9]+\b/i.test(t) ||
    /^(?:bảng\s+đáp\s+án|đáp\s+án|hướng\s+dẫn\s+chấm|hướng\s+dẫn\s+giải|lời\s+giải)/i.test(t)
  );
}

/**
 * Áp dụng luật chọn duy nhất 1 đáp án nổi bật trong cùng 1 nhóm phương án của 1 câu hỏi:
 * Ưu tiên: highlight -> màu chữ nổi bật -> gạch chân -> in đậm (chỉ cần ở nhãn A/B/C/D) -> in đậm toàn bộ phương án.
 * Nếu câu đã có dấu `*` sẵn thì giữ nguyên, không ghi đè.
 */
function resolveQuestionOptionClues(lineEntries) {
  const resultLines = [];
  let optionGroup = [];

  const flushOptionGroup = () => {
    if (!optionGroup.length) return;
    if (optionGroup.length >= 2) {
      const hasStarAlready = optionGroup.some((o) => /^\*\s*[A-F][.)]/.test(o.text));
      if (!hasStarAlready) {
        const tiers = ['highlight', 'color', 'underline', 'boldLabel', 'boldFull'];
        for (const tier of tiers) {
          const hits = optionGroup.filter((o) => o.clue?.[tier] === true);
          if (hits.length === 1) {
            hits[0].marked = true;
            break;
          }
        }
      }
    }
    for (const o of optionGroup) {
      resultLines.push(o.marked && !o.text.startsWith('*') ? `*${o.text}` : o.text);
    }
    optionGroup = [];
  };

  for (const entry of lineEntries) {
    if (entry.clue && !isQuestionBoundaryText(entry.text)) {
      // Nếu bắt đầu lại từ phương án A khi nhóm cũ đã có >= 2 phương án (đề không đánh số câu) -> chốt nhóm cũ trước
      if (entry.clue.label === 'A' && optionGroup.length >= 2) {
        flushOptionGroup();
      }
      optionGroup.push({ ...entry, marked: false });
    } else {
      flushOptionGroup();
      if (entry.text) resultLines.push(entry.text);
    }
  }
  flushOptionGroup();
  return resultLines;
}

async function parseXmlString(xmlStr) {
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser().parseFromString(xmlStr, 'application/xml');
  }
  const xmldom = await import('@xmldom/xmldom');
  const Parser = xmldom.DOMParser || xmldom.default?.DOMParser;
  return new Parser().parseFromString(xmlStr, 'text/xml');
}

function getPlainParagraphText(pEl) {
  const runs = extractParagraphRuns(pEl);
  return runs
    .map((r) => r.text)
    .join('')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Trích xuất văn bản sạch từ tệp .docx kèm giữ nguyên bảng đáp án nhiều cột và
 * gắn dấu `*` vào đúng phương án được giáo viên đánh dấu (tô nền / màu đỏ / gạch chân / in đậm nhãn A, B, C, D).
 */
export async function extractQuizTextFromDocx(arrayBuffer) {
  if (!arrayBuffer) return null;
  try {
    const jszipMod = await import('jszip');
    const JSZip = jszipMod.default || jszipMod;
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docEntry = zip.file('word/document.xml');
    if (!docEntry) return null;
    const xmlStr = await docEntry.async('string');
    if (!xmlStr) return null;

    const xmlDoc = await parseXmlString(xmlStr);
    const root = xmlDoc?.documentElement;
    if (!root) return null;
    const body = firstChildByLocal(root, 'body');
    if (!body) return null;

    const lineEntries = [];

    const pushParagraph = (pEl) => {
      const runs = extractParagraphRuns(pEl);
      if (!runs.length) return;
      const { fullText, charStyles } = buildCharStyleMap(runs);
      // Tách nếu trong 1 đoạn có ngắt dòng mềm (<w:br/>)
      const subLines = [];
      let segStart = 0;
      for (let i = 0; i <= fullText.length; i += 1) {
        if (i === fullText.length || fullText[i] === '\n') {
          const pieceText = fullText.slice(segStart, i);
          const pieceStyles = charStyles.slice(segStart, i);
          if (pieceText.trim()) {
            subLines.push({ pieceText, pieceStyles });
          }
          segStart = i + 1;
        }
      }
      for (const sub of subLines) {
        const segs = splitInlineMcqSegmentsWithStyles(sub.pieceText, sub.pieceStyles);
        for (const s of segs) {
          lineEntries.push(s);
        }
      }
    };

    const pushTable = (tblEl) => {
      const rows = directChildrenByLocal(tblEl, 'tr');
      for (const tr of rows) {
        const cells = directChildrenByLocal(tr, 'tc');
        const cellTexts = cells.map((tc) => {
          const ps = directChildrenByLocal(tc, 'p');
          return ps
            .map(getPlainParagraphText)
            .filter(Boolean)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        });
        const nonEmpty = cellTexts.filter(Boolean);
        if (!nonEmpty.length) continue;
        // Nếu bảng thực chất là khung 1 cột chứa câu hỏi hoặc phương án -> đi sâu từng đoạn để giữ dấu đáp án
        if (cells.length === 1) {
          const ps = directChildrenByLocal(cells[0], 'p');
          for (const p of ps) pushParagraph(p);
        } else {
          lineEntries.push({ text: cellTexts.join(' | ').replace(/(?:\s*\|\s*)+$/, '').trim(), clue: null });
        }
      }
    };

    for (let i = 0; i < body.childNodes.length; i += 1) {
      const ch = body.childNodes[i];
      if (ch.nodeType !== 1) continue;
      const ln = ch.localName || (ch.nodeName.includes(':') ? ch.nodeName.split(':').pop() : ch.nodeName);
      if (ln === 'p') {
        pushParagraph(ch);
      } else if (ln === 'tbl') {
        pushTable(ch);
      } else if (ln === 'sdt') {
        const sdtContent = firstChildByLocal(ch, 'sdtContent');
        if (sdtContent) {
          for (let j = 0; j < sdtContent.childNodes.length; j += 1) {
            const inner = sdtContent.childNodes[j];
            if (inner.nodeType !== 1) continue;
            const iln = inner.localName || (inner.nodeName.includes(':') ? inner.nodeName.split(':').pop() : inner.nodeName);
            if (iln === 'p') pushParagraph(inner);
            else if (iln === 'tbl') pushTable(inner);
          }
        }
      }
    }

    if (!lineEntries.length) return null;
    const resolvedLines = resolveQuestionOptionClues(lineEntries);
    const out = resolvedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return out || null;
  } catch {
    return null;
  }
}
