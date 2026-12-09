// src/features/upload/structure-scanner.js — Tầng 1: Bộ quét cấu trúc cục bộ (0ms, 0 lượt AI)
// Làm sạch thẻ HTML, xử lý JSON gốc + JSON quiz ngoài, Đúng/Sai đa định dạng (a./a)/Đáp án nhiều dòng/PHẦN I-II-III), tách đáp án nằm ngang & bảng đáp án cuối đề.
import { markdownToDoc } from '../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';
import { cleanHtmlToMarkdown, cleanTipTapDocHtml } from './html-cleaner.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TF_LETTERS = ['a', 'b', 'c', 'd'];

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
    const preferredKeys = [
      'text',
      'statement',
      'noiDung',
      'noi_dung',
      'menhDe',
      'menh_de',
      'prompt',
      'stmt',
      'content',
      'label',
      'body',
      'desc',
      'description',
      'title',
      'html',
      'question',
      'q',
      'value',
      'name',
    ];
    for (const k of preferredKeys) {
      if (typeof opt[k] === 'string' && opt[k].trim()) {
        return cleanHtmlToMarkdown(opt[k], { inline: true });
      }
      if (opt[k] && typeof opt[k] === 'object' && opt[k].type === 'doc') {
        return extractPlainFromTipTap(opt[k]);
      }
    }
    // Dự phòng vạn năng: lấy thuộc tính chuỗi đầu tiên không phải nhãn ngắn id/key/type/answer
    const skipKeys = new Set(['id', 'key', 'code', 'label', 'letter', 'index', 'type', 'qtype', 'answer', 'dap_an', 'correct', 'isCorrect', 'is_correct', 'isTrue', 'is_true']);
    for (const [k, v] of Object.entries(opt)) {
      if (skipKeys.has(k)) continue;
      if (typeof v === 'string' && v.trim().length >= 2) {
        return cleanHtmlToMarkdown(v, { inline: true });
      }
    }
  }
  return '';
}

export function parseBooleanFlag(val) {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1') return true;
  if (val === 0 || val === '0') return false;
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^(?:đ|đúng|d|dung|true|t|yes|y|right|correct)$/.test(s)) return true;
  if (/^(?:s|sai|false|f|no|n|wrong|incorrect)$/.test(s)) return false;
  return null;
}

function parseLetterToIndex(val, optCount) {
  if (typeof val === 'number' && Number.isInteger(val)) {
    if (val >= 0 && val < optCount) return val;
    if (val >= 1 && val <= optCount) return val - 1;
  }
  const s = String(val ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(?:đáp án|đa|key|chọn)?\s*[:\-]?\s*\*?\s*([A-F])\b/i);
  if (m) {
    const idx = LETTERS.indexOf(m[1].toUpperCase());
    if (idx >= 0 && idx < optCount) return idx;
  }
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n >= 0 && n < optCount) return n;
    if (n >= 1 && n <= optCount) return n - 1;
  }
  return null;
}

/**
 * Nhận diện đáp án Đúng/Sai 4 ý từ chuỗi đa định dạng:
 * - "a) Đúng, b) Sai, c) Đúng, d) Sai" / "a-Đ, b-S, c-Đ, d-S" / "a: Đúng\nb: Sai..."
 * - "a, c đúng; b, d sai" / "Đúng: a, c" / "Sai: b, d"
 * - "Đ - S - Đ - S" / "ĐSĐS" / "T F T F"
 */
