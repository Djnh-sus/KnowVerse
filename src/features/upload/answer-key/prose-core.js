// src/features/upload/answer-key/prose-core.js — Lõi phân tích bảng + văn bản đáp án & lời giải chi tiết (tách flushSolution cấp 1).
import {
  stripMarkdownWrappers,
  detectSectionPartHint,
  parseTfAnswerString,
} from '../shared/quiz-tokens.js';
import {
  SOLUTION_ONLY_HEADING_RE,
  isAnswerKeyHeadingLine,
  isPlaceholderKeyValue,
  normalizeShortAnswerValue,
  parseBoolToken,
  encodeTfVals,
  parseMcqLetter,
  detectExamCodeHeading,
  createEmptyKeySet,
  classifyAndRecordCellAnswer,
} from './key-set.js';
import { parseQuestionNumCell } from './table-grid.js';
import { parseTableIntoKeys } from './table-layouts.js';

const PAIR_REGEX =
  /(?:[Cc][âÂ][Uu]\s*)?(\d{1,3})\s*(?:[:.\-)]\s*|\s+)([ĐDSTF](?:[\s,\-/]+[ĐDSTF]){3}(?![\p{L}\p{N}])|[ĐDSTF]{4}(?![\p{L}\p{N}])|[A-F](?![\p{L}\p{N}]))/gu;
const COMPACT_PAIR_REGEX = /(?<![\p{L}\p{N}])(\d{1,3})([A-F])(?![\p{L}\p{N}])/gu;

function splitPipeOrTabRow(line) {
  const s = String(line || '').trim();
  if (!s) return null;
  if (s.includes('|')) {
    const trimmed = s.replace(/^\|/, '').replace(/\|$/, '');
    const cells = trimmed.split('|').map((c) => c.trim());
    return cells.length >= 2 ? cells : null;
  }
  if (s.includes('\t')) {
    const cells = s.split('\t').map((c) => c.trim());
    return cells.length >= 2 ? cells : null;
  }
  if (/\s{2,}/.test(s)) {
    const cells = s.split(/\s{2,}/).map((c) => c.trim());
    return cells.length >= 2 ? cells : null;
  }
  return null;
}

function isPipeDividerCells(cells) {
  return Array.isArray(cells) && cells.length >= 2 && cells.every((c) => !c || /^:?-+:?$/.test(c));
}

function indexTablesByLine(rawTables) {
  const tablesByLine = new Map();
  const unindexedTables = [];
  for (const tbl of rawTables) {
    if (tbl && Number.isInteger(tbl.lineIndex)) {
      if (!tablesByLine.has(tbl.lineIndex)) tablesByLine.set(tbl.lineIndex, []);
      tablesByLine.get(tbl.lineIndex).push(tbl);
    } else if (tbl) {
      unindexedTables.push(tbl);
    }
  }
  return { tablesByLine, unindexedTables };
}

function isSolutionSectionBoundary(rawLines, idx, tablesByLine = null) {
  if (tablesByLine?.has(idx + 1)) return true;
  for (let j = idx + 1; j < rawLines.length && j <= idx + 4; j += 1) {
    if (tablesByLine?.has(j)) return true;
    const rawNext = String(rawLines[j] || '').trim();
    if (!rawNext) continue;
    const next = stripMarkdownWrappers(rawNext);
    if (
      /^(?:câu|bài|question)\s*\d+\b/i.test(next) ||
      Boolean(detectSectionPartHint(next)) ||
      Boolean(detectExamCodeHeading(next)) ||
      Boolean(splitPipeOrTabRow(rawNext))
    ) {
      return true;
    }
    return false;
  }
  return false;
}

