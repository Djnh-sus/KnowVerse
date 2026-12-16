// src/features/upload/scanner/json-importer.js — Nhận diện & ánh xạ JSON TipTap Doc hoặc danh sách câu hỏi ngoài sang chuẩn KnowVerse.
import { markdownToDoc } from '../../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../../editor/quiz-builder.js';
import { cleanHtmlToMarkdown, cleanTipTapDocHtml } from '../html-cleaner.js';
import { LETTERS, TF_LETTERS, parseBooleanFlag, parseTfAnswerString } from '../shared/quiz-tokens.js';
import { computeQuizDiagnostics } from './diagnostics.js';

const PREFERRED_OPTION_KEYS = [
  'text', 'statement', 'noiDung', 'noi_dung', 'menhDe', 'menh_de', 'prompt', 'stmt',
  'content', 'label', 'body', 'desc', 'description', 'title', 'html', 'question', 'q', 'value', 'name',
];

const SKIP_OPTION_FALLBACK_KEYS = new Set([
  'id', 'key', 'code', 'label', 'letter', 'index', 'type', 'qtype', 'answer', 'dap_an',
  'correct', 'isCorrect', 'is_correct', 'isTrue', 'is_true',
]);

const IGNORE_DYNAMIC_OPTION_PROPS = new Set([
  'answer', 'answers_key', 'accepted', 'correct', 'correct_answer', 'correctAnswer',
  'dap_an', 'dapAn', 'tags', 'images', 'media', 'explain', 'explanation', 'content',
]);

function stripCodeFence(text) {
  const t = String(text || '').trim();
  const m = t.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
  return m ? m[1].trim() : t;
}

function toDocValue(val) {
  if (!val) return null;
  if (typeof val === 'object' && val.type === 'doc' && Array.isArray(val.content)) {
    return cleanTipTapDocHtml(val);
  }
  if (typeof val === 'string') {
    const cleaned = cleanHtmlToMarkdown(val, { inline: false });
    return cleaned ? markdownToDoc(cleaned) : null;
  }
  return null;
}

function extractPlainFromTipTap(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return cleanHtmlToMarkdown(node.text || '', { inline: true });
  if (node.type === 'mathInline' || node.type === 'mathBlock') return `$${node.attrs?.latex || ''}$`;
  if (Array.isArray(node.content)) return node.content.map(extractPlainFromTipTap).join(' ').trim();
  return '';
}

function toPlainOptionText(opt) {
  if (typeof opt === 'string') return cleanHtmlToMarkdown(opt, { inline: true });
  if (typeof opt === 'number' || typeof opt === 'boolean') return String(opt);
  if (opt && typeof opt === 'object') {
    if (opt.type === 'doc') return extractPlainFromTipTap(opt);
    for (const k of PREFERRED_OPTION_KEYS) {
      if (typeof opt[k] === 'string' && opt[k].trim()) {
        return cleanHtmlToMarkdown(opt[k], { inline: true });
      }
      if (opt[k] && typeof opt[k] === 'object' && opt[k].type === 'doc') {
        return extractPlainFromTipTap(opt[k]);
      }
    }
    for (const [k, v] of Object.entries(opt)) {
      if (SKIP_OPTION_FALLBACK_KEYS.has(k)) continue;
      if (typeof v === 'string' && v.trim().length >= 2) {
        return cleanHtmlToMarkdown(v, { inline: true });
      }
    }
  }
  return '';
}

export function parseLetterToIndex(val, optCount) {
  if (typeof val === 'number' && Number.isInteger(val)) {
    if (val >= 0 && val < optCount) return val;
    if (val >= 1 && val <= optCount) return val - 1;
  }
  const s = String(val ?? '').trim();
  if (!s) return null;
  const explicitPrefix = s.match(/^(?:đáp\s*án|đa|key|chọn)\s*[:\-]\s*\*?\s*([A-F])(?:\s*[.)])?(?:\s|$)/i);
  const standalone = explicitPrefix || s.match(/^\*?\s*([A-F])(?:\s*[.)])?\s*$/i);
  if (standalone) {
    const idx = LETTERS.indexOf(standalone[1].toUpperCase());
    if (idx >= 0 && idx < optCount) return idx;
  }
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n >= 0 && n < optCount) return n;
    if (n >= 1 && n <= optCount) return n - 1;
  }
  return null;
}