export function parseTfAnswerString(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;

  // 1) Dạng gom nhóm: "a, c đúng; b, d sai" hoặc "Đúng: a, c | Sai: b, d"
  if (/(?:[a-dA-D]\s*(?:,|&|và)\s*[a-dA-D]|(?:ý\s*)?(?:đúng|sai)\s*[:\-]\s*[a-dA-D])/i.test(s)) {
    const grouped = [null, null, null, null];
    let groupHits = 0;
    const applyGroupLetters = (lettersStr, boolVal) => {
      const found = lettersStr.toLowerCase().match(/(?<![a-zđ])[a-d](?![a-zđ])/g) || [];
      for (const ch of found) {
        const idx = TF_LETTERS.indexOf(ch);
        if (idx >= 0) {
          grouped[idx] = boolVal;
          groupHits += 1;
        }
      }
    };
    const groupBeforeRe = /([a-dA-D](?:\s*(?:,|&|và)\s*[a-dA-D])*)\s*[:\-]?\s*(đúng|sai)(?![a-zđ])/gi;
    let gm;
    while ((gm = groupBeforeRe.exec(s)) !== null) {
      applyGroupLetters(gm[1], gm[2].toLowerCase() === 'đúng');
    }
    const groupAfterRe = /(?:ý\s*)?(đúng|sai)\s*[:\-]\s*([a-dA-D,\s&và]+)/gi;
    while ((gm = groupAfterRe.exec(s)) !== null) {
      applyGroupLetters(gm[2], gm[1].toLowerCase() === 'đúng');
    }
    if (groupHits >= 2) return grouped;
  }

  // 2) Dạng gán từng nhãn a/b/c/d -> Đúng/Sai (vd: "a) Đúng, b) Sai", "a-Đ b-S c-Đ d-S", nhiều dòng)
  const byLabel = [null, null, null, null];
  const labelRe = /(?:^|[\s,;|/(\n])(?:ý\s*)?([a-dA-D])\s*(?:[.):\-=>]+|\s+)\s*(đúng|sai|true|false|(?<![a-zA-ZđĐ])(?:đ|s|t|f)(?![a-zA-ZđĐ]))/gi;
  let m;
  let labelHits = 0;
  while ((m = labelRe.exec(s)) !== null) {
    const idx = TF_LETTERS.indexOf(m[1].toLowerCase());
    const flag = parseBooleanFlag(m[2]);
    if (idx >= 0 && flag !== null) {
      byLabel[idx] = flag;
      labelHits += 1;
    }
  }
  if (labelHits >= 2) return byLabel;

  // 3) Dạng chuỗi gọn 4 ký tự: "ĐSĐS", "DSDS", "TFTF"
  const upper = s.toUpperCase();
  const compact = upper.replace(/[\s,;\-|/]+/g, '');
  if (/^[ĐDSTF]{4}$/.test(compact)) {
    return Array.from(compact).map((ch) => ch === 'Đ' || ch === 'D' || ch === 'T');
  }

  // 4) Dạng 4 token cách nhau: "Đ - S - Đ - S", "Đúng, Sai, Đúng, Sai"
  const tokens = upper.match(/(?:ĐÚNG|SAI|TRUE|FALSE|(?<![A-ZĐ])(?:Đ|S|T|F)(?![A-ZĐ]))/g) || [];
  if (tokens.length >= 2) {
    return [0, 1, 2, 3].map((i) => {
      const tok = tokens[i];
      if (!tok) return null;
      return tok === 'Đ' || tok === 'ĐÚNG' || tok === 'T' || tok === 'TRUE';
    });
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

function detectSectionPartHint(line) {
  const t = String(line || '').trim();
  if (!t) return null;
  if (/^(?:#{1,4}\s*)?(?:phần|part)\s*(?:ii|2)\b/i.test(t) || /(?:trắc\s+nghiệm\s+)?đúng\s*[-–/]\s*sai/i.test(t)) {
    if (/^(?:#{1,4}\s*)?(?:phần|part)\b/i.test(t) || /^(?:câu\s+trắc\s+nghiệm\s+)?đúng\s*[-–/]\s*sai/i.test(t)) {
      return 'tf';
    }
  }
  if (/^(?:#{1,4}\s*)?(?:phần|part)\s*(?:iii|3)\b/i.test(t) || /^(?:#{1,4}\s*)?(?:câu\s+trắc\s+nghiệm\s+)?trả\s+lời\s+ngắn/i.test(t)) {
    return 'short';
  }
  if (/^(?:#{1,4}\s*)?(?:phần|part)\s*(?:i|1)\b/i.test(t) || /^(?:#{1,4}\s*)?(?:trắc\s+nghiệm\s+)?nhiều\s+(?:phương\s+án|lựa\s+chọn)/i.test(t)) {
    return 'mcq';
  }
  return null;
}

function mapExternalQuestion(rawQ, index) {
  if (!rawQ || typeof rawQ !== 'object') return null;

  // Chuẩn KnowVerse (vẫn làm sạch HTML nếu có thẻ HTML lẫn trong text node)
  if (
    ['mcq', 'tf', 'short'].includes(rawQ.qtype) &&
    rawQ.content &&
    typeof rawQ.content === 'object' &&
    rawQ.content.type === 'doc'
  ) {
    const cleanedOpts = Array.isArray(rawQ.options)
      ? rawQ.options.map((o) => toPlainOptionText(o))
      : rawQ.options;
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
    rawQ.content ??
    rawQ.question ??
    rawQ.stem ??
    rawQ.prompt ??
    rawQ.text ??
    rawQ.de_bai ??
    rawQ.cau_hoi ??
    rawQ.title ??
    rawQ.q ??
    '';
  const contentDoc = toDocValue(stemRaw);
  if (!contentDoc) return null;

  const explainRaw =
    rawQ.explain ??
    rawQ.explanation ??
    rawQ.solution ??
    rawQ.giai_thich ??
    rawQ.loi_giai ??
    rawQ.note ??
    rawQ.hint ??
    null;
  const explainDoc = toDocValue(explainRaw);

  // Gom danh sách phương án / mệnh đề Đúng-Sai từ mảng hoặc object map (hỗ trợ cả khóa tùy biến)
  let rawOptions =
    rawQ.options ??
    rawQ.choices ??
    rawQ.answers ??
    rawQ.phuong_an ??
    rawQ.lua_chon ??
    rawQ.statements ??
    rawQ.subQuestions ??
    rawQ.sub_questions ??
    rawQ.menh_de ??
    rawQ.menhDe ??
    rawQ.cac_y ??
    rawQ.cacY ??
    rawQ.items ??
    rawQ.parts ??
    rawQ.subs ??
    rawQ.sub ??
    rawQ.rows ??
    rawQ.clauses ??
    rawQ.propositions ??
    rawQ.sentences ??
    rawQ.assertions ??
    rawQ.sub_items ??
    rawQ.subItems ??
    rawQ.tf_items ??
    rawQ.tfItems ??
    rawQ.y_nho ??
    rawQ.affirmations ??
    rawQ.y_kien ??
    null;

  // Quét động mọi thuộc tính mảng (2..6 phần tử) hoặc object {a,b,c,d} nếu tên khóa lạ
  if (!rawOptions) {
    const ignorePropNames = new Set([
      'answer', 'answers_key', 'accepted', 'correct', 'correct_answer', 'correctAnswer',
      'dap_an', 'dapAn', 'tags', 'images', 'media', 'explain', 'explanation', 'content',
    ]);
    for (const [k, v] of Object.entries(rawQ)) {
      if (ignorePropNames.has(k) || !v) continue;
      if (Array.isArray(v) && v.length >= 2 && v.length <= 6) {
        const sampleTexts = v.map((it) => toPlainOptionText(it)).filter(Boolean);
        if (sampleTexts.length >= 2) {
          rawOptions = v;
          break;
        }
      } else if (
        typeof v === 'object' &&
        !Array.isArray(v) &&
        v.type !== 'doc' &&
        ('a' in v || 'A' in v) &&
        ('b' in v || 'B' in v)
      ) {
        const vals = Object.values(v).map((it) => toPlainOptionText(it)).filter(Boolean);
        if (vals.length >= 2) {
          rawOptions = v;
          break;
        }
      }
    }
  }

  let optionFlagCorrectIdx = null;
  let optionTfFlags = [];
  let optionTexts = [];

  if (Array.isArray(rawOptions)) {
    rawOptions.forEach((opt) => {
      const txt = toPlainOptionText(opt);
      if (txt) {
        let itemBool = null;
        if (opt && typeof opt === 'object') {
          const rawFlag =
            opt.isCorrect ??
            opt.is_correct ??
            opt.correct ??
            opt.answer ??
            opt.isTrue ??
            opt.is_true ??
            opt.dap_an ??
            opt.truth ??
            opt.key ??
            opt.right ??
            (typeof opt.value === 'boolean' ? opt.value : undefined);
          itemBool = parseBooleanFlag(rawFlag);
          if (itemBool === true && optionFlagCorrectIdx === null) {
            optionFlagCorrectIdx = optionTexts.length;
          }
        }
        optionTfFlags.push(itemBool);
        optionTexts.push(txt);
      }
    });
  } else if (rawOptions && typeof rawOptions === 'object') {
    const keys = Object.keys(rawOptions).sort((a, b) => a.localeCompare(b));
    for (const k of keys) {
      const val = rawOptions[k];
      const txt = toPlainOptionText(val);
      if (txt) {
        const itemBool =
          val && typeof val === 'object'
            ? parseBooleanFlag(val.isCorrect ?? val.is_correct ?? val.correct ?? val.answer ?? val.isTrue ?? val.dap_an)
            : null;
        optionTfFlags.push(itemBool);
        optionTexts.push(txt);
      }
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

  const rawType = String(rawQ.qtype || rawQ.type || rawQ.kind || rawQ.question_type || '').trim().toLowerCase();
  const ansRaw =
    rawQ.answer ??
    rawQ.correct ??
    rawQ.correct_answer ??
    rawQ.correctAnswer ??
    rawQ.correct_index ??
    rawQ.correctIndex ??
    rawQ.dap_an ??
    rawQ.key ??
    rawQ.right_answer ??
    null;

  const hasPerItemTfFlags = optionTfFlags.length === 4 && optionTfFlags.filter((v) => typeof v === 'boolean').length >= 2;
  const parsedMapAns = parseTfObjectMap(ansRaw);
  const plainStemForHint = typeof stemRaw === 'string' ? stemRaw : extractPlainFromTipTap(contentDoc);
  const plainExplainForHint = typeof explainRaw === 'string' ? explainRaw : explainDoc ? extractPlainFromTipTap(explainDoc) : '';
  const explainTfFallback = plainExplainForHint ? parseTfAnswerString(plainExplainForHint) : null;
  const textHintsTf =
    /(?:xét\s+tính\s+)?đúng\s*[/\-–]\s*sai|mệnh\s+đề\s+sau\s+đúng\s+hay\s+sai/i.test(plainStemForHint) ||
    Boolean(explainTfFallback);

  let qtype = 'short';
  if (/^(?:tf|tf4|tf_group|multi_tf|true[_ -]?false(?:_group)?|dung[_ -/]?sai(?:_4_y)?|đúng[_ -/]?sai|boolean(?:_list)?)$/.test(rawType)) {
    qtype = 'tf';
  } else if (/^(?:short|short[_ -]?answer|fill|tu[_ -]?luan|tra[_ -]?loi[_ -]?ngan)$/.test(rawType)) {
    qtype = 'short';
  } else if (/^(?:mcq|multiple[_ -]?choice|choice|trac[_ -]?nghiem|single[_ -]?choice)$/.test(rawType)) {
    qtype = 'mcq';
  } else if (
    (optionTexts.length === 4 &&
      (Array.isArray(ansRaw?.values) ||
        (Array.isArray(ansRaw) && ansRaw.length === 4 && ansRaw.some((v) => parseBooleanFlag(v) !== null)) ||
        Boolean(parsedMapAns) ||
        hasPerItemTfFlags ||
        textHintsTf ||
        (typeof ansRaw === 'string' && Boolean(parseTfAnswerString(ansRaw))))) ||
    (optionTexts.length === 0 && textHintsTf && Boolean(explainTfFallback))
  ) {
    qtype = 'tf';
  } else if (optionTexts.length >= 2) {
    qtype = 'mcq';
  }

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
    if (vals.every((v) => v === null) && explainTfFallback) {
      vals = explainTfFallback;
    }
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
    sliced.forEach((q, i) => {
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

/**
 * Tách các phương án nằm chung 1 dòng:
 * - "A. 10   B. 20   C. 30   D. 40"
 * - "a) Ý 1   b) Ý 2   c) Ý 3   d) Ý 4" hoặc "a. Ý 1   b. Ý 2   c. Ý 3   d. Ý 4"
 */
export function expandInlineOptionLines(rawLine) {
  const line = String(rawLine || '');
  const trimmed = line.trim();
  if (!trimmed) return [];

  // Không tách dòng đáp án/giải thích để khỏi làm vỡ `Đáp án: a) Đúng, b) Sai`
  if (/^(?:đáp án|đa|key|chọn đáp án|kết quả|giải thích|lời giải|hướng dẫn)\b/i.test(trimmed)) {
    return [trimmed];
  }

  // 1) Dạng trắc nghiệm A. / A) ... B. / B) ... (hỗ trợ cả nhãn in đậm/gạch chân như **B.** hoặc ++B.++)
  const mcqRegex =
    /(?:^|[\s\t])((?:\*|\*\*|__|\+\+){0,2}\s*[A-F](?:\*\*|__|\+\+)?[.)](?:\*\*|__|\+\+)?)\s+/g;
  const mcqHits = [];
  let m;
  while ((m = mcqRegex.exec(trimmed)) !== null) {
    const fullStart = m.index + (m[0].startsWith(m[1]) ? 0 : m[0].indexOf(m[1]));
    const labelChar = m[1].replace(/[^A-F]/g, '');
    mcqHits.push({ idx: fullStart, label: labelChar });
  }
  if (mcqHits.length >= 2) {
    const seq = [];
    for (const hit of mcqHits) {
      const pos = LETTERS.indexOf(hit.label);
      if (seq.length === 0) {
        if (pos <= 2) seq.push(hit);
      } else {
        const prevPos = LETTERS.indexOf(seq[seq.length - 1].label);
        if (pos === prevPos + 1) seq.push(hit);
      }
    }
    if (seq.length >= 2) {
      const out = [];
      const prefix = trimmed.slice(0, seq[0].idx).trim();
      if (prefix) out.push(prefix);
      for (let i = 0; i < seq.length; i += 1) {
        const start = seq[i].idx;
        const end = i + 1 < seq.length ? seq[i + 1].idx : trimmed.length;
        const seg = trimmed.slice(start, end).trim();
        if (seg) out.push(seg);
      }
      return out;
    }
  }

  // 2) Dạng Đúng/Sai a) / a. ... b) / b. ... trên cùng dòng
  const tfRegex = /(?:^|[\s\t])([a-d][.)])\s+/g;
  const tfHits = [];
  while ((m = tfRegex.exec(trimmed)) !== null) {
    const fullStart = m.index + (m[0].startsWith(m[1]) ? 0 : m[0].indexOf(m[1]));
    tfHits.push({ idx: fullStart, label: m[1][0] });
  }
  if (tfHits.length >= 2) {
    const seq = [];
    for (const hit of tfHits) {
      const pos = TF_LETTERS.indexOf(hit.label);
      if (seq.length === 0) {
        if (pos <= 1) seq.push(hit);
      } else if (pos === TF_LETTERS.indexOf(seq[seq.length - 1].label) + 1) {
        seq.push(hit);
      }
    }
    if (seq.length >= 2) {
      const out = [];
      const prefix = trimmed.slice(0, seq[0].idx).trim();
      if (prefix) out.push(prefix);
      for (let i = 0; i < seq.length; i += 1) {
        const start = seq[i].idx;
        const end = i + 1 < seq.length ? seq[i + 1].idx : trimmed.length;
        const seg = trimmed.slice(start, end).trim();
        if (seg) out.push(seg);
      }
      return out;
    }
  }

  return [trimmed];
}

function splitTableCells(line) {
  const s = String(line || '').trim();
  if (!s) return [];
  if (s.includes('|')) {
    return s
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
  }
  if (s.includes('\t')) {
    return s.split('\t').map((c) => c.trim());
  }
  if (/\s{2,}/.test(s)) {
    return s.split(/\s{2,}/).map((c) => c.trim());
  }
  return [];
}

function isMarkdownDividerRow(cells) {
  return cells.length >= 2 && cells.every((c) => !c || /^:?-+:?$/.test(c));
}

function extractDetailedSolutionsBlock(lines) {
  const explainByPart = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const globalExplain = new Map();
  const ansFromExplainByPart = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const ansFromExplainGlobal = new Map();

  const headingIdx = lines.findIndex((ln, idx) => {
    if (idx < Math.max(4, Math.floor(lines.length * 0.3))) return false;
    return /^(?:#{1,3}\s*)?(?:\*\*|__)?(?:hướng\s+dẫn\s+giải(?:\s+chi\s+tiết)?|lời\s+giải(?:\s+chi\s+tiết)?|giải\s+chi\s+tiết)(?:\*\*|__)?\s*[:\-]*$/i.test(
      ln.trim()
    );
  });
  if (headingIdx < 0) {
    return {
      lines,
      explainKey: {
        lookup: () => '',
        size: 0,
      },
      fallbackAnswers: {
        lookup: () => '',
      },
    };
  }

  const tail = lines.slice(headingIdx + 1);
  let activePart = null;
  let curQNum = null;
  let curPart = null;
  let curBuf = [];
  let count = 0;

  const flush = () => {
    if (curQNum == null || !curBuf.length) return;
    const text = curBuf.join('\n').trim();
    if (!text) return;
    if (curPart && explainByPart.has(curPart)) {
      explainByPart.get(curPart).set(curQNum, text);
    }
    if (!globalExplain.has(curQNum) || !curPart) {
      globalExplain.set(curQNum, text);
    }
    const mcqHint = text.match(/(?:chọn|đáp\s+án)\s*[:\-]?\s*\*?\s*([A-F])\b/i);
    const tfHint = curPart === 'tf' ? parseTfAnswerString(text) : null;
    if (tfHint) {
      const tfStr = tfHint.map((v) => (v === true ? 'Đ' : v === false ? 'S' : '?')).join('');
      if (!tfStr.includes('?')) {
        ansFromExplainByPart.get('tf').set(curQNum, tfStr);
        if (!ansFromExplainGlobal.has(curQNum)) ansFromExplainGlobal.set(curQNum, tfStr);
      }
    } else if (mcqHint && curPart !== 'short') {
      const ch = mcqHint[1].toUpperCase();
      if (curPart && ansFromExplainByPart.has(curPart)) ansFromExplainByPart.get(curPart).set(curQNum, ch);
      if (!ansFromExplainGlobal.has(curQNum)) ansFromExplainGlobal.set(curQNum, ch);
    }
    count += 1;
  };

  for (const raw of tail) {
    const t = raw.trim();
    if (!t) continue;
    const pHint = detectSectionPartHint(t);
    if (pHint) {
      flush();
      curQNum = null;
      curBuf = [];
      activePart = pHint;
      continue;
    }
    const qm = t.match(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài)\s*(\d{1,3})(?:\])?\s*[:.)\-]?(?:\*\*|__)?\s*(.*)$/i);
    if (qm) {
      flush();
      curQNum = Number(qm[1]);
      curPart = activePart;
      curBuf = qm[2]?.trim() ? [qm[2].trim()] : [];
      continue;
    }
    if (curQNum != null) curBuf.push(t);
  }
  flush();

  if (count < 2) {
    return {
      lines,
      explainKey: { lookup: () => '', size: 0 },
      fallbackAnswers: { lookup: () => '' },
    };
  }

  const hasPartExplain =
    explainByPart.get('mcq').size > 0 || explainByPart.get('tf').size > 0 || explainByPart.get('short').size > 0;
  const hasPartFallbackAns =
    ansFromExplainByPart.get('mcq').size > 0 ||
    ansFromExplainByPart.get('tf').size > 0 ||
    ansFromExplainByPart.get('short').size > 0;

  return {
    lines: lines.slice(0, headingIdx),
    explainKey: {
      size: count,
      lookup(partHint, qNum) {
        if (partHint && explainByPart.get(partHint)?.has(qNum)) {
          return explainByPart.get(partHint).get(qNum);
        }
        if (partHint && hasPartExplain) return '';
        return globalExplain.get(qNum) || '';
      },
    },
    fallbackAnswers: {
      lookup(partHint, qNum) {
        if (partHint && ansFromExplainByPart.get(partHint)?.has(qNum)) {
          return ansFromExplainByPart.get(partHint).get(qNum);
        }
        if (partHint && hasPartFallbackAns) return '';
        return ansFromExplainGlobal.get(qNum) || '';
      },
    },
  };
}

/**
 * Tách bảng / khối đáp án ở cuối đề (hỗ trợ cả đề 1 phần lẫn đề THPT 3 phần PHẦN I / PHẦN II / PHẦN III reset số Câu 1,
 * bảng đáp án nhiều tầng hàng Word/Markdown/tab và tách riêng khối Lời giải chi tiết cuối đề).
 */
export function extractTrailingAnswerKey(lines) {
  const solSplit = extractDetailedSolutionsBlock(lines);
  const workLines = solSplit.lines;

  const byPart = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const globalMap = new Map();
  let totalEntries = 0;
  let cutIndex = workLines.length;

  const headingIdx = workLines.findIndex((ln, idx) => {
    if (idx < Math.max(2, Math.floor(workLines.length * 0.22))) return false;
    return /^(?:#{1,3}\s*)?(?:\*\*|__)?(?:bảng\s+đáp\s+án|đáp\s+án(?:\s+tham\s+khảo|\s+chi\s+tiết|\s+trắc\s+nghiệm)?|hướng\s+dẫn\s+chấm|key)(?:\*\*|__)?\s*[:\-]*$/i.test(
      ln.trim()
    );
  });

  const scanStart = headingIdx >= 0 ? headingIdx : Math.max(0, workLines.length - 45);
  const candidateLines = workLines.slice(scanStart);

  const recordAnswer = (part, qNum, ansVal) => {
    if (!Number.isInteger(qNum) || qNum < 1 || qNum > 300 || !ansVal) return;
    const cleanVal = String(ansVal).trim();
    if (!cleanVal) return;
    if (part && byPart.has(part)) {
      byPart.get(part).set(qNum, cleanVal);
    }
    if (!globalMap.has(qNum) || !part) {
      globalMap.set(qNum, cleanVal);
    }
    totalEntries += 1;
  };

  const pairRegex =
    /(?:[Cc][âÂ][Uu]\s*)?(\d{1,3})\s*(?:[:.\-)]\s*|\s+)([ĐDSTF](?:[\s,\-/]+[ĐDSTF]){3}(?![\p{L}\p{N}])|[ĐDSTF]{4}(?![\p{L}\p{N}])|[A-F](?![\p{L}\p{N}]))/gu;
  const compactPairRegex = /(?<![\p{L}\p{N}])(\d{1,3})([A-F])(?![\p{L}\p{N}])/gu;

  let activeKeyPart = null;
  const matchedLineIndices = [];

  for (let i = 0; i < candidateLines.length; i += 1) {
    const raw = candidateLines[i].trim();
    if (!raw) continue;
    if (headingIdx >= 0 && i === 0) continue;

    // Khi không có tiêu đề "BẢNG ĐÁP ÁN", tuyệt đối bỏ qua dòng câu hỏi, câu dẫn dài chứa '?' hoặc dòng phương án A./B./a)
    if (
      headingIdx < 0 &&
      (raw.includes('?') ||
        (/^(?:câu|bài)\s*\d+\s*[:.)\-]/i.test(raw) && raw.length > 26) ||
        /^(?:\*|\*\*|__|\+\+){0,2}[A-Fa-d](?:\*\*|__|\+\+)?[.)]\s+/u.test(raw))
    ) {
      continue;
    }

    const partHint = detectSectionPartHint(raw);
    if (partHint) {
      activeKeyPart = partHint;
      if (headingIdx >= 0) matchedLineIndices.push(scanStart + i);
      continue;
    }

    // Dạng dòng chi tiết 1 câu trong bảng đáp án: "Câu 1: a) Đúng, b) Sai, c) Đúng, d) Sai" hoặc "Câu 1: 12,5"
    if (headingIdx >= 0) {
      const fullLineMatch = raw.match(/^(?:câu\s*)?(\d{1,3})\s*[:.\-)]\s*(.+)$/i);
      if (fullLineMatch) {
        const qNum = Number(fullLineMatch[1]);
        const rest = fullLineMatch[2].trim();
        if (activeKeyPart === 'tf' || parseTfAnswerString(rest)) {
          recordAnswer(activeKeyPart || 'tf', qNum, rest);
          matchedLineIndices.push(scanStart + i);
          continue;
        }
        if (activeKeyPart === 'short' && rest.length <= 80 && !/[A-F][.)]\s+/i.test(rest)) {
          recordAnswer('short', qNum, rest);
          matchedLineIndices.push(scanStart + i);
          continue;
        }
      }
    }

    // Bảng Markdown / Word table / Tab nhiều tầng hàng:
    // "Câu | 1 | 2 | 3" (+ tùy chọn "|---|---|---|") + "Đáp án | A | B | C" (hoặc giá trị ngắn / ĐSĐS)
    const rowA = splitTableCells(raw);
    if (rowA.length >= 2) {
      let nextIdx = i + 1;
      while (nextIdx < candidateLines.length && !candidateLines[nextIdx].trim()) nextIdx += 1;
      if (nextIdx < candidateLines.length && isMarkdownDividerRow(splitTableCells(candidateLines[nextIdx]))) {
        nextIdx += 1;
      }
      if (nextIdx < candidateLines.length) {
        const rowB = splitTableCells(candidateLines[nextIdx]);
        const nums = rowA.map((c) => {
          const m = c.match(/^(?:câu\s*)?(\d{1,3})$/i);
          return m ? Number(m[1]) : null;
        });
        const numCount = nums.filter((n) => n != null).length;
        if (numCount >= 2 && rowB.length >= numCount) {
          let added = 0;
          for (let k = 0; k < rowA.length; k += 1) {
            const cellVal = rowB[k];
            if (nums[k] != null && cellVal && cellVal.length <= 60) {
              const looksLikeAns =
                activeKeyPart === 'short' ||
                /^[A-F]$/i.test(cellVal) ||
                Boolean(parseTfAnswerString(cellVal)) ||
                (headingIdx >= 0 && /^[-+]?\d+(?:[.,/]\d+)?$/.test(cellVal));
              if (looksLikeAns) {
                const effPart =
                  activeKeyPart ||
                  (parseTfAnswerString(cellVal) ? 'tf' : /^[A-F]$/i.test(cellVal) ? 'mcq' : 'short');
                recordAnswer(effPart, nums[k], cellVal);
                added += 1;
              }
            }
          }
          if (added >= 2) {
            for (let x = i; x <= nextIdx; x += 1) matchedLineIndices.push(scanStart + x);
            i = nextIdx;
            continue;
          }
        }
      }

      // Bảng Đúng/Sai dạng 1 câu / 1 hàng: "Câu 1 | Đ | S | Đ | S"
      if (rowA.length >= 5) {
        const firstNum = rowA[0].match(/^(?:câu\s*)?(\d{1,3})$/i);
        if (firstNum) {
          const joinedRest = rowA.slice(1, 5).join(' ');
          if (parseTfAnswerString(joinedRest)) {
            recordAnswer(activeKeyPart || 'tf', Number(firstNum[1]), joinedRest);
            matchedLineIndices.push(scanStart + i);
            continue;
          }
        }
      }
    }

    let linePairs = 0;
    let m;
    pairRegex.lastIndex = 0;
    while ((m = pairRegex.exec(raw)) !== null) {
      const qNum = Number(m[1]);
      if (qNum >= 1 && qNum <= 300) {
        recordAnswer(activeKeyPart, qNum, m[2].trim());
        linePairs += 1;
      }
    }
    compactPairRegex.lastIndex = 0;
    while ((m = compactPairRegex.exec(raw)) !== null) {
      const qNum = Number(m[1]);
      if (qNum >= 1 && qNum <= 300) {
        const targetMap = activeKeyPart ? byPart.get(activeKeyPart) : globalMap;
        if (!targetMap?.has(qNum)) {
          recordAnswer(activeKeyPart, qNum, m[2].trim());
          linePairs += 1;
        }
      }
    }

    if (linePairs >= 2 || (headingIdx >= 0 && linePairs >= 1)) {
      matchedLineIndices.push(scanStart + i);
    }
  }

  if (totalEntries >= 2) {
    const candidateCut = headingIdx >= 0 ? headingIdx : Math.min(...matchedLineIndices);
    // Khi không có tiêu đề BẢNG ĐÁP ÁN, đảm bảo phía sau candidateCut không còn chứa dòng câu hỏi + phương án thật
    const tailHasRealQuestions =
      headingIdx < 0 &&
      workLines
        .slice(candidateCut)
        .some((l) => /^(?:\*|\*\*|__|\+\+){0,2}A(?:\*\*|__|\+\+)?[.)]\s+/u.test(l.trim()));
    if (tailHasRealQuestions) {
      byPart.forEach((mp) => mp.clear());
      globalMap.clear();
    } else {
      cutIndex = candidateCut;
    }
  } else {
    byPart.forEach((mp) => mp.clear());
    globalMap.clear();
  }

  const hasPartKeys = byPart.get('mcq').size > 0 || byPart.get('tf').size > 0 || byPart.get('short').size > 0;

  return {
    contentLines: workLines.slice(0, cutIndex),
    explainKey: solSplit.explainKey,
    answerKey: {
      byPart,
      global: globalMap,
      lookup(partHint, qNum) {
        if (partHint && byPart.get(partHint)?.has(qNum)) {
          return byPart.get(partHint).get(qNum);
        }
        const fromSol = solSplit.fallbackAnswers.lookup(partHint, qNum);
        if (fromSol) return fromSol;
        if (partHint && hasPartKeys) return '';
        return globalMap.get(qNum) || '';
      },
    },
  };
}

function extractInlineTfMarker(rawText) {
  let optText = String(rawText || '').trim();
  let val = null;

  // Dấu Đúng/Sai ở ĐẦU ý: "[Đúng] ...", "(Đ) ...", "(Sai) ...", "Đúng: ..."
  const leadTrue = /^(?:(?:\[|\()?(?:đúng|đ|true)(?:\]|\))?)\s*[:\-–]?\s+/i;
  const leadFalse = /^(?:(?:\[|\()?(?:sai|s|false)(?:\]|\))?)\s*[:\-–]?\s+/i;
  if (leadTrue.test(optText)) {
    val = true;
    optText = optText.replace(leadTrue, '').trim();
  } else if (leadFalse.test(optText)) {
    val = false;
    optText = optText.replace(leadFalse, '').trim();
  }

  // Dấu Đúng/Sai ở CUỐI ý: "... [Đúng]", "... (Đ)", "... - Đúng", "... -> Sai", "... : Sai"
  const tailTrue = /(?:\s*(?:\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[true\]|\(true\)|(?:->|=>|[-–—:])\s*(?:đúng|đ|true)))\s*\.?$/i;
  const tailFalse = /(?:\s*(?:\[sai\]|\(sai\)|\(s\)|\[s\]|\[false\]|\(false\)|(?:->|=>|[-–—:])\s*(?:sai|s|false)))\s*\.?$/i;
  if (val === null && tailTrue.test(optText)) {
    val = true;
    optText = optText.replace(tailTrue, '').trim();
  } else if (val === null && tailFalse.test(optText)) {
    val = false;
    optText = optText.replace(tailFalse, '').trim();
  }

  return { optText, val };
}

function matchTfStatementLine(line) {
  // Khớp: "a) ...", "a. ...", "(a) ...", "- a) ...", "**a)** ...", "Ý a: ...", "Mệnh đề a) ..."
  const m = line.match(/^(?:[-*+•]\s*)?(?:\*\*|__)?(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([a-d])[.):])(?:\*\*|__)?\s+(.+)$/);
  if (!m) return null;
  return { letter: m[1] || m[2], body: m[3].trim() };
}

