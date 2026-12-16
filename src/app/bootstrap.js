// src/app/bootstrap.js — Điểm khởi chạy gọn nhẹ: nạp ngay lõi phiên/phạm vi/adapter/shell và lazy-load các phân hệ nặng theo nhu cầu.
import '../ui/styles.css';

import { initNavStack } from './nav-stack.js';
import { initSession, onMeChange, getMe } from './session.js';
import { initDataCacheLifecycle } from './data-cache.js';
import { initScope } from './scope.js';
import { consumeInitialContentRoute, parseInitialRouteInput, slugifySegment } from './content-router.js';
import { initStudyDataAdapter } from './study-data-adapter.js';
import { registerKnowVerseServiceWorker } from './push-client.js';
import { schedulePostUpdatePushPrompt } from '../features/pwa/push-prompt.js';
import { initManageShell, registerManageTab } from '../ui/manage-shell.js';
import { initShellCoordinator } from '../ui/shell/shell-coordinator.js';
import { initProfileFeature } from '../features/profile/profile-edit.js';
import { fetchMyViewHistory, fetchMyQuizAttempts } from '../features/content/history-store.js';
import { clearEl, renderStateBox } from '../ui/dom.js';
import { translateError } from './errors.js';

// Lõi khởi động nhẹ (không kéo TipTap, KaTeX, Mammoth, JSZip hay các trang quản trị ở màn hình đăng nhập)
initNavStack();
initSession();
initDataCacheLifecycle();
initScope();
initStudyDataAdapter();
initManageShell();
initProfileFeature();
initShellCoordinator();

window.KV_HISTORY = {
  fetchMyViewHistory,
  fetchMyQuizAttempts,
};

function registerLazyManageTab(key, loadLabel, loadRenderer) {
  registerManageTab(key, (host, ctx) => {
    let cancelled = false;
    let realCleanup = null;
    clearEl(host);
    host.appendChild(renderStateBox('loading', loadLabel));

    loadRenderer()
      .then((renderFn) => {
        if (cancelled) return;
        const cleanup = renderFn(host, ctx);
        if (typeof cleanup === 'function') realCleanup = cleanup;
      })
      .catch((err) => {
        if (cancelled) return;
        console.error(`[KV_LAZY] Không tải được mục ${key}:`, err);
        clearEl(host);
        host.appendChild(renderStateBox('error', translateError(err, 'Không tải được màn hình này.')));
      });

    return () => {
      cancelled = true;
      if (typeof realCleanup === 'function') realCleanup();
    };
  });
}

// 4 phân khu Quản lý (nạp theo nhu cầu khi bấm mở)
registerLazyManageTab('review', 'Đang tải hàng đợi duyệt...', async () => {
  const m = await import('../features/review/review-queue.js');
  return (host, ctx) => m.renderReviewQueuePanel(host, { me: ctx.me, goBack: ctx.goBack });
});
registerLazyManageTab('admin', 'Đang tải quản trị hệ thống...', async () => {
  const m = await import('../features/admin/admin-panel.js');
  return (host, ctx) => m.renderAdminPanel(host, { me: ctx.me, goBack: ctx.goBack });
});
registerLazyManageTab('school', 'Đang tải quản lý trường...', async () => {
  const m = await import('../features/school/school-panel.js');
  return (host, ctx) => m.renderSchoolPanel(host, { me: ctx.me, goBack: ctx.goBack });
});
registerLazyManageTab('classes', 'Đang tải lớp của tôi...', async () => {
  const m = await import('../features/classroom/classes-panel.js');
  return (host, ctx) => m.renderClassesPanel(host, { me: ctx.me, goBack: ctx.goBack });
});

// Bộ điều phối lazy cho toàn bộ API toàn cục window.KV_*
let contentModPromise = null;
const loadContentMod = () => (contentModPromise ||= import('../features/content/lesson-view.js'));
let readerModPromise = null;
const loadReaderMod = () => (readerModPromise ||= import('../features/content/reader-view.js'));
let quizModPromise = null;
const loadQuizMod = () => (quizModPromise ||= import('../features/content/quiz-runner.js'));
let studyBankModPromise = null;
const loadStudyBankMod = () => (studyBankModPromise ||= import('../features/content/study-bank-hub.js'));

