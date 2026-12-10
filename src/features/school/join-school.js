// src/features/school/join-school.js — Luồng Tham gia Trường / Lớp khi đăng nhập và hộp thoại mở trực tiếp.
import { getMe, waitForMe } from '../../app/session.js';
import { probeSchema05b } from '../../app/capabilities.js';
import { h, svgEl, iconSchool } from '../../ui/dom.js';
import { iconArrowLeft } from '../../ui/select.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import {
  getStudentClasses,
  markSchoolPromptDone,
  renderSchoolSection,
  renderClassSection,
  renderSchoolClassManager,
} from './school-class-sections.js';

function iconGlobe() {
  return svgEl('0 0 24 24', [
    { tag: 'circle', cx: 12, cy: 12, r: 9.5 },
    { d: 'M2.6 12h18.8' },
    { d: 'M12 2.5a14.5 14.5 0 0 1 0 19 14.5 14.5 0 0 1 0-19z' },
  ]);
}

function hasPromptedUser(uid) {
  if (!uid) return true;
  try {
    return localStorage.getItem(`knowverse_school_prompt_done_${uid}`) === '1';
  } catch {
    return false;
  }
}

/**
 * Dựng màn chọn hình thức tham gia lần đầu (Cộng đồng hoặc Trường học).
 */
function buildOnboardingChoiceView({ onChooseCommunity, onChooseSchool }) {
  return h(
    'div',
    { className: 'kv-mode-grid' },
    h(
      'button',
      {
        type: 'button',
        className: 'kv-mode-card',
        'data-mode': 'lite',
        onClick: onChooseCommunity,
      },
      h(
        'div',
        { className: 'kv-mode-top' },
        h(
          'div',
          { className: 'kv-mode-heading' },
          h('span', { className: 'kv-mode-icon', 'aria-hidden': 'true' }, iconGlobe()),
          h('h3', { className: 'kv-mode-name' }, 'Tham gia Cộng đồng')
        )
      ),
      h('p', { className: 'kv-mode-desc' }, 'Tự học và chia sẻ tài liệu chung.'),
      h('span', { className: 'kv-mode-cta' }, 'Vào Cộng đồng →')
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'kv-mode-card',
        'data-mode': '3d',
        onClick: onChooseSchool,
      },
      h(
        'div',
        { className: 'kv-mode-top' },
        h(
          'div',
          { className: 'kv-mode-heading' },
          h('span', { className: 'kv-mode-icon', 'aria-hidden': 'true' }, iconSchool()),
          h('h3', { className: 'kv-mode-name' }, 'Tham gia Trường học')
        )
      ),
      h('p', { className: 'kv-mode-desc' }, 'Kết nối trường và lớp học của bạn.'),
      h('span', { className: 'kv-mode-cta' }, 'Chọn trường →')
    )
  );
}

/**
 * Dựng thanh điều hướng đáy cho bước Trường học / Lớp học khi đăng nhập lần đầu.
 */
function buildOnboardingFooter({ backLabel = '', onBack = null, skipLabel = '', onSkip = null }) {
  return h(
    'div',
    { className: 'kv-mode-foot' },
    backLabel && onBack
      ? h('button', { type: 'button', className: 'kv-back-pill', onClick: onBack }, iconArrowLeft(), backLabel)
      : h('span', null),
    skipLabel && onSkip
      ? h('button', { type: 'button', className: 'kv-link-btn', onClick: onSkip }, skipLabel)
      : null
  );
}

/**
 * Tạo vùng cuộn Lenis cục bộ và gắn dọn dẹp theo vòng đời hộp thoại.
 */
function createScrollableHost(handle) {
  const stage = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
  const content = h('div', { className: 'kv-app-stack', style: { paddingTop: '12px' } });
  stage.appendChild(content);

  const lenisCtrl = attachScopedLenis(stage, content);
  handle.onCleanup(() => lenisCtrl?.destroy?.());

  return { stage, content };
}

/**
 * Dựng luồng đăng nhập lần đầu 3 bước tuần tự: Chọn hướng -> Vào Trường -> Vào Lớp (chỉ mở khi đã vào trường bằng mã).
 */