function parseMcqOptionLine(rawLine) {
  const s = String(rawLine || '').trim();
  const m = s.match(/^(\*?)\s*((?:\*\*|__|\+\+){0,2})([A-F])((?:\*\*|__|\+\+){0,2})([.)])((?:\*\*|__|\+\+){0,2})\s*(.+)$/);
  if (!m) return null;

  const starred = m[1] === '*';
  const preMark = m[2] || '';
  const midMark = m[4] || '';
  const postMark = m[6] || '';
  let body = m[7].trim();

  const hasUnderlineLabel = preMark.includes('++') || midMark.includes('++') || postMark.includes('++');
  const hasBoldLabel =
    preMark.includes('**') ||
    preMark.includes('__') ||
    midMark.includes('**') ||
    midMark.includes('__') ||
    postMark.includes('**') ||
    postMark.includes('__');

  let boldFull = false;
  let underlineFull = false;

  if (preMark.includes('++') && !midMark.includes('++') && !postMark.includes('++') && body.endsWith('++')) {
    underlineFull = true;
    body = body.slice(0, -2).trim();
  }
  if ((preMark.includes('**') || preMark.includes('__')) && !midMark && !postMark) {
    if (body.endsWith('**') || body.endsWith('__')) {
      boldFull = true;
      body = body.slice(0, -2).trim();
    }
  }
  if (/^(?:\*\*|__).+(?:\*\*|__)$/.test(body)) {
    boldFull = true;
    body = body.slice(2, -2).trim();
  }
  if (/^\+\+.+\+\+$/.test(body)) {
    underlineFull = true;
    body = body.slice(2, -2).trim();
  }
  body = body.replace(/^\+\+(.+)\+\+$/, '$1').trim();

  return {
    starred,
    label: m[3],
    text: cleanHtmlToMarkdown(body, { inline: true }),
    clue: {
      underline: hasUnderlineLabel || underlineFull,
      boldLabel: hasBoldLabel || boldFull,
      boldFull,
    },
  };
}

