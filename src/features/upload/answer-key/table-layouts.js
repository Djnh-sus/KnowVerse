// src/features/upload/answer-key/table-layouts.js — 6 bộ parser bố cục bảng đáp án (MultiCode, TfGridSpan, TfVMerge, Tf5x5, HorizontalPaired, VerticalPaired).
import { TF_LETTERS, stripMarkdownWrappers, detectSectionPartHint, parseTfAnswerString } from '../shared/quiz-tokens.js';
import {
  stripCognitiveTags,
  parseBoolToken,
  encodeTfVals,
  parseMcqLetter,
  classifyAndRecordCellAnswer,
} from './key-set.js';
import {
  normalizeTableToGrid,
  parseQuestionNumCell,
  looksLikeExamCodeToken,
  isNonAnswerHeaderCell,
  isSkipMetadataRow,
  isEssayRubricTable,
  splitCellAnswerAndExplain,
} from './table-grid.js';

export function tryParseMultiCodeTable(normTbl, activePart, getCodeSet) {
  const { grid, rawRows } = normTbl;
  if (grid.length < 2 || grid[0].length < 3) return 0;

  // Trường hợp A: Hàng đầu là mã đề: "Câu \ Mã đề | 101 | 102 | 103 | 104"
  const row0 = grid[0];
  const headerFirst = stripMarkdownWrappers(row0[0]).toLowerCase();
  const hasCodeHintInHeader = /mã\s*đề|đề\s*số|mã/i.test(headerFirst);

  const codeCols = [];
  for (let c = 1; c < row0.length; c += 1) {
    const code = looksLikeExamCodeToken(row0[c]);
    if (code) codeCols.push({ col: c, code });
  }
  const looksLikeVerticalMultiCode =
    codeCols.length >= 2 && (hasCodeHintInHeader || codeCols.every((x) => /^\d{3,4}$/.test(x.code)));

  if (looksLikeVerticalMultiCode) {
    let added = 0;
    let curPart = activePart;
    for (let r = 1; r < grid.length; r += 1) {
      const row = grid[r];
      const firstText = stripMarkdownWrappers(row[0]);
      const pHint = detectSectionPartHint(firstText);
      if (pHint) {
        curPart = pHint;
        continue;
      }
      if (curPart === 'essay' || isSkipMetadataRow(row)) continue;
      const qNum = parseQuestionNumCell(firstText);
      if (!qNum) continue;
      for (const { col, code } of codeCols) {
        const val = row[col] || '';
        const targetSet = getCodeSet(code);
        if (classifyAndRecordCellAnswer(targetSet, curPart, qNum, val)) added += 1;
      }
    }
    if (added >= 2) return added;
  }

  // Trường hợp B: Cột 0 là mã đề (101, 102, 103...), hàng 0 là số câu (1, 2, 3...)
  const qCols = [];
  for (let c = 1; c < row0.length; c += 1) {
    const qn = parseQuestionNumCell(row0[c]);
    if (qn != null) qCols.push({ col: c, qNum: qn });
  }
  if (qCols.length >= 2) {
    const codeRows = [];
    for (let r = 1; r < grid.length; r += 1) {
      const code = looksLikeExamCodeToken(grid[r][0]);
      if (code) codeRows.push({ row: r, code });
    }
    if (codeRows.length >= 2) {
      let added = 0;
      for (const { row, code } of codeRows) {
        const targetSet = getCodeSet(code);
        for (const { col, qNum } of qCols) {
          const val = grid[row][col] || '';
          const cellObj = rawRows[row]?.[col];
          const { ans, exp } = splitCellAnswerAndExplain(cellObj, val);
          if (classifyAndRecordCellAnswer(targetSet, activePart, qNum, ans, exp)) added += 1;
        }
      }
      if (added >= 2) return added;
    }
  }

  return 0;
}

