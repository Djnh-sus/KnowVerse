// src/features/content/reader/report-dialog.js — Hộp thoại báo lỗi / báo cáo bài viết hoặc câu hỏi.
import { getMe } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { openConfirmDialog } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';

// Dựng bản ghi gửi vào bảng reports: báo câu hỏi thì không gắn contribution_id
function buildReportPayload({ me, reason, isQuestionReport, contributionId, questionId, systemQuestionId }) {
  return {
    reporter_id: me.id,
    reason: String(reason || '').trim().slice(0, 1000),
    contribution_id: isQuestionReport ? null : contributionId,
    question_id: systemQuestionId ? null : (questionId || null),
    system_question_id: systemQuestionId || null,
  };
}

/**
 * Mở hộp thoại nhập lý do rồi ghi báo cáo.
 * Truyền `questionId` (câu hỏi của bài) hoặc `systemQuestionId` (câu trong ngân hàng hệ thống) để báo lỗi câu hỏi.
 */
export function openReportContributionDialog({
  contributionId = null,
  questionId = null,
  systemQuestionId = null,
  title = '',
}) {
  const me = getMe();
  const sb = window.KV_SB;
  if (!me?.id || !sb) {
    showToast('Bạn cần đăng nhập.');
    return;
  }

  const isQuestionReport = Boolean(questionId || systemQuestionId);

  openConfirmDialog({
    title: isQuestionReport ? 'Báo lỗi câu hỏi' : 'Báo lỗi / báo cáo bài viết',
    message: title ? `Nội dung: ${title}` : 'Mô tả ngắn gọn lỗi kiến thức, công thức hỏng hoặc nội dung không phù hợp (từ 1 đến 1000 ký tự).',
    confirmText: 'Gửi báo cáo',
    inputLabel: 'Lý do báo lỗi',
    inputPlaceholder: 'Ví dụ: Công thức ở mục 2 sai dấu, đáp án câu 3 bị nhầm...',
    inputRequired: true,
    async onConfirm(reason) {
      const payload = buildReportPayload({
        me,
        reason,
        isQuestionReport,
        contributionId,
        questionId,
        systemQuestionId,
      });
      const { error } = await sb.from('reports').insert(payload);
      if (error) {
        throw new Error(translateError(error));
      }
      showToast('Đã gửi báo lỗi thành công.');
      return true;
    },
  });
}