function parseTfObjectMap(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const vals = [null, null, null, null];
  let hits = 0;
  for (let i = 0; i < 4; i += 1) {
    const low = TF_LETTERS[i];
    const up = low.toUpperCase();
    const raw = obj[low] ?? obj[up] ?? obj[String(i)] ?? obj[String(i + 1)];
    const parsed = parseBooleanFlag(raw);
    if (parsed !== null) {
      vals[i] = parsed;
      hits += 1;
    }
  }
  return hits >= 2 ? vals : null;
}

function findRawOptionsContainer(rawQ) {
  const known =
    rawQ.options ?? rawQ.choices ?? rawQ.answers ?? rawQ.phuong_an ?? rawQ.lua_chon ??
    rawQ.statements ?? rawQ.subQuestions ?? rawQ.sub_questions ?? rawQ.menh_de ?? rawQ.menhDe ??
    rawQ.cac_y ?? rawQ.cacY ?? rawQ.items ?? rawQ.parts ?? rawQ.subs ?? rawQ.sub ?? rawQ.rows ??
    rawQ.clauses ?? rawQ.propositions ?? rawQ.sentences ?? rawQ.assertions ?? rawQ.sub_items ??
    rawQ.subItems ?? rawQ.tf_items ?? rawQ.tfItems ?? rawQ.y_nho ?? rawQ.affirmations ?? rawQ.y_kien ?? null;
  if (known) return known;

  for (const [k, v] of Object.entries(rawQ)) {
    if (IGNORE_DYNAMIC_OPTION_PROPS.has(k) || !v) continue;
    if (Array.isArray(v) && v.length >= 2 && v.length <= 6) {
      if (v.map((it) => toPlainOptionText(it)).filter(Boolean).length >= 2) return v;
    } else if (
      typeof v === 'object' &&
      !Array.isArray(v) &&
      v.type !== 'doc' &&
      ('a' in v || 'A' in v) &&
      ('b' in v || 'B' in v)
    ) {
      if (Object.values(v).map((it) => toPlainOptionText(it)).filter(Boolean).length >= 2) return v;
    }
  }
  return null;
}

function extractNormalizedOptions(rawQ) {
  const rawOptions = findRawOptionsContainer(rawQ);
  let optionFlagCorrectIdx = null;
  const optionTfFlags = [];
  let optionTexts = [];

  if (Array.isArray(rawOptions)) {
    rawOptions.forEach((opt) => {
      const txt = toPlainOptionText(opt);
      if (!txt) return;
      let itemBool = null;
      if (opt && typeof opt === 'object') {
        const rawFlag =
          opt.isCorrect ?? opt.is_correct ?? opt.correct ?? opt.answer ?? opt.isTrue ?? opt.is_true ??
          opt.dap_an ?? opt.truth ?? opt.key ?? opt.right ??
          (typeof opt.value === 'boolean' ? opt.value : undefined);
        itemBool = parseBooleanFlag(rawFlag);
        if (itemBool === true && optionFlagCorrectIdx === null) {
          optionFlagCorrectIdx = optionTexts.length;
        }
      }
      optionTfFlags.push(itemBool);
      optionTexts.push(txt);
    });
  } else if (rawOptions && typeof rawOptions === 'object') {
    const keys = Object.keys(rawOptions).sort((a, b) => a.localeCompare(b));
    for (const k of keys) {
      const val = rawOptions[k];
      const txt = toPlainOptionText(val);
      if (!txt) continue;
      const itemBool =
        val && typeof val === 'object'
          ? parseBooleanFlag(val.isCorrect ?? val.is_correct ?? val.correct ?? val.answer ?? val.isTrue ?? val.dap_an)
          : null;
      optionTfFlags.push(itemBool);
      optionTexts.push(txt);
    }
  } else {
    const directKeys = [
      ['A', 'B', 'C', 'D', 'E', 'F'],
      ['a', 'b', 'c', 'd'],
      ['optionA', 'optionB', 'optionC', 'optionD', 'optionE', 'optionF'],
      ['option_a', 'option_b', 'option_c', 'option_d'],
      ['statementA', 'statementB', 'statementC', 'statementD'],
    ];
    for (const set of directKeys) {
      const found = set.map((k) => rawQ[k]).filter((v) => v != null && String(v).trim() !== '');
      if (found.length >= 2) {
        optionTexts = found.map((v) => toPlainOptionText(v)).filter(Boolean);
        break;
      }
    }
  }

  return { optionTexts, optionTfFlags, optionFlagCorrectIdx };
}

