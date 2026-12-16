// src/features/editor/quiz-builder/question-model.js — Mô hình dữ liệu câu hỏi, chuẩn hóa, chuyển đổi loại câu & cache fingerprint WeakMap.
import { docToInlineText } from '../tiptap-editor.js';
import { docToMarkdown, markdownToDoc, hasMarkdownPipeTable } from '../markdown-bridge.js';
import { computeQuestionFingerprints } from '../../upload/question-fingerprint.js';
import { cleanHtmlToMarkdown, cleanTipTapDocHtml } from '../../upload/html-cleaner.js';

export function normalizeOptionText(opt) {
  const rawStr =
    typeof opt === 'string'
      ? opt
      : opt && typeof opt === 'object' && opt.type === 'doc'
        ? docToMarkdown(opt)
        : docToInlineText(opt);
  const hasTable = hasMarkdownPipeTable(rawStr);
  const cleaned = cleanHtmlToMarkdown(rawStr, { inline: !hasTable });
  return hasTable ? docToMarkdown(markdownToDoc(cleaned)) : cleaned;
}

function newUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function computeQuestionContentHash(contentDoc, qtype) {
  const norm = `${qtype || 'mcq'}:${docToInlineText(contentDoc).toLowerCase().replace(/\s+/g, ' ').trim()}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < norm.length; i += 1) {
    const code = norm.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function createEmptyQuestion(qtype = 'mcq', { emptyAnswer = true } = {}) {
  const base = {
    question_key: newUuid(),
    qtype,
    content: markdownToDoc(''),
    explain: null,
    no_shuffle: false,
  };
  if (qtype === 'tf') {
    return {
      ...base,
      options: ['', '', '', ''],
      answer: { values: emptyAnswer ? [null, null, null, null] : [true, true, false, false] },
    };
  }
  if (qtype === 'short') {
    return { ...base, options: null, answer: { accepted: [''] } };
  }
  return { ...base, options: ['', '', '', ''], answer: { index: emptyAnswer ? null : 0 } };
}

export function normalizeIncomingQuestion(raw, idx = 0) {
  const qtype = ['mcq', 'tf', 'short'].includes(raw?.qtype) ? raw.qtype : 'mcq';
  const question_key = raw?.question_key || newUuid();
  const content =
    raw?.content && typeof raw.content === 'object' && raw.content.type === 'doc'
      ? cleanTipTapDocHtml(raw.content)
      : markdownToDoc(typeof raw?.content === 'string' ? cleanHtmlToMarkdown(raw.content, { inline: false }) : '');

  const explain =
    raw?.explain && typeof raw.explain === 'object' && raw.explain.type === 'doc'
      ? cleanTipTapDocHtml(raw.explain)
      : typeof raw?.explain === 'string' && raw.explain.trim()
        ? markdownToDoc(cleanHtmlToMarkdown(raw.explain, { inline: false }))
        : null;

  const meta = {
    ...(raw?.sourceQNum != null ? { sourceQNum: raw.sourceQNum } : {}),
    ...(raw?.partHint ? { partHint: raw.partHint } : {}),
  };

  if (qtype === 'tf') {
    const rawOpts = Array.isArray(raw?.options) ? raw.options : [];
    const options = [0, 1, 2, 3].map((i) => normalizeOptionText(rawOpts[i]));
    const rawVals = Array.isArray(raw?.answer?.values) ? raw.answer.values : [];
    const values = [0, 1, 2, 3].map((i) => (typeof rawVals[i] === 'boolean' ? rawVals[i] : null));
    return { question_key, position: idx + 1, qtype, content, options, answer: { values }, explain, no_shuffle: true, ...meta };
  }

  if (qtype === 'short') {
    const accepted = Array.isArray(raw?.answer?.accepted)
      ? raw.answer.accepted.map((s) => cleanHtmlToMarkdown(String(s || ''), { inline: true }))
      : [''];
    return {
      question_key,
      position: idx + 1,
      qtype,
      content,
      options: null,
      answer: { accepted: accepted.length ? accepted : [''] },
      explain,
      no_shuffle: false,
      ...meta,
    };
  }

  const rawOpts = Array.isArray(raw?.options) && raw.options.length >= 2 ? raw.options : ['', '', '', ''];
  const options = rawOpts.slice(0, 6).map((o) => normalizeOptionText(o));
  const ansIdx = Number.isInteger(raw?.answer?.index) ? raw.answer.index : null;
  return {
    question_key,
    position: idx + 1,
    qtype: 'mcq',
    content,
    options,
    answer: { index: ansIdx },
    explain,
    no_shuffle: Boolean(raw?.no_shuffle),
    ...meta,
  };
}

/**
 * Chuyển loại câu hỏi mà giữ nguyên đề bài, giải thích, metadata và bảo toàn 4 phương án khi đổi giữa mcq <-> tf.
 */
export function convertQuestionType(q, nextType) {
  if (!q || q.qtype === nextType) return q;
  const kept = {
    question_key: q.question_key,
    content: q.content,
    explain: q.explain,
    ...(q.sourceQNum != null ? { sourceQNum: q.sourceQNum } : {}),
    ...(q.partHint ? { partHint: q.partHint } : {}),
  };

  const isMcqTfSwap = (q.qtype === 'mcq' && nextType === 'tf') || (q.qtype === 'tf' && nextType === 'mcq');
  if (isMcqTfSwap) {
    const rawOpts = Array.isArray(q.options) ? q.options : [];
    const options = [0, 1, 2, 3].map((i) => {
      const val = rawOpts[i];
      if (typeof val === 'string') return val;
      if (val == null) return '';
      return normalizeOptionText(val);
    });
    if (nextType === 'tf') {
      return {
        ...kept,
        qtype: 'tf',
        options,
        answer: { values: [null, null, null, null] },
        no_shuffle: true,
      };
    }
    return {
      ...kept,
      qtype: 'mcq',
      options,
      answer: { index: null },
      no_shuffle: false,
    };
  }

  const fresh = createEmptyQuestion(nextType, { emptyAnswer: true });
  return { ...fresh, ...kept };
}

function buildOptionAnswerSignature(qtype, normalizedOpts, normalizedAns) {
  const optsSig = normalizedOpts ? normalizedOpts.join('\u001f') : '';
  let ansSig = '';
  if (qtype === 'mcq') {
    ansSig = normalizedAns?.index == null ? '' : String(normalizedAns.index);
  } else if (qtype === 'tf') {
    ansSig = Array.isArray(normalizedAns?.values)
      ? normalizedAns.values.map((v) => (v === true ? '1' : v === false ? '0' : '_')).join(',')
      : '';
  } else if (qtype === 'short') {
    ansSig = Array.isArray(normalizedAns?.accepted) ? normalizedAns.accepted.join('\u001f') : '';
  }
  return `${qtype}\u001e${optsSig}\u001e${ansSig}`;
}

export function createQuestionPayloadBuilder() {
  const fpCache = new WeakMap();

  function getCachedFingerprints(q, normalizedOpts, normalizedAns) {
    const sig = buildOptionAnswerSignature(q.qtype, normalizedOpts, normalizedAns);
    const cached = fpCache.get(q);
    if (cached && cached.contentRef === q.content && cached.sig === sig) {
      return cached;
    }
    const fp = computeQuestionFingerprints({
      qtype: q.qtype,
      content: q.content,
      options: normalizedOpts,
      answer: normalizedAns,
    });
    const entry = {
      contentRef: q.content,
      sig,
      content_hash: fp?.content_hash || computeQuestionContentHash(q.content, q.qtype),
      canonical_hash: fp?.canonical_hash || null,
      math_skeleton_hash: fp?.math_skeleton_hash || null,
    };
    fpCache.set(q, entry);
    return entry;
  }

  return function buildQuestionsPayload(questions) {
    return questions.map((q, idx) => {
      const normalizedOpts =
        q.qtype === 'short'
          ? null
          : (Array.isArray(q.options) ? q.options : []).map((opt) =>
              typeof opt === 'string'
                ? opt.trim()
                : opt && typeof opt === 'object' && opt.type === 'doc'
                  ? docToMarkdown(opt)
                  : docToInlineText(opt)
            );
      const normalizedAns =
        q.qtype === 'short'
          ? {
              accepted: (Array.isArray(q.answer?.accepted) ? q.answer.accepted : [])
                .map((s) => String(s || '').trim())
                .filter(Boolean),
            }
          : q.answer;
      const fp = getCachedFingerprints(q, normalizedOpts, normalizedAns);
      return {
        question_key: q.question_key,
        position: idx + 1,
        qtype: q.qtype,
        content: q.content,
        options: normalizedOpts,
        answer: normalizedAns,
        explain: q.explain,
        no_shuffle: Boolean(q.no_shuffle),
        content_hash: fp.content_hash,
        canonical_hash: fp.canonical_hash,
        math_skeleton_hash: fp.math_skeleton_hash,
        ...(q.sourceQNum != null ? { sourceQNum: q.sourceQNum } : {}),
        ...(q.partHint ? { partHint: q.partHint } : {}),
      };
    });
  };
}
