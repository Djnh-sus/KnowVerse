// src/features/admin/system-bank-manage/system-bank-manage-shell.js — Màn hình quản lý 2 cột (.kv-mws) thống nhất cho 1 bộ đề nguồn hệ thống.
import { bindBeforeUnloadGuard } from '../../editor/composer/draft-autosave.js';
import {
  buildSystemSetTagBadges,
  countSystemQuestionsByType,
  formatQtypeBreakdown,
  normalizeSystemBankSetDetail,
} from '../system-bank-viewer-modal.js';
import { createManageWorkspace } from '../../../ui/manage-shell.js';
import {
  getActiveShellPageId,
  openShellPage,
  pushShellSubView,
  popShellSubView,
  closeShellPage,
} from '../../../ui/shell/full-page.js';
import { h, clearEl } from '../../../ui/dom.js';
import { openConfirmDialog } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';
import { renderSystemBankContentTab } from './system-bank-content-tab.js';
import { renderSystemBankEditTab } from './system-bank-edit-tab.js';
import { renderSystemBankDeleteTab } from './system-bank-delete-tab.js';

const MANAGE_TABS = [
  { key: 'content', label: 'Nội dung' },
  { key: 'edit', label: 'Chỉnh sửa' },
  { key: 'delete', label: 'Xóa bộ đề' },
];

function buildSidebarMeta({ metaSource, subjectDisplayName, gradeLabel, lessonsById }) {
  const qTotal = Array.isArray(metaSource?.questions)
    ? metaSource.questions.length
    : Number(metaSource?.question_count ?? metaSource?.total_questions ?? 0) || 0;
  const counts = Array.isArray(metaSource?.questions)
    ? countSystemQuestionsByType(metaSource.questions)
    : {
        mcq: Number(metaSource?.mcq_count || 0),
        tf: Number(metaSource?.tf_count || 0),
        short: Number(metaSource?.short_count || 0),
      };
  const breakdown = formatQtypeBreakdown(counts);

  const chips = [
    subjectDisplayName ? h('span', { className: 'kv-chip' }, subjectDisplayName) : null,
    gradeLabel ? h('span', { className: 'kv-chip' }, gradeLabel) : null,
    h('span', { className: 'kv-chip kv-sysbank-stat-chip' }, breakdown ? `${qTotal} câu · ${breakdown}` : `${qTotal} câu`),
    ...buildSystemSetTagBadges(metaSource, lessonsById, { maxLessons: 3 }),
  ].filter(Boolean);

  return h('div', { className: 'kv-pill-row', style: { gap: '6px' } }, ...chips);
}

