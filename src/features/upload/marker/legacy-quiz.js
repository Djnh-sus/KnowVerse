// src/features/upload/marker/legacy-quiz.js — Nhánh fallback tái dựng câu hỏi từ định dạng object cũ (res.questions).
import { markdownToDoc } from '../../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../../editor/quiz-builder.js';
import { cleanStemHeadingPrefix, isPlaceholderAnswer } from '../shared/quiz-tokens.js';
import { expandInlineOptionLines, extractQuestionAnswerEvidence } from '../structure-scanner.js';
import { cleanHtmlToMarkdown } from '../html-cleaner.js';
import {
  sliceLines,
  cleanOptionPrefix,
  extractStemQuestionNumber,
  parseAnswerKeyEntry,
  lookupAnswerKeyValue,
  lookupExternalExplainValue,
} from './compact-quiz.js';

function resolveLegacyOptionText(opt, srcLine) {
  if (opt.text && opt.text.trim()) {
    return cleanOptionPrefix(opt.text);
  }
  if (!srcLine) return '';
  const expanded = expandInlineOptionLines(srcLine);
  if (expanded.length > 1 && opt.label) {
    const lbl = opt.label.replace(/[^A-Za-z]/g, '').toUpperCase();
    const matchedSeg = expanded.find((seg) =>
      new RegExp(`^\\*?\\s*(?:\\*\\*|__|\\+\\+)?${lbl}(?:\\*\\*|__|\\+\\+)?[.)]`, 'i').test(seg.trim())
    );
    return cleanOptionPrefix(matchedSeg || srcLine);
  }
  return cleanOptionPrefix(srcLine);
}

function collectLegacyOptions(rawOptions, lines, qtype, allowAiMcq) {
  const optionTexts = [];
  const inlineTfVals = [];
  let markedCorrectIdx = null;

  for (const opt of rawOptions || []) {
    const srcLine = opt.line ? String(lines[opt.line - 1] || '').trim() : '';
    const txt = resolveLegacyOptionText(opt, srcLine);
    if (!txt) continue;

    if ((opt.is_correct === true && allowAiMcq) || /^\*\s*[A-F][.)]/.test(srcLine)) {
      markedCorrectIdx = optionTexts.length;
    }
    if (qtype === 'tf') {
      if (/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\])$/i.test(srcLine)) inlineTfVals.push(true);
      else if (/(\[sai\]|\(sai\)|\(s\)|\[s\])$/i.test(srcLine)) inlineTfVals.push(false);
      else inlineTfVals.push(null);
    }
    optionTexts.push(txt);
  }

  return { optionTexts, inlineTfVals, markedCorrectIdx };
}