function parseQuizBlockLines(blockLines, outIndex, externalAnswer = '', partHint = null, externalExplain = '') {
  const expanded = [];
  for (const raw of blockLines) {
    const parts = expandInlineOptionLines(raw);
    for (const p of parts) expanded.push(p);
  }

  const stemLines = [];
  const mcqOpts = [];
  const mcqClues = [];
  const tfOpts = [];
  const tfVals = [];
  const ansLines = [];
  const explainLines = [];
  let inExplain = false;
  let inAnswer = false;
  let starredIdx = null;

  for (const t of expanded) {
    if (!t) continue;

    if (/^(?:\*\*|__)?(?:giải thích|lời giải|hướng dẫn(?:\s+giải)?)(?:\*\*|__)?\s*[:\-]?\s*/i.test(t)) {
      inExplain = true;
      inAnswer = false;
      const rest = t.replace(/^(?:\*\*|__)?(?:giải thích|lời giải|hướng dẫn(?:\s+giải)?)(?:\*\*|__)?\s*[:\-]?\s*/i, '').trim();
      if (rest) explainLines.push(rest);
      continue;
    }
    if (inExplain) {
      explainLines.push(t);
      continue;
    }

    if (/^(?:\*\*|__)?(?:đáp án|đa|key|chọn đáp án|kết quả)(?:\*\*|__)?\s*[:\-]?\s*(.*)$/i.test(t)) {
      const m = t.match(/^(?:\*\*|__)?(?:đáp án|đa|key|chọn đáp án|kết quả)(?:\*\*|__)?\s*[:\-]?\s*(.*)$/i);
      const rest = (m?.[1] || '').trim();
      if (/[:\-]/.test(t) || /^(?:đáp án|đa|key|chọn đáp án)\b/i.test(t)) {
        inAnswer = true;
        if (rest) ansLines.push(rest);
        continue;
      }
    }

    if (inAnswer) {
      ansLines.push(t);
      continue;
    }

    if (/^(?:=>|->|chọn)\s*([A-F])\b/i.test(t)) {
      const m = t.match(/^(?:=>|->|chọn)\s*([A-F])\b/i);
      if (m) ansLines.push(m[1].toUpperCase());
      continue;
    }

    const tfMatch = matchTfStatementLine(t);
    if (tfMatch && mcqOpts.length === 0 && tfOpts.length < 4) {
      const { optText, val } = extractInlineTfMarker(tfMatch.body);
      tfOpts.push(cleanHtmlToMarkdown(optText, { inline: true }));
      tfVals.push(val);
      continue;
    }

    const parsedMcq = parseMcqOptionLine(t);
    if (parsedMcq) {
      if (parsedMcq.starred) starredIdx = mcqOpts.length;
      mcqOpts.push(parsedMcq.text);
      mcqClues.push(parsedMcq.clue);
      continue;
    }

    // Dòng tiếp nối của phương án trước đó
    if (mcqOpts.length > 0 && !/^(?:\[)?(?:câu|bài)\s*\d+/i.test(t)) {
      mcqOpts[mcqOpts.length - 1] = `${mcqOpts[mcqOpts.length - 1]} ${cleanHtmlToMarkdown(t, { inline: true })}`.trim();
      continue;
    }
    if (tfOpts.length > 0 && !/^(?:\[)?(?:câu|bài)\s*\d+/i.test(t)) {
      tfOpts[tfOpts.length - 1] = `${tfOpts[tfOpts.length - 1]} ${cleanHtmlToMarkdown(t, { inline: true })}`.trim();
      continue;
    }

    stemLines.push(t);
  }

  const effectiveAns = ansLines.join('\n').trim() || externalAnswer || '';
  const rawStem = cleanHtmlToMarkdown(
    stemLines
      .join('\n')
      .replace(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*\d+(?:\])?\s*(?:\([^)]*\))?\s*[:.)\-]?(?:\*\*|__)?\s*/i, '')
      .replace(/^\d+\s*[.)]\s*/, '')
      .trim(),
    { inline: false }
  );

  const contentDoc = markdownToDoc(rawStem || cleanHtmlToMarkdown(expanded.join('\n')));
  const finalExplainText = explainLines.length ? explainLines.join('\n') : String(externalExplain || '').trim();
  const explainDoc = finalExplainText ? markdownToDoc(cleanHtmlToMarkdown(finalExplainText)) : null;

  // Trường hợp giáo viên viết 4 ý A./B./C./D. nhưng nằm trong PHẦN II (Đúng/Sai)
  const promotedTfOpts =
    tfOpts.length >= 2
      ? tfOpts
      : partHint === 'tf' && mcqOpts.length === 4
        ? mcqOpts.map((o) => extractInlineTfMarker(o).optText)
        : [];
  const promotedTfVals =
    tfOpts.length >= 2
      ? tfVals
      : partHint === 'tf' && mcqOpts.length === 4
        ? mcqOpts.map((o) => extractInlineTfMarker(o).val)
        : [];

  if (promotedTfOpts.length >= 2) {
    let vals = [0, 1, 2, 3].map((i) => (typeof promotedTfVals[i] === 'boolean' ? promotedTfVals[i] : null));
    if (effectiveAns && vals.some((v) => v === null)) {
      const parsed = parseTfAnswerString(effectiveAns);
      if (parsed) {
        vals = [0, 1, 2, 3].map((i) => (vals[i] !== null ? vals[i] : parsed[i]));
      }
    }
    const fourOpts = [0, 1, 2, 3].map((i) => promotedTfOpts[i] || '');
    return normalizeIncomingQuestion(
      { qtype: 'tf', content: contentDoc, options: fourOpts, answer: { values: vals }, explain: explainDoc },
      outIndex
    );
  }

  if (mcqOpts.length >= 2) {
    // 1. Ưu tiên đáp án tường minh (dòng "Đáp án:" hoặc Bảng đáp án cuối đề)
    let ansIdx = effectiveAns ? parseLetterToIndex(effectiveAns, mcqOpts.length) : null;
    // 2. Nếu không có đáp án tường minh -> lấy dấu `*` (từ .docx/.html highlight/màu đỏ/gạch chân/in đậm hoặc đánh dấu tay)
    if (ansIdx == null) ansIdx = starredIdx;
    // 3. Nếu vẫn chưa có -> lấy lựa chọn duy nhất được gạch chân hoặc in đậm (chỉ cần ở nhãn A/B/C/D)
    if (ansIdx == null) {
      for (const tier of ['underline', 'boldLabel', 'boldFull']) {
        const hits = [];
        for (let k = 0; k < mcqClues.length; k += 1) {
          if (mcqClues[k]?.[tier] === true) hits.push(k);
        }
        if (hits.length === 1) {
          ansIdx = hits[0];
          break;
        }
      }
    }
    return normalizeIncomingQuestion(
      { qtype: 'mcq', content: contentDoc, options: mcqOpts.slice(0, 6), answer: { index: ansIdx }, explain: explainDoc },
      outIndex
    );
  }

  const accepted = effectiveAns
    ? cleanHtmlToMarkdown(effectiveAns, { inline: true })
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  return normalizeIncomingQuestion(
    { qtype: 'short', content: contentDoc, options: null, answer: { accepted }, explain: explainDoc },
    outIndex
  );
}