function findTrailingScanBoundary(rawLines, tablesByLine = null) {
  const minIdx = Math.max(2, Math.floor(rawLines.length * 0.2));
  let headingIdx = -1;
  let solutionIdx = -1;
  for (let i = minIdx; i < rawLines.length; i += 1) {
    const ln = rawLines[i].trim();
    if (!ln) continue;
    if (headingIdx < 0 && isAnswerKeyHeadingLine(ln)) {
      if (SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(ln))) {
        if (isSolutionSectionBoundary(rawLines, i, tablesByLine)) {
          headingIdx = i;
        }
      } else {
        headingIdx = i;
        break;
      }
    }
    if (
      solutionIdx < 0 &&
      SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(ln)) &&
      isSolutionSectionBoundary(rawLines, i, tablesByLine)
    ) {
      solutionIdx = i;
    }
  }
  if (headingIdx >= 0) return { scanStart: headingIdx, bodyCutoffLine: headingIdx, foundExplicitHeading: true };
  if (solutionIdx >= 0) return { scanStart: solutionIdx, bodyCutoffLine: solutionIdx, foundExplicitHeading: true };
  return { scanStart: 0, bodyCutoffLine: rawLines.length, foundExplicitHeading: false };
}

const EXPLICIT_SOL_MARKER_RE =
  /(?:^|\n)\s*(?:\*\*|__)?(?:lời\s+giải|hướng\s+dẫn\s+giải|giải\s+thích)(?:\*\*|__)?\s*[:\-]?/i;

function extractTfFromProseBlock(text) {
  const vals = [null, null, null, null];
  let hits = 0;
  const lines = String(text || '').split('\n');
  for (const rawLine of lines) {
    const ln = stripMarkdownWrappers(rawLine).replace(
      /\*\s*(\(?\[?(?:đúng|sai|đ|s|true|false)\]?\)?)\s*\*/gi,
      '$1'
    );
    const m = ln.match(/^(?:[-*+•]\s*)?(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([a-d])[.):])\s+(.+)$/i);
    if (!m) continue;
    const idx = ['a', 'b', 'c', 'd'].indexOf((m[1] || m[2] || '').toLowerCase());
    if (idx < 0) continue;
    const body = m[3].trim();
    const isTrue =
      /^(?:(?:\[|\()?(?:đúng|true)(?:\]|\))?|(?:\[|\()(?:đ)(?:\]|\)))(?:\s*[:.\-–,;]|$|\s+)/i.test(body) ||
      /(?:\s*(?:\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[true\]|\(true\)|(?:->|=>|[-–—:])\s*(?:đúng|đ|true)|\b(?:nên|suy\s+ra|vậy|là)\s+(?:mệnh\s+đề\s+|ý\s+[a-d]\s+)?đúng))\s*\.?$/i.test(body);
    const isFalse =
      /^(?:(?:\[|\()?(?:sai|false)(?:\]|\))?|(?:\[|\()(?:s)(?:\]|\)))(?:\s*[:.\-–,;]|$|\s+)/i.test(body) ||
      /(?:\s*(?:\[sai\]|\(sai\)|\(s\)|\[s\]|\[false\]|\(false\)|(?:->|=>|[-–—:])\s*(?:sai|s|false)|\b(?:nên|suy\s+ra|vậy|là)\s+(?:mệnh\s+đề\s+|ý\s+[a-d]\s+)?sai))\s*\.?$/i.test(body);
    if (isTrue && !isFalse) {
      vals[idx] = true;
      hits += 1;
    } else if (isFalse && !isTrue) {
      vals[idx] = false;
      hits += 1;
    }
  }
  return hits >= 2 ? vals : null;
}

function looksLikeRawQuestionBody(text) {
  const lines = String(text || '')
    .split('\n')
    .map((l) => stripMarkdownWrappers(l))
    .filter(Boolean);
  let optCount = 0;
  for (const ln of lines) {
    if (/^(?:\*?\s*[A-F][.)]\s+|\*?\s*[a-d][.):]\s+)/.test(ln)) optCount += 1;
  }
  return optCount >= 2;
}