window.KV_CONTENT = {
  handleItemSelect: (...args) => loadContentMod().then((m) => m.handleSectionItemSelect(...args)),
  handleUploadClick: (...args) => loadContentMod().then((m) => m.handleSectionUploadClick(...args)),
  openLesson: (...args) => loadContentMod().then((m) => m.openLessonContributionsModal(...args)),
  openReader: (...args) => loadReaderMod().then((m) => m.openContributionReader(...args)),
  openClassPostById: (...args) => loadReaderMod().then((m) => m.openClassPostById(...args)),
  openQuiz: (opts) => loadQuizMod().then((m) => m.openQuizRunner(opts)),
  openQuizSet: (opts) => loadQuizMod().then((m) => m.openQuizRunner({ source: 'set', mode: 'set', ...opts })),
  openStudyBank: (opts) => loadStudyBankMod().then((m) => m.openStudyBankHub(opts)),
  openPublicProfile: (...args) => loadReaderMod().then((m) => m.openPublicProfileCard(...args)),
  openById: (...args) => loadReaderMod().then((m) => m.openContributionById(...args)),
  openByCode: (...args) => loadReaderMod().then((m) => m.openContributionByCode(...args)),
  openByCodeDialog: (...args) => loadReaderMod().then((m) => m.openContributionByCodeDialog(...args)),
};

let editorModPromise = null;
const loadEditorMod = () => (editorModPromise ||= import('../features/editor/editor-modal.js'));
let revisionModPromise = null;
const loadRevisionMod = () => (revisionModPromise ||= import('../features/editor/revision-editor-modal.js'));
let myPostsModPromise = null;
const loadMyPostsMod = () => (myPostsModPromise ||= import('../features/editor/my-posts.js'));

window.KV_EDITOR = {
  openCreate: (...args) => loadEditorMod().then((m) => m.openCreateContributionModal(...args)),
  openRevisionEditor: (...args) => loadRevisionMod().then((m) => m.openRevisionEditor(...args)),
};

window.KV_MY_POSTS = {
  openModal: (...args) => loadMyPostsMod().then((m) => m.openMyPostsModal(...args)),
  fetchBriefList: (...args) => loadMyPostsMod().then((m) => m.fetchBriefList(...args)),
};

window.KV_UPLOAD = {
  openUploadModal: (ctx = {}) => loadEditorMod().then((m) => m.openCreateContributionModal(ctx)),
};

let classPostModalPromise = null;
const loadClassPostModal = () => (classPostModalPromise ||= import('../features/classroom/class-post-modal.js'));
window.KV_CLASSROOM = {
  openCreateClassPost: (opts) => loadClassPostModal().then((m) => m.openClassPostModal(opts)),
};

let onboardingModPromise = null;
const loadOnboardingMod = () => (onboardingModPromise ||= import('../features/school/join-school.js'));
window.KV_ONBOARDING = {
  openJoinDialog: (...args) => loadOnboardingMod().then((m) => m.openJoinDialog(...args)),
  beforeModeSelect: (...args) => loadOnboardingMod().then((m) => m.beforeModeSelect(...args)),
};

let settingsModPromise = null;
const loadSettingsMod = () =>
  (settingsModPromise ||= import('../features/settings/settings-panels.js').then((m) => {
    m.initSettingsFeature();
    return window.KV_SETTINGS;
  }));
window.KV_SETTINGS = {
  syncInlineSettings: (...args) => loadSettingsMod().then((api) => api?.syncInlineSettings?.(...args)),
  toggleNotifPref: (...args) => loadSettingsMod().then((api) => api?.toggleNotifPref?.(...args)),
  toggleDevicePush: (...args) => loadSettingsMod().then((api) => api?.toggleDevicePush?.(...args)),
  sendTestPush: (...args) => loadSettingsMod().then((api) => api?.sendTestPush?.(...args)),
  runAction: (...args) => loadSettingsMod().then((api) => api?.runAction?.(...args)),
  openSection: (...args) => loadSettingsMod().then((api) => api?.openSection?.(...args)),
};

let personalModPromise = null;
const loadPersonalMod = () => (personalModPromise ||= import('../features/profile/personal-hub.js'));
let notifModPromise = null;
const loadNotifMod = () => (notifModPromise ||= import('../features/profile/personal-notifications.js'));
let classPostsModPromise = null;
const loadClassPostsMod = () => (classPostsModPromise ||= import('../features/profile/personal-class-posts.js'));