export function isQuestionMissingAnswer(q) {
  if (!q) return true;
  if (q.qtype === 'mcq') return !Number.isInteger(q.answer?.index);
  if (q.qtype === 'tf') {
    return (
      !Array.isArray(q.answer?.values) ||
      q.answer.values.some((v) => typeof v !== 'boolean') ||
      !Array.isArray(q.options) ||
      q.options.length !== 4 ||
      q.options.some((o) => !String(o || '').trim())
    );
  }
  if (q.qtype === 'short') {
    return !Array.isArray(q.answer?.accepted) || !q.answer.accepted.some((s) => String(s || '').trim().length > 0);
  }
  return true;
}

export function computeQuizDiagnostics(questions, extra = {}) {
  const list = Array.isArray(questions) ? questions : [];
  let mcq = 0;
  let tf = 0;
  let short = 0;
  let missingAnswerCount = 0;
  let oversizedOptionCount = 0;
  const questionIssues = [];

  for (let i = 0; i < list.length; i += 1) {
    const q = list[i];
    if (q.qtype === 'mcq') mcq += 1;
    else if (q.qtype === 'tf') tf += 1;
    else short += 1;

    const missing = isQuestionMissingAnswer(q);
    const oversized = Array.isArray(q.options) && q.options.some((o) => String(o || '').length > 260);
    if (missing) missingAnswerCount += 1;
    if (oversized) oversizedOptionCount += 1;
    if (missing || oversized) {
      questionIssues.push({ index: i, missing, oversized });
    }
  }

  const warnings = [];
  if (missingAnswerCount > 0) {
    warnings.push(`${missingAnswerCount}/${list.length} câu chưa có đáp án.`);
  }
  if (oversizedOptionCount > 0) {
    warnings.push(`${oversizedOptionCount} câu có phương án dài bất thường, nên quét lại cấu trúc bằng AI.`);
  }

  const confidence =
    list.length === 0
      ? 'low'
      : oversizedOptionCount > 0 || (short === list.length && list.length === 1)
        ? 'low'
        : missingAnswerCount > 0
          ? 'medium'
          : 'high';

  return {
    total: list.length,
    mcq,
    tf,
    short,
    missingAnswerCount,
    oversizedOptionCount,
    questionIssues,
    answerKeyAppliedCount: extra.answerKeyAppliedCount || 0,
    explainAppliedCount: extra.explainAppliedCount || 0,
    source: extra.source || 'local_text',
    confidence,
    warnings,
  };
}