function inferExternalQtype(rawQ, optionTexts, optionTfFlags, ansRaw, parsedMapAns, textHintsTf, explainTfFallback) {
  const rawType = String(rawQ.qtype || rawQ.type || rawQ.kind || rawQ.question_type || '').trim().toLowerCase();
  if (/^(?:tf|tf4|tf_group|multi_tf|true[_ -]?false(?:_group)?|dung[_ -/]?sai(?:_4_y)?|đúng[_ -/]?sai|boolean(?:_list)?)$/.test(rawType)) {
    return 'tf';
  }
  if (/^(?:short|short[_ -]?answer|fill|tu[_ -]?luan|tra[_ -]?loi[_ -]?ngan)$/.test(rawType)) {
    return 'short';
  }
  if (/^(?:mcq|multiple[_ -]?choice|choice|trac[_ -]?nghiem|single[_ -]?choice)$/.test(rawType)) {
    return 'mcq';
  }
  const hasPerItemTfFlags = optionTfFlags.length === 4 && optionTfFlags.filter((v) => typeof v === 'boolean').length >= 2;
  if (
    (optionTexts.length === 4 &&
      (Array.isArray(ansRaw?.values) ||
        (Array.isArray(ansRaw) && ansRaw.length === 4 && ansRaw.some((v) => parseBooleanFlag(v) !== null)) ||
        Boolean(parsedMapAns) ||
        hasPerItemTfFlags ||
        textHintsTf ||
        (typeof ansRaw === 'string' && Boolean(parseTfAnswerString(ansRaw))))) ||
    (optionTexts.length === 0 && textHintsTf && Boolean(explainTfFallback))
  ) {
    return 'tf';
  }
  if (optionTexts.length >= 2) return 'mcq';
  return 'short';
}