export function tryParseTfGridSpanTable(normTbl, keySet) {
  const { rawRows, grid } = normTbl;
  if (rawRows.length < 2) return 0;

  let added = 0;
  for (let r = 0; r < rawRows.length - 1; r += 1) {
    const hdrCells = rawRows[r];
    const spanGroups = [];
    let colCursor = 0;
    for (const cell of hdrCells) {
      const cs = Math.max(1, Number(cell.colspan) || 1);
      const qn = parseQuestionNumCell(cell.text);
      if (qn != null && cs === 4) {
        spanGroups.push({ qNum: qn, startCol: colCursor });
      }
      colCursor += cs;
    }

    // Trường hợp 1: Có gridSpan=4 rõ ràng từ XML/HTML/XLSX
    if (spanGroups.length >= 1) {
      let valRowIdx = r + 1;
      if (valRowIdx < grid.length) {
        const subRow = grid[valRowIdx];
        const abcdCount = subRow.filter((c) => /^(?:ý\s*)?[a-d][.):]?$/i.test(stripMarkdownWrappers(c))).length;
        if (abcdCount >= 4 && valRowIdx + 1 < grid.length) valRowIdx += 1;
      }
      const valRow = grid[valRowIdx] || [];
      for (const grp of spanGroups) {
        const vals = [0, 1, 2, 3].map((k) => parseBoolToken(valRow[grp.startCol + k] || ''));
        const encoded = encodeTfVals(vals);
        if (encoded) {
          keySet.recordAnswer('tf', grp.qNum, encoded);
          added += 1;
        }
      }
      if (added > 0) r = valRowIdx;
      continue;
    }

    // Trường hợp 2: Bảng phẳng (pipe text) hàng trên CHỈ chứa số câu và hàng dưới có đúng 4*N ô Đ/S
    const hdrTexts = grid[r];
    const hasBoolOnHdr = hdrTexts.some((c) => parseBoolToken(c) !== null);
    if (hasBoolOnHdr) continue;
    const qNums = [];
    let leadOffset = 0;
    let nonNumContent = 0;
    for (let c = 0; c < hdrTexts.length; c += 1) {
      const qn = parseQuestionNumCell(hdrTexts[c]);
      if (qn != null) qNums.push(qn);
      else if (qNums.length === 0 && isNonAnswerHeaderCell(hdrTexts[c])) leadOffset = c + 1;
      else if (hdrTexts[c].trim()) nonNumContent += 1;
    }
    if (qNums.length >= 1 && nonNumContent === 0) {
      let valRowIdx = r + 1;
      if (valRowIdx < grid.length && grid[valRowIdx].every((c) => !c || /^:?-+:?$/.test(c))) valRowIdx += 1;
      const valRow = (grid[valRowIdx] || []).slice(leadOffset);
      const bools = valRow.map((c) => parseBoolToken(c)).filter((v) => v !== null);
      if (bools.length === qNums.length * 4) {
        for (let qi = 0; qi < qNums.length; qi += 1) {
          const slice = bools.slice(qi * 4, qi * 4 + 4);
          const encoded = encodeTfVals(slice);
          if (encoded) {
            keySet.recordAnswer('tf', qNums[qi], encoded);
            added += 1;
          }
        }
        r = valRowIdx;
      }
    }
  }

  return added;
}

export function tryParseTfVerticalVMergeTable(normTbl, keySet) {
  const { grid } = normTbl;
  if (grid.length < 5) return 0;

  let added = 0;
  for (let r = 0; r <= grid.length - 5; r += 1) {
    const hdr = grid[r];
    const qCols = [];
    for (let c = 0; c < hdr.length; c += 1) {
      const qn = parseQuestionNumCell(hdr[c]);
      if (qn != null) qCols.push({ col: c, qNum: qn });
    }
    if (!qCols.length) continue;

    let validBlock = 0;
    const colResults = [];
    for (const { col, qNum } of qCols) {
      const vals = [null, null, null, null];
      let hits = 0;
      for (let k = 0; k < 4; k += 1) {
        const rawCell = stripCognitiveTags(stripMarkdownWrappers(grid[r + 1 + k]?.[col] || ''));
        if (!rawCell) continue;
        const m = rawCell.match(/^(?:ý\s*)?([a-d])?\s*[.):\-]?\s*(đúng|sai|true|false|đ|s|t|f)$/i);
        if (m) {
          const idx = m[1] ? TF_LETTERS.indexOf(m[1].toLowerCase()) : k;
          const flag = parseBoolToken(m[2]);
          if (idx >= 0 && idx < 4 && flag !== null) {
            vals[idx] = flag;
            hits += 1;
          }
        }
      }
      if (hits >= 2) {
        validBlock += 1;
        colResults.push({ qNum, vals });
      }
    }

    if (validBlock >= 1) {
      for (const { qNum, vals } of colResults) {
        const encoded = encodeTfVals(vals);
        if (encoded) {
          keySet.recordAnswer('tf', qNum, encoded);
          added += 1;
        }
      }
      r += 4;
    }
  }
  return added;
}

