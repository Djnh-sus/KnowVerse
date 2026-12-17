// src/features/content/study-bank-hub.js — Facade điều phối không gian luyện tập 2 tab (Ngân hàng đề | Ôn câu sai).
import { getMe } from '../../app/session.js';
import { buildContentRoutePath, replaceActiveContentRoute } from '../../app/content-router.js';
import { buildSubjectPageVars } from '../../app/subject-backdrop.js';
import { openQuizRunner } from './quiz-runner.js';
import { EXAM_PERIODS } from './study-bank/bank-constants.js';
import { createBankHubStore } from './study-bank/bank-store.js';
import { createBankFilterPanel } from './study-bank/bank-filter-panel.js';
import { renderBankSessionPanel } from './study-bank/bank-session-panel.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';

export { EXAM_PERIODS };

function getHeaderMeta(tab, gradeId) {
  const gradePrefix = gradeId ? `Khối ${gradeId} · ` : '';
  if (tab === 'wrong') {
    return {
      title: 'Ôn câu sai',
      subtitle: `${gradePrefix}Tự động gom câu từng làm sai để luyện lại`,
    };
  }
  return {
    title: 'Ngân hàng đề',
    subtitle: `${gradePrefix}Kho đề chuẩn hệ thống · lọc theo bài và kỳ kiểm tra`,
  };
}

