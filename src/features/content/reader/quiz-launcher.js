// src/features/content/reader/quiz-launcher.js — Mở bộ đề (quiz) từ màn đọc bài mà không phụ thuộc vòng vào quiz-runner.
// quiz-runner.js import ngược reader-view.js nên ở đây chỉ nạp quiz-runner khi cần (dynamic import).
import { showToast } from '../../../ui/toast.js';

/**
 * Mở bộ đề ở chế độ "set". Ưu tiên nạp trực tiếp quiz-runner; nếu nạp lỗi thì dùng cầu nối window.KV_CONTENT.
 * @param {object} opts tham số giống openQuizRunner (contributionId, revisionId, title, subjectName, classPostMeta...)
 */
export async function openQuizSetLazy(opts) {
  try {
    const mod = await import('../quiz-runner.js');
    return mod.openQuizRunner({ source: 'set', mode: 'set', ...opts });
  } catch (err) {
    // Dự phòng an toàn: dùng cầu nối toàn cục nếu module không nạp được
    const bridge = window.KV_CONTENT?.openQuizSet;
    if (typeof bridge === 'function') return bridge(opts);
    console.warn('[reader] Không mở được bộ đề:', err);
    showToast('Không mở được bộ đề lúc này. Hãy thử lại.');
    return undefined;
  }
}