export function flushSolution(state, getCodeSet) {
  if (state.curSolQNum == null || !state.curSolBuf.length) return;
  const text = state.curSolBuf.join('\n').trim();
  if (!text) return;
  const targetSet = getCodeSet(state.activeCode);
  const effPart = state.curSolPart === 'auto' ? null : state.curSolPart;

  const tfHint =
    effPart === 'tf' || !effPart ? parseTfAnswerString(text) || extractTfFromProseBlock(text) : null;
  const mcqMatch =
    text.match(/(?:[Cc][Hh][Ọọ][Nn]|[Đđ][Áá][Pp]\s+[Áá][Nn])\s*(?:[:\-]\s*|\s+)\*?\s*([A-F])(?![\p{L}\p{N}])/u) ||
    text.match(/^\s*\*\s*([A-F])[.)]\s+/m) ||
    text.match(/\+\+\s*([A-F])[.)]?\s*\+\+/);
  const shortMatch = text.match(/(?:[Đđ][Áá][Pp]\s+[Ss][Ốố]|[Đđ][Áá][Pp]\s+[Áá][Nn]|[Kk][Ếế][Tt]\s+[Qq][Uu][Ảả])\s*[:\-=]\s*([^\n]+)/u);

  if (tfHint && (effPart === 'tf' || (!effPart && !mcqMatch))) {
    const enc = encodeTfVals(tfHint);
    if (enc) targetSet.recordAnswer('tf', state.curSolQNum, enc, { overwrite: false });
  } else if (mcqMatch && effPart !== 'short') {
    targetSet.recordAnswer(effPart || 'mcq', state.curSolQNum, mcqMatch[1].toUpperCase(), { overwrite: false });
  } else if (shortMatch && (effPart === 'short' || !mcqMatch)) {
    const val = normalizeShortAnswerValue(shortMatch[1]);
    if (val && val.length <= 60 && !isPlaceholderKeyValue(val)) {
      targetSet.recordAnswer('short', state.curSolQNum, val, { overwrite: false });
    }
  }

  const solMarkerIdx = text.search(EXPLICIT_SOL_MARKER_RE);
  let cleanExp = '';
  if (solMarkerIdx >= 0) {
    cleanExp = text
      .slice(solMarkerIdx)
      .replace(/^\s*(?:\*\*|__)?(?:lời\s+giải|hướng\s+dẫn\s+giải|giải\s+thích)(?:\*\*|__)?\s*[:\-]?\s*/i, '')
      .trim();
  } else if (state.inDetailedSolution && !looksLikeRawQuestionBody(text)) {
    cleanExp = text;
  }

  if (cleanExp) {
    targetSet.recordExplain(effPart, state.curSolQNum, cleanExp);
  }
  state.curSolQNum = null;
  state.curSolPart = null;
  state.curSolBuf = [];
}

function tryConsumeInlineTable(rawLines, startIdx, firstCells, state, getCodeSet) {
  const tableRows = [];
  let j = startIdx;
  while (j < rawLines.length) {
    const lineJ = rawLines[j].trim();
    if (!lineJ) break;
    const cellsJ = splitPipeOrTabRow(lineJ);
    if (!cellsJ) break;
    if (!isPipeDividerCells(cellsJ)) tableRows.push(cellsJ);
    j += 1;
  }
  if (tableRows.length >= 2) {
    const consumed = parseTableIntoKeys(tableRows, state.activePart, state.activeCode, getCodeSet);
    if (consumed > 0) return j - 1;
  }
  if (firstCells.length >= 5) {
    const qn = parseQuestionNumCell(firstCells[0]);
    if (qn != null) {
      const vals = firstCells.slice(1, 5).map((c) => parseBoolToken(c));
      const enc = encodeTfVals(vals);
      if (enc) {
        getCodeSet(state.activeCode).recordAnswer('tf', qn, enc);
        return startIdx;
      }
    }
  }
  return -1;
}

