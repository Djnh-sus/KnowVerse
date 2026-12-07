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

// Tự mở bài chia sẻ bằng mã (?code=...) hoặc đường dẫn trực tiếp (/bai/<id>, /de/<id>) sau khi đăng nhập xong
let handledUrlCode = null;
let handledInitialRoute = false;
onMeChange((me) => {
  if (!me?.id) return;
  try {
    const url = new URL(window.location.href);
    const code = (url.searchParams.get('code') || '').trim();
    if (code && handledUrlCode !== code) {
      handledUrlCode = code;
      url.searchParams.delete('code');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      setTimeout(() => {
        window.KV_CONTENT?.openByCode?.(code);
      }, 350);
      return;
    }

    if (!handledInitialRoute) {
      const route = consumeInitialContentRoute();
      if (route) {
        handledInitialRoute = true;
        setTimeout(() => {
          if (route.type === 'class_post' && route.id) {
            window.KV_CONTENT?.openClassPostById?.(route.id);
          } else if (route.type === 'quiz_pool' || route.type === 'quiz_wrong') {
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
          } else if (route.id) {
            window.KV_CONTENT?.openById?.(route.id, { preferQuiz: route.preferQuiz });
          }
        }, 420);
      }
    }
  } catch {
    // Bỏ qua nếu không đọc được URL
  }
});