window.KV_PERSONAL = {
  openModal: (...args) => loadPersonalMod().then((m) => m.openPersonalHub(...args)),
  openProfile: (opts = {}) =>
    loadPersonalMod().then((m) => {
      if (opts?.isNavCurrent && !opts.isNavCurrent()) return;
      return m.openProfilePage(opts);
    }),
  openNotifications: (opts = {}) =>
    loadNotifMod().then((m) => {
      if (opts?.isNavCurrent && !opts.isNavCurrent()) return;
      return m.openNotificationsPage(opts);
    }),
  openClasses: (opts = {}) =>
    loadClassPostsMod().then((m) => {
      if (opts?.isNavCurrent && !opts.isNavCurrent()) return;
      return m.openClassPostsPage(opts);
    }),
  refreshUnread: () => loadNotifMod().then((m) => m.refreshUnreadNotifications(getMe())),
};

// Mở bài duyệt nhanh từ link email (?review_token=...) ngay cả trước khi đăng nhập
try {
  const initUrl = new URL(window.location.href);
  const reviewToken = (initUrl.searchParams.get('review_token') || '').trim();
  if (reviewToken) {
    initUrl.searchParams.delete('review_token');
    window.history.replaceState(null, '', initUrl.pathname + initUrl.search + initUrl.hash);
    setTimeout(() => {
      import('../features/review/email-review-view.js')
        .then((m) => m.openEmailReviewByToken(reviewToken))
        .catch(() => {});
    }, 260);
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
      return { id: rec?.id || null, name, gradeId: rec?.gradeId ?? null };
    }
  }

  try {
    const sb = window.KV_SB;
    if (!sb) return null;
    const activeGrade = window.KV_ADAPTER?.getEffectiveGrade?.() || 12;
    const { data: rows } = await sb
      .from('subjects')
      .select('id, name, slug, grade_id, school_id')
      .eq('slug', cleanSlug)
      .is('school_id', null)
      .order('grade_id', { ascending: false });
    const list = Array.isArray(rows) ? rows : [];
    const picked = list.find((r) => Number(r.grade_id) === Number(activeGrade)) || list[0] || null;
    if (picked?.id) {
      return { id: picked.id, name: picked.name || '', gradeId: picked.grade_id ?? null };
    }
    const { data: anyRow } = await sb
      .from('subjects')
      .select('id, name, slug, grade_id')
      .eq('slug', cleanSlug)
      .limit(1)
      .maybeSingle();
    if (anyRow?.id) {
      return { id: anyRow.id, name: anyRow.name || '', gradeId: anyRow.grade_id ?? null };
    }
  } catch {
    // Bỏ qua lỗi phụ
  }
  return null;
}

// Tự mở bài chia sẻ bằng mã (?code=...) hoặc đường dẫn trực tiếp (/bai/<id>, /de/<id>) sau khi đăng nhập & giao diện sẵn sàng
let latestMe = null;
let handledInitialRoute = false;
let idlePreloadTimer = 0;
let idlePreloadHandle = 0;
let preloadedUserId = null;

function cancelIdleBackgroundPreload() {
  if (idlePreloadTimer) {
    clearTimeout(idlePreloadTimer);
    idlePreloadTimer = 0;
  }
  if (idlePreloadHandle && typeof window.cancelIdleCallback === 'function') {
    window.cancelIdleCallback(idlePreloadHandle);
    idlePreloadHandle = 0;
  }
}

function scheduleIdleBackgroundPreload(me) {
  if (!me?.id || !window.KnowVersePortal?.state?.bootReady) return;
  if (preloadedUserId === me.id) return;
  cancelIdleBackgroundPreload();
  const targetUid = me.id;

  const runPreload = () => {
    idlePreloadHandle = 0;
    if (!latestMe?.id || latestMe.id !== targetUid) return;
    preloadedUserId = targetUid;
    loadNotifMod()
      .then((m) => {
        if (!latestMe?.id || latestMe.id !== targetUid) return;
        return m.preloadNotificationsIfNeeded?.(latestMe);
      })
      .catch(() => {});
    loadClassPostsMod()
      .then((m) => {
        if (!latestMe?.id || latestMe.id !== targetUid) return;
        if (m.dedupeMyStudentClasses(latestMe).length > 0) {
          return m.preloadClassPosts(latestMe);
        }
      })
      .catch(() => {});
  };

  idlePreloadTimer = window.setTimeout(() => {
    idlePreloadTimer = 0;
    if (!latestMe?.id || latestMe.id !== targetUid) return;
    if (typeof window.requestIdleCallback === 'function') {
      idlePreloadHandle = window.requestIdleCallback(runPreload, { timeout: 1500 });
    } else {
      runPreload();
    }
  }, 700);
}