/**
 * Bộ quét câu hỏi cục bộ thông minh (Tầng 1):
 * - Nhận JSON (dù dán trực tiếp hay tải file), làm sạch mọi thẻ HTML
 * - Hỗ trợ đề THPT 3 phần (PHẦN I / II / III) kèm bảng đáp án theo từng phần
 * - Nhận diện Đúng/Sai chuẩn kể cả a./a)/đáp án nhiều dòng
 */
export function scanRawQuizDeterministically(rawText) {
  const rawStr = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!rawStr) {
    return { questions: [], title: '', diagnostics: computeQuizDiagnostics([]) };
  }

  // 1) Kiểm tra nếu người dùng dán thẳng JSON (giữ nguyên JSON trước khi làm sạch từng field bên trong)
  const jsonHit = detectAndParseJsonInput(rawStr, 'quiz');
  if (jsonHit.matched && jsonHit.mode === 'direct_quiz') {
    return {
      questions: jsonHit.questions,
      title: jsonHit.title || '',
      diagnostics: jsonHit.diagnostics,
    };
  }

  // 2) Làm sạch thẻ HTML trong văn bản dán/tải lên trước khi tách câu
  const clean = cleanHtmlToMarkdown(rawStr, { inline: false });
  if (!clean) {
    return { questions: [], title: '', diagnostics: computeQuizDiagnostics([]) };
  }

  const allLines = clean.split('\n');
  const { contentLines, answerKey, explainKey } = extractTrailingAnswerKey(allLines);

  const isQuestionStart = (line) => {
    const t = line.trim();
    return (
      /^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*\d+(?:\])?\s*(?:\([^)]*\))?\s*[:.)\-]?/i.test(t) ||
      /^(?:\*\*|__)?\d{1,3}\s*[.)]\s+\S/.test(t)
    );
  };

  const extractQuestionNumber = (line) => {
    const t = line.trim();
    const m =
      t.match(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*(\d+)/i) ||
      t.match(/^(?:\*\*|__)?(\d{1,3})\s*[.)]\s+\S/);
    return m ? Number(m[1]) : null;
  };

  const blocks = [];
  const preambleLines = [];
  let curLines = [];
  let curQNum = null;
  let curPartHint = null;
  let activePartHint = null;
  let sawNumberedStart = false;
  let sawAnySection = false;

  for (const rawLine of contentLines) {
    const trimmed = rawLine.trim();

    const detectedPart = detectSectionPartHint(trimmed);
    if (detectedPart && !isQuestionStart(trimmed)) {
      sawAnySection = true;
      if (curLines.length) {
        blocks.push({ lines: curLines, qNum: curQNum, partHint: curPartHint });
        curLines = [];
        curQNum = null;
      }
      activePartHint = detectedPart;
      continue;
    }

    if (
      (/^#{1,3}\s+/.test(trimmed) || /^(?:phần|part)\s+[IVX0-9]+/i.test(trimmed)) &&
      !isQuestionStart(trimmed)
    ) {
      sawAnySection = true;
      if (curLines.length) {
        blocks.push({ lines: curLines, qNum: curQNum, partHint: curPartHint });
        curLines = [];
        curQNum = null;
      }
      continue;
    }

    if (isQuestionStart(rawLine)) {
      sawNumberedStart = true;
      if (curLines.length > 0) {
        blocks.push({ lines: curLines, qNum: curQNum, partHint: curPartHint });
      }
      curLines = [rawLine];
      curQNum = extractQuestionNumber(rawLine);
      curPartHint = activePartHint;
      continue;
    }

    if (!sawNumberedStart && !sawAnySection) {
      if (trimmed) preambleLines.push(trimmed);
      continue;
    }

    if (trimmed || curLines.length > 0) {
      curLines.push(rawLine);
    }
  }
  if (curLines.length > 0) {
    blocks.push({ lines: curLines, qNum: curQNum, partHint: curPartHint });
  }

  let detectedTitle = '';
  if (sawNumberedStart && preambleLines.length > 0) {
    const firstPreamble = preambleLines[0].replace(/^#{1,4}\s+/, '').trim();
    if (firstPreamble.length >= 4 && firstPreamble.length <= 160 && !/^[A-F][.)]\s+/.test(firstPreamble)) {
      detectedTitle = firstPreamble;
    }
  }

  let finalBlocks = blocks;
  if (!sawNumberedStart && blocks.length <= 1) {
    const byParagraph = contentLines
      .join('\n')
      .split(/\n\s*(?:---+|\*\*\*+)\s*\n|\n{2,}/)
      .map((chunk) => chunk.split('\n').filter((l) => l.trim()))
      .filter((arr) => arr.length > 0);
    if (byParagraph.length >= 2) {
      finalBlocks = byParagraph.map((arr, idx) => ({ lines: arr, qNum: idx + 1, partHint: activePartHint }));
    } else if (finalBlocks.length === 0 && preambleLines.length > 0) {
      finalBlocks = [{ lines: preambleLines, qNum: 1, partHint: activePartHint }];
    }
  }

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
    questions.push(parseQuizBlockLines(nonEmpty, questions.length, extAns, blk.partHint, extExp));
  }

  const diagnostics = computeQuizDiagnostics(questions, {
    source: 'local_text',
    answerKeyAppliedCount,
    explainAppliedCount,
  });

  return { questions, title: detectedTitle, diagnostics };
}

