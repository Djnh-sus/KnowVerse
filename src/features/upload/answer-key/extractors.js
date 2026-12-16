// src/features/upload/answer-key/extractors.js — Bộ đọc tệp đáp án độc lập (.docx, .xlsx, .html, .json).
import { cleanHtmlToMarkdown } from '../html-cleaner.js';
import { convertOmmlNodeToLatex } from '../omml-to-latex.js';
import {
  getLocalName,
  getAttr,
  directChildrenByLocal,
  firstChildByLocal,
  findDescendantByLocal,
  parseXmlDoc,
  isTruthyXmlAttr,
  loadOleEquationsMap,
} from '../shared/xml-dom.js';
import { LETTERS, detectSectionPartHint } from '../shared/quiz-tokens.js';
import {
  isAnswerKeyHeadingLine,
  detectExamCodeHeading,
  encodeTfVals,
  createEmptyKeySet,
  classifyAndRecordCellAnswer,
} from './key-set.js';
import { parseQuestionNumCell } from './table-grid.js';

function isReddishAnswerColor(hexRaw) {
  const hex = String(hexRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return r >= 150 && r - g >= 60 && r - b >= 60;
}

function collectParagraphParts(el, oleByRelId, parts) {
  if (!el?.childNodes) return;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const ch = el.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const ln = getLocalName(ch);
    if (ln === 'pPr' || ln === 'drawing') continue;
    if (ln === 'oMath' || ln === 'oMathPara') {
      const latex = convertOmmlNodeToLatex(ch);
      if (latex) parts.push(`$${latex}$`);
      continue;
    }
    if (ln === 'r') {
      const rPr = firstChildByLocal(ch, 'rPr');
      const uEl = rPr ? firstChildByLocal(rPr, 'u') : null;
      const hasUnderline = Boolean(uEl && isTruthyXmlAttr(getAttr(uEl, 'val')));
      const hlEl = rPr ? firstChildByLocal(rPr, 'highlight') : null;
      const hlVal = hlEl ? String(getAttr(hlEl, 'val') || '').toLowerCase() : '';
      const hasHighlight = Boolean(hlVal) && hlVal !== 'none';
      const colEl = rPr ? firstChildByLocal(rPr, 'color') : null;
      const hasRed = Boolean(colEl && isReddishAnswerColor(getAttr(colEl, 'val')));

      let runTxt = '';
      for (let k = 0; k < ch.childNodes.length; k += 1) {
        const rc = ch.childNodes[k];
        if (rc.nodeType !== 1) continue;
        const rln = getLocalName(rc);
        if (rln === 't' || rln === 'delText') runTxt += rc.textContent || '';
        else if (rln === 'tab') runTxt += '   ';
        else if (rln === 'br' || rln === 'cr') runTxt += '\n';
        else if (rln === 'object') {
          const oleNode = findDescendantByLocal(rc, 'OLEObject');
          const rId = oleNode ? getAttr(oleNode, 'id') : null;
          const oleEntry = rId ? oleByRelId.get(rId) : null;
          if (oleEntry?.ok && oleEntry.latex) runTxt += `$${oleEntry.latex}$`;
        }
      }
      if (runTxt) {
        const trimmedRun = runTxt.trim();
        if ((hasUnderline || hasHighlight || hasRed) && /^[A-F][.)]$/.test(trimmedRun)) {
          parts.push(runTxt.replace(trimmedRun, `++${trimmedRun}++`));
        } else {
          parts.push(runTxt);
        }
      }
      continue;
    }
    if (ln === 'AlternateContent') {
      const choice = firstChildByLocal(ch, 'Choice') || firstChildByLocal(ch, 'Fallback');
      if (choice) collectParagraphParts(choice, oleByRelId, parts);
      continue;
    }
    if (ln === 'hyperlink' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent' || ln === 'ins') {
      collectParagraphParts(ch, oleByRelId, parts);
    }
  }
}