function tryConsumeProseQuestionLine(raw, standalone, state, getCodeSet) {
  const proseQMatch = stripMarkdownWrappers(raw).match(
    /^(?:câu|bài)\s*(\d{1,3})\s*(?:\(\s*(?:chọn|đáp\s*án)\s*[:\-]?\s*([A-F])\s*\))?\s*[:.)\-]?\s*(.*)$/i
  );
  if (!proseQMatch) return false;

  const qNum = Number(proseQMatch[1]);
  const parenAns = proseQMatch[2] ? proseQMatch[2].toUpperCase() : '';
  const rest = (proseQMatch[3] || '').trim();
  const targetSet = getCodeSet(state.activeCode);

  if (parenAns) {
    flushSolution(state, getCodeSet);
    targetSet.recordAnswer(state.activePart === 'auto' ? 'mcq' : (state.activePart || 'mcq'), qNum, parenAns);
    state.curSolQNum = qNum;
    state.curSolPart = state.activePart;
    state.curSolBuf = rest ? [rest] : [];
    return true;
  }

  if (state.inDetailedSolution) {
    flushSolution(state, getCodeSet);
    state.curSolQNum = qNum;
    state.curSolPart = state.activePart;
    state.curSolBuf = rest ? [rest] : [];
    return true;
  }

  if (rest) {
    const mcqOnly = parseMcqLetter(rest);
    const tfOnly = parseTfAnswerString(rest);
    if (tfOnly && (state.activePart === 'tf' || !mcqOnly)) {
      const enc = encodeTfVals(tfOnly);
      if (enc) {
        targetSet.recordAnswer('tf', qNum, enc);
        return true;
      }
    }
    if (mcqOnly && state.activePart !== 'short') {
      targetSet.recordAnswer('mcq', qNum, mcqOnly);
      return true;
    }
    if (state.activePart === 'short' && rest.length <= 80 && !/[A-F][.)]\s+/i.test(rest) && !/[?¿]/.test(rest)) {
      const norm = normalizeShortAnswerValue(rest);
      if (norm) {
        targetSet.recordAnswer('short', qNum, norm);
        return true;
      }
    }
    if (standalone) {
      flushSolution(state, getCodeSet);
      state.curSolQNum = qNum;
      state.curSolPart = state.activePart;
      state.curSolBuf = [rest];
      return true;
    }
  }
  return false;
}

function scanInlinePairs(raw, state, getCodeSet) {
  const targetSet = getCodeSet(state.activeCode);
  const effPart = state.activePart === 'auto' ? null : state.activePart;
  let m;
  PAIR_REGEX.lastIndex = 0;
  while ((m = PAIR_REGEX.exec(raw)) !== null) {
    const qNum = Number(m[1]);
    if (qNum >= 1 && qNum <= 300) {
      classifyAndRecordCellAnswer(targetSet, effPart, qNum, m[2].trim());
    }
  }
  COMPACT_PAIR_REGEX.lastIndex = 0;
  while ((m = COMPACT_PAIR_REGEX.exec(raw)) !== null) {
    const qNum = Number(m[1]);
    if (qNum >= 1 && qNum <= 300 && !targetSet.lookup(effPart || 'mcq', qNum)) {
      classifyAndRecordCellAnswer(targetSet, effPart || 'mcq', qNum, m[2].trim());
    }
  }
}

function finalizeCodeMap(codeMap, preferredCode) {
  const namedCodes = Array.from(codeMap.keys()).filter(
    (k) => k !== 'default' && (codeMap.get(k).count > 0 || codeMap.get(k).explains.size > 0)
  );
  const byCode = {};
  let codes = [];
  let selectedCode = null;
  let activeKey = createEmptyKeySet();

  if (namedCodes.length >= 2) {
    codes = namedCodes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const c of codes) byCode[c] = codeMap.get(c);
    const pref = preferredCode ? String(preferredCode).trim().toUpperCase() : null;
    selectedCode = pref && byCode[pref] ? pref : codes[0];
    activeKey = byCode[selectedCode];
  } else if (namedCodes.length === 1) {
    const only = codeMap.get(namedCodes[0]);
    const def = codeMap.get('default');
    if (def && def.count > 0) {
      for (const [k, v] of def.answers.entries()) {
        const [p, qn] = k.split(':');
        only.recordAnswer(p === 'any' ? null : p, Number(qn), v, { overwrite: false });
      }
      for (const [k, v] of def.explains.entries()) {
        const [p, qn] = k.split(':');
        if (!only.explains.has(k)) only.recordExplain(p === 'any' ? null : p, Number(qn), v);
      }
    }
    byCode.default = only;
    activeKey = only;
  } else {
    const def = codeMap.get('default') || createEmptyKeySet();
    byCode.default = def;
    activeKey = def;
  }

  return { codes, selectedCode, byCode, activeKey };
}