export function tryParseTf5x5MatrixTable(normTbl, keySet) {
  const { grid } = normTbl;
  if (grid.length < 2 || grid[0].length < 5) return 0;

  let abcdCols = null;
  let startRow = 0;

  for (let r = 0; r < Math.min(2, grid.length); r += 1) {
    const found = {};
    for (let c = 0; c < grid[r].length; c += 1) {
      const cell = stripMarkdownWrappers(grid[r][c]).toLowerCase();
      const m = cell.match(/^(?:ý|mệnh\s*đề|lệnh)?\s*\(?([a-d])\)?[.):]?$/i);
      if (m && !(m[1] in found)) found[m[1]] = c;
    }
    if ('a' in found && 'b' in found && 'c' in found && 'd' in found) {
      abcdCols = [found.a, found.b, found.c, found.d];
      startRow = r + 1;
      break;
    }
  }

  let added = 0;
  for (let r = startRow; r < grid.length; r += 1) {
    const row = grid[r];
    if (isSkipMetadataRow(row)) continue;
    const qNum = parseQuestionNumCell(row[0]);
    if (qNum == null) continue;
    const cols = abcdCols || [1, 2, 3, 4];
    const vals = cols.map((ci) => parseBoolToken(row[ci] || ''));
    const validCount = vals.filter((v) => v !== null).length;
    if (validCount >= 2) {
      const encoded = encodeTfVals(vals);
      if (encoded) {
        keySet.recordAnswer('tf', qNum, encoded);
        added += 1;
      }
    }
  }
  return added;
}

export function tryParseHorizontalPairedTable(normTbl, activePart, keySet) {
  const { grid, rawRows } = normTbl;
  if (grid.length < 2) return 0;

  let added = 0;
  for (let r = 0; r < grid.length - 1; r += 1) {
    const rowA = grid[r];
    if (isSkipMetadataRow(rowA)) continue;

    const numsA = rowA.map((c) => parseQuestionNumCell(c));
    const numCount = numsA.filter((n) => n != null).length;
    if (numCount < 2) continue;

    const firstA = stripMarkdownWrappers(rowA[0]).toLowerCase();
    if (/^(?:đáp\s*án|đáp\s*số|chọn|trả\s*lời|kết\s*quả|mức\s*độ|điểm)$/.test(firstA)) continue;

    let nextR = r + 1;
    while (nextR < grid.length && grid[nextR].every((c) => !c || /^:?-+:?$/.test(c))) nextR += 1;
    if (nextR >= grid.length) break;
    const rowB = grid[nextR];
    if (isSkipMetadataRow(rowB)) continue;

    const aHasLabel = numsA[0] == null && (isNonAnswerHeaderCell(rowA[0]) || !rowA[0]);
    const bFirstIsLabel = isNonAnswerHeaderCell(rowB[0]);
    const colOffset = aHasLabel && !bFirstIsLabel && rowB.length < rowA.length ? -1 : !aHasLabel && bFirstIsLabel ? 1 : 0;

    let pairAdded = 0;
    for (let c = 0; c < rowA.length; c += 1) {
      const qNum = numsA[c];
      if (qNum == null) continue;
      const bCol = c + colOffset;
      if (bCol < 0 || bCol >= rowB.length) continue;
      const rawCell = rowB[bCol];
      if (!rawCell || !rawCell.trim()) continue;
      const cellObj = rawRows[nextR]?.[bCol];
      const { ans, exp } = splitCellAnswerAndExplain(cellObj, rawCell);
      if (classifyAndRecordCellAnswer(keySet, activePart, qNum, ans, exp)) {
        pairAdded += 1;
      }
    }

    if (pairAdded >= 1) {
      added += pairAdded;
      r = nextR;
      if (r + 1 < grid.length && isSkipMetadataRow(grid[r + 1])) r += 1;
    }
  }

  return added;
}

