// src/app/global-bridges.js — Đăng ký 4 tab quản lý lazy và toàn bộ cầu nối toàn cục window.KV_* cho classic scripts.
import { getMe } from './session.js';
import { translateError } from './errors.js';
import { registerManageTab } from '../ui/manage-shell.js';
import { clearEl, renderStateBox } from '../ui/dom.js';
import { fetchMyViewHistory, fetchMyQuizAttempts } from '../features/content/history-store.js';

let contentModPromise = null;
let readerModPromise = null;
let quizModPromise = null;
let studyBankModPromise = null;
let editorModPromise = null;
let revisionModPromise = null;
let myPostsModPromise = null;
let classPostModalPromise = null;
let onboardingModPromise = null;
let settingsModPromise = null;
let personalModPromise = null;
let notifModPromise = null;
let classPostsModPromise = null;

const loadContentMod = () => (contentModPromise ||= import('../features/content/lesson-view.js'));
const loadReaderMod = () => (readerModPromise ||= import('../features/content/reader-view.js'));
const loadQuizMod = () => (quizModPromise ||= import('../features/content/quiz-runner.js'));
const loadStudyBankMod = () => (studyBankModPromise ||= import('../features/content/study-bank-hub.js'));
const loadEditorMod = () => (editorModPromise ||= import('../features/editor/editor-modal.js'));
const loadRevisionMod = () => (revisionModPromise ||= import('../features/editor/revision-editor-modal.js'));
const loadMyPostsMod = () => (myPostsModPromise ||= import('../features/editor/my-posts.js'));
const loadClassPostModal = () => (classPostModalPromise ||= import('../features/classroom/class-post-modal.js'));
const loadOnboardingMod = () => (onboardingModPromise ||= import('../features/school/join-school.js'));
const loadSettingsMod = () =>
  (settingsModPromise ||= import('../features/settings/settings-panels.js').then((m) => {
    m.initSettingsFeature();
    return window.KV_SETTINGS;
  }));

// Giữ tách chunk nhẹ cho openNotifications & openClasses (Spec 012) tách rời personal-hub.js
const loadPersonalMod = () => (personalModPromise ||= import('../features/profile/personal-hub.js'));
export const loadNotifMod = () => (notifModPromise ||= import('../features/profile/personal-notifications.js'));
export const loadClassPostsMod = () => (classPostsModPromise ||= import('../features/profile/personal-class-posts.js'));
export const getLoadedNotifModPromise = () => notifModPromise;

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

function registerManageTabs() {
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
}

export function initGlobalBridges() {
  registerManageTabs();

  window.KV_HISTORY = {
    fetchMyViewHistory,
    fetchMyQuizAttempts,
  };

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

  window.KV_CLASSROOM = {
    openCreateClassPost: (opts) => loadClassPostModal().then((m) => m.openClassPostModal(opts)),
  };

  window.KV_ONBOARDING = {
    openJoinDialog: (...args) => loadOnboardingMod().then((m) => m.openJoinDialog(...args)),
    beforeModeSelect: (...args) => loadOnboardingMod().then((m) => m.beforeModeSelect(...args)),
  };

  window.KV_SETTINGS = {
    syncInlineSettings: (...args) => loadSettingsMod().then((api) => api?.syncInlineSettings?.(...args)),
    toggleNotifPref: (...args) => loadSettingsMod().then((api) => api?.toggleNotifPref?.(...args)),
    toggleDevicePush: (...args) => loadSettingsMod().then((api) => api?.toggleDevicePush?.(...args)),
    runAction: (...args) => loadSettingsMod().then((api) => api?.runAction?.(...args)),
    openSection: (...args) => loadSettingsMod().then((api) => api?.openSection?.(...args)),
  };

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
}
