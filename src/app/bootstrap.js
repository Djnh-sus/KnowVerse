// src/app/bootstrap.js — Điểm khởi chạy tập trung cho toàn bộ module ứng dụng (P0 -> P7).
import '../ui/styles.css';

import { initSession, onMeChange } from './session.js';
import { initScope } from './scope.js';
import { consumeInitialContentRoute, slugifySegment } from './content-router.js';
import { initStudyDataAdapter } from './study-data-adapter.js';
import { initManageShell } from '../ui/manage-shell.js';
import { initJoinSchool } from '../features/school/join-school.js';
import { initContentFeature } from '../features/content/lesson-view.js';
import { fetchMyViewHistory, fetchMyQuizAttempts } from '../features/content/history-store.js';
import { initEditorFeature } from '../features/editor/my-posts.js';
import { initReviewFeature } from '../features/review/review-queue.js';
import { openEmailReviewByToken } from '../features/review/email-review-view.js';
import { initAdminFeature } from '../features/admin/admin-panel.js';
import { initSchoolManagementFeature } from '../features/school/school-panel.js';
import { initClassroomFeature } from '../features/classroom/classes-panel.js';
import { initUploadFeature } from '../features/upload/upload-modal.js';
import { initProfileFeature } from '../features/profile/profile-edit.js';
import { initPersonalHubFeature } from '../features/profile/personal-hub.js';
import { initSettingsFeature } from '../features/settings/settings-panels.js';
import { initShellCoordinator } from '../ui/shell/shell-coordinator.js';

// P0 & P1: Phiên, Phạm vi, Adapter dữ liệu & Khung Quản lý
initSession();
initScope();
initStudyDataAdapter();
initManageShell();
initJoinSchool();
initContentFeature();

window.KV_HISTORY = {
  fetchMyViewHistory,
  fetchMyQuizAttempts,
};

// P2 -> P7: Soạn bài, Duyệt bài, Quản trị, Trường, Lớp, Tải tệp AI, Cá nhân & Cài đặt
initEditorFeature();
initReviewFeature();
initAdminFeature();
initSchoolManagementFeature();
initClassroomFeature();
initUploadFeature();
initProfileFeature();
initPersonalHubFeature();
initSettingsFeature();
initShellCoordinator();

// Mở bài duyệt nhanh từ link email (?review_token=...) ngay cả trước khi đăng nhập
try {
  const initUrl = new URL(window.location.href);
  const reviewToken = (initUrl.searchParams.get('review_token') || '').trim();
  if (reviewToken) {
    initUrl.searchParams.delete('review_token');
    window.history.replaceState(null, '', initUrl.pathname + initUrl.search + initUrl.hash);
    setTimeout(() => openEmailReviewByToken(reviewToken), 260);
  }
} catch {
  // Bỏ qua nếu không đọc được URL
}

async function resolveSubjectBySlug(slug) {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug) return null;

  const subjects = window.StudyData?.SUBJECTS || {};
  for (const [name, rec] of Object.entries(subjects)) {
    if (String(rec?.slug || '').toLowerCase() === cleanSlug || slugifySegment(name) === cleanSlug) {
      return { id: rec?.id || null, name };
    }
  }

  try {
    const sb = window.KV_SB;
    if (!sb) return null;
    const { data } = await sb
      .from('subjects')
      .select('id, name, slug')
      .eq('slug', cleanSlug)
      .limit(1)
      .maybeSingle();
    if (data?.id) return { id: data.id, name: data.name || '' };
  } catch {
    // Bỏ qua lỗi phụ
  }
  return null;
}

// Tự mở bài chia sẻ bằng mã (?code=...) hoặc đường dẫn trực tiếp (/bai/<id>, /de/<id>) sau khi đăng nhập & giao diện sẵn sàng
let latestMe = null;
let handledInitialRoute = false;

function openResolvedInitialRoute(route) {
  if (!route) return;
  if (route.type === 'code' && route.code) {
    window.KV_CONTENT?.openByCode?.(route.code);
    return;
  }
  if (route.type === 'class_post' && route.id) {
    window.KV_CONTENT?.openClassPostById?.(route.id);
    return;
  }
  if (route.type === 'quiz_pool' || route.type === 'quiz_wrong') {
    resolveSubjectBySlug(route.slug).then((subObj) => {
      const mode = route.type === 'quiz_wrong' ? 'wrong' : 'pool';
      window.KV_CONTENT?.openQuiz?.({
        mode,
        source: mode,
        title: mode === 'wrong' ? 'Ôn câu làm sai' : 'Trộn đề ngân hàng câu hỏi',
        subjectName: subObj?.name || '',
        subjectId: subObj?.id || null,
      });
    });
    return;
  }
  if (route.id) {
    window.KV_CONTENT?.openById?.(route.id, { preferQuiz: route.preferQuiz });
  }
}

function tryConsumeInitialDeepRoute() {
  if (handledInitialRoute) return;
  if (!latestMe?.id) return;
  if (!window.KnowVersePortal?.state?.bootReady) return;

  try {
    const route = consumeInitialContentRoute();
    if (!route) return;
    handledInitialRoute = true;
    requestAnimationFrame(() => {
      openResolvedInitialRoute(route);
    });
  } catch {
    // Bỏ qua nếu không đọc được URL
  }
}

onMeChange((me) => {
  latestMe = me || null;
  if (!me?.id) {
    handledInitialRoute = false;
    return;
  }
  tryConsumeInitialDeepRoute();
});

window.addEventListener('kv:portal-ready', () => {
  tryConsumeInitialDeepRoute();
});