function mountOnboardingBody(body, handle, complete) {
  let step = 'choice';
  const stepCleanups = [];

  const flushStepCleanups = () => {
    while (stepCleanups.length > 0) {
      try {
        stepCleanups.pop()?.();
      } catch {
        // Bỏ qua lỗi dọn tài nguyên
      }
    }
  };

  handle.onCleanup(flushStepCleanups);

  const finishAndClose = (joined) => {
    const me = getMe();
    if (me?.id) markSchoolPromptDone(me.id);
    complete(joined);
    handle.close();
  };

  const { stage, content } = createScrollableHost(handle);
  const footHost = h('div', null);

  const stepView = h(
    'div',
    {
      hidden: true,
      style: {
        display: 'none',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        padding: '2px 4px 0 2px',
      },
    },
    stage,
    footHost
  );

  const showChoiceStep = () => {
    flushStepCleanups();
    step = 'choice';
    handle.setSize('medium');
    handle.setTitle('Chọn hình thức tham gia', '');
    choiceView.hidden = false;
    stepView.hidden = true;
    stepView.style.display = 'none';
  };

  const showClassStep = () => {
    flushStepCleanups();
    step = 'class';
    handle.setSize('narrow');
    handle.setTitle('Tham gia lớp học', '');
    choiceView.hidden = true;
    stepView.hidden = false;
    stepView.style.display = 'flex';
    footHost.replaceChildren(
      buildOnboardingFooter({
        skipLabel: 'Để sau / Vào học ngay →',
        onSkip: () => finishAndClose(true),
      })
    );
    renderClassSection(content, {
      onJoinedByCode: () => finishAndClose(true),
      onStateChanged: () => showClassStep(),
      registerCleanup: (fn) => stepCleanups.push(fn),
    });
  };

  const showSchoolStep = () => {
    flushStepCleanups();
    step = 'school';
    handle.setSize('narrow');
    handle.setTitle('Tham gia trường học', '');
    choiceView.hidden = true;
    stepView.hidden = false;
    stepView.style.display = 'flex';
    footHost.replaceChildren(
      buildOnboardingFooter({
        backLabel: 'Quay lại',
        onBack: showChoiceStep,
        skipLabel: 'Vào Cộng đồng →',
        onSkip: () => finishAndClose(false),
      })
    );
    renderSchoolSection(content, {
      onJoinedByCode: () => showClassStep(),
      onStateChanged: () => showSchoolStep(),
    });
  };

  const choiceView = buildOnboardingChoiceView({
    onChooseCommunity: () => finishAndClose(false),
    onChooseSchool: () => {
      const me = getMe();
      if (me?.schoolId) showClassStep();
      else showSchoolStep();
    },
  });

  body.append(choiceView, stepView);

  handle.setBeforeClose(() => {
    if (step === 'school') {
      showChoiceStep();
      return false;
    }
    if (step === 'class') {
      complete(true);
    }
    return true;
  });
}

/**
 * Dựng hộp thoại Trường & Lớp khi mở trực tiếp (từ thông báo hoặc lệnh gọi cũ).
 */
function mountDirectJoinBody(body, handle) {
  const { stage, content } = createScrollableHost(handle);
  const wrap = h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        padding: '2px 4px 0 2px',
      },
    },
    stage
  );
  body.appendChild(wrap);
  renderSchoolClassManager(content, {
    framed: false,
    registerCleanup: (fn) => handle.onCleanup(fn),
  });
}

/**
 * Mở hộp thoại chọn hình thức tham gia (lúc đăng nhập) hoặc quản lý Trường & Lớp.
 * @param {'school'|'class'} [initialTab]
 * @param {{ isOnboarding?: boolean, onFinish?: (joined: boolean) => void }} [options]
 */
export function openJoinDialog(initialTab = 'school', options = {}) {
  void initialTab;
  const { isOnboarding = false, onFinish = null } = options;
  let finished = false;

  const complete = (joined = false) => {
    if (finished) return;
    finished = true;
    onFinish?.(joined);
  };

  return openOverlay({
    id: 'kvJoinOrgOverlay',
    title: isOnboarding ? 'Chọn hình thức tham gia' : 'Trường & Lớp học',
    subtitle: '',
    size: isOnboarding ? 'medium' : 'narrow',
    closeOnBackdrop: !isOnboarding,
    onClose: () => {
      const me = getMe();
      if (isOnboarding && me?.id) markSchoolPromptDone(me.id);
      complete(false);
    },
    renderBody(body, handle) {
      if (isOnboarding) {
        mountOnboardingBody(body, handle, complete);
      } else {
        mountDirectJoinBody(body, handle);
      }
    },
  });
}

export async function beforeModeSelect(authUser) {
  if (!authUser?.id || !window.KV_SB) return;
  const sb = window.KV_SB;
  const has05b = await probeSchema05b(sb);
  if (!has05b) return;

  const me = await waitForMe();
  const hasStudentClass = getStudentClasses(me).length > 0;
  if (!me || me.schoolId || hasStudentClass) return;
  if (hasPromptedUser(me.id)) return;

  await new Promise((resolve) => {
    openJoinDialog('school', {
      isOnboarding: true,
      onFinish: () => resolve(),
    });
  });
}

export function initJoinSchool() {
  window.KV_ONBOARDING = {
    openJoinDialog,
    beforeModeSelect,
  };
}
