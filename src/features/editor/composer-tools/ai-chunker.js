// src/features/editor/composer-tools/ai-chunker.js — Gom lô JSON, tạo bản đồ khung xương & chia đề thi theo ranh giới câu hỏi.
import { chunkText } from '../../upload/file-extract.js';
import {
  extractTrailingAnswerKey,
  wrapQuestionEnvelope,
  detectSectionPartHint,
  extractQuestionAnswerEvidence,
} from '../../upload/structure-scanner.js';
import {
  ANSWER_LINE_LOOSE_RE,
  hasExplicitCauQuestions,
  isSectionDividerHeadingLine,
  isExplicitQuestionStart,
  isStandalonePageNumberLine,
} from '../../upload/shared/quiz-tokens.js';

export function batchJsonItemsForAi(items, maxChunkChars = 3600) {
  if (!Array.isArray(items) || !items.length) return [];
  const chunks = [];
  let batch = [];
  let batchLen = 2; // []

  for (const item of items) {
    const serialized = JSON.stringify(item);
    if (!serialized) continue;
    if (batch.length > 0 && batchLen + serialized.length + 1 > maxChunkChars) {
      chunks.push(JSON.stringify(batch));
      batch = [];
      batchLen = 2;
    }
    if (serialized.length > maxChunkChars) {
      // Không bao giờ .slice() cắt ngang chuỗi JSON; giữ nguyên item thành 1 lô riêng (chỉ cắt an toàn nếu là chuỗi văn bản thuần quá dài)
      if (typeof item === 'string' && serialized.length > 15000) {
        chunks.push(JSON.stringify([item.slice(0, 14500)]));
      } else {
        chunks.push(JSON.stringify([item]));
      }
    } else {
      batch.push(item);
      batchLen += serialized.length + 1;
    }
  }
  if (batch.length > 0) chunks.push(JSON.stringify(batch));
  return chunks;
}

/**
 * Nén văn bản thành bản đồ dòng khung xương (Skeleton Line Map) cho Quét nhanh (mode='scan'):
 * - Giữ nguyên 100% số lượng và chỉ số dòng (L1..Ln) để marker-applier cắt lại từ dòng gốc đầy đủ không mất 1 ký tự nào.
 * - Chỉ rút gọn phần giữa của các dòng quá dài (> 160 ký tự) không phải dòng đáp án hay dòng chứa nhiều phương án ngang.
 */
export function buildSkeletonTextForScan(rawChunk) {
  const lines = String(rawChunk || '').replace(/\r\n?/g, '\n').split('\n');
  const out = lines.map((ln) => {
    if (ln.length <= 160) return ln;
    const t = ln.trim();
    if (ANSWER_LINE_LOOSE_RE.test(t) || /^(?:chọn|bảng\s+đáp\s+án)/i.test(t)) return ln;
    if (/\[\[KV_IMG_\d+\]\]/i.test(t)) return ln;
    if (/[A-F][.)]\s+.+[B-F][.)]\s+/.test(t)) return ln;
    return `${ln.slice(0, 115)} ... ${ln.slice(-30)}`;
  });
  return out.join('\n');
}

function isQuizQuestionStartLine(line, usesExplicitCau, usesAnyExplicitKeyword) {
  const t = String(line || '').trim();
  if (!t) return false;
  if (isExplicitQuestionStart(t, { usesExplicitCau })) return true;
  if (usesAnyExplicitKeyword) return false;
  return /^(?:\*\*|__)?\d{1,3}\s*[.)]\s+\S/.test(t);
}

function isQuizSectionHeadingLine(line) {
  const t = String(line || '').trim();
  return /^(?:\*\*|__|#{1,4}\s*)?(?:phần|part)\s+[IVX0-9]+\b/i.test(t);
}

function extractUnitQuestionNum(firstLine) {
  const t = String(firstLine || '').trim();
  const m =
    t.match(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*(\d+)/i) ||
    t.match(/^(?:\*\*|__)?(\d{1,3})\s*[.)]\s+\S/);
  return m ? Number(m[1]) : null;
}

function groupLinesIntoQuestionUnits(effectiveLines) {
  const usesExplicitCau = hasExplicitCauQuestions(effectiveLines);
  const usesAnyExplicitKeyword =
    usesExplicitCau || effectiveLines.some((ln) => isExplicitQuestionStart(ln, { usesExplicitCau: false }));
  const units = [];
  let activePartHeader = '';
  let activePartHint = null;
  let curUnitLines = [];
  let sawQuestionStart = false;

  const flushUnit = () => {
    if (!curUnitLines.length) return;
    const text = curUnitLines.join('\n').trim();
    const qNum = extractUnitQuestionNum(curUnitLines[0]);
    units.push({ partHeader: activePartHeader, partHint: activePartHint, qNum, text });
    curUnitLines = [];
  };

  for (const ln of effectiveLines) {
    const trimmed = String(ln || '').trim();
    if (isStandalonePageNumberLine(trimmed)) continue;

    const isStart = isQuizQuestionStartLine(trimmed, usesExplicitCau, usesAnyExplicitKeyword);
    const detectedPart = detectSectionPartHint(trimmed);

    if ((isQuizSectionHeadingLine(trimmed) || detectedPart) && !isStart) {
      flushUnit();
      activePartHeader = trimmed;
      activePartHint = detectedPart === 'auto' ? null : detectedPart;
      continue;
    }

    if (!isStart && isSectionDividerHeadingLine(trimmed, { usesExplicitCau })) {
      flushUnit();
      continue;
    }

    if (isStart) {
      sawQuestionStart = true;
      flushUnit();
      curUnitLines = [ln];
      continue;
    }

    if (sawQuestionStart && (trimmed || curUnitLines.length > 0)) {
      curUnitLines.push(ln);
    }
  }
  flushUnit();
  return units;
}

