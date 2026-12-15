// src/features/upload/structure-scanner.js — Tầng 1: Bộ quét cấu trúc cục bộ (0ms, 0 lượt AI)
// Làm sạch thẻ HTML, xử lý JSON gốc + JSON quiz ngoài, Đúng/Sai đa định dạng (a./a)/Đáp án nhiều dòng/PHẦN I-II-III), tách đáp án nằm ngang & bảng đáp án cuối đề.
import { markdownToDoc } from '../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';
import { cleanHtmlToMarkdown, cleanTipTapDocHtml } from './html-cleaner.js';
import {
  ANSWER_KEY_HEADING_RE,
  isAnswerKeyHeadingLine,
  parseAnswerKeySync,
  normalizeShortAnswerValue,
} from './answer-key-parser.js';

export { ANSWER_KEY_HEADING_RE, isAnswerKeyHeadingLine };

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TF_LETTERS = ['a', 'b', 'c', 'd'];

const PLACEHOLDER_ANSWER_RE =
  /^(?:không\s*(?:có|rõ|biết|xác\s*định)?|chưa\s*(?:có|rõ|biết|xác\s*định|điền)(?:\s*đáp\s*án)?|không\s*có\s*đáp\s*án|n\/?a|none|null|nil|undefined|unknown|empty|blank|trống|để\s*trống|tự\s*điền|u+|\?+|\.{2,}|[-–—]+)$/i;

export function isPlaceholderAnswer(val) {
  const s = String(val ?? '')
    .trim()
    .replace(/^[(\["']+|[\])"'.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return true;
  return PLACEHOLDER_ANSWER_RE.test(s);
}

export function hasExplicitAnswerKeyHeading(lines) {
  if (!Array.isArray(lines) || !lines.length) return false;
  return lines.some((ln) => isAnswerKeyHeadingLine(String(ln || '').trim()));
}

function isGfmTableLine(line) {
  const t = String(line || '').trim();
  if (!t || !t.includes('|')) return false;
  if (t.startsWith('|') && t.endsWith('|') && t.split('|').length >= 3) return true;
  return /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(t);
}

function cleanStemHeadingPrefix(rawText) {
  let s = String(rawText || '').trim();
  const hadLeadingBold = /^\*\*(?:câu|bài|question|\d)/i.test(s) && !/^\*\*[^*]+\*\*/.test(s.split('\n')[0]);
  s = s
    .replace(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*\d+(?:\])?\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))*\s*(?:\([^)]*\))?\s*[:.)\-]?(?:\*\*|__)?\s*/i, '')
    .replace(/^(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*/i, '')
    .replace(/^\d{1,3}\s*[.)]\s*/, '')
    .trim();
  // Khôi phục dấu mở ** nếu ban đầu cả dòng đầu câu nằm trong một cặp **...** bị cắt đầu
  if (hadLeadingBold) {
    const firstLine = s.split('\n')[0] || '';
    const countBold = (firstLine.match(/\*\*/g) || []).length;
    if (countBold % 2 === 1) s = `**${s}`;
  }
  return s;
}

