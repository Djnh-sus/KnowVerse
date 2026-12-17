// src/features/content/study-bank/bank-store.js — Quản lý state, cache metadata SWR và truy vấn pool câu hỏi có sequence guard cho Ngân hàng đề.
import { createScopedCache } from '../../../app/data-cache.js';
import { translateError } from '../../../app/errors.js';
import { selectDiverseQuestions } from '../../upload/question-fingerprint.js';
import {
  countQuestionsByType,
  normalizeTypeQuotas,
  sumTypeQuotas,
} from '../../editor/quiz-type-quota-modal.js';
import {
  BANK_META_TTL_MS,
  EXAM_PERIODS,
  normalizeTextKey,
  parsePeriodCountMap,
  resolveStandardExamQuotas,
} from './bank-constants.js';

export const bankMetaCache = createScopedCache('study-bank-meta', {
  maxEntries: 6,
  ttlMs: BANK_META_TTL_MS,
});

export function createBankHubStore({
  sb,
  subjectId,
  userId = 'anon',
  initialTab = 'bank',
  presetLessonId = null,
  presetLessonTitle = '',
}) {
  const metaCacheKey = `${userId || 'anon'}:${subjectId}`;
  let destroyed = false;
  let metaSeq = 0;
  let drawSeq = 0;

  const state = {
    activeTab: initialTab === 'wrong' ? 'wrong' : 'bank',
    lessons: [],
    periodCounts: new Map(),
    totalBankQuestions: 0,
    totalWrongQuestions: 0,
    metaLoaded: false,

    filterMode: 'all',
    selectedLessonIds: new Set(),
    includeCoveringRanges: false,
    lessonSearchQuery: '',
    fromLessonId: '',
    toLessonId: '',
    selectedPeriod: 'mid_hk1',

    rawMatchedCount: 0,
    dedupedPool: [],
    availCounts: { mcq: 0, tf: 0, short: 0, typesCount: 0, total: 0 },
    poolLoading: false,
    poolError: '',
    filterNotice: '',

    presetMode: 'custom',
    countMode: 'all',
    customCount: 20,
    customTypeQuotas: null,
    shuffleQuestions: true,
    shuffleOptions: true,
    chosenTimeSec: 0,
  };

  function getLessonIndex(lid) {
    return state.lessons.findIndex((l) => l.id === lid);
  }

  function buildActiveFilterSubtitle() {
    if (state.filterMode === 'lessons') {
      const picked = state.lessons.filter((l) => state.selectedLessonIds.has(l.id));
      if (picked.length === 1) return picked[0].title;
      if (picked.length > 1) return `${picked.length} bài học đã chọn`;
      return 'Theo bài học';
    }
    if (state.filterMode === 'lesson_range') {
      const fromL = state.lessons.find((l) => l.id === state.fromLessonId);
      const toL = state.lessons.find((l) => l.id === state.toLessonId);
      if (fromL && toL) return fromL.id === toL.id ? fromL.title : `${fromL.title} → ${toL.title}`;
      return 'Khoảng bài';
    }
    if (state.filterMode === 'exam_period') {
      const found = EXAM_PERIODS.find((p) => p.key === state.selectedPeriod);
      return found ? found.label : 'Kỳ kiểm tra';
    }
    return state.activeTab === 'wrong' ? 'Toàn bộ câu sai' : 'Toàn bộ môn học';
  }

  function getEffectiveTypeQuotas() {
    if (state.activeTab === 'bank' && state.presetMode === 'standard') {
      return resolveStandardExamQuotas(state.availCounts);
    }
    if (state.countMode === 'custom' && state.availCounts.typesCount >= 2) {
      return normalizeTypeQuotas(state.customTypeQuotas, state.availCounts);
    }
    return null;
  }

  function getEffectiveCount() {
    const total = state.availCounts.total;
    if (total <= 0) return 0;
    const effQ = getEffectiveTypeQuotas();
    if (effQ) return sumTypeQuotas(effQ);
    if (state.countMode === 'all') return total;
    return Math.max(1, Math.min(total, Math.floor(Number(state.customCount) || 1)));
  }

  function clampSessionLimits() {
    const total = state.availCounts.total;
    const stdQuotas = resolveStandardExamQuotas(state.availCounts);
    if ((state.activeTab !== 'bank' || !stdQuotas) && state.presetMode === 'standard') {
      state.presetMode = 'custom';
      state.countMode = 'all';
      state.customTypeQuotas = null;
    }
    if (state.customTypeQuotas) {
      state.customTypeQuotas =
        state.availCounts.typesCount >= 2 ? normalizeTypeQuotas(state.customTypeQuotas, state.availCounts) : null;
      if (state.customTypeQuotas) state.customCount = sumTypeQuotas(state.customTypeQuotas);
    }
    if (state.customCount > total) state.customCount = total;
    if (state.customCount < 1) state.customCount = Math.min(20, total);
    return stdQuotas;
  }

  function applyMetaPayload(meta) {
    state.lessons = Array.isArray(meta?.lessons)
      ? [...meta.lessons]
          .filter((l) => l && l.id)
          .sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0))
      : [];
    state.periodCounts = parsePeriodCountMap(meta?.exam_periods);
    state.totalBankQuestions = Math.max(0, Number(meta?.total_bank_questions || 0));
    state.totalWrongQuestions = Math.max(0, Number(meta?.total_wrong_questions || 0));
  }

  function applyInitialMetaDefaults() {
    if (state.lessons.length > 0) {
      state.fromLessonId = state.lessons[0].id;
      state.toLessonId = state.lessons[state.lessons.length - 1].id;
    }
    const firstNonZeroPeriod = EXAM_PERIODS.find((p) => (state.periodCounts.get(p.key) || 0) > 0);
    if (firstNonZeroPeriod) state.selectedPeriod = firstNonZeroPeriod.key;

    if (presetLessonId) {
      const directMatch = state.lessons.find((l) => l.id === presetLessonId);
      const titleMatch =
        !directMatch && presetLessonTitle
          ? state.lessons.find((l) => normalizeTextKey(l.title) === normalizeTextKey(presetLessonTitle))
          : null;
      const matched = directMatch || titleMatch || null;
      if (matched) {
        state.selectedLessonIds.add(matched.id);
        state.filterMode = 'lessons';
      }
    }
  }

  async function fetchMetaFromServer() {
    const { data, error } = await sb.rpc('system_bank_filter_meta', { p_subject: subjectId });
    if (error) throw error;
    return Array.isArray(data) ? data[0] || {} : data || {};
  }

  async function loadMeta({ initial = false, force = false, onInitialLoading, onFirstReady, onUpdated, onInitialError } = {}) {
    const seq = ++metaSeq;

    if (initial && !force) {
      const cached = bankMetaCache.get(metaCacheKey);
      if (cached && cached.value) {
        applyMetaPayload(cached.value);
        state.metaLoaded = true;
        applyInitialMetaDefaults();
        await onFirstReady?.({ fromCache: true });
        if (cached.isStale) {
          bankMetaCache
            .fetchDeduped(metaCacheKey, fetchMetaFromServer)
            .then((freshMeta) => {
              if (destroyed || seq !== metaSeq || !freshMeta) return;
              applyMetaPayload(freshMeta);
              onUpdated?.();
            })
            .catch(() => {});
        }
        return true;
      }
    }

    if (initial) onInitialLoading?.();

    try {
      const meta = force
        ? await fetchMetaFromServer().then((m) => {
            bankMetaCache.set(metaCacheKey, m);
            return m;
          })
        : await bankMetaCache.fetchDeduped(metaCacheKey, fetchMetaFromServer);
      if (destroyed || seq !== metaSeq) return false;

      applyMetaPayload(meta);
      if (!state.metaLoaded) {
        state.metaLoaded = true;
        applyInitialMetaDefaults();
        await onFirstReady?.({ fromCache: false });
      } else {
        onUpdated?.();
      }
      return true;
    } catch (err) {
      if (destroyed || seq !== metaSeq) return false;
      if (initial) onInitialError?.(translateError(err, 'Không tải được dữ liệu Ngân hàng đề.'));
      return false;
    }
  }

  function resetEmptyPool(notice) {
    state.poolLoading = false;
    state.rawMatchedCount = 0;
    state.dedupedPool = [];
    state.availCounts = countQuestionsByType([]);
    state.filterNotice = notice;
  }

  async function fetchMatchedPool(onRender) {
    const seq = ++drawSeq;
    state.poolError = '';
    state.filterNotice = '';

    if (state.filterMode === 'lessons' && state.selectedLessonIds.size === 0) {
      resetEmptyPool(
        state.lessons.length
          ? 'Chọn ít nhất 1 bài học phía trên để lọc câu hỏi.'
          : 'Môn này chưa có danh mục bài học chuẩn.'
      );
      onRender?.();
      return;
    }
    if (state.filterMode === 'lesson_range' && (!state.fromLessonId || !state.toLessonId)) {
      resetEmptyPool('Môn này chưa có danh mục bài học chuẩn để lọc theo khoảng bài.');
      onRender?.();
      return;
    }
    if (state.filterMode === 'exam_period' && !state.selectedPeriod) {
      resetEmptyPool('Chọn một kỳ kiểm tra phía trên để lọc câu hỏi.');
      onRender?.();
      return;
    }

    state.poolLoading = true;
    onRender?.();

    try {
      const isWrong = state.activeTab === 'wrong';
      const params = {
        p_subject: subjectId,
        p_filter_mode: state.filterMode,
        p_lesson_ids: state.filterMode === 'lessons' ? Array.from(state.selectedLessonIds) : null,
        p_lesson_from: state.filterMode === 'lesson_range' ? state.fromLessonId : null,
        p_lesson_to: state.filterMode === 'lesson_range' ? state.toLessonId : null,
        p_exam_period: state.filterMode === 'exam_period' ? state.selectedPeriod : null,
      };
      const rpcRes = isWrong
        ? await sb.rpc('my_wrong_subject_questions_v2', params)
        : await sb.rpc('system_bank_draw_questions', {
            ...params,
            p_include_covering_ranges: state.filterMode === 'lessons' ? Boolean(state.includeCoveringRanges) : false,
          });

      if (destroyed || seq !== drawSeq) return;
      if (rpcRes.error) throw rpcRes.error;

      const rows = Array.isArray(rpcRes.data) ? rpcRes.data : [];
      state.rawMatchedCount = rows.length;
      state.dedupedPool = selectDiverseQuestions(rows, {
        limit: rows.length,
        preferNewest: isWrong,
      });
      state.availCounts = countQuestionsByType(state.dedupedPool);
      state.poolLoading = false;
      onRender?.();
    } catch (err) {
      if (destroyed || seq !== drawSeq) return;
      state.poolLoading = false;
      state.rawMatchedCount = 0;
      state.dedupedPool = [];
      state.availCounts = countQuestionsByType([]);
      state.poolError = translateError(err, 'Không tải được danh sách câu hỏi.');
      onRender?.();
    }
  }

  return {
    state,
    isDestroyed: () => destroyed,
    destroy() {
      destroyed = true;
      drawSeq += 1;
      metaSeq += 1;
    },
    getLessonIndex,
    buildActiveFilterSubtitle,
    getEffectiveTypeQuotas,
    getEffectiveCount,
    clampSessionLimits,
    loadMeta,
    fetchMatchedPool,
  };
}