function buildFallbackParagraphChunks(effectiveLines, { limChars, limParts, answerKey, explainKey, hasExplicitKeyHeading }) {
  const sourceUnitsByKey = new Map();
  const joined = effectiveLines.join('\n').trim();
  const paraBlocks = joined
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  paraBlocks.forEach((b, idx) => {
    const key = `src_${idx + 1}`;
    sourceUnitsByKey.set(key, {
      key,
      idx: idx + 1,
      qNum: extractUnitQuestionNum(b.split('\n')[0]) || idx + 1,
      partHint: null,
      rawText: b,
      evidence: extractQuestionAnswerEvidence(b),
    });
  });

  return {
    chunks: chunkText(joined, limChars, limParts),
    externalAnswerKey: answerKey,
    externalExplainKey: explainKey,
    hasExplicitKeyHeading,
    sourceUnitsByKey,
  };
}

/**
 * Chia đề thi thành các phần theo đúng ranh giới câu hỏi (tuyệt đối không cắt ngang giữa 1 câu)
 * và tách riêng khối bảng đáp án + lời giải chi tiết ở cuối đề để ghép lại chính xác.
 */
export function chunkQuizByQuestions(rawText, { mode = 'scan', maxChars = null, maxQuestions = null } = {}) {
  const clean = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!clean) {
    return {
      chunks: [],
      externalAnswerKey: null,
      externalExplainKey: null,
      hasExplicitKeyHeading: false,
      sourceUnitsByKey: new Map(),
    };
  }

  const allLines = clean.split('\n');
  const { contentLines, answerKey, explainKey, hasExplicitKeyHeading = false } = extractTrailingAnswerKey(allLines);
  const effectiveLines = contentLines.length ? contentLines : allLines;

  const limChars = maxChars || (mode === 'scan' ? 14000 : 3200);
  const limQuestions = maxQuestions || (mode === 'scan' ? 50 : 8);
  const limParts = mode === 'scan' ? 10 : 35;

  const units = groupLinesIntoQuestionUnits(effectiveLines);
  if (units.length === 0) {
    return buildFallbackParagraphChunks(effectiveLines, {
      limChars,
      limParts,
      answerKey,
      explainKey,
      hasExplicitKeyHeading,
    });
  }

  const sourceUnitsByKey = new Map();
  const chunks = [];
  let curParts = [];
  let curChars = 0;
  let curQCount = 0;
  let curPartHeaderInChunk = '';

  const flushChunk = () => {
    if (!curParts.length) return;
    chunks.push(curParts.join('\n\n'));
    curParts = [];
    curChars = 0;
    curQCount = 0;
    curPartHeaderInChunk = '';
  };

  let globalUnitIdx = 0;
  for (const u of units) {
    globalUnitIdx += 1;
    const unitKey = `src_${globalUnitIdx}`;
    sourceUnitsByKey.set(unitKey, {
      key: unitKey,
      idx: globalUnitIdx,
      qNum: u.qNum,
      partHint: u.partHint,
      rawText: u.text,
      evidence: extractQuestionAnswerEvidence(u.text, { partHint: u.partHint }),
    });
    const unitPayload = mode === 'format' ? wrapQuestionEnvelope(u.text, { idx: globalUnitIdx, key: unitKey }) : u.text;
    const measuredLen = mode === 'scan' ? buildSkeletonTextForScan(u.text).length : unitPayload.length;
    const needsPartHeader = Boolean(u.partHeader && u.partHeader !== curPartHeaderInChunk);
    const addLen = measuredLen + (needsPartHeader ? u.partHeader.length + 2 : 0) + 2;

    if (curParts.length > 0 && (curQCount >= limQuestions || curChars + addLen > limChars)) {
      flushChunk();
    }
    if (u.partHeader && u.partHeader !== curPartHeaderInChunk) {
      curParts.push(u.partHeader);
      curChars += u.partHeader.length + 2;
      curPartHeaderInChunk = u.partHeader;
    }
    curParts.push(unitPayload);
    curChars += measuredLen + 2;
    curQCount += 1;
  }
  flushChunk();

  return {
    chunks: chunks.slice(0, limParts),
    externalAnswerKey: answerKey,
    externalExplainKey: explainKey,
    hasExplicitKeyHeading,
    sourceUnitsByKey,
  };
}