export function wrapQuestionEnvelope(text, { idx = 1, key = '' } = {}) {
  const safeKey = String(key || '').replace(/["\r\n<>]/g, '');
  const keyAttr = safeKey ? ` key="${safeKey}"` : '';
  return `<<<KV_Q idx="${idx}"${keyAttr}>>>\n${String(text || '').trim()}\n<<</KV_Q>>>`;
}

export function wrapQuestionsForAi(items) {
  if (!Array.isArray(items) || !items.length) return '';
  return items
    .map((item, i) => {
      if (typeof item === 'string') return wrapQuestionEnvelope(item, { idx: i + 1 });
      const body = typeof item?.text === 'string' ? item.text : JSON.stringify(item?.payload ?? item);
      return wrapQuestionEnvelope(body, { idx: item?.idx || i + 1, key: item?.key || '' });
    })
    .join('\n\n');
}

export function unwrapQuestionEnvelopes(text) {
  const src = String(text || '');
  const out = [];
  const re = /<<<KV_Q\s+idx="(\d+)"(?:\s+key="([^"]*)")?>>>\s*\n([\s\S]*?)\n<<<\/KV_Q>>>/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    out.push({ idx: Number(m[1]), key: m[2] || '', body: m[3].trim() });
  }
  return out;
}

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
  // Chỉ nhận chữ cái đứng độc lập hoặc sau tiền tố Đáp án/Chọn tường minh, không bắt chữ cái ngẫu nhiên trong câu dài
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

  // 3) Dạng chuỗi gọn 4 ký tự: "ĐSĐS", "DSDS", "TFTF", "TFUU" (U/? = chưa rõ)
  const upper = s.toUpperCase();
  const compact = upper.replace(/[\s,;\-|/]+/g, '');
  if (/^[ĐDSTFU?]{4}$/.test(compact)) {
    const mapped = Array.from(compact).map((ch) =>
      ch === 'Đ' || ch === 'D' || ch === 'T' ? true : ch === 'S' || ch === 'F' ? false : null
    );
    return mapped.some((v) => v !== null) ? mapped : null;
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

export function detectSectionPartHint(line) {
  const t = String(line || '')
    .trim()
    .replace(/^#{1,4}\s*/, '')
    .replace(/\*\*|__|\+\+/g, '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return null;
  if (
    /^(?:phần|part)\s*(?:iv|4)\b/i.test(t) ||
    /^(?:phần|part)\s+[IVX0-9]+\b.*tự\s+luận/i.test(t) ||
    /^(?:[IVX0-9]+[.)]\s*)?tự\s+luận\b/i.test(t)
  ) {
    return 'essay';
  }
  // PHẦN I. TRẮC NGHIỆM KHÁCH QUAN (đề Sinh gộp 3 mục 1/2/3 bên trong -> 'auto')
  if (/^(?:phần|part)\s*(?:i|1)\b.*trắc\s+nghiệm\s+khách\s+quan/i.test(t)) {
    return 'auto';
  }
  if (
    /^(?:phần|part)\s*(?:ii|2)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?đúng\s*[-–/]\s*sai/i.test(t)
  ) {
    return 'tf';
  }
  if (
    /^(?:phần|part)\s*(?:iii|3)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?trả\s+lời\s+ngắn/i.test(t)
  ) {
    return 'short';
  }
  if (
    /^(?:phần|part)\s*(?:i|1)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?nhiều\s+(?:phương\s+án|lựa\s+chọn)/i.test(t)
  ) {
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

  // Giữ nguyên các dòng bảng GFM pipe table (không để bộ tách phương án làm vỡ ô bảng)
  if (isGfmTableLine(trimmed)) {
    return [trimmed];
  }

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

/**
 * Tách bảng / khối đáp án ở cuối đề (ủy quyền cho answer-key-parser.js hỗ trợ đủ 5 bố cục KHKT:
 * đề THPT 3 phần reset Câu 1, bảng ngang nhiều dải, 3 kiểu bảng Đ/S vMerge/gridSpan/5x5, bảng dọc,
 * ma trận nhiều mã đề và khối Lời giải chi tiết cuối đề).
 */
export function extractTrailingAnswerKey(lines, tables = []) {
  const parsed = parseAnswerKeySync({ lines, tables, standalone: false });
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

function stripFullBodyUnderline(text) {
  const s = String(text || '').trim();
  const m = s.match(/^\+\+((?:(?!\+\+)[\s\S])+)\+\+$/);
  return m ? m[1].trim() : s;
}

function matchTfStatementLine(line) {
  const s = String(line || '').trim();
  // Khớp: "a) ...", "*a) ...", "**a)** ...", "++a)++ ...", "(a) ...", "- a) ...", "Ý a: ...", "Mệnh đề a) ..."
  const m = s.match(
    /^(?:[-+•]\s*)?(\*?)\s*((?:\*\*|__|\+\+){0,2})(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([a-d])((?:\*\*|__|\+\+){0,2})([.):]))((?:\*\*|__|\+\+){0,2})\s+(.+)$/
  );
  if (!m) return null;

  const starred = m[1] === '*';
  const preMark = m[2] || '';
  const letter = m[3] || m[4];
  const midMark = m[5] || '';
  const postMark = m[7] || '';
  let body = m[8].trim();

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
    body = `++${body.slice(0, -2).trim()}++`;
  }
  if ((preMark.includes('**') || preMark.includes('__')) && !midMark && !postMark) {
    if (body.endsWith('**') || body.endsWith('__')) {
      boldFull = true;
      // Bảo toàn in đậm phần thân phương án thay vì xóa mất định dạng hiển thị
      const mark = body.endsWith('__') ? '__' : '**';
      body = `${mark}${body.slice(0, -2).trim()}${mark}`;
    }
  }
  if (/^(?:\*\*|__)(?:(?!\*\*|__)[\s\S])+(?:\*\*|__)$/.test(body)) {
    boldFull = true;
  }
  if (/^\+\+(?:(?!\+\+)[\s\S])+\+\+$/.test(body)) {
    underlineFull = true;
  }

  return {
    letter,
    body,
    starred,
    clue: {
      underline: hasUnderlineLabel || underlineFull,
      underlineFull,
      boldLabel: hasBoldLabel || boldFull,
      boldFull,
    },
  };
}

function inferTfValuesFromClues(clues, starredFlags) {
  if (!Array.isArray(clues) || clues.length !== 4) return null;
  if (Array.isArray(starredFlags) && starredFlags.length === 4) {
    const starCount = starredFlags.filter(Boolean).length;
    if (starCount >= 1 && starCount < 4) {
      return { values: starredFlags.map((flag) => Boolean(flag)), tier: 'star' };
    }
  }
  for (const tier of ['underline']) {
    const flags = clues.map((c) => c?.[tier] === true);
    const hits = flags.filter(Boolean).length;
    if (hits >= 1 && hits < 4) {
      return { values: flags, tier };
    }
  }
  return null;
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
    body = `++${body.slice(0, -2).trim()}++`;
  }
  if ((preMark.includes('**') || preMark.includes('__')) && !midMark && !postMark) {
    if (body.endsWith('**') || body.endsWith('__')) {
      boldFull = true;
      const mark = body.endsWith('__') ? '__' : '**';
      body = `${mark}${body.slice(0, -2).trim()}${mark}`;
    }
  }
  if (/^(?:\*\*|__)(?:(?!\*\*|__)[\s\S])+(?:\*\*|__)$/.test(body)) {
    boldFull = true;
  }
  if (/^\+\+(?:(?!\+\+)[\s\S])+\+\+$/.test(body)) {
    underlineFull = true;
  }

  return {
    starred,
    label: m[3],
    text: cleanHtmlToMarkdown(body, { inline: true }),
    clue: {
      underline: hasUnderlineLabel || underlineFull,
      underlineFull,
      boldLabel: hasBoldLabel || boldFull,
      boldFull,
    },
  };
}

function appendOptionContinuation(prevText, nextLine) {
  const prev = String(prevText || '');
  const next = String(nextLine || '').trim();
  if (!next) return prev;
  // Giữ nguyên các dòng bảng GFM bên trong phương án (nối bằng \n, không gộp 1 dòng!)
  if (isGfmTableLine(next) || isGfmTableLine(prev.split('\n').pop() || '')) {
    return `${prev}\n${next}`.trim();
  }
  return `${prev} ${cleanHtmlToMarkdown(next, { inline: true })}`.trim();
}

function parseQuizBlockLines(blockLines, outIndex, externalAnswer = '', partHint = null, externalExplain = '', sourceQNum = null) {
  const expanded = [];
  for (const raw of blockLines) {
    const parts = expandInlineOptionLines(raw);
    for (const p of parts) expanded.push(p);
  }

  const stemLines = [];
  const mcqOpts = [];
  const mcqClues = [];
  const mcqStarredFlags = [];
  const tfOpts = [];
  const tfVals = [];
  const tfClues = [];
  const tfStarredFlags = [];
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

    if (/^(?:\*\*|__)?(?:đáp án|đáp số|đa|key|chọn đáp án|kết quả)(?:\*\*|__)?\s*[:\-]?\s*(.*)$/i.test(t)) {
      const m = t.match(/^(?:\*\*|__)?(?:đáp án|đáp số|đa|key|chọn đáp án|kết quả)(?:\*\*|__)?\s*[:\-]?\s*(.*)$/i);
      const rest = (m?.[1] || '').trim();
      if (/[:\-]/.test(t) || /^(?:đáp án|đáp số|đa|key|chọn đáp án)\b/i.test(t)) {
        inAnswer = true;
        if (rest && !isPlaceholderAnswer(rest)) ansLines.push(rest);
        continue;
      }
    }

    if (inAnswer) {
      ansLines.push(t);
      continue;
    }

    if (/^(?:=>|->|[Cc][Hh][Ọọ][Nn])\s*\*?\s*([A-F])(?![\p{L}\p{N}])/u.test(t)) {
      const m = t.match(/^(?:=>|->|[Cc][Hh][Ọọ][Nn])\s*\*?\s*([A-F])(?![\p{L}\p{N}])/u);
      if (m) ansLines.push(m[1].toUpperCase());
      continue;
    }

    // Không cho dòng bảng GFM khớp nhầm thành dòng phương án
    if (!isGfmTableLine(t)) {
      const tfMatch = matchTfStatementLine(t);
      if (tfMatch && mcqOpts.length === 0 && tfOpts.length < 4) {
        const { optText, val } = extractInlineTfMarker(tfMatch.body);
        tfOpts.push(cleanHtmlToMarkdown(optText, { inline: true }));
        tfVals.push(val);
        tfClues.push(tfMatch.clue);
        tfStarredFlags.push(Boolean(tfMatch.starred));
        continue;
      }

      const parsedMcq = parseMcqOptionLine(t);
      if (parsedMcq) {
        if (parsedMcq.starred) starredIdx = mcqOpts.length;
        mcqOpts.push(parsedMcq.text);
        mcqClues.push(parsedMcq.clue);
        mcqStarredFlags.push(Boolean(parsedMcq.starred));
        continue;
      }
    }

    // Dòng tiếp nối của phương án trước đó (giữ nguyên bảng GFM nhiều dòng trong phương án)
    if (mcqOpts.length > 0 && !/^(?:\[)?(?:câu|bài)\s*\d+/i.test(t)) {
      mcqOpts[mcqOpts.length - 1] = appendOptionContinuation(mcqOpts[mcqOpts.length - 1], t);
      continue;
    }
    if (tfOpts.length > 0 && !/^(?:\[)?(?:câu|bài)\s*\d+/i.test(t)) {
      tfOpts[tfOpts.length - 1] = appendOptionContinuation(tfOpts[tfOpts.length - 1], t);
      continue;
    }

    stemLines.push(t);
  }

  const effectiveAns = ansLines.join('\n').trim() || externalAnswer || '';
  const rawStem = cleanHtmlToMarkdown(cleanStemHeadingPrefix(stemLines.join('\n')), { inline: false });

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
  const promotedTfClues = tfOpts.length >= 2 ? tfClues : partHint === 'tf' && mcqOpts.length === 4 ? mcqClues : [];
  const promotedTfStarred =
    tfOpts.length >= 2 ? tfStarredFlags : partHint === 'tf' && mcqOpts.length === 4 ? mcqStarredFlags : [];

  if (promotedTfOpts.length >= 2) {
    let vals = [0, 1, 2, 3].map((i) => (typeof promotedTfVals[i] === 'boolean' ? promotedTfVals[i] : null));
    let usedUnderlineClue = false;
    if (effectiveAns && vals.some((v) => v === null)) {
      const parsed = parseTfAnswerString(effectiveAns);
      if (parsed) {
        vals = [0, 1, 2, 3].map((i) => (vals[i] !== null ? vals[i] : parsed[i]));
      }
    }
    if (vals.every((v) => v === null) && promotedTfClues.length === 4) {
      const inferred = inferTfValuesFromClues(promotedTfClues, promotedTfStarred);
      if (inferred) {
        vals = inferred.values;
        usedUnderlineClue = inferred.tier === 'underline';
      }
    }
    const fourOpts = [0, 1, 2, 3].map((i) => {
      const txt = promotedTfOpts[i] || '';
      return usedUnderlineClue && vals[i] === true && promotedTfClues[i]?.underlineFull
        ? stripFullBodyUnderline(txt)
        : txt;
    });
    return normalizeIncomingQuestion(
      { qtype: 'tf', content: contentDoc, options: fourOpts, answer: { values: vals }, explain: explainDoc, sourceQNum, partHint: 'tf' },
      outIndex
    );
  }

  if (mcqOpts.length >= 2) {
    let ansIdx = effectiveAns ? parseLetterToIndex(effectiveAns, mcqOpts.length) : null;
    if (ansIdx == null) ansIdx = starredIdx;
    let usedUnderlineClue = false;
    if (ansIdx == null) {
      const hits = [];
      for (let k = 0; k < mcqClues.length; k += 1) {
        if (mcqClues[k]?.underline === true) hits.push(k);
      }
      if (hits.length === 1) {
        ansIdx = hits[0];
        usedUnderlineClue = true;
      }
    }
    const finalOpts = mcqOpts.slice(0, 6).map((txt, idx) =>
      usedUnderlineClue && idx === ansIdx && mcqClues[idx]?.underlineFull ? stripFullBodyUnderline(txt) : txt
    );
    return normalizeIncomingQuestion(
      { qtype: 'mcq', content: contentDoc, options: finalOpts, answer: { index: ansIdx }, explain: explainDoc, sourceQNum, partHint: 'mcq' },
      outIndex
    );
  }

  const shortAnsSource =
    ansLines.join('\n').trim() ||
    (externalAnswer && !/^[A-F]$/i.test(externalAnswer.trim()) && !parseTfAnswerString(externalAnswer)
      ? externalAnswer
      : partHint === 'short'
        ? externalAnswer
        : '');
  const accepted = shortAnsSource
    ? normalizeShortAnswerValue(cleanHtmlToMarkdown(shortAnsSource, { inline: true }))
        .split('|')
        .map((s) => s.trim())
        .filter((s) => s && !isPlaceholderAnswer(s))
    : [];
  return normalizeIncomingQuestion(
    { qtype: 'short', content: contentDoc, options: null, answer: { accepted }, explain: explainDoc, sourceQNum, partHint: 'short' },
    outIndex
  );
}

export function extractQuestionAnswerEvidence(rawBlockText, { partHint = null, externalAnswer = '' } = {}) {
  const clean = cleanHtmlToMarkdown(String(rawBlockText || '').replace(/\r\n?/g, '\n'), { inline: false });
  const lines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed = lines.length ? parseQuizBlockLines(lines, 0, externalAnswer, partHint, '') : null;

  const hasExplicitAnswerLine = lines.some((l) => {
    const m = /^(?:\*\*|__)?(?:đáp\s*án|đáp\s*số|đa|key|chọn\s*đáp\s*án|kết\s*quả)(?:\*\*|__)?\s*[:\-]\s*(.+)$/i.exec(l);
    if (m) return !isPlaceholderAnswer(m[1].trim());
    return /^(?:=>|->|[Cc][Hh][Ọọ][Nn])\s*\*?\s*[A-F](?![\p{L}\p{N}])/u.test(l);
  });
  const candidateMentionLines = lines.length > 1 ? lines.slice(1) : [];
  const hasExplainAnswerMention = candidateMentionLines.some((l) => {
    if (/\bkhông\s+(?:có\s+)?đáp\s*(?:án|số)\b/i.test(l)) return false;
    if (/[Cc][Hh][Ọọ][Nn]\s+[A-F]\s+(?:hay|hoặc|và)\b/iu.test(l)) return false;
    return (
      /(?:[Cc][Hh][Ọọ][Nn]|[Đđ][Áá][Pp]\s+[Áá][Nn])\s*(?:[:\-]\s*|\s+)\*?[A-F](?![\p{L}\p{N}])/u.test(l) ||
      /(?:[Đđ][Áá][Pp]\s+[Ss][Ốố]|[Đđ][Áá][Pp]\s+[Áá][Nn]|[Kk][Ếế][Tt]\s+[Qq][Uu][Ảả])\s*[:\-=]\s*\*?[-+]?\d/u.test(l) ||
      /(?:ý\s*)?(?:đúng|sai)\s*[:\-]\s*[a-dA-D]|(?:^|[\s,;|(])(?:ý\s*)?[a-dA-D]\s*[.):\-=>]\s*(?:đúng|sai)(?![\p{L}\p{N}])/iu.test(
        l
      )
    );
  });
  // Siết chặt: ++từ gạch chân++ trong thân câu hoặc gạch chân 1 phần từ (work++ed++) KHÔNG kích hoạt manh mối đáp án!
  const hasStarOrUnderline = lines.some((l) => {
    if (isGfmTableLine(l)) return false;
    if (/(?:^|[\s\t])\*\s*(?:[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))/.test(l)) return true;
    const expandedSegs = expandInlineOptionLines(l);
    for (const seg of expandedSegs) {
      const mOpt = seg.match(
        /^(?:[-+•]\s*)?\*?\s*((?:\*\*|__|\+\+){0,2})(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([A-F]|[a-d])((?:\*\*|__|\+\+){0,2})([.):]))((?:\*\*|__|\+\+){0,2})\s+(.+)$/
      );
      if (!mOpt) continue;
      const pre = mOpt[1] || '';
      const mid = mOpt[4] || '';
      const post = mOpt[6] || '';
      const body = (mOpt[7] || '').trim();
      if (pre.includes('++') || mid.includes('++') || post.includes('++')) return true;
      if (/^\+\+(?:(?!\+\+)[\s\S])+\+\+$/.test(body)) return true;
      if (/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[sai\]|\(sai\)|\(s\)|\[s\]|\[true\]|\(true\)|\[false\]|\(false\))/i.test(body)) {
        return true;
      }
    }
    return false;
  });

  const hasMcq = Boolean(parsed?.qtype === 'mcq' && Number.isInteger(parsed.answer?.index));
  const mcqIndex = hasMcq ? parsed.answer.index : null;
  const tfValues = parsed?.qtype === 'tf' && Array.isArray(parsed.answer?.values) ? parsed.answer.values : null;
  const hasTf = Boolean(tfValues && tfValues.some((v) => typeof v === 'boolean'));
  const shortAccepted =
    parsed?.qtype === 'short' && Array.isArray(parsed.answer?.accepted)
      ? parsed.answer.accepted.map((s) => String(s || '').trim()).filter((s) => s && !isPlaceholderAnswer(s))
      : [];
  const hasShort = shortAccepted.length > 0;

  return {
    hasMcq,
    mcqIndex,
    hasTf,
    tfValues,
    hasShort,
    shortAccepted,
    hasExplicitAnswerLine,
    hasExplainAnswerMention,
    hasStarOrUnderline,
  };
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

  const skippedEssayCount = Number(extra.skippedEssayCount) || 0;
  const mathtypeWarnings = Array.isArray(extra.mathtypeWarnings) ? extra.mathtypeWarnings : [];
  const warnings = [];
  if (missingAnswerCount > 0) {
    warnings.push(`${missingAnswerCount}/${list.length} câu chưa có đáp án.`);
  }
  if (oversizedOptionCount > 0) {
    warnings.push(`${oversizedOptionCount} câu có phương án dài bất thường, nên quét lại cấu trúc bằng AI.`);
  }
  if (skippedEssayCount > 0) {
    warnings.push(`Đã bỏ qua ${skippedEssayCount} câu tự luận.`);
  }
  if (mathtypeWarnings.length > 0) {
    warnings.push(`${mathtypeWarnings.length} công thức MathType cần kiểm tra lại.`);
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
    skippedEssayCount,
    mathtypeWarnings,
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
 * - Hỗ trợ đề THPT 3 phần (PHẦN I / II / III) kèm bảng đáp án đa bố cục, tự bỏ qua PHẦN IV / TỰ LUẬN
 * - Nhận diện Đúng/Sai chuẩn kể cả a./a)/đáp án nhiều dòng và giữ nguyên bảng GFM + định dạng
 */
export function scanRawQuizDeterministically(rawText, { tables = [], mathtypeWarnings = [] } = {}) {
  const rawStr = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!rawStr) {
    return { questions: [], title: '', diagnostics: computeQuizDiagnostics([], { mathtypeWarnings }) };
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
    return { questions: [], title: '', diagnostics: computeQuizDiagnostics([], { mathtypeWarnings }) };
  }

  const allLines = clean.split('\n');
  const { contentLines, answerKey, explainKey } = extractTrailingAnswerKey(allLines, tables);

  const explicitCauRe =
    /^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*\d+(?:\])?\s*(?:(?:\(|\[)[^)\]]*(?:\)|\]))*\s*[:.)\-]?/i;
  const usesExplicitCauKeyword = contentLines.some((ln) => explicitCauRe.test(ln.trim()));

  const isQuestionStart = (line) => {
    const t = line.trim();
    if (!t || isGfmTableLine(t)) return false;
    if (explicitCauRe.test(t)) return true;
    // Khi đề đã dùng tường minh "Câu N" / "Bài N", các dòng "1. ...", "2. ..." bên trong là ý liệt kê của câu hỏi, không tách thành câu mới!
    if (usesExplicitCauKeyword) return false;
    return /^(?:\*\*|__)?\d{1,3}\s*[.)]\s+\S/.test(t);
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
  let inEssaySection = false;
  let skippedEssayCount = 0;
  let sawNumberedStart = false;
  let sawAnySection = false;

  const pushCurrentBlock = () => {
    if (!curLines.length) return;
    if (curPartHint === 'essay') {
      skippedEssayCount += 1;
    } else {
      blocks.push({ lines: curLines, qNum: curQNum, partHint: curPartHint === 'auto' ? null : curPartHint });
    }
    curLines = [];
    curQNum = null;
  };

  for (const rawLine of contentLines) {
    const trimmed = rawLine.trim();

    const detectedPart = detectSectionPartHint(trimmed);
    if (detectedPart && (!isQuestionStart(trimmed) || /^\d+[.)]\s*(?:câu\s+)?trắc\s+nghiệm/i.test(trimmed.replace(/^(?:\*\*|__)+/, '')))) {
      sawAnySection = true;
      pushCurrentBlock();
      if (detectedPart === 'essay') {
        inEssaySection = true;
        activePartHint = 'essay';
      } else {
        inEssaySection = false;
        activePartHint = detectedPart;
      }
      continue;
    }

    if (
      (/^#{1,3}\s+/.test(trimmed) || /^(?:\*\*|__)?(?:phần|part)\s+[IVX0-9]+/i.test(trimmed)) &&
      !isQuestionStart(trimmed)
    ) {
      sawAnySection = true;
      pushCurrentBlock();
      continue;
    }

    if (isQuestionStart(rawLine)) {
      sawNumberedStart = true;
      pushCurrentBlock();
      if (inEssaySection) {
        curLines = [rawLine];
        curQNum = extractQuestionNumber(rawLine);
        curPartHint = 'essay';
      } else {
        curLines = [rawLine];
        curQNum = extractQuestionNumber(rawLine);
        curPartHint = activePartHint;
      }
      continue;
    }

    if (inEssaySection) {
      if (curLines.length > 0) curLines.push(rawLine);
      continue;
    }

    if (!sawNumberedStart && !sawAnySection) {
      if (trimmed) preambleLines.push(trimmed);
      continue;
    }

    // Bỏ qua dòng hướng dẫn đầu phần (vd "Thí sinh trả lời từ câu 1 đến câu 12...") nằm giữa tiêu đề PHẦN và Câu 1
    if (curLines.length === 0) {
      continue;
    }

    curLines.push(rawLine);
  }
  pushCurrentBlock();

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
      finalBlocks = byParagraph.map((arr, idx) => ({ lines: arr, qNum: idx + 1, partHint: activePartHint === 'auto' ? null : activePartHint }));
    } else if (finalBlocks.length === 0 && preambleLines.length > 0) {
      finalBlocks = [{ lines: preambleLines, qNum: 1, partHint: activePartHint === 'auto' ? null : activePartHint }];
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
    questions.push(parseQuizBlockLines(nonEmpty, questions.length, extAns, blk.partHint, extExp, blk.qNum));
  }

  const diagnostics = computeQuizDiagnostics(questions, {
    source: 'local_text',
    answerKeyAppliedCount,
    explainAppliedCount,
    skippedEssayCount,
    mathtypeWarnings,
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