export function parseAnswerKeyCore({ lines = [], tables = [], standalone = false, preferredCode = null } = {}) {
  const rawLines = Array.isArray(lines) ? lines.map((l) => String(l ?? '')) : [];
  const rawTables = Array.isArray(tables) ? tables : [];
  const warnings = [];
  const { tablesByLine, unindexedTables } = indexTablesByLine(rawTables);

  let bodyCutoffLine = rawLines.length;
  let scanStart = 0;
  let foundExplicitHeading = false;

  if (!standalone) {
    const boundary = findTrailingScanBoundary(rawLines, tablesByLine);
    scanStart = boundary.scanStart;
    bodyCutoffLine = boundary.bodyCutoffLine;
    foundExplicitHeading = boundary.foundExplicitHeading;
    if (!foundExplicitHeading && unindexedTables.length === 0 && tablesByLine.size === 0) {
      const empty = createEmptyKeySet();
      return {
        matched: false,
        codes: [],
        selectedCode: null,
        byCode: { default: empty },
        activeKey: empty,
        bodyCutoffLine: rawLines.length,
        hasExplicitHeading: false,
        warnings,
      };
    }
  }

  const codeMap = new Map();
  const getCodeSet = (code) => {
    const key = code ? String(code).trim().toUpperCase() : 'default';
    if (!codeMap.has(key)) codeMap.set(key, createEmptyKeySet());
    return codeMap.get(key);
  };

  const state = {
    activeCode: null,
    activePart: null,
    inDetailedSolution: false,
    curSolQNum: null,
    curSolPart: null,
    curSolBuf: [],
  };

  for (const tbl of unindexedTables) {
    parseTableIntoKeys(tbl, tbl.partHint || state.activePart, state.activeCode, getCodeSet);
  }

  for (let i = scanStart; i < rawLines.length; i += 1) {
    if (tablesByLine.has(i)) {
      flushSolution(state, getCodeSet);
      for (const tbl of tablesByLine.get(i)) {
        parseTableIntoKeys(tbl, tbl.partHint || state.activePart, state.activeCode, getCodeSet);
      }
    }

    const raw = rawLines[i].trim();
    if (!raw) continue;

    if (i === scanStart && foundExplicitHeading) {
      if (SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(raw))) state.inDetailedSolution = true;
      continue;
    }

    if (
      SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(raw)) &&
      isSolutionSectionBoundary(rawLines, i, tablesByLine)
    ) {
      flushSolution(state, getCodeSet);
      state.inDetailedSolution = true;
      state.activePart = null;
      continue;
    }

    const codeHeading = detectExamCodeHeading(raw);
    if (codeHeading) {
      flushSolution(state, getCodeSet);
      state.activeCode = codeHeading;
      state.activePart = null;
      continue;
    }

    const partHint = detectSectionPartHint(raw);
    if (partHint) {
      flushSolution(state, getCodeSet);
      state.activePart = partHint;
      continue;
    }

    if (state.activePart === 'essay') continue;

    const firstCells = splitPipeOrTabRow(raw);
    if (firstCells && !state.inDetailedSolution) {
      const nextIdx = tryConsumeInlineTable(rawLines, i, firstCells, state, getCodeSet);
      if (nextIdx >= 0) {
        i = nextIdx;
        continue;
      }
    }

    if (tryConsumeProseQuestionLine(raw, standalone, state, getCodeSet)) continue;

    if (state.inDetailedSolution || (standalone && state.curSolQNum != null)) {
      if (state.curSolQNum != null) state.curSolBuf.push(raw);
      continue;
    }

    scanInlinePairs(raw, state, getCodeSet);
  }

  if (tablesByLine.has(rawLines.length)) {
    flushSolution(state, getCodeSet);
    for (const tbl of tablesByLine.get(rawLines.length)) {
      parseTableIntoKeys(tbl, tbl.partHint || state.activePart, state.activeCode, getCodeSet);
    }
  }
  flushSolution(state, getCodeSet);

  const { codes, selectedCode, byCode, activeKey } = finalizeCodeMap(codeMap, preferredCode);
  const matched = activeKey.count > 0 || activeKey.explains.size > 0;
  if (!matched && !standalone) bodyCutoffLine = rawLines.length;

  return {
    matched,
    codes,
    selectedCode,
    byCode,
    activeKey,
    bodyCutoffLine,
    hasExplicitHeading: foundExplicitHeading && matched,
    warnings,
  };
}
