// src/features/upload/marker-applier.js — Tầng 2: Tái dựng nguyên văn từ chỉ số dòng AI nhẹ đánh dấu (lossless).
import { sanitizeDoc } from '../editor/doc.js';
import { markdownToDoc } from '../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';
import { computeQuizDiagnostics, expandInlineOptionLines, parseTfAnswerString } from './structure-scanner.js';
import { cleanHtmlToMarkdown } from './html-cleaner.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function sliceLines(lines, start1, end1) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const s = Math.max(1, Number(start1) || 1);
  const e = Math.min(lines.length, Math.max(s, Number(end1) || s));
  return lines.slice(s - 1, e);
}

function cleanStemPrefix(text) {
  return String(text || '')
    .trim()
    .replace(/^(?:\*\*|__|#{1,4}\s*)?(?:câu|bài|question)\s*\d+\s*(?:\([^)]*\))?\s*[:.)\-]?(?:\*\*|__)?\s*/i, '')
    .replace(/^\d{1,3}\s*[.)]\s*/, '')
    .trim();
}

function cleanOptionPrefix(text) {
  return cleanHtmlToMarkdown(
    String(text || '')
      .trim()
      .replace(/^\*?\s*(?:\*\*|__)?(?:[A-F][.)]|[a-d][.):])(?:\*\*|__)?\s*/, '')
      .replace(/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[sai\]|\(sai\)|\(s\)|\[s\])$/i, '')
      .trim(),
    { inline: true }
  );
}

function parseAnswerKeyEntry(rawAns, qtype, optCount) {
  const s = String(rawAns || '').trim();
  if (!s) return null;
  if (qtype === 'mcq') {
    const m = s.toUpperCase().match(/([A-F])/);
    if (m) {
      const idx = LETTERS.indexOf(m[1]);
      if (idx >= 0 && idx < optCount) return { index: idx };
    }
    return null;
  }
  if (qtype === 'tf') {
    const parsed = parseTfAnswerString(s);
    if (parsed) return { values: parsed };
    return null;
  }
  return {
    accepted: cleanHtmlToMarkdown(s, { inline: true })
      .split('|')
      .map((x) => x.trim())
      .filter(Boolean),
  };
}

/**
 * Tái dựng danh sách câu hỏi từ các mảnh kết quả mode='scan' và mảng dòng gốc từng mảnh.
 */