function extractParagraphPlainWithMath(pEl, oleByRelId) {
  const parts = [];
  collectParagraphParts(pEl, oleByRelId, parts);
  return parts.join('').replace(/[ \t]+/g, ' ').trim();
}

function extractDocxAnswerTable(tblEl, oleByRelId, lineIndex) {
  const rawRows = [];
  for (const tr of directChildrenByLocal(tblEl, 'tr')) {
    const row = [];
    for (const tc of directChildrenByLocal(tr, 'tc')) {
      const tcPr = firstChildByLocal(tc, 'tcPr');
      const gsEl = tcPr ? firstChildByLocal(tcPr, 'gridSpan') : null;
      const vmEl = tcPr ? firstChildByLocal(tcPr, 'vMerge') : null;
      const colspan = Math.max(1, Number(gsEl ? getAttr(gsEl, 'val') : 1) || 1);
      const vMerge = vmEl ? (getAttr(vmEl, 'val') === 'restart' ? 'restart' : 'continue') : null;
      const paragraphs = directChildrenByLocal(tc, 'p')
        .map((p) => extractParagraphPlainWithMath(p, oleByRelId))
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
  return rawRows.length ? { rawRows, lineIndex } : null;
}

function collectDocxBodyNode(ch, oleByRelId, lines, tables) {
  const ln = getLocalName(ch);
  if (ln === 'p') {
    const txt = extractParagraphPlainWithMath(ch, oleByRelId);
    if (txt) {
      for (const sub of txt.split('\n')) {
        if (sub.trim()) lines.push(sub.trim());
      }
    }
    return;
  }
  if (ln === 'tbl') {
    const parsedTbl = extractDocxAnswerTable(ch, oleByRelId, lines.length);
    if (parsedTbl) tables.push(parsedTbl);
    return;
  }
  if (ln === 'sdt') {
    const content = firstChildByLocal(ch, 'sdtContent');
    if (content) {
      for (let j = 0; j < content.childNodes.length; j += 1) {
        const inner = content.childNodes[j];
        if (inner.nodeType === 1) collectDocxBodyNode(inner, oleByRelId, lines, tables);
      }
    }
  }
}

export async function extractStructuredAnswerDocx(arrayBuffer) {
  const jszipMod = await import('jszip');
  const JSZip = jszipMod.default || jszipMod;
  const zip = await JSZip.loadAsync(arrayBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) return { lines: [], tables: [] };

  const oleByRelId = await loadOleEquationsMap(zip, { targetPattern: /embeddings\/oleObject/i });
  const xmlDoc = await parseXmlDoc(await docEntry.async('string'));
  const body = xmlDoc?.documentElement ? firstChildByLocal(xmlDoc.documentElement, 'body') : null;
  if (!body) return { lines: [], tables: [] };

  const lines = [];
  const tables = [];
  for (let i = 0; i < body.childNodes.length; i += 1) {
    const ch = body.childNodes[i];
    if (ch.nodeType === 1) collectDocxBodyNode(ch, oleByRelId, lines, tables);
  }
  return { lines, tables };
}

function excelColLettersToIndex(letters) {
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function parseExcelCellRef(ref) {
  const m = String(ref || '').match(/^([A-Z]+)(\d+)$/i);
  if (!m) return null;
  return { row: Number(m[2]) - 1, col: excelColLettersToIndex(m[1].toUpperCase()) };
}

function collectSharedStringText(node) {
  if (!node?.childNodes) return '';
  let out = '';
  for (let i = 0; i < node.childNodes.length; i += 1) {
    const c = node.childNodes[i];
    if (c.nodeType !== 1) continue;
    if (getLocalName(c) === 't') out += c.textContent || '';
    else out += collectSharedStringText(c);
  }
  return out;
}

async function loadXlsxSharedStrings(zip) {
  const sharedStrings = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (!ssFile) return sharedStrings;
  const ssDoc = await parseXmlDoc(await ssFile.async('string'));
  const sis = ssDoc?.documentElement ? directChildrenByLocal(ssDoc.documentElement, 'si') : [];
  for (const si of sis) {
    sharedStrings.push(collectSharedStringText(si));
  }
  return sharedStrings;
}

function parseXlsxMergeCells(root) {
  const mergeMap = new Map();
  const coveredByMerge = new Set();
  const mcEl = firstChildByLocal(root, 'mergeCells');
  if (!mcEl) return { mergeMap, coveredByMerge };
  for (const mc of directChildrenByLocal(mcEl, 'mergeCell')) {
    const ref = getAttr(mc, 'ref') || '';
    const parts = ref.split(':');
    if (parts.length !== 2) continue;
    const a = parseExcelCellRef(parts[0]);
    const b = parseExcelCellRef(parts[1]);
    if (!a || !b) continue;
    const r1 = Math.min(a.row, b.row);
    const r2 = Math.max(a.row, b.row);
    const c1 = Math.min(a.col, b.col);
    const c2 = Math.max(a.col, b.col);
    mergeMap.set(`${r1},${c1}`, { colspan: c2 - c1 + 1, rowspan: r2 - r1 + 1 });
    for (let rr = r1; rr <= r2; rr += 1) {
      for (let cc = c1; cc <= c2; cc += 1) {
        if (rr !== r1 || cc !== c1) coveredByMerge.add(`${rr},${cc}`);
      }
    }
  }
  return { mergeMap, coveredByMerge };
}

function flushXlsxBlock(curBlockRows, lines, tables) {
  if (curBlockRows.length >= 2) {
    tables.push({ rawRows: curBlockRows, lineIndex: lines.length });
  } else if (curBlockRows.length === 1) {
    const txt = curBlockRows[0].map((c) => c.text).filter(Boolean).join(' | ');
    if (txt) lines.push(txt);
  }
}

export async function extractTablesFromXlsx(arrayBuffer) {
  const jszipMod = await import('jszip');
  const JSZip = jszipMod.default || jszipMod;
  const zip = await JSZip.loadAsync(arrayBuffer);
  const sharedStrings = await loadXlsxSharedStrings(zip);

  const sheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const tables = [];
  const lines = [];

  for (const sp of sheetPaths) {
    const doc = await parseXmlDoc(await zip.file(sp).async('string'));
    const root = doc?.documentElement;
    if (!root) continue;

    const { mergeMap, coveredByMerge } = parseXlsxMergeCells(root);
    const sheetData = firstChildByLocal(root, 'sheetData');
    if (!sheetData) continue;

    const cellMatrix = new Map();
    let maxRow = -1;
    let maxCol = -1;

    for (const rowEl of directChildrenByLocal(sheetData, 'row')) {
      const explicitRow = Number(getAttr(rowEl, 'r')) - 1;
      let autoCol = 0;
      for (const cEl of directChildrenByLocal(rowEl, 'c')) {
        const ref = getAttr(cEl, 'r');
        const parsedRef = ref ? parseExcelCellRef(ref) : null;
        const rIdx = parsedRef ? parsedRef.row : explicitRow >= 0 ? explicitRow : maxRow + 1;
        const cIdx = parsedRef ? parsedRef.col : autoCol;
        autoCol = cIdx + 1;

        const cType = getAttr(cEl, 't') || '';
        let val = '';
        if (cType === 's') {
          const vEl = firstChildByLocal(cEl, 'v');
          const sIdx = Number(vEl?.textContent?.trim());
          val = Number.isInteger(sIdx) && sharedStrings[sIdx] != null ? sharedStrings[sIdx] : '';
        } else if (cType === 'inlineStr') {
          const isEl = firstChildByLocal(cEl, 'is');
          val = isEl ? isEl.textContent || '' : '';
        } else {
          const vEl = firstChildByLocal(cEl, 'v');
          val = vEl ? vEl.textContent || '' : '';
        }
        val = String(val).trim();
        if (!cellMatrix.has(rIdx)) cellMatrix.set(rIdx, new Map());
        cellMatrix.get(rIdx).set(cIdx, val);
        if (rIdx > maxRow) maxRow = rIdx;
        if (cIdx > maxCol) maxCol = cIdx;
      }
    }

    if (maxRow < 0 || maxCol < 0) continue;

    let curBlockRows = [];
    for (let r = 0; r <= maxRow; r += 1) {
      const rowMap = cellMatrix.get(r);
      const nonEmptyCols = rowMap ? Array.from(rowMap.entries()).filter(([, v]) => Boolean(v)) : [];
      if (!nonEmptyCols.length) {
        flushXlsxBlock(curBlockRows, lines, tables);
        curBlockRows = [];
        continue;
      }
      if (
        nonEmptyCols.length === 1 &&
        (detectSectionPartHint(nonEmptyCols[0][1]) || detectExamCodeHeading(nonEmptyCols[0][1]) || isAnswerKeyHeadingLine(nonEmptyCols[0][1]))
      ) {
        flushXlsxBlock(curBlockRows, lines, tables);
        curBlockRows = [];
        lines.push(nonEmptyCols[0][1]);
        continue;
      }
      const rawRow = [];
      for (let c = 0; c <= maxCol; c += 1) {
        if (coveredByMerge.has(`${r},${c}`)) continue;
        const merge = mergeMap.get(`${r},${c}`) || { colspan: 1, rowspan: 1 };
        const txt = rowMap?.get(c) || '';
        rawRow.push({
          text: txt,
          paragraphs: txt ? txt.split('\n') : [],
          colspan: merge.colspan,
          rowspan: merge.rowspan,
        });
      }
      curBlockRows.push(rawRow);
    }
    flushXlsxBlock(curBlockRows, lines, tables);
  }

  return { lines, tables };
}

function collectHtmlDomNode(node, lines, tables) {
  if (!node || node.nodeType !== 1) return;
  const tag = node.tagName;
  if (tag === 'TABLE') {
    const rawRows = [];
    for (const tr of node.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')) {
      const row = [];
      for (const cell of tr.children) {
        if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
        const colspan = Math.max(1, Number(cell.getAttribute('colspan')) || 1);
        const rowspan = Math.max(1, Number(cell.getAttribute('rowspan')) || 1);
        const text = (cell.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
        row.push({ text, paragraphs: text ? text.split('\n') : [], colspan, rowspan });
      }
      if (row.length) rawRows.push(row);
    }
    if (rawRows.length) tables.push({ rawRows, lineIndex: lines.length });
    return;
  }
  if (/^(?:P|DIV|H[1-6]|LI|PRE|BLOCKQUOTE)$/.test(tag) && !node.querySelector('table')) {
    const txt = (node.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
    if (txt) lines.push(txt);
    return;
  }
  for (const ch of node.children) collectHtmlDomNode(ch, lines, tables);
}

function pushHtmlTextChunk(chunk, lines) {
  const plain = cleanHtmlToMarkdown(chunk, { stripAllHtml: true, inline: false });
  for (const ln of plain.split('\n')) {
    if (ln.trim()) lines.push(ln.trim());
  }
}

export function extractStructuredAnswerHtml(htmlString) {
  const html = String(htmlString || '');
  const lines = [];
  const tables = [];

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, style, noscript, iframe, object').forEach((el) => el.remove());
    if (doc.body) collectHtmlDomNode(doc.body, lines, tables);
    return { lines, tables };
  }

  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let lastIdx = 0;
  let tm;

  while ((tm = tableRe.exec(cleaned)) !== null) {
    if (tm.index > lastIdx) pushHtmlTextChunk(cleaned.slice(lastIdx, tm.index), lines);
    const tblInner = tm[1];
    const rawRows = [];
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trm;
    while ((trm = trRe.exec(tblInner)) !== null) {
      const row = [];
      const tdRe = /<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let tdm;
      while ((tdm = tdRe.exec(trm[1])) !== null) {
        const attrs = tdm[2] || '';
        const csM = attrs.match(/\bcolspan\s*=\s*["']?(\d+)/i);
        const rsM = attrs.match(/\browspan\s*=\s*["']?(\d+)/i);
        const text = cleanHtmlToMarkdown(tdm[3], { stripAllHtml: true, inline: true });
        row.push({
          text,
          paragraphs: text ? [text] : [],
          colspan: Math.max(1, Number(csM?.[1]) || 1),
          rowspan: Math.max(1, Number(rsM?.[1]) || 1),
        });
      }
      if (row.length) rawRows.push(row);
    }
    if (rawRows.length) tables.push({ rawRows, lineIndex: lines.length });
    lastIdx = tm.index + tm[0].length;
  }
  if (lastIdx < cleaned.length) pushHtmlTextChunk(cleaned.slice(lastIdx), lines);

  return { lines, tables };
}

function fillKeySetFromJsonObj(ks, obj) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const qNum = Number(item.q_num || item.qNum || item.number || idx + 1);
      const part = ['mcq', 'tf', 'short'].includes(item.qtype) ? item.qtype : null;
      const ans = item.answer ?? item.dap_an ?? item.key;
      if (ans != null) {
        if (typeof ans === 'object' && Number.isInteger(ans.index)) {
          ks.recordAnswer('mcq', qNum, LETTERS[ans.index] || '');
        } else if (typeof ans === 'object' && Array.isArray(ans.values)) {
          ks.recordAnswer('tf', qNum, encodeTfVals(ans.values));
        } else if (typeof ans === 'object' && Array.isArray(ans.accepted)) {
          ks.recordAnswer('short', qNum, ans.accepted.join(' | '));
        } else {
          classifyAndRecordCellAnswer(ks, part, qNum, String(ans));
        }
      }
      if (typeof item.explain === 'string' && item.explain.trim()) {
        ks.recordExplain(part, qNum, item.explain.trim());
      }
    });
    return;
  }

  for (const part of ['mcq', 'tf', 'short']) {
    if (obj[part] && typeof obj[part] === 'object') {
      for (const [k, v] of Object.entries(obj[part])) {
        const qn = parseQuestionNumCell(k, { allowThreeDigit: true });
        if (qn != null) classifyAndRecordCellAnswer(ks, part, qn, String(v ?? ''));
      }
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (['mcq', 'tf', 'short', 'codes', 'byCode', 'title'].includes(k)) continue;
    const qn = parseQuestionNumCell(k, { allowThreeDigit: true });
    if (qn != null && (typeof v === 'string' || typeof v === 'number')) {
      classifyAndRecordCellAnswer(ks, null, qn, String(v));
    }
  }
}

export function parseJsonAnswerKey(rawText, preferredCode = null) {
  let parsed;
  try {
    parsed = JSON.parse(String(rawText || '').trim());
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  if (parsed.codes && typeof parsed.codes === 'object' && !Array.isArray(parsed.codes)) {
    const byCode = {};
    for (const c of Object.keys(parsed.codes)) {
      const ks = createEmptyKeySet();
      fillKeySetFromJsonObj(ks, parsed.codes[c]);
      byCode[c.toUpperCase()] = ks;
    }
    const normCodes = Object.keys(byCode);
    const pref = preferredCode ? String(preferredCode).trim().toUpperCase() : null;
    const selectedCode = pref && byCode[pref] ? pref : normCodes[0] || null;
    const activeKey = selectedCode ? byCode[selectedCode] : createEmptyKeySet();
    return {
      matched: activeKey.count > 0,
      codes: normCodes.length >= 2 ? normCodes : [],
      selectedCode: normCodes.length >= 2 ? selectedCode : null,
      byCode: normCodes.length >= 2 ? byCode : { default: activeKey },
      activeKey,
      warnings: [],
    };
  }

  const ks = createEmptyKeySet();
  fillKeySetFromJsonObj(ks, parsed.questions || parsed.answers || parsed);
  return {
    matched: ks.count > 0 || ks.explains.size > 0,
    codes: [],
    selectedCode: null,
    byCode: { default: ks },
    activeKey: ks,
    warnings: [],
  };
}