function mountSystemBankManageWorkspace(
  host,
  { sb, setSummary, subject, lessons, initialTab = 'content', goBack, onMutated, onDeleted }
) {
  clearEl(host);
  const wrap = h('div', { className: 'kv-shell-manage-wrap is-subview' });
  wrap.dataset.canGoBack = '1';
  host.appendChild(wrap);

  const subjectDisplayName = String(subject?.full_name || subject?.name || 'Môn học').trim();
  const gradeLabel = subject?.grade_id ? `Khối ${subject.grade_id}` : '';
  const orderedLessons = [...(Array.isArray(lessons) ? lessons : [])].sort(
    (a, b) => Number(a.sort || 0) - Number(b.sort || 0)
  );
  const lessonsById = new Map(orderedLessons.map((l) => [l.id, l]));

  let currentMeta = { ...setSummary };
  let activeTab = MANAGE_TABS.some((t) => t.key === initialTab) ? initialTab : 'content';
  let subCleanup = null;
  let editCtrl = null;
  let cachedDetailPromise = null;

  const loadDetail = () => {
    if (!cachedDetailPromise) {
      cachedDetailPromise = sb
        .rpc('admin_get_system_bank_set', { p_set: setSummary.id })
        .then(({ data, error }) => {
          if (error) {
            cachedDetailPromise = null;
            throw error;
          }
          return normalizeSystemBankSetDetail(data);
        });
    }
    return cachedDetailPromise;
  };

  const cleanupActiveTab = () => {
    if (editCtrl) {
      editCtrl.destroy();
      editCtrl = null;
    }
    if (subCleanup) {
      try {
        subCleanup();
      } catch {
        // Bỏ qua
      }
      subCleanup = null;
    }
  };

  const unbindBeforeUnload = bindBeforeUnloadGuard(() => Boolean(editCtrl?.isDirty?.()));

  function guardEditTransition(proceed) {
    if (editCtrl?.isSaving?.()) {
      showToast('Đang lưu bộ đề, vui lòng chờ hoàn tất.');
      return false;
    }
    if (!editCtrl?.isDirty?.()) {
      proceed();
      return true;
    }
    openConfirmDialog({
      title: 'Rời khỏi mục chỉnh sửa?',
      message: 'Các thay đổi chưa lưu sẽ bị bỏ qua.',
      confirmText: 'Rời khỏi',
      cancelText: 'Ở lại',
      danger: true,
      onConfirm: () => {
        editCtrl?.clearDirty?.();
        editCtrl?.abortAi?.();
        proceed();
      },
    });
    return false;
  }

  const headerTitle = currentMeta.title || 'Bộ đề hệ thống';
  const ws = createManageWorkspace(wrap, {
    title: 'Quản lý bộ đề',
    mobileTitle: headerTitle,
    tabs: MANAGE_TABS,
    activeTab,
    onTabChange: (nextKey) => {
      if (nextKey === activeTab) return;
      const allowed = guardEditTransition(() => {
        activeTab = nextKey;
        ws.setActiveTab(nextKey);
        ws.scrollToTop();
        renderActiveTab();
      });
      if (!allowed) {
        ws.setActiveTab(activeTab);
      }
    },
    onClose: () => {
      guardEditTransition(() => goBack?.());
    },
  });

  function syncSidebarAndTitle(nextMeta) {
    if (nextMeta) currentMeta = { ...currentMeta, ...nextMeta };
    const nextTitle = currentMeta.title || 'Bộ đề hệ thống';
    clearEl(ws.sidebarExtra);
    ws.sidebarExtra.appendChild(
      buildSidebarMeta({ metaSource: currentMeta, subjectDisplayName, gradeLabel, lessonsById })
    );
    ws.setSidebarExtraVisible(true);
    if (activeTab !== 'content') {
      ws.setTopBar({ title: activeTab === 'edit' ? `Chỉnh sửa · ${nextTitle}` : `Xóa · ${nextTitle}` });
    }
  }

  syncSidebarAndTitle(currentMeta);

  function renderActiveTab() {
    cleanupActiveTab();

    if (activeTab === 'content') {
      subCleanup = renderSystemBankContentTab({
        sb,
        ws,
        bodyHost: ws.bodyHost,
        subject,
        subjectDisplayName,
        lessonsById,
        loadDetail,
        onDetailLoaded: (detail) => syncSidebarAndTitle(detail),
        onOpenEditTab: () => {
          activeTab = 'edit';
          ws.setActiveTab('edit');
          ws.scrollToTop();
          renderActiveTab();
        },
      });
      return;
    }

    if (activeTab === 'edit') {
      editCtrl = renderSystemBankEditTab({
        sb,
        ws,
        bodyHost: ws.bodyHost,
        setId: setSummary.id,
        subject,
        subjectDisplayName,
        gradeLabel,
        orderedLessons,
        onSaved: async (info) => {
          cachedDetailPromise = null;
          syncSidebarAndTitle({
            title: info?.title || currentMeta.title,
            description: info?.description ?? currentMeta.description,
            question_count: info?.questionCount ?? currentMeta.question_count,
          });
          await onMutated?.();
        },
      });
      return;
    }

    renderSystemBankDeleteTab({
      sb,
      ws,
      bodyHost: ws.bodyHost,
      setId: setSummary.id,
      setTitle: currentMeta.title,
      onDeleted,
      goBack,
    });
  }

  renderActiveTab();

  return () => {
    unbindBeforeUnload();
    cleanupActiveTab();
    ws.destroy();
  };
}

/**
 * Mở màn hình quản lý toàn màn (.kv-mws 2 cột) cho 1 bộ đề nguồn hệ thống (Nội dung · Chỉnh sửa · Xóa bộ đề).
 */
export function openSystemBankManageView({
  sb,
  setSummary,
  subject,
  lessons = [],
  initialTab = 'content',
  onMutated = null,
  onDeleted = null,
} = {}) {
  const client = sb || window.KV_SB;
  if (!client || !setSummary?.id || !subject?.id) {
    showToast('Không tìm thấy bộ đề cần quản lý.');
    return;
  }

  if (getActiveShellPageId()) {
    pushShellSubView({
      title: 'Quản lý bộ đề',
      hideHeader: true,
      backLabel: 'Quay về',
      loadLabel: 'Đang mở quản lý bộ đề...',
      render(subCtx) {
        const cleanup = mountSystemBankManageWorkspace(subCtx.host, {
          sb: client,
          setSummary,
          subject,
          lessons,
          initialTab,
          goBack: () => popShellSubView(),
          onMutated,
          onDeleted,
        });
        subCtx.onCleanup(cleanup);
      },
    });
    return;
  }

  openShellPage({
    id: 'sysbank-set-manage',
    dockKey: 'manage',
    title: 'Quản lý bộ đề',
    showTitle: false,
    loadLabel: 'Đang mở quản lý bộ đề...',
    render(pageCtx) {
      const cleanup = mountSystemBankManageWorkspace(pageCtx.host, {
        sb: client,
        setSummary,
        subject,
        lessons,
        initialTab,
        goBack: () => closeShellPage(),
        onMutated,
        onDeleted,
      });
      pageCtx.onCleanup(cleanup);
    },
  });
}
