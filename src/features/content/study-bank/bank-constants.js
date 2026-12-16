// src/features/content/study-bank/bank-constants.js — Hằng số, kỳ kiểm tra, mẫu đề chuẩn và hàm chuẩn hóa chuỗi của Ngân hàng đề.

export const EXAM_PERIODS = Object.freeze([
  { key: 'mid_hk1', label: 'Giữa HK1' },
  { key: 'final_hk1', label: 'Cuối HK1' },
  { key: 'mid_hk2', label: 'Giữa HK2' },
  { key: 'final_hk2', label: 'Cuối HK2' },
  { key: 'chapter_review', label: 'Ôn tập chương' },
  { key: 'comprehensive', label: 'Ôn tổng hợp' },
]);

export const FILTER_MODES = Object.freeze([
  { key: 'all', label: 'Tất cả' },
  { key: 'lessons', label: 'Theo bài học' },
  { key: 'lesson_range', label: 'Khoảng bài' },
  { key: 'exam_period', label: 'Kỳ kiểm tra' },
]);

export const HUB_TIME_CHOICES = Object.freeze([
  { sec: 0, label: 'Không giới hạn' },
  { sec: 600, label: '10 phút' },
  { sec: 900, label: '15 phút' },
  { sec: 1800, label: '30 phút' },
  { sec: 2700, label: '45 phút' },
  { sec: 3600, label: '60 phút' },
]);

export const STANDARD_EXAM_TARGET = Object.freeze({ mcq: 12, tf: 4, short: 6 });
export const BANK_META_TTL_MS = 5 * 60 * 1000;

export function normalizeTextKey(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePeriodCountMap(rawPeriods) {
  const map = new Map();
  if (Array.isArray(rawPeriods)) {
    for (const item of rawPeriods) {
      if (!item || typeof item !== 'object') continue;
      const key = item.key || item.exam_period || '';
      if (!key) continue;
      map.set(String(key), Math.max(0, Number(item.count ?? item.question_count ?? 0) || 0));
    }
  } else if (rawPeriods && typeof rawPeriods === 'object') {
    for (const [k, v] of Object.entries(rawPeriods)) {
      map.set(String(k), Math.max(0, Number(v) || 0));
    }
  }
  return map;
}

export function resolveStandardExamQuotas(availCounts) {
  if (!availCounts || availCounts.mcq <= 0 || availCounts.tf <= 0 || availCounts.short <= 0) {
    return null;
  }
  return {
    mcq: Math.min(STANDARD_EXAM_TARGET.mcq, availCounts.mcq),
    tf: Math.min(STANDARD_EXAM_TARGET.tf, availCounts.tf),
    short: Math.min(STANDARD_EXAM_TARGET.short, availCounts.short),
  };
}