/**
 * Đề xuất có nên bật AI nhẹ quét cấu trúc (Flash-Lite) không.
 */
export function shouldRecommendAiScan(scanResult, rawText, kind) {
  const len = String(rawText || '').trim().length;
  if (!len) return { recommended: false, reason: '' };

  if (kind === 'quiz') {
    const qs = scanResult?.questions || [];
    const diag = scanResult?.diagnostics;
    if (diag?.source === 'json_quiz') return { recommended: false, reason: '' };
    if (len > 450 && qs.length <= 1) {
      return { recommended: true, reason: 'Văn bản dài nhưng chỉ tách được 1 câu, nên quét lại cấu trúc bằng AI.' };
    }
    if (diag?.oversizedOptionCount > 0) {
      return { recommended: true, reason: 'Có phương án dài bất thường, nên dùng AI tách lại câu hỏi và đáp án.' };
    }
    if (qs.length > 0 && diag?.short === qs.length && /[A-D][.)]\s+/i.test(rawText)) {
      return { recommended: true, reason: 'Phát hiện ký hiệu A/B/C/D chưa tách đúng định dạng, nên quét lại cấu trúc bằng AI.' };
    }
    return { recommended: false, reason: '' };
  }

  const hasMarkdownStruct = /^#{2,3}\s+|^\s*[-*+]\s+|^\s*\d+\.\s+/m.test(rawText);
  if (len > 500 && !hasMarkdownStruct) {
    return { recommended: true, reason: 'Văn bản chưa phân chia đề mục, có thể dùng AI đánh dấu cấu trúc.' };
  }
  return { recommended: false, reason: '' };
}
