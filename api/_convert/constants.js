// api/_convert/constants.js — Hằng số giới hạn, danh sách model dự phòng và helper văn bản dùng chung cho api/convert.

export const MAX_BODY_BYTES = 128 * 1024;
export const MAX_TEXT_CHARS = 16000;
export const MAX_STR_LEN = 4000;
export const MAX_MARKDOWN_LEN = 32000;
export const MAX_BLOCKS = 300;
export const MAX_QUESTIONS = 160;
export const MAX_SECTIONS = 400;

export const GEMINI_TIMEOUT_SCAN_MS = 12000;
export const GEMINI_TIMEOUT_FORMAT_MS = 18000;
export const TOTAL_UPSTREAM_BUDGET_MS = 25500;
export const HEDGE_DELAY_SCAN_MS = 3800;
export const HEDGE_DELAY_FORMAT_MS = 5000;
export const MAX_CONCURRENT_LANES = 2;
export const QUOTA_FETCH_TIMEOUT_MS = 5500;

export const DEFAULT_FORMAT_MODEL = 'gemini-flash-lite-latest';
export const DEFAULT_SCAN_MODEL = 'gemini-3.1-flash-lite-preview';
export const DEFAULT_SCAN_FALLBACKS = [
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
];
export const DEFAULT_FORMAT_FALLBACKS = [
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
];

export const RETRIABLE_HTTP_STATUSES = new Set([404, 429, 500, 502, 503, 504]);
export const ALLOWED_KINDS = new Set(['knowledge', 'quiz', 'summary']);
export const ALLOWED_MODES = new Set(['scan', 'format', 'subject_visuals', 'dedupe_verify']);
export const MAX_DEDUPE_PAIRS = 30;
export const ALLOWED_DEDUPE_VERDICTS = new Set(['duplicate', 'variant', 'distinct']);

export const ALLOWED_SECTION_ROLES = new Set([
  'h2',
  'h3',
  'paragraph',
  'bullet_list',
  'numbered_list',
  'table',
  'quote',
  'code',
  'formula_block',
]);

export const SUBJECT_CARD_ICONS = [
  'star', 'planet', 'orbit', 'comet', 'constellation',
  'integral', 'sqrt', 'infinity', 'triangle', 'parabola', 'axes', 'compass',
  'atom', 'bolt', 'magnet', 'wave', 'lens', 'pendulum', 'spring',
  'benzene', 'flask', 'tube', 'molecule', 'bubbles',
  'dna', 'leaf', 'cell', 'microscope', 'chromosome', 'pulse',
  'code', 'chip', 'cursor', 'wifi', 'database', 'terminal', 'gear',
  'book', 'feather', 'scroll', 'speech', 'languages', 'headphones',
  'globe', 'mountain', 'map_pin', 'hourglass', 'pillar',
  'scales', 'shield', 'chart', 'coins',
  'wrench', 'rocket', 'bulb', 'music', 'palette', 'brush', 'trophy', 'heart', 'brain', 'graduation',
];
export const SUBJECT_CARD_ICON_SET = new Set(SUBJECT_CARD_ICONS);
export const SUBJECT_DECO_ICONS = [...SUBJECT_CARD_ICONS, 'pi', 'sigma', 'emc', 'tile', 'water', 'binary'];
export const SUBJECT_DECO_ICON_SET = new Set(SUBJECT_DECO_ICONS);

export function clipStr(val, max = MAX_STR_LEN) {
  return String(val ?? '').slice(0, max);
}

export function clampLine(val, lineCount) {
  const n = Number(val);
  if (!Number.isInteger(n) || n < 1) return null;
  return Math.min(n, lineCount);
}

export function escapeClosingPromptTag(str, tagName) {
  const re = new RegExp(`</\\s*${tagName}\\s*>`, 'gi');
  return String(str ?? '').replace(re, `<\\/${tagName}>`);
}

export function isLikelyRawJsonText(str) {
  const t = String(str || '').trim();
  if (!t || (t[0] !== '{' && t[0] !== '[')) return false;
  try {
    const parsed = JSON.parse(t);
    return Boolean(parsed && typeof parsed === 'object');
  } catch {
    return false;
  }
}
