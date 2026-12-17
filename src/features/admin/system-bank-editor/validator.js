// src/features/admin/system-bank-editor/validator.js — Kiểm tra hợp lệ biểu mẫu bộ đề hệ thống & hiển thị banner lỗi.
import { validateContributionDraft } from '../../editor/validator.js';
import { h, clearEl } from '../../../ui/dom.js';

export function buildLessonOrderIndex(lessons) {
  const map = new Map();
  (Array.isArray(lessons) ? lessons : []).forEach((l, idx) => {
    map.set(l.id, { sort: Number.isFinite(Number(l.sort)) ? Number(l.sort) : idx, idx, lesson: l });
  });
  return map;
}

export function validateSystemBankForm({ state, lessonOrder }) {
  const errors = [];
  const cleanTitle = state.title.trim();
  const cleanDesc = state.description.trim();

  if (!cleanTitle) {
    errors.push({ code: 'title_required', message: 'Cần nhập tiêu đề cho bộ đề.' });
  } else if (cleanTitle.length > 200) {
    errors.push({ code: 'title_too_long', message: 'Tiêu đề tối đa 200 ký tự.' });
  }

  if (!cleanDesc) {
    errors.push({ code: 'desc_required', message: 'Cần nhập mô tả ngắn cho bộ đề.' });
  } else if (cleanDesc.length > 1000) {
    errors.push({ code: 'desc_too_long', message: 'Mô tả tối đa 1.000 ký tự.' });
  }

  if (state.tagMode === 'lessons') {
    if (!state.lessonIds.length) {
      errors.push({ code: 'tag_lessons_required', message: 'Chọn ít nhất 1 bài học cho bộ đề.' });
    }
  } else if (state.tagMode === 'lesson_range') {
    if (!state.lessonFromId || !state.lessonToId) {
      errors.push({ code: 'tag_range_required', message: 'Chọn đủ Từ bài và Đến bài.' });
    } else {
      const fromOrd = lessonOrder.get(state.lessonFromId);
      const toOrd = lessonOrder.get(state.lessonToId);
      if (fromOrd && toOrd && toOrd.sort < fromOrd.sort) {
        errors.push({ code: 'tag_range_order', message: 'Đến bài phải đứng sau hoặc trùng với Từ bài.' });
      }
    }
  } else if (state.tagMode === 'exam_period') {
    if (!state.examPeriod) {
      errors.push({ code: 'tag_period_required', message: 'Chọn kỳ kiểm tra cho bộ đề.' });
    }
  }

  const qVal = validateContributionDraft({
    kind: 'quiz',
    title: cleanTitle || 'Bộ đề hệ thống',
    body: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: cleanTitle || 'Bộ đề' }] }],
    },
    questions: state.questions,
  });

  for (const item of qVal.items) {
    if (item.severity === 'error' && item.code !== 'title_required' && item.code !== 'title_too_long') {
      errors.push(item);
    }
  }

  return {
    errors,
    hasErrors: errors.length > 0,
    invalidQuestionKeys: qVal.invalidQuestionKeys,
  };
}

export function renderSystemBankValidationBanner(valBannerHost, res, { showBanner = false, quizCtrl = null } = {}) {
  if (!valBannerHost) return;
  clearEl(valBannerHost);
  const allErrors = Array.isArray(res?.errors) ? res.errors : [];
  // Khi đang soạn / vừa nạp tệp (showBanner = false): tự hiện ngay bảng đỏ cho các lỗi câu hỏi (thiếu đáp án, trống nội dung...) giống bên Đăng bài;
  // chỉ hiện lỗi thiếu Tiêu đề / Mô tả / Nhãn khi bấm Lưu bộ đề (showBanner = true).
  const displayErrors = showBanner
    ? allErrors
    : allErrors.filter((er) => Boolean(er?.question_key));

  if (displayErrors.length > 0) {
    valBannerHost.hidden = false;
    const box = h('div', { className: 'kv-banner-err kv-app-stack' });
    box.appendChild(
      h(
        'strong',
        null,
        showBanner
          ? `Cần bổ sung ${displayErrors.length} mục trước khi lưu:`
          : `Có ${displayErrors.length} câu cần kiểm tra:`
      )
    );
    displayErrors.slice(0, 8).forEach((er) => {
      const row = h('div', { className: 'kv-sysbank-val-row' }, h('span', null, `• ${er.message}`));
      if (er.question_key && quizCtrl?.scrollToQuestion) {
        row.appendChild(
          h(
            'button',
            {
              type: 'button',
              className: 'kv-tb-btn',
              onClick: () => quizCtrl.scrollToQuestion(er.question_key),
            },
            'Đi tới'
          )
        );
      }
      box.appendChild(row);
    });
    if (displayErrors.length > 8) {
      box.appendChild(
        h(
          'span',
          { className: 'kv-app-meta', style: { margin: 0, color: 'inherit' } },
          `...và ${displayErrors.length - 8} mục khác.`
        )
      );
    }
    valBannerHost.appendChild(box);
  } else {
    valBannerHost.hidden = true;
  }
}