export function openStudyBankHub({
  subject = '',
  subjectName = '',
  subjectId = null,
  gradeId = null,
  initialTab = 'bank',
  presetLessonId = null,
  presetLessonTitle = '',
} = {}) {
  const sb = window.KV_SB;
  if (!sb) return;

  const resolvedSubject = String(subject || subjectName || '').trim();
  const adapterRec = resolvedSubject ? window.KV_ADAPTER?.getSubjectRecord?.(resolvedSubject) : null;
  const resolvedSubjectId = subjectId || adapterRec?.id || null;
  const resolvedGradeId = gradeId ?? adapterRec?.gradeId ?? null;
  const initTab = initialTab === 'wrong' ? 'wrong' : 'bank';
  const initHeader = getHeaderMeta(initTab, resolvedGradeId);

  openOverlay({
    title: initHeader.title,
    subtitle: initHeader.subtitle,
    size: 'page',
    subjectPill: resolvedSubject || 'Ngân hàng đề',
    accentVars: buildSubjectPageVars(resolvedSubject),
    routePath: buildContentRoutePath('quiz', initTab === 'wrong' ? 'wrong' : 'system_bank', resolvedSubject),
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage kv-bank-hub-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-bank-hub' });
      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      if (!resolvedSubjectId) {
        host.appendChild(
          renderStateBox(
            'empty',
            'Không tìm thấy môn học cho đường dẫn này. Quay về chọn một môn để mở Ngân hàng đề.',
            { label: 'Quay về', onClick: () => modal.close() }
          )
        );
        return;
      }

      const store = createBankHubStore({
        sb,
        subjectId: resolvedSubjectId,
        userId: getMe()?.id || 'anon',
        initialTab: initTab,
        presetLessonId,
        presetLessonTitle,
      });

      let lenisCtrl = null;
      let mainTabsCtrl = null;
      let filterPanel = null;
      let sessionPanelCtrl = null;
      let poolSummaryCardEl = null;
      let sessionCardEl = null;
      let ctaBarEl = null;

      const rebuildLenis = () => {
        lenisCtrl?.destroy?.();
        lenisCtrl = attachScopedLenis(scrollWrap, host);
      };
      const resizeLenis = () => requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());

      modal.onCleanup(() => {
        store.destroy();
        sessionPanelCtrl?.destroy?.();
        sessionPanelCtrl = null;
        filterPanel?.destroy?.();
        mainTabsCtrl?.destroy?.();
        lenisCtrl?.destroy?.();
      });

      const syncTabBadges = () => {
        mainTabsCtrl?.setItems(
          [
            { key: 'bank', label: 'Ngân hàng đề', badge: store.state.totalBankQuestions },
            { key: 'wrong', label: 'Ôn câu sai', badge: store.state.totalWrongQuestions },
          ],
          store.state.activeTab
        );
      };

      const renderSession = () => {
        if (!poolSummaryCardEl || !sessionCardEl || !ctaBarEl) return;
        sessionPanelCtrl?.destroy?.();
        sessionPanelCtrl = renderBankSessionPanel({
          store,
          poolSummaryCardEl,
          sessionCardEl,
          ctaBarEl,
          onRetryFetch: () => store.fetchMatchedPool(renderSession),
          onSwitchTab: (tab) => switchTab(tab),
          onResetFilter: (modeKey) => filterPanel?.setFilterMode(modeKey),
          onRerender: renderSession,
          onLayoutResize: resizeLenis,
          onStartQuiz: (sessionCfg) => {
            const isWrong = store.state.activeTab === 'wrong';
            openQuizRunner({
              title: isWrong
                ? `Ôn câu sai · ${resolvedSubject || 'Luyện tập'}`
                : `Ngân hàng đề · ${resolvedSubject || 'Luyện tập'}`,
              subjectId: resolvedSubjectId,
              subjectName: resolvedSubject,
              lessonTitle: store.buildActiveFilterSubtitle(),
              source: isWrong ? 'pool' : 'system_bank',
              mode: isWrong ? 'wrong' : 'system_bank',
              preloadedQuestions: store.state.dedupedPool,
              skipDedupe: true,
              skipSetup: true,
              initialSessionCfg: sessionCfg,
              onAttemptSaved: () => {
                if (!store.isDestroyed()) refreshMetaAndPool();
              },
              onRetryHub: () => {
                if (!store.isDestroyed()) refreshMetaAndPool();
              },
            });
          },
        });
      };

      const switchTab = (nextTab) => {
        const target = nextTab === 'wrong' ? 'wrong' : 'bank';
        if (target === store.state.activeTab) return;
        store.state.activeTab = target;
        if (target === 'wrong' && store.state.presetMode === 'standard') {
          store.state.presetMode = 'custom';
          store.state.countMode = 'all';
          store.state.customTypeQuotas = null;
        }
        const hdr = getHeaderMeta(target, resolvedGradeId);
        modal.setTitle(hdr.title, hdr.subtitle);
        replaceActiveContentRoute(
          buildContentRoutePath('quiz', target === 'wrong' ? 'wrong' : 'system_bank', resolvedSubject)
        );
        mainTabsCtrl?.setActive(target, true);
        filterPanel?.render(false);
        store.fetchMatchedPool(renderSession);
      };

      const mountShell = () => {
        clearEl(host);
        sessionPanelCtrl?.destroy?.();
        sessionPanelCtrl = null;
        mainTabsCtrl?.destroy?.();
        filterPanel?.destroy?.();

        mainTabsCtrl = createSlidingTabs({
          items: [
            { key: 'bank', label: 'Ngân hàng đề', badge: store.state.totalBankQuestions },
            { key: 'wrong', label: 'Ôn câu sai', badge: store.state.totalWrongQuestions },
          ],
          activeKey: store.state.activeTab,
          ariaLabel: 'Chọn chế độ luyện tập',
          className: 'is-full kv-bank-hub-main-tabs',
          onChange: switchTab,
        });

        filterPanel = createBankFilterPanel({
          store,
          onFilterChange: () => store.fetchMatchedPool(renderSession),
          onLayoutResize: resizeLenis,
        });

        poolSummaryCardEl = h('section', { className: 'kv-app-card kv-bank-hub-card kv-bank-hub-summary-card' });
        sessionCardEl = h('section', {
          className: 'kv-app-card kv-bank-hub-card kv-quiz-setup-card kv-bank-hub-session-card',
          hidden: true,
        });
        ctaBarEl = h('div', { className: 'kv-bank-hub-cta-bar', hidden: true });

        host.append(mainTabsCtrl.element, filterPanel.element, poolSummaryCardEl, sessionCardEl, ctaBarEl);
        filterPanel.render(false);
        rebuildLenis();
      };

      const loadAll = async ({ initial = false, force = false } = {}) => {
        const ok = await store.loadMeta({
          initial,
          force,
          onInitialLoading: () => {
            clearEl(host);
            host.appendChild(renderStateBox('loading', 'Đang tải kho đề...'));
          },
          onFirstReady: async ({ fromCache }) => {
            if (fromCache) mountShell();
            else await swapLoadingToContent(host, mountShell);
          },
          onUpdated: () => {
            syncTabBadges();
            if (store.state.filterMode === 'exam_period') filterPanel?.render(false);
          },
          onInitialError: (msg) => {
            clearEl(host);
            host.appendChild(
              renderStateBox('error', msg, {
                label: 'Thử lại',
                onClick: () => loadAll({ initial: true, force: true }),
              })
            );
          },
        });
        if (ok) await store.fetchMatchedPool(renderSession);
      };

      const refreshMetaAndPool = () => loadAll({ initial: false, force: true });
      loadAll({ initial: true });
    },
  });
}