export function applyScanMarkersToQuiz(chunkEntries) {
  let title = '';
  const questions = [];
  const globalAnswerKey = new Map();
  const warnings = [];

  for (const entry of chunkEntries || []) {
    const res = entry?.result;
    if (!res) continue;
    if (!title && res.title) title = String(res.title).trim();
    for (const k of res.answer_key || []) {
      if (Number.isInteger(k.q_num) && k.answer) {
        globalAnswerKey.set(k.q_num, k.answer);
      }
    }
  }

  for (const entry of chunkEntries || []) {
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    const res = entry?.result;
    if (!res || !Array.isArray(res.questions)) continue;

    for (const qm of res.questions) {
      if (questions.length >= 200) break;
      const stemLines = sliceLines(lines, qm.stem_start, qm.stem_end)
        .map((l) => l.trim())
        .filter(Boolean);
      const rawStemText = cleanHtmlToMarkdown(cleanStemPrefix(stemLines.join('\n')), { inline: false });
      if (!rawStemText) continue;

      const contentDoc = markdownToDoc(rawStemText);
      const explainLines =
        qm.explain_start != null
          ? sliceLines(lines, qm.explain_start, qm.explain_end)
              .map((l) => l.trim().replace(/^(?:giải thích|lời giải|hướng dẫn)\s*[:\-]?\s*/i, ''))
              .filter(Boolean)
          : [];
      const explainDoc = explainLines.length
        ? markdownToDoc(cleanHtmlToMarkdown(explainLines.join('\n'), { inline: false }))
        : null;

      const qNum = questions.length + 1;
      const keyFallback = globalAnswerKey.get(qNum) || '';

      if (qm.qtype === 'mcq' || qm.qtype === 'tf') {
        const optionTexts = [];
        let markedCorrectIdx = null;
        const inlineTfVals = [];

        for (const opt of qm.options || []) {
          let txt = '';
          const srcLine = opt.line ? String(lines[opt.line - 1] || '').trim() : '';
          if (opt.text && opt.text.trim()) {
            txt = cleanOptionPrefix(opt.text);
          } else if (srcLine) {
            // Nếu dòng chứa nhiều phương án ngang mà AI chỉ trỏ line, tự tách theo nhãn
            const expanded = expandInlineOptionLines(srcLine);
            if (expanded.length > 1 && opt.label) {
              const lbl = opt.label.replace(/[^A-Za-z]/g, '').toUpperCase();
              const matchedSeg = expanded.find((seg) =>
                new RegExp(`^\\*?\\s*${lbl}[.)]`, 'i').test(seg.trim())
              );
              txt = cleanOptionPrefix(matchedSeg || srcLine);
            } else {
              txt = cleanOptionPrefix(srcLine);
            }
          }
          if (!txt) continue;

          if (opt.is_correct === true || /^\*\s*[A-F][.)]/.test(srcLine)) {
            markedCorrectIdx = optionTexts.length;
          }
          if (qm.qtype === 'tf') {
            if (/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\])$/i.test(srcLine)) inlineTfVals.push(true);
            else if (/(\[sai\]|\(sai\)|\(s\)|\[s\])$/i.test(srcLine)) inlineTfVals.push(false);
            else inlineTfVals.push(null);
          }
          optionTexts.push(txt);
        }

        if (qm.qtype === 'tf' && optionTexts.length === 4) {
          let vals = Array.isArray(qm.tf_values) && qm.tf_values.length === 4 ? [...qm.tf_values] : inlineTfVals;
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
            Number.isInteger(qm.correct_index) && qm.correct_index >= 0 && qm.correct_index < cleanOpts.length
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

      // Trả lời ngắn (short) hoặc fallback nếu không có đủ phương án
      let accepted = Array.isArray(qm.short_answers) ? qm.short_answers.filter(Boolean) : [];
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

  const diagnostics = computeQuizDiagnostics(questions, {
    source: 'ai_scan',
    answerKeyAppliedCount: globalAnswerKey.size,
  });

  return {
    title,
    questions,
    unknownAnswerCount: diagnostics.missingAnswerCount,
    diagnostics,
    warnings: [...warnings, ...diagnostics.warnings],
  };
}

/**
 * Tái dựng tài liệu Lý thuyết / Tóm tắt nguyên văn (không mất chữ) từ sections line-index của AI nhẹ.
 */
export function applyScanMarkersToDoc(chunkEntries) {
  let title = '';
  const mdBlocks = [];

  for (const entry of chunkEntries || []) {
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    const res = entry?.result;
    if (!res || !Array.isArray(res.sections)) continue;
    if (!title && res.title) title = String(res.title).trim();

    const covered = new Set();
    const sortedSections = [...res.sections].sort((a, b) => a.start_line - b.start_line);

    for (const sec of sortedSections) {
      const rawSlice = sliceLines(lines, sec.start_line, sec.end_line);
      for (let ln = sec.start_line; ln <= sec.end_line; ln += 1) covered.add(ln);

      const nonEmpty = rawSlice.map((l) => l.trim()).filter(Boolean);
      if (!nonEmpty.length) continue;

      if (sec.role === 'h2') {
        const headingText = nonEmpty.join(' ').replace(/^#{1,4}\s+/, '').trim();
        mdBlocks.push(`## ${headingText}`);
      } else if (sec.role === 'h3') {
        const headingText = nonEmpty.join(' ').replace(/^#{1,4}\s+/, '').trim();
        mdBlocks.push(`### ${headingText}`);
      } else if (sec.role === 'bullet_list') {
        mdBlocks.push(
          nonEmpty
            .map((l) => `- ${l.replace(/^[-*•+–—]\s*/, '').trim()}`)
            .join('\n')
        );
      } else if (sec.role === 'numbered_list') {
        mdBlocks.push(
          nonEmpty
            .map((l, idx) => `${idx + 1}. ${l.replace(/^\d+[.)]\s*/, '').trim()}`)
            .join('\n')
        );
      } else if (sec.role === 'quote') {
        mdBlocks.push(nonEmpty.map((l) => `> ${l.replace(/^>\s*/, '')}`).join('\n'));
      } else if (sec.role === 'code') {
        const cleaned = nonEmpty.join('\n').replace(/^```[a-z]*\n?|\n?```$/g, '');
        mdBlocks.push(`\`\`\`\n${cleaned}\n\`\`\``);
      } else if (sec.role === 'formula_block') {
        const cleaned = nonEmpty.join('\n').replace(/^\$\$|\$\$$/g, '').trim();
        mdBlocks.push(`$$\n${cleaned}\n$$`);
      } else if (sec.role === 'table') {
        mdBlocks.push(nonEmpty.map((l) => `- ${l}`).join('\n'));
      } else {
        mdBlocks.push(nonEmpty.join('\n'));
      }
    }

    // Bảo toàn tuyệt đối mọi dòng có nội dung mà AI lỡ bỏ sót không đánh dấu
    const leftover = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (!covered.has(i + 1) && lines[i].trim()) {
        leftover.push(lines[i].trim());
      }
    }
    if (leftover.length) {
      mdBlocks.push(leftover.join('\n'));
    }
  }

  const markdown = mdBlocks.join('\n\n').trim();
  const doc = sanitizeDoc(markdownToDoc(markdown));
  return { title, markdown, doc, warnings: [] };
}