function openResolvedInitialRoute(route) {
  if (!route) return;
  if (route.type === 'code' && route.code) {
    import('../features/content/code-entry-view.js')
      .then((m) =>
        m.openShareLinkLanding({
          badgeText: 'Mở bài bằng mã',
          heading: `Đang mở mã ${String(route.code).toUpperCase()}`,
          subText: 'Đang xác thực mã chia sẻ và tải nội dung.',
          loadFn: () => window.KV_CONTENT?.openByCode?.(route.code),
        })
      )
      .catch(() => window.KV_CONTENT?.openByCode?.(route.code));
    return;
  }
  if (route.type === 'class_post' && route.id) {
    import('../features/content/code-entry-view.js')
      .then((m) =>
        m.openShareLinkLanding({
          badgeText: 'Bài giao lớp',
          heading: 'Đang mở bài tập lớp',
          subText: 'Đang tải nội dung bài giao lớp.',
          loadFn: () => window.KV_CONTENT?.openClassPostById?.(route.id),
        })
      )
      .catch(() => window.KV_CONTENT?.openClassPostById?.(route.id));
    return;
  }
  if (route.type === 'quiz_pool' || route.type === 'quiz_wrong') {
    resolveSubjectBySlug(route.slug).then((subObj) => {
      const initialTab = route.type === 'quiz_wrong' ? 'wrong' : 'bank';
      window.KV_CONTENT?.openStudyBank?.({
        subject: subObj?.name || '',
        subjectId: subObj?.id || null,
        gradeId: subObj?.gradeId ?? null,
        initialTab,
      });
    });
    return;
  }
  if (route.id) {
    import('../features/content/code-entry-view.js')
      .then((m) =>
        m.openShareLinkLanding({
          badgeText: 'Liên kết chia sẻ',
          heading: route.preferQuiz ? 'Đang mở bộ đề luyện tập' : 'Đang mở bài viết',
          subText: 'Đang tải nội dung...',
          loadFn: () => window.KV_CONTENT?.openById?.(route.id, { preferQuiz: route.preferQuiz }),
        })
      )
      .catch(() => window.KV_CONTENT?.openById?.(route.id, { preferQuiz: route.preferQuiz }));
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
    preloadedUserId = null;
    cancelIdleBackgroundPreload();
    schedulePostUpdatePushPrompt(null);
    if (notifModPromise) {
      notifModPromise.then((m) => {
        m.teardownRealtimeNotifications();
        m.updateNotifBadge(0);
      }).catch(() => {});
    }
    return;
  }
  loadNotifMod()
    .then((m) => {
      if (!latestMe?.id) return;
      m.refreshUnreadNotifications(latestMe, { announceReview: true });
      m.setupRealtimeNotifications(latestMe);
    })
    .catch(() => {});
  tryConsumeInitialDeepRoute();
  scheduleIdleBackgroundPreload(latestMe);
  if (!handledInitialRoute) {
    schedulePostUpdatePushPrompt(latestMe);
  }
});

window.addEventListener('kv:portal-ready', () => {
  tryConsumeInitialDeepRoute();
  if (latestMe?.id) {
    scheduleIdleBackgroundPreload(latestMe);
    if (!handledInitialRoute) {
      schedulePostUpdatePushPrompt(latestMe);
    }
  }
});

// Đăng ký Service Worker PWA cho Web Push và nhận sự kiện bấm thông báo khi tab đang mở
registerKnowVerseServiceWorker();
if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const msg = event?.data;
    if (!msg || msg.type !== 'kv:push-click') return;
    if (!latestMe?.id) return;
    const ref = msg.linkRef && typeof msg.linkRef === 'object' ? msg.linkRef : null;
    if (ref?.type === 'class_post' && ref.post_id) {
      window.KV_CONTENT?.openClassPostById?.(ref.post_id);
      return;
    }
    if (ref?.type === 'review') {
      window.KV_MANAGE?.open?.('review');
      return;
    }
    if (ref?.type === 'class_requests') {
      window.KV_MANAGE?.open?.('classes');
      return;
    }
    if (ref?.type === 'school_requests') {
      window.KV_MANAGE?.open?.('school');
      return;
    }
    if (ref?.type === 'revision' && ref.contribution_id) {
      window.KV_MY_POSTS?.openModal?.(ref.contribution_id);
      return;
    }
    if (typeof msg.url === 'string' && msg.url !== '/') {
      const parsed = parseInitialRouteInput(msg.url);
      if (parsed) {
        openResolvedInitialRoute(parsed);
        return;
      }
    }
    window.KV_PERSONAL?.openNotifications?.();
  });
}
