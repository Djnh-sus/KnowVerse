// src/features/upload/scanner/deterministic-scan.js — Tầng 1: Bộ quét cấu trúc đề cục bộ (tách hàm phẳng, không hàm lồng).
import { cleanHtmlToMarkdown } from '../html-cleaner.js';
import { parseAnswerKeyCore } from '../answer-key/prose-core.js';
import {
  detectSectionPartHint,
  isGfmTableLine,
  hasExplicitCauQuestions,
  isSectionDividerHeadingLine,
  isExplicitQuestionStart,
  isStandalonePageNumberLine,
} from '../shared/quiz-tokens.js';
import { computeQuizDiagnostics } from './diagnostics.js';
import { detectAndParseJsonInput } from './json-importer.js';
import { parseQuizBlockLines } from './block-parser.js';

/**
 * Tách bảng / khối đáp án ở cuối đề (ủy quyền cho answer-key-parser.js hỗ trợ đủ 5 bố cục KHKT).
 */
export function extractTrailingAnswerKey(lines, tables = []) {
  const parsed = parseAnswerKeyCore({ lines, tables, standalone: false });
  const keySet = parsed.activeKey;
  const cutIndex = parsed.matched ? parsed.bodyCutoffLine : lines.length;

  return {
    contentLines: lines.slice(0, cutIndex),
    explainKey: {
      size: keySet.explains.size,
      lookup(partHint, qNum) {
        return keySet.lookupExplain(partHint, qNum);
      },
    },
    hasExplicitKeyHeading: Boolean(parsed.hasExplicitHeading && keySet.count > 0),
    answerKeyResult: parsed,
    answerKey: {
      byPart: keySet.byPart,
      global: keySet.global,
      answers: keySet.answers,
      explains: keySet.explains,
      count: keySet.count,
      lookup(partHint, qNum) {
        return keySet.lookup(partHint, qNum);
      },
    },
  };
}

function isQuestionStartLine(line, usesExplicitCau, usesAnyExplicitKeyword) {
  const t = String(line || '').trim();
  if (!t || isGfmTableLine(t)) return false;
  if (isExplicitQuestionStart(t, { usesExplicitCau })) return true;
  if (usesAnyExplicitKeyword) return false;
  return /^(?:\*\*|__)?\d{1,3}\s*[.)]\s+\S/.test(t);
}

function extractQuestionNumber(line) {
  const t = String(line || '').trim();
  const m =
    t.match(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*(\d+)/i) ||
    t.match(/^(?:\*\*|__)?(\d{1,3})\s*[.)]\s+\S/);
  return m ? Number(m[1]) : null;
}

function flushActiveBlock(state) {
  if (!state.curLines.length) return;
  if (state.curPartHint === 'essay') {
    state.skippedEssayCount += 1;
  } else {
    state.blocks.push({
      lines: state.curLines,
      qNum: state.curQNum,
      partHint: state.curPartHint === 'auto' ? null : state.curPartHint,
    });
  }
  state.curLines = [];
  state.curQNum = null;
}

function splitContentLinesIntoBlocks(contentLines) {
  const usesExplicitCau = hasExplicitCauQuestions(contentLines);
  const usesAnyExplicitKeyword =
    usesExplicitCau || contentLines.some((ln) => isExplicitQuestionStart(ln, { usesExplicitCau: false }));
  const state = {
    blocks: [],
    preambleLines: [],
    curLines: [],
    curQNum: null,
    curPartHint: null,
    activePartHint: null,
    inEssaySection: false,
    skippedEssayCount: 0,
    sawNumberedStart: false,
    sawAnySection: false,
  };

  for (const rawLine of contentLines) {
    const trimmed = rawLine.trim();
    if (isStandalonePageNumberLine(trimmed)) continue;

    const detectedPart = detectSectionPartHint(trimmed);
    const isStart = isQuestionStartLine(trimmed, usesExplicitCau, usesAnyExplicitKeyword);

    if (detectedPart && (!isStart || /^\d+[.)]\s*(?:câu\s+)?trắc\s+nghiệm/i.test(trimmed.replace(/^(?:\*\*|__)+/, '')))) {
      state.sawAnySection = true;
      flushActiveBlock(state);
      if (detectedPart === 'essay') {
        state.inEssaySection = true;
        state.activePartHint = 'essay';
      } else {
        state.inEssaySection = false;
        state.activePartHint = detectedPart;
      }
      continue;
    }

    if (
      !isStart &&
      (isSectionDividerHeadingLine(trimmed, { usesExplicitCau }) ||
        /^#{1,3}\s+/.test(trimmed) ||
        /^(?:\*\*|__)?(?:phần|part)\s+[IVX0-9]+/i.test(trimmed))
    ) {
      if (!state.sawNumberedStart && !state.sawAnySection && trimmed) {
        state.preambleLines.push(trimmed);
      }
      state.sawAnySection = true;
      flushActiveBlock(state);
      continue;
    }

    if (isStart) {
      state.sawNumberedStart = true;
      flushActiveBlock(state);
      state.curLines = [rawLine];
      state.curQNum = extractQuestionNumber(rawLine);
      state.curPartHint = state.inEssaySection ? 'essay' : state.activePartHint;
      continue;
    }

    if (state.inEssaySection) {
      if (state.curLines.length > 0) state.curLines.push(rawLine);
      continue;
    }

    if (!state.sawNumberedStart && !state.sawAnySection) {
      if (trimmed) state.preambleLines.push(trimmed);
      continue;
    }

    if (state.curLines.length === 0) continue;
    state.curLines.push(rawLine);
  }
  flushActiveBlock(state);
  return state;
}