export function tryParseVerticalPairedTable(normTbl, activePart, keySet) {
  const { grid, rawRows } = normTbl;
  if (grid.length < 2 || grid[0].length < 2) return 0;

  const row0 = grid[0].map((c) => stripMarkdownWrappers(c).toLowerCase());
  const pairs = [];
  let startRow = 0;
  let headerMatched = false;

  for (let c = 0; c < row0.length - 1; c += 1) {
    if (
      /^(?:câu|bài|stt|câu\s*hỏi)$/.test(row0[c]) &&
      /^(?:đáp\s*án|đa|đáp\s*số|chọn|trả\s*lời|kết\s*quả|key)$/.test(row0[c + 1])
    ) {
      let expCol = -1;
      if (c + 2 < row0.length && /^(?:lời\s*giải|giải\s*thích|hướng\s*dẫn|ghi\s*chú)/.test(row0[c + 2])) {
        expCol = c + 2;
      }
      pairs.push({ qCol: c, ansCol: c + 1, expCol });
      headerMatched = true;
      c = expCol >= 0 ? expCol : c + 1;
    }
  }

  if (headerMatched) {
    startRow = 1;
  } else {
    for (let c = 0; c + 1 < grid[0].length; c += 2) {
      let hits = 0;
      for (let r = 0; r < Math.min(grid.length, 6); r += 1) {
        const qn = parseQuestionNumCell(grid[r][c]);
        const v = stripCognitiveTags(grid[r][c + 1] || '');
        if (
          qn != null &&
          v &&
          (parseMcqLetter(v) || parseTfAnswerString(v) || /^[-+]?\d+(?:[.,/]\d+)?$/.test(v.replace(/\u2212/g, '-')))
        ) {
          hits += 1;
        }
      }
      if (hits >= 2) pairs.push({ qCol: c, ansCol: c + 1, expCol: -1 });
    }
  }

  if (!pairs.length) return 0;

  let added = 0;
  for (let r = startRow; r < grid.length; r += 1) {
    const row = grid[r];
    if (row.every((c) => !c || /^:?-+:?$/.test(c)) || isSkipMetadataRow(row)) continue;
    for (const { qCol, ansCol, expCol } of pairs) {
      const qNum = parseQuestionNumCell(row[qCol]);
      if (qNum == null) continue;
      const rawVal = row[ansCol] || '';
      const cellObj = rawRows[r]?.[ansCol];
      const split = splitCellAnswerAndExplain(cellObj, rawVal);
      const exp = expCol >= 0 && row[expCol] ? row[expCol].trim() : split.exp;
      if (classifyAndRecordCellAnswer(keySet, activePart, qNum, split.ans, exp)) {
        added += 1;
      }
    }
  }
  return added;
}

export function parseTableIntoKeys(rawTbl, activePart, activeCode, getCodeSet) {
  if (activePart === 'essay') return 0;
  const normTbl = normalizeTableToGrid(rawTbl);
  if (!normTbl.grid.length || isEssayRubricTable(normTbl.grid)) return 0;

  const multiAdded = tryParseMultiCodeTable(normTbl, activePart, getCodeSet);
  if (multiAdded > 0) return multiAdded;

  const keySet = getCodeSet(activeCode);

  const tf5x5Added = tryParseTf5x5MatrixTable(normTbl, keySet);
  if (tf5x5Added > 0) return tf5x5Added;

  const tfSpanAdded = tryParseTfGridSpanTable(normTbl, keySet);
  if (tfSpanAdded > 0) return tfSpanAdded;

  const tfVMergeAdded = tryParseTfVerticalVMergeTable(normTbl, keySet);
  if (tfVMergeAdded > 0) return tfVMergeAdded;

  const horizAdded = tryParseHorizontalPairedTable(normTbl, activePart, keySet);
  if (horizAdded > 0) return horizAdded;

  const vertAdded = tryParseVerticalPairedTable(normTbl, activePart, keySet);
  if (vertAdded > 0) return vertAdded;

  return 0;
}