export function applyLegacyQuestionsChunk(lines, legacyQuestions, keyCtx, questions) {
  for (let qIdx = 0; qIdx < legacyQuestions.length; qIdx += 1) {
    const qm = legacyQuestions[qIdx];
    if (questions.length >= 200) break;
    const stemLines = sliceLines(lines, qm.stem_start, qm.stem_end)
      .map((l) => l.trim())
      .filter(Boolean);
    const rawStemText = cleanHtmlToMarkdown(cleanStemHeadingPrefix(stemLines.join('\n')), { inline: false });
    if (!rawStemText) continue;

    const nextQm = legacyQuestions[qIdx + 1];
    const nextQmStart = nextQm?.stem_start && nextQm.stem_start > qm.stem_start ? nextQm.stem_start : lines.length + 1;
    const evEnd = Math.min(lines.length, Math.max(qm.stem_end || qm.stem_start, qm.explain_end || 0, nextQmStart - 1));
    const fallbackEvidence = extractQuestionAnswerEvidence(sliceLines(lines, qm.stem_start, evEnd).join('\n'), {
      partHint: qm.qtype,
    });
    const fallbackHasCue = Boolean(
      fallbackEvidence.hasExplicitAnswerLine ||
        fallbackEvidence.hasExplainAnswerMention ||
        fallbackEvidence.hasStarOrUnderline
    );

    keyCtx.partCounters[qm.qtype] = (keyCtx.partCounters[qm.qtype] || 0) + 1;
    const stemQNum = extractStemQuestionNumber(stemLines);
    const qNum = questions.length + 1;
    const keyFallback = lookupAnswerKeyValue(keyCtx, qm.qtype, stemQNum, qNum);

    const contentDoc = markdownToDoc(rawStemText);
    const explainLines =
      qm.explain_start != null
        ? sliceLines(lines, qm.explain_start, qm.explain_end)
            .map((l) => l.trim().replace(/^(?:giải thích|lời giải|hướng dẫn)\s*[:\-]?\s*/i, ''))
            .filter(Boolean)
        : [];
    const extExp = explainLines.length ? '' : lookupExternalExplainValue(keyCtx, qm.qtype, stemQNum, qNum);
    const finalExp = explainLines.length ? explainLines.join('\n') : extExp;
    const explainDoc = finalExp ? markdownToDoc(cleanHtmlToMarkdown(finalExp, { inline: false })) : null;

    if (qm.qtype === 'mcq' || qm.qtype === 'tf') {
      const allowAiMcq = fallbackEvidence.hasMcq || fallbackHasCue;
      const { optionTexts, inlineTfVals, markedCorrectIdx } = collectLegacyOptions(
        qm.options,
        lines,
        qm.qtype,
        allowAiMcq
      );

      if (qm.qtype === 'tf' && optionTexts.length === 4) {
        const allowAiTf = fallbackEvidence.hasTf || fallbackHasCue;
        let vals = allowAiTf && Array.isArray(qm.tf_values) && qm.tf_values.length === 4 ? [...qm.tf_values] : inlineTfVals;
        if (vals.length !== 4) vals = [null, null, null, null];
        if (vals.every((v) => v === null) && keyFallback) {
          const parsedKey = parseAnswerKeyEntry(keyFallback, 'tf', 4);
          if (parsedKey?.values) vals = parsedKey.values;
        }
        questions.push(
          normalizeIncomingQuestion(
            { qtype: 'tf', content: contentDoc, options: optionTexts, answer: { values: vals }, explain: explainDoc },
            questions.length
          )
        );
        continue;
      }

      if (optionTexts.length >= 2) {
        const cleanOpts = optionTexts.slice(0, 6);
        let ansIdx =
          fallbackEvidence.hasMcq && fallbackEvidence.mcqIndex < cleanOpts.length
            ? fallbackEvidence.mcqIndex
            : allowAiMcq && Number.isInteger(qm.correct_index) && qm.correct_index >= 0 && qm.correct_index < cleanOpts.length
              ? qm.correct_index
              : markedCorrectIdx;
        if (ansIdx == null && keyFallback) {
          const parsedKey = parseAnswerKeyEntry(keyFallback, 'mcq', cleanOpts.length);
          if (parsedKey && Number.isInteger(parsedKey.index)) ansIdx = parsedKey.index;
        }
        questions.push(
          normalizeIncomingQuestion(
            { qtype: 'mcq', content: contentDoc, options: cleanOpts, answer: { index: ansIdx }, explain: explainDoc },
            questions.length
          )
        );
        continue;
      }
    }

    const allowAiShort =
      fallbackEvidence.hasShort || fallbackEvidence.hasExplicitAnswerLine || fallbackEvidence.hasExplainAnswerMention;
    let accepted =
      allowAiShort && Array.isArray(qm.short_answers)
        ? qm.short_answers.map((x) => String(x || '').trim()).filter((x) => x && !isPlaceholderAnswer(x))
        : [];
    if (!accepted.length && keyFallback) {
      const parsedKey = parseAnswerKeyEntry(keyFallback, 'short', 0);
      if (parsedKey?.accepted?.length) accepted = parsedKey.accepted;
    }
    questions.push(
      normalizeIncomingQuestion(
        { qtype: 'short', content: contentDoc, options: null, answer: { accepted }, explain: explainDoc },
        questions.length
      )
    );
  }
}