function extractDetectedTitle(sawNumberedStart, preambleLines) {
  if (!sawNumberedStart || !preambleLines.length) return '';
  const firstPreamble = preambleLines[0].replace(/^#{1,4}\s+/, '').trim();
  if (firstPreamble.length >= 4 && firstPreamble.length <= 160 && !/^[A-F][.)]\s+/.test(firstPreamble)) {
    return firstPreamble;
  }
  return '';
}

function resolveFallbackBlocks(contentLines, state) {
  if (state.sawNumberedStart || state.blocks.length > 1) return state.blocks;
  const partHint = state.activePartHint === 'auto' ? null : state.activePartHint;
  const byParagraph = contentLines
    .join('\n')
    .split(/\n\s*(?:---+|\*\*\*+)\s*\n|\n{2,}/)
    .map((chunk) => chunk.split('\n').filter((l) => l.trim()))
    .filter((arr) => arr.length > 0);
  if (byParagraph.length >= 2) {
    return byParagraph.map((arr, idx) => ({ lines: arr, qNum: idx + 1, partHint }));
  }
  if (state.blocks.length === 0 && state.preambleLines.length > 0) {
    return [{ lines: state.preambleLines, qNum: 1, partHint }];
  }
  return state.blocks;
}

/**
 * Bộ quét câu hỏi cục bộ thông minh (Tầng 1).
 */
export function scanRawQuizDeterministically(rawText, { tables = [], mathtypeWarnings = [] } = {}) {
  const rawStr = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!rawStr) {
    return { questions: [], title: '', diagnostics: computeQuizDiagnostics([], { mathtypeWarnings }) };
  }

  const jsonHit = detectAndParseJsonInput(rawStr, 'quiz');
  if (jsonHit.matched && jsonHit.mode === 'direct_quiz') {
    return {
      questions: jsonHit.questions,
      title: jsonHit.title || '',
      diagnostics: jsonHit.diagnostics,
    };
  }

  const clean = cleanHtmlToMarkdown(rawStr, { inline: false });
  if (!clean) {
    return { questions: [], title: '', diagnostics: computeQuizDiagnostics([], { mathtypeWarnings }) };
  }

  const allLines = clean.split('\n');
  const { contentLines, answerKey, explainKey } = extractTrailingAnswerKey(allLines, tables);
  const splitState = splitContentLinesIntoBlocks(contentLines);
  const detectedTitle = extractDetectedTitle(splitState.sawNumberedStart, splitState.preambleLines);
  const finalBlocks = resolveFallbackBlocks(contentLines, splitState);

  let answerKeyAppliedCount = 0;
  let explainAppliedCount = 0;
  const questions = [];
  for (let i = 0; i < finalBlocks.length && questions.length < 200; i += 1) {
    const blk = finalBlocks[i];
    const nonEmpty = blk.lines.filter((l) => l.trim());
    if (!nonEmpty.length) continue;
    const keyNum = blk.qNum || questions.length + 1;
    const extAns = answerKey.lookup(blk.partHint, keyNum);
    const extExp = explainKey?.lookup ? explainKey.lookup(blk.partHint, keyNum) : '';
    if (extAns) answerKeyAppliedCount += 1;
    if (extExp) explainAppliedCount += 1;
    questions.push(parseQuizBlockLines(nonEmpty, questions.length, extAns, blk.partHint, extExp, blk.qNum));
  }

  const diagnostics = computeQuizDiagnostics(questions, {
    source: 'local_text',
    answerKeyAppliedCount,
    explainAppliedCount,
    skippedEssayCount: splitState.skippedEssayCount,
    mathtypeWarnings,
  });

  return { questions, title: detectedTitle, diagnostics };
}
