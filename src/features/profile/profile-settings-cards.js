// src/features/profile/profile-settings-cards.js — Bốn thẻ Cài đặt mở sẵn trên trang Cá nhân: Bảo mật, Giao diện, Thông báo (gọi trực tiếp notification-prefs-service) và Góp ý.
import { getMe } from '../../app/session.js';
import { h, svgEl } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';
import {
  getCurrentNotifPrefs,
  isNotifItemOn,
  summarizeNotifPrefs,
  syncRemoteNotifPrefs,
  saveNotifPref,
  readDevicePushView,
  setDevicePush,
} from '../settings/notification-prefs-service.js';

const MOTION_CHOICES = [
  { key: 'full', label: 'Đầy đủ' },
  { key: 'fast', label: 'Nhanh' },
];

const NOTIF_ROWS = [
  {
    channel: 'web',
    key: 'review_result',
    title: 'Kết quả duyệt bài',
    desc: 'Khi bài đóng góp có kết quả duyệt',
    ariaLabel: 'Bật thông báo kết quả duyệt bài',
  },
  {
    channel: 'web',
    key: 'class_posts',
    title: 'Bài tập và thông báo lớp',
    desc: 'Bài tập và tin mới từ lớp học',
    ariaLabel: 'Bật thông báo bài tập lớp',
  },
  {
    channel: 'web',
    key: 'join_requests',
    title: 'Yêu cầu vào trường, lớp',
    desc: 'Yêu cầu tham gia trường và lớp',
    ariaLabel: 'Bật thông báo yêu cầu trường và lớp',
  },
  {
    channel: 'email',
    key: 'review_result',
    title: 'Thông báo qua email',
    desc: 'Gửi email khi duyệt bài hoặc khi thiết bị chưa bật thông báo',
    ariaLabel: 'Bật thông báo qua email',
  },
];

function iconShield() {
  return svgEl('0 0 24 24', [{ d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }]);
}

function iconDisplay() {
  return svgEl('0 0 24 24', [
    { tag: 'rect', x: 2.5, y: 3.5, width: 19, height: 13, rx: 2.2 },
    { tag: 'line', x1: 8, y1: 20.5, x2: 16, y2: 20.5 },
    { tag: 'line', x1: 12, y1: 16.5, x2: 12, y2: 20.5 },
  ]);
}

function iconBell() {
  return svgEl('0 0 24 24', [
    { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9' },
    { d: 'M13.73 21a2 2 0 0 1-3.46 0' },
  ]);
}

function iconFeedback() {
  return svgEl('0 0 24 24', [{ d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }]);
}

/**
 * Tạo một dòng cài đặt gồm nhãn, mô tả và cụm điều khiển bên phải.
 * @param {{ title: string, desc?: string, control: HTMLElement }} opts
 * @returns {HTMLElement}
 */
function buildSettingSubRow({ title, desc = '', control }) {
  return h(
    'div',
    { className: 'kv-setting-subrow' },
    h(
      'div',
      { className: 'kv-setting-submeta' },
      h('h4', { className: 'kv-setting-subname' }, title),
      desc ? h('p', { className: 'kv-setting-desc' }, desc) : null
    ),
    h('div', { className: 'kv-setting-right' }, control)
  );
}

/**
 * Tạo thẻ kính mờ nhóm cài đặt mở sẵn hoàn toàn với tiêu đề và biểu tượng nhóm.
 * @param {{ icon: () => SVGSVGElement, title: string, subtitleEl?: HTMLElement|null, rows: HTMLElement[] }} opts
 * @returns {HTMLElement}
 */
function buildSettingsGroupCard({ icon, title, subtitleEl = null, rows = [] }) {
  return h(
    'section',
    { className: 'kv-shell-card' },
    h(
      'div',
      { className: 'kv-shell-card-head' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, icon()),
      h('div', null, h('h3', { className: 'kv-shell-card-title' }, title), subtitleEl)
    ),
    h('div', { className: 'kv-shell-setting-rows' }, rows)
  );
}

/**
 * Tạo thẻ Cài đặt Tài khoản & Bảo mật mở sẵn.
 * @returns {HTMLElement}
 */
export function buildSecuritySettingsCard() {
  const runAction = (action) => window.KV_SETTINGS?.runAction?.(action);
  return buildSettingsGroupCard({
    icon: iconShield,
    title: 'Tài khoản & Bảo mật',
    rows: [
      buildSettingSubRow({
        title: 'Chỉnh sửa hồ sơ',
        desc: 'Ảnh đại diện, tên hiển thị và giới thiệu',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn', onClick: () => runAction('edit-profile') },
          'Chỉnh sửa'
        ),
      }),
      buildSettingSubRow({
        title: 'Đổi mật khẩu',
        desc: 'Cập nhật mật khẩu đăng nhập',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn is-secondary', onClick: () => runAction('change-password') },
          'Đổi mật khẩu'
        ),
      }),
      buildSettingSubRow({
        title: 'Xóa tài khoản',
        desc: 'Xóa vĩnh viễn tài khoản và dữ liệu',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn is-danger', onClick: () => runAction('delete-account') },
          'Xóa'
        ),
      }),
    ],
  });
}