function mapExternalQuestion(rawQ, index) {
  if (!rawQ || typeof rawQ !== 'object') return null;

  if (
    ['mcq', 'tf', 'short'].includes(rawQ.qtype) &&
    rawQ.content &&
    typeof rawQ.content === 'object' &&
    rawQ.content.type === 'doc'
  ) {
    const cleanedOpts = Array.isArray(rawQ.options) ? rawQ.options.map((o) => toPlainOptionText(o)) : rawQ.options;
    return normalizeIncomingQuestion(
      {
        ...rawQ,
        content: cleanTipTapDocHtml(rawQ.content),
        options: cleanedOpts,
        explain: rawQ.explain ? toDocValue(rawQ.explain) : null,
      },
      index
    );
  }

  const stemRaw =
    rawQ.content ?? rawQ.question ?? rawQ.stem ?? rawQ.prompt ?? rawQ.text ??
    rawQ.de_bai ?? rawQ.cau_hoi ?? rawQ.title ?? rawQ.q ?? '';
  const contentDoc = toDocValue(stemRaw);
  if (!contentDoc) return null;

  const explainRaw =
    rawQ.explain ?? rawQ.explanation ?? rawQ.solution ?? rawQ.giai_thich ?? rawQ.loi_giai ?? rawQ.note ?? rawQ.hint ?? null;
  const explainDoc = toDocValue(explainRaw);
  const { optionTexts, optionTfFlags, optionFlagCorrectIdx } = extractNormalizedOptions(rawQ);

  const ansRaw =
    rawQ.answer ?? rawQ.correct ?? rawQ.correct_answer ?? rawQ.correctAnswer ??
    rawQ.correct_index ?? rawQ.correctIndex ?? rawQ.dap_an ?? rawQ.key ?? rawQ.right_answer ?? null;

  const parsedMapAns = parseTfObjectMap(ansRaw);
  const plainStemForHint = typeof stemRaw === 'string' ? stemRaw : extractPlainFromTipTap(contentDoc);
  const plainExplainForHint = typeof explainRaw === 'string' ? explainRaw : explainDoc ? extractPlainFromTipTap(explainDoc) : '';
  const explainTfFallback = plainExplainForHint ? parseTfAnswerString(plainExplainForHint) : null;
  const textHintsTf =
    /(?:xét\s+tính\s+)?đúng\s*[/\-–]\s*sai|mệnh\s+đề\s+sau\s+đúng\s+hay\s+sai/i.test(plainStemForHint) ||
    Boolean(explainTfFallback);

  const qtype = inferExternalQtype(rawQ, optionTexts, optionTfFlags, ansRaw, parsedMapAns, textHintsTf, explainTfFallback);

  if (qtype === 'tf') {
    const tfFourOpts = [0, 1, 2, 3].map((i) => optionTexts[i] || '');
    let vals = [null, null, null, null];
    if (Array.isArray(ansRaw?.values) && ansRaw.values.length >= 2) {
      vals = [0, 1, 2, 3].map((i) => parseBooleanFlag(ansRaw.values[i]));
    } else if (Array.isArray(ansRaw) && ansRaw.length >= 2) {
      vals = [0, 1, 2, 3].map((i) => parseBooleanFlag(ansRaw[i]));
    } else if (parsedMapAns) {
      vals = parsedMapAns;
    } else if (typeof ansRaw === 'string') {
      vals = parseTfAnswerString(ansRaw) || vals;
    } else if (optionTfFlags.some((v) => v !== null)) {
      vals = [0, 1, 2, 3].map((i) => (typeof optionTfFlags[i] === 'boolean' ? optionTfFlags[i] : null));
    }
    if (vals.every((v) => v === null) && explainTfFallback) vals = explainTfFallback;
    return normalizeIncomingQuestion(
      { qtype: 'tf', content: contentDoc, options: tfFourOpts, answer: { values: vals }, explain: explainDoc },
      index
    );
  }

  if (qtype === 'mcq' && optionTexts.length >= 2) {
    const cleanOpts = optionTexts.slice(0, 6);
    let idx = optionFlagCorrectIdx;
    if (idx == null && ansRaw != null) {
      if (typeof ansRaw === 'object' && Number.isInteger(ansRaw.index)) {
        idx = ansRaw.index >= 0 && ansRaw.index < cleanOpts.length ? ansRaw.index : null;
      } else {
        idx = parseLetterToIndex(ansRaw, cleanOpts.length);
        if (idx == null && typeof ansRaw === 'string') {
          const normAns = cleanHtmlToMarkdown(ansRaw, { inline: true }).toLowerCase();
          const byText = cleanOpts.findIndex((o) => o.trim().toLowerCase() === normAns);
          if (byText >= 0) idx = byText;
        }
      }
    }
    return normalizeIncomingQuestion(
      { qtype: 'mcq', content: contentDoc, options: cleanOpts, answer: { index: idx }, explain: explainDoc },
      index
    );
  }

  let accepted = [];
  if (Array.isArray(ansRaw?.accepted)) {
    accepted = ansRaw.accepted.map((s) => cleanHtmlToMarkdown(s, { inline: true })).filter(Boolean);
  } else if (Array.isArray(ansRaw)) {
    accepted = ansRaw.map((s) => cleanHtmlToMarkdown(s, { inline: true })).filter(Boolean);
  } else if (typeof ansRaw === 'string' || typeof ansRaw === 'number') {
    accepted = cleanHtmlToMarkdown(ansRaw, { inline: true })
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  return normalizeIncomingQuestion(
    { qtype: 'short', content: contentDoc, options: null, answer: { accepted }, explain: explainDoc },
    index
  );
}

/**
 * Tự động nhận diện JSON (cả khi upload file .json lẫn khi dán trực tiếp vào ô văn bản).
 */
export function detectAndParseJsonInput(rawText, preferredKind = 'quiz') {
  const stripped = stripCodeFence(rawText);
  if (!stripped || (stripped[0] !== '{' && stripped[0] !== '[')) {
    return { matched: false };
  }

  let parsed;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { matched: false };
  }

  if (parsed && typeof parsed === 'object' && parsed.type === 'doc' && Array.isArray(parsed.content)) {
    return {
      matched: true,
      mode: 'direct_doc',
      kind: preferredKind === 'summary' ? 'summary' : 'knowledge',
      title: cleanHtmlToMarkdown(parsed.title || '', { inline: true }),
      doc: cleanTipTapDocHtml(parsed),
      questions: [],
      diagnostics: { source: 'json_doc', warnings: [] },
    };
  }

  let qArr = null;
  if (Array.isArray(parsed)) {
    qArr = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const arrayKeys = ['questions', 'items', 'quiz', 'data', 'cau_hoi', 'list', 'records', 'cards'];
    for (const k of arrayKeys) {
      if (Array.isArray(parsed[k]) && parsed[k].length > 0) {
        qArr = parsed[k];
        break;
      }
    }
  }

  if (qArr && qArr.length > 0) {
    const sliced = qArr.slice(0, 200);
    const questions = [];
    const rawItems = [];
    sliced.forEach((q) => {
      const mapped = mapExternalQuestion(q, questions.length);
      if (mapped) {
        questions.push(mapped);
        rawItems.push(q);
      }
    });

    if (questions.length > 0) {
      const diagnostics = computeQuizDiagnostics(questions, { source: 'json_quiz' });
      return {
        matched: true,
        mode: 'direct_quiz',
        kind: 'quiz',
        title: cleanHtmlToMarkdown(parsed?.title || parsed?.name || parsed?.de || '', { inline: true }),
        doc: null,
        questions,
        rawItems,
        diagnostics,
      };
    }
  }

  return { matched: false };
}