/**
 * Tạo thanh gạt hai chế độ Chuyển động & Hiệu ứng (hỗ trợ phím mũi tên).
 * @returns {HTMLElement}
 */
function buildMotionSegmentedControl() {
  const currentMotion =
    window.KnowVersePortal?.getLiteMotionPref?.() || document.documentElement.dataset.motion || 'full';
  const activeIdx = Math.max(0, MOTION_CHOICES.findIndex((c) => c.key === currentMotion));
  const choiceBtns = new Map();

  const applyMotionChoice = (choiceKey) => {
    window.KnowVersePortal?.setLiteMotionPref?.(choiceKey);
    const nextIdx = Math.max(0, MOTION_CHOICES.findIndex((x) => x.key === choiceKey));
    segEl.style.setProperty('--seg-idx', String(nextIdx));
    choiceBtns.forEach((btn, key) => {
      const on = key === choiceKey;
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
  };

  const buttons = MOTION_CHOICES.map((c) => {
    const btn = h(
      'button',
      {
        type: 'button',
        className: 'kv-seg-btn',
        role: 'radio',
        dataset: { motionChoice: c.key },
        'aria-checked': c.key === currentMotion ? 'true' : 'false',
        tabindex: c.key === currentMotion ? '0' : '-1',
        onClick: () => applyMotionChoice(c.key),
      },
      c.label
    );
    choiceBtns.set(c.key, btn);
    return btn;
  });

  const segEl = h(
    'div',
    {
      className: 'kv-seg',
      dataset: { motionSeg: '' },
      role: 'radiogroup',
      'aria-label': 'Chuyển động và hiệu ứng',
      style: { '--seg-idx': String(activeIdx) },
      onKeydown: (e) => {
        const dir =
          e.key === 'ArrowRight' || e.key === 'ArrowDown'
            ? 1
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? -1
              : 0;
        if (!dir) return;
        e.preventDefault();
        const cur = window.KnowVersePortal?.getLiteMotionPref?.() || 'full';
        const curIdx = Math.max(0, MOTION_CHOICES.findIndex((x) => x.key === cur));
        const next = MOTION_CHOICES[(curIdx + dir + MOTION_CHOICES.length) % MOTION_CHOICES.length];
        applyMotionChoice(next.key);
        choiceBtns.get(next.key)?.focus();
      },
    },
    h('span', { className: 'kv-seg-thumb', 'aria-hidden': 'true' }),
    buttons
  );
  segEl.style.setProperty('--seg-idx', String(activeIdx));
  return segEl;
}

/**
 * Tạo thẻ Cài đặt Giao diện & Hiển thị mở sẵn (Chế độ 3D/Nhẹ và Chuyển động & Hiệu ứng).
 * @returns {HTMLElement}
 */
export function buildDisplaySettingsCard() {
  const currentMode = window.KnowVersePortal?.currentMode || (document.body.classList.contains('lite') ? 'lite' : '3d');
  const modeDesc = currentMode === 'lite' ? 'Đang dùng: Giao diện Nhẹ' : 'Đang dùng: Không gian 3D';

  return buildSettingsGroupCard({
    icon: iconDisplay,
    title: 'Giao diện & Hiển thị',
    rows: [
      buildSettingSubRow({
        title: 'Chế độ giao diện',
        desc: modeDesc,
        control: h(
          'button',
          {
            type: 'button',
            className: 'kv-row-btn',
            onClick: () => window.KnowVersePortal?.openModeSwitchModal?.(),
          },
          'Đổi giao diện'
        ),
      }),
      buildSettingSubRow({
        title: 'Chuyển động & Hiệu ứng',
        desc: 'Chế độ đầy đủ hoặc nhanh',
        control: buildMotionSegmentedControl(),
      }),
    ],
  });
}

/**
 * Tạo dòng Thông báo trên thiết bị kèm công tắc, gọi trực tiếp notification-prefs-service.
 * @returns {{ row: HTMLElement, sync: () => Promise<void> }}
 */
function buildDevicePushRow() {
  const pushDesc = h(
    'p',
    { className: 'kv-setting-desc' },
    'Nhận tin bài tập và kết quả duyệt ngay khi không mở trang'
  );

  const sync = async () => {
    const view = await readDevicePushView();
    if (!pushSwitch.isConnected) return;
    pushSwitch.disabled = view.disabled;
    pushSwitch.setAttribute('aria-checked', String(view.checked));
    pushDesc.textContent = view.desc;
  };

  const pushSwitch = h(
    'button',
    {
      type: 'button',
      className: 'kv-switch',
      role: 'switch',
      'aria-checked': 'false',
      'aria-label': 'Bật thông báo trên thiết bị này',
      onClick: async () => {
        const nextVal = pushSwitch.getAttribute('aria-checked') !== 'true';
        pushSwitch.setAttribute('aria-checked', String(nextVal));
        if (!window.KV_SB || !getMe()?.id) {
          showToast('Bạn cần đăng nhập để bật thông báo.');
          pushSwitch.setAttribute('aria-checked', 'false');
          return;
        }
        pushSwitch.disabled = true;
        try {
          const res = await setDevicePush(nextVal);
          showToast(res.message, res.duration);
        } finally {
          await sync();
        }
      },
    },
    h('span', { className: 'kv-switch-knob', 'aria-hidden': 'true' })
  );

  const row = h(
    'div',
    { className: 'kv-setting-subrow' },
    h(
      'div',
      { className: 'kv-setting-submeta' },
      h('h4', { className: 'kv-setting-subname' }, 'Thông báo trên thiết bị'),
      pushDesc
    ),
    h('div', { className: 'kv-setting-right' }, pushSwitch)
  );
  return { row, sync };
}

/**
 * Tạo thẻ Cài đặt Thông báo học tập mở sẵn, đồng bộ trực tiếp qua notification-prefs-service.
 * @returns {HTMLElement}
 */
export function buildNotificationSettingsCard() {
  const summaryEl = h(
    'p',
    { className: 'kv-shell-card-sub' },
    'Chọn cách nhận thông báo trên thiết bị, web và email'
  );
  const switchBindings = [];

  const applyPrefs = (prefs) => {
    for (const binding of switchBindings) {
      binding.el.setAttribute('aria-checked', String(isNotifItemOn(prefs, binding)));
    }
    summaryEl.textContent = summarizeNotifPrefs(prefs);
  };

  const prefRows = NOTIF_ROWS.map((item) => {
    const sw = h(
      'button',
      {
        type: 'button',
        className: 'kv-switch',
        role: 'switch',
        'aria-checked': 'true',
        'aria-label': item.ariaLabel,
        onClick: async () => {
          const nextVal = sw.getAttribute('aria-checked') !== 'true';
          sw.setAttribute('aria-checked', String(nextVal));
          const savedWhere = await saveNotifPref(item.channel, item.key, nextVal, applyPrefs);
          showToast(savedWhere === 'remote' ? 'Đã lưu cài đặt thông báo.' : 'Đã lưu trên thiết bị này.');
        },
      },
      h('span', { className: 'kv-switch-knob', 'aria-hidden': 'true' })
    );
    switchBindings.push({ channel: item.channel, key: item.key, el: sw });
    return buildSettingSubRow({ title: item.title, desc: item.desc, control: sw });
  });

  const devicePush = buildDevicePushRow();
  const cardEl = buildSettingsGroupCard({
    icon: iconBell,
    title: 'Thông báo học tập',
    subtitleEl: summaryEl,
    rows: [devicePush.row, ...prefRows],
  });

  applyPrefs(getCurrentNotifPrefs());
  devicePush.sync();
  syncRemoteNotifPrefs((prefs) => {
    if (summaryEl.isConnected) applyPrefs(prefs);
  });

  return cardEl;
}

/**
 * Tạo thẻ Góp ý & Báo lỗi mở sẵn.
 * @returns {HTMLElement}
 */
export function buildFeedbackSettingsCard() {
  const runAction = (action) => window.KV_SETTINGS?.runAction?.(action);
  return buildSettingsGroupCard({
    icon: iconFeedback,
    title: 'Góp ý & Báo lỗi',
    rows: [
      buildSettingSubRow({
        title: 'Gửi góp ý hoặc báo lỗi',
        desc: 'Gửi phản hồi tới quản trị viên',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn', onClick: () => runAction('feedback-compose') },
          'Viết góp ý'
        ),
      }),
      buildSettingSubRow({
        title: 'Góp ý đã gửi',
        desc: 'Xem trạng thái xử lý phản hồi',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn is-secondary', onClick: () => runAction('feedback-history') },
          'Xem lịch sử'
        ),
      }),
    ],
  });
}
