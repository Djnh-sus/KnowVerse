// src/features/school/school-class-sections.js — Giao diện và thao tác dùng chung cho Trường học & Lớp học.
import { getMe, refreshSession } from '../../app/session.js';
import { reloadScopes } from '../../app/scope.js';
import { probeSchema05b } from '../../app/capabilities.js';
import { ERROR_MESSAGES, translateError } from '../../app/errors.js';
import {
  h,
  clearEl,
  iconSchool,
  iconClass,
  renderStateBox,
  swapLoadingToContent,
  createSearchInputBox,
} from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { createSlidingTabs } from '../../ui/select.js';
import { showToast } from '../../ui/toast.js';
import { callWithPasswordConfirm } from '../editor/confirm-action.js';

const GRADE_FILTER_ITEMS = [
  { key: 'all', label: 'Tất cả' },
  { key: '10', label: 'Khối 10' },
  { key: '11', label: 'Khối 11' },
  { key: '12', label: 'Khối 12' },
];

const SCHOOL_RENDER_LIMIT = 20;
const CLASS_RENDER_LIMIT = 30;
const renderSeqMap = new WeakMap();

/**
 * Tăng bộ đếm phiên vẽ cho container để tránh ghi đè DOM khi thao tác nhanh.
 * @param {HTMLElement} el
 * @returns {number}
 */
function nextRenderToken(el) {
  const next = (renderSeqMap.get(el) || 0) + 1;
  renderSeqMap.set(el, next);
  return next;
}

/**
 * Kiểm tra container có bị gỡ hoặc đã chuyển sang lượt vẽ mới hơn hay không.
 * @param {HTMLElement} el
 * @param {number} token
 * @returns {boolean}
 */
function isStaleRender(el, token) {
  return !el?.isConnected || renderSeqMap.get(el) !== token;
}

/**
 * Chuẩn hóa chuỗi tìm kiếm không dấu, viết thường.
 * @param {string} text
 * @returns {string}
 */
export function normalizeSearchText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();
}

/**
 * Trích danh sách lớp mà tài khoản đang là học sinh.
 * @param {object|null} me
 * @returns {Array<object>}
 */
export function getStudentClasses(me) {
  if (!me) return [];
  if (Array.isArray(me.studentClasses)) return me.studentClasses;
  if (Array.isArray(me.classes)) return me.classes.filter((c) => c && c.my_role === 'student');
  return [];
}

/**
 * Tạo dòng tóm tắt ngắn cho lối tắt Trường & Lớp học ở trang Cá nhân.
 * @param {object|null} me
 * @returns {string}
 */
export function formatSchoolClassSummary(me) {
  if (!me?.schoolId) return 'Tham gia trường và lớp học';
  const schoolLabel = me.schoolName || 'Đã tham gia trường';
  const classNames = [...new Set(getStudentClasses(me).map((c) => c?.name).filter(Boolean))];
  if (!classNames.length) return schoolLabel;
  return `${schoolLabel}, Lớp ${classNames.slice(0, 2).join(', ')}`;
}

/**
 * Kiểm tra tài khoản hiện có giữ vai trò quản lý hoặc giáo viên trong trường đang thuộc hay không.
 * @param {object|null} me
 * @returns {boolean}
 */
function hasActiveSchoolRoles(me) {
  const schoolId = me?.schoolId;
  if (!schoolId) return false;
  if (me.isTeacher) return true;
  if (Array.isArray(me.managedSchoolIds) && me.managedSchoolIds.includes(schoolId)) return true;
  if (Array.isArray(me.schoolSubjectEntries) && me.schoolSubjectEntries.some((r) => r?.school_id === schoolId)) {
    return true;
  }
  if (Array.isArray(me.managedClasses) && me.managedClasses.some((c) => c?.school_id === schoolId && !c?.is_archived)) {
    return true;
  }
  return false;
}

/**
 * Đánh dấu đã hoàn tất lời nhắc tham gia trường cho tài khoản.
 * @param {string|null|undefined} uid
 */
export function markSchoolPromptDone(uid) {
  if (!uid) return;
  try {
    localStorage.setItem(`knowverse_school_prompt_done_${uid}`, '1');
  } catch {
    // Bỏ qua khi bộ nhớ cục bộ bị khóa
  }
}

/**
 * Đồng bộ lại phiên người dùng, phạm vi hiển thị và overlay tài khoản sau khi đổi trường/lớp.
 */
async function syncMembershipState() {
  await refreshSession();
  await reloadScopes();
  window.KnowVersePortal?.refreshAccountOverlay?.();
}

/**
 * Tải danh sách trường và yêu cầu vào trường đang chờ duyệt của người dùng.
 * @param {object} sb
 * @param {string} uid
 */
async function fetchSchoolMembershipData(sb, uid) {
  const [schoolsRes, reqRes] = await Promise.all([
    sb.from('schools').select('id, name, slug').order('name').range(0, 99),
    sb
      .from('school_join_requests')
      .select('id, school_id, status, created_at')
      .eq('user_id', uid)
      .eq('status', 'pending')
      .maybeSingle(),
  ]);
  return {
    schools: Array.isArray(schoolsRes.data) ? schoolsRes.data : [],
    pendingReq: !reqRes.error ? reqRes.data || null : null,
  };
}

/**
 * Tải yêu cầu vào lớp đang chờ duyệt và danh sách lớp của trường hiện tại.
 * @param {object} sb
 * @param {string} uid
 * @param {string} schoolId
 */
async function fetchClassMembershipData(sb, uid, schoolId) {
  const [pendingRes, classesRes] = await Promise.all([
    sb
      .from('class_join_requests')
      .select('id, class_id, status, created_at, classes(name, grade_id)')
      .eq('user_id', uid)
      .eq('status', 'pending')
      .maybeSingle(),
    sb.rpc('list_school_classes', { p_school: schoolId }),
  ]);
  return {
    pendingReq: !pendingRes.error ? pendingRes.data || null : null,
    classes: !classesRes.error && Array.isArray(classesRes.data) ? classesRes.data : [],
    listError: classesRes.error || null,
  };
}

/* ---------- Thao tác Trường học ---------- */

async function submitSchoolInviteCode(sb, me, rawCode, button, onJoined) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return false;
  button.disabled = true;
  try {
    const { data, error } = await sb.rpc('join_school_by_code', { p_code: code });
    if (error) throw error;
    markSchoolPromptDone(me.id);
    await syncMembershipState();
    showToast(`Đã tham gia ${data?.name || 'trường học'}.`);
    onJoined?.(data);
    return true;
  } catch (err) {
    showToast(translateError(err));
    return false;
  } finally {
    button.disabled = false;
  }
}

async function submitSchoolRequest(sb, me, school, button, onRequested) {
  button.disabled = true;
  try {
    const { error } = await sb.rpc('request_join_school', { p_school: school.id });
    if (error) throw error;
    markSchoolPromptDone(me.id);
    showToast(`Đã gửi yêu cầu tham gia ${school.name}.`);
    onRequested?.();
  } catch (err) {
    showToast(translateError(err));
    button.disabled = false;
  }
}

async function cancelPendingSchoolRequest(sb, button, onCancelled) {
  button.disabled = true;
  try {
    const { error } = await sb.rpc('cancel_school_join_request');
    if (error) throw error;
    showToast('Đã hủy yêu cầu vào trường.');
    onCancelled?.();
  } catch (err) {
    showToast(translateError(err));
    button.disabled = false;
  }
}

async function handleLeaveSchool(sb, me, button, onLeft) {
  button.disabled = true;
  try {
    if (hasActiveSchoolRoles(me)) {
      const freshMe = await refreshSession();
      if (hasActiveSchoolRoles(freshMe)) {
        showToast(ERROR_MESSAGES.self_has_school_roles);
        return;
      }
    }

    const latestMe = getMe() || me;
    const studentClasses = getStudentClasses(latestMe);
    const classNames = [...new Set(studentClasses.map((c) => c?.name).filter(Boolean))].join(', ');
    const confirmMsg = classNames
      ? `Bạn sẽ đồng thời rời khỏi lớp ${classNames} và chuyển về phạm vi Cộng đồng.`
      : 'Tài khoản sẽ chuyển về phạm vi Cộng đồng.';

    const ok = await openConfirmDialog({
      title: `Thoát khỏi ${latestMe?.schoolName || 'trường này'}?`,
      message: confirmMsg,
      confirmText: 'Tiếp tục',
      cancelText: 'Hủy',
      danger: true,
    });
    if (!ok) return;

    const res = await callWithPasswordConfirm(() => sb.rpc('leave_school'));
    if (res?.cancelled) return;
    if (res?.error) throw res.error;

    await syncMembershipState();
    showToast(`Đã thoát khỏi ${res?.data?.name || latestMe?.schoolName || 'trường học'}.`);
    onLeft?.();
  } catch (err) {
    showToast(translateError(err));
  } finally {
    button.disabled = false;
  }
}

/* ---------- Thao tác Lớp học ---------- */

async function submitClassInviteCode(sb, me, rawCode, button, onJoined) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return false;
  button.disabled = true;
  try {
    const { data, error } = await sb.rpc('join_class_by_code', { p_code: code });
    if (error) throw error;
    markSchoolPromptDone(me.id);
    await syncMembershipState();
    showToast(`Đã tham gia lớp ${data?.name || ''}.`);
    onJoined?.(data);
    return true;
  } catch (err) {
    showToast(translateError(err, 'Mã mời lớp không hợp lệ hoặc đã tắt.'));
    return false;
  } finally {
    button.disabled = false;
  }
}

async function submitClassRequest(sb, me, cls, button, onRequested) {
  button.disabled = true;
  try {
    const { error } = await sb.rpc('request_join_class', { p_class: cls.class_id });
    if (error) throw error;
    markSchoolPromptDone(me.id);
    showToast(`Đã gửi yêu cầu vào lớp ${cls.name}.`);
    onRequested?.();
  } catch (err) {
    showToast(translateError(err));
    button.disabled = false;
  }
}

async function cancelPendingClassRequest(sb, button, onCancelled) {
  button.disabled = true;
  try {
    const { error } = await sb.rpc('cancel_class_join_request');
    if (error) throw error;
    showToast('Đã hủy yêu cầu vào lớp.');
    onCancelled?.();
  } catch (err) {
    showToast(translateError(err));
    button.disabled = false;
  }
}

async function handleLeaveClass(sb, cls, button, onLeft) {
  button.disabled = true;
  try {
    const ok = await openConfirmDialog({
      title: `Thoát lớp ${cls.name}?`,
      message: 'Bạn sẽ không còn xem được bài tập và tài liệu riêng của lớp này.',
      confirmText: 'Tiếp tục',
      cancelText: 'Hủy',
      danger: true,
    });
    if (!ok) return;

    const classId = cls.class_id || cls.id || null;
    const res = await callWithPasswordConfirm(() => sb.rpc('leave_class', { p_class: classId }));
    if (res?.cancelled) return;
    if (res?.error) throw res.error;

    await syncMembershipState();
    showToast(`Đã thoát lớp ${res?.data?.name || cls.name || ''}.`);
    onLeft?.();
  } catch (err) {
    showToast(translateError(err));
  } finally {
    button.disabled = false;
  }
}

/* ---------- Các khối giao diện Trường học ---------- */

/**
 * Thanh thông tin trường gọn kèm nút Thoát trường.
 */
function buildCurrentSchoolBar(me, { sb, onStateChanged, shellCard = false }) {
  const leaveBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn is-danger',
      onClick: () => handleLeaveSchool(sb, me, leaveBtn, onStateChanged),
    },
    'Thoát trường'
  );

  return h(
    shellCard ? 'section' : 'div',
    { className: shellCard ? 'kv-shell-card kv-setting-row' : 'kv-setting-row is-primary-row' },
    h(
      'div',
      { className: 'kv-setting-left' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconSchool()),
      h(
        'div',
        { className: 'kv-setting-meta' },
        h('h3', { className: 'kv-setting-name' }, me.schoolName || 'Trường hiện tại'),
        h('p', { className: 'kv-setting-desc' }, 'Trường đang theo học')
      )
    ),
    h('div', { className: 'kv-setting-right' }, leaveBtn)
  );
}

/**
 * Thẻ trạng thái yêu cầu vào trường đang chờ duyệt kèm nút Hủy yêu cầu.
 */
function buildPendingSchoolCard(schoolName, { sb, onStateChanged }) {
  const cancelBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn is-secondary',
      onClick: () => cancelPendingSchoolRequest(sb, cancelBtn, onStateChanged),
    },
    'Hủy yêu cầu'
  );

  return h(
    'div',
    { className: 'kv-setting-row is-primary-row' },
    h(
      'div',
      { className: 'kv-setting-left' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconSchool()),
      h(
        'div',
        { className: 'kv-setting-meta' },
        h('h3', { className: 'kv-setting-name' }, schoolName || 'Yêu cầu vào trường'),
        h('p', { className: 'kv-setting-desc' }, 'Đang chờ quản lý trường duyệt.')
      )
    ),
    h('div', { className: 'kv-setting-right' }, cancelBtn)
  );
}

/**
 * Thẻ nhập mã mời trường.
 */
function buildSchoolCodeCard(me, { sb, onJoined }) {
  const codeInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 12,
    placeholder: 'Nhập mã mời 8 ký tự (VD: AB12CD34)',
    style: { textTransform: 'uppercase' },
  });

  const submitBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn',
      onClick: () => {
        if (!codeInput.value.trim()) {
          codeInput.focus();
          return;
        }
        submitSchoolInviteCode(sb, me, codeInput.value, submitBtn, onJoined);
      },
    },
    'Vào trường'
  );

  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitBtn.click();
    }
  });

  return h(
    'div',
    { className: 'kv-app-card' },
    h('h3', { className: 'kv-app-card-title' }, 'Nhập mã mời trường'),
    h('div', { className: 'kv-inline-form', style: { marginTop: '10px' } }, codeInput, submitBtn)
  );
}

/**
 * Vẽ danh sách trường đã lọc theo từ khóa không dấu.
 */
function paintSchoolList(listEl, schools, query, me, { sb, onRequested }) {
  clearEl(listEl);
  const needle = normalizeSearchText(query);
  const filtered = needle
    ? schools.filter((s) => normalizeSearchText(s.name).includes(needle))
    : schools;

  if (!filtered.length) {
    listEl.appendChild(
      h(
        'p',
        { className: 'kv-app-meta' },
        schools.length ? 'Không tìm thấy trường phù hợp.' : 'Chưa có trường nào trên hệ thống.'
      )
    );
    return;
  }

  for (const school of filtered.slice(0, SCHOOL_RENDER_LIMIT)) {
    const reqBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => submitSchoolRequest(sb, me, school, reqBtn, onRequested),
      },
      'Gửi yêu cầu'
    );
    listEl.appendChild(
      h(
        'div',
        { className: 'kv-compact-row' },
        h('span', { className: 'kv-compact-title' }, school.name),
        reqBtn
      )
    );
  }
}

/**
 * Thẻ tìm trường và gửi yêu cầu tham gia.
 */
function buildSchoolSearchCard(schools, me, { sb, onRequested }) {
  const listEl = h('div', { className: 'kv-compact-list' });
  const searchBox = createSearchInputBox({
    placeholder: 'Tìm theo tên trường...',
    ariaLabel: 'Tìm theo tên trường',
    onInput: (val) => paintSchoolList(listEl, schools, val, me, { sb, onRequested }),
  });

  paintSchoolList(listEl, schools, '', me, { sb, onRequested });

  return h(
    'div',
    { className: 'kv-app-card' },
    h('h3', { className: 'kv-app-card-title' }, 'Tìm trường'),
    h('div', { className: 'kv-app-stack', style: { marginTop: '8px' } }, searchBox.element, listEl)
  );
}

/* ---------- Các khối giao diện Lớp học ---------- */

/**
 * Thẻ lớp học hiện tại kèm nút Thoát lớp.
 */
function buildCurrentClassCard(cls, { sb, onStateChanged }) {
  const leaveBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn is-danger',
      onClick: () => handleLeaveClass(sb, cls, leaveBtn, onStateChanged),
    },
    'Thoát lớp'
  );

  const desc = cls.homeroom_name ? `GVCN: ${cls.homeroom_name}` : 'Lớp đang theo học';

  return h(
    'div',
    { className: 'kv-setting-row is-primary-row' },
    h(
      'div',
      { className: 'kv-setting-left' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconClass()),
      h(
        'div',
        { className: 'kv-setting-meta' },
        h('h3', { className: 'kv-setting-name' }, `Lớp ${cls.name} (Khối ${cls.grade_id})`),
        h('p', { className: 'kv-setting-desc' }, desc)
      )
    ),
    h('div', { className: 'kv-setting-right' }, leaveBtn)
  );
}

/**
 * Thẻ yêu cầu vào lớp đang chờ duyệt kèm nút Hủy yêu cầu.
 */
function buildPendingClassCard(pendingReq, { sb, onStateChanged }) {
  const clsInfo = pendingReq?.classes;
  const title = clsInfo ? `Lớp ${clsInfo.name} (Khối ${clsInfo.grade_id})` : 'Yêu cầu vào lớp';

  const cancelBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn is-secondary',
      onClick: () => cancelPendingClassRequest(sb, cancelBtn, onStateChanged),
    },
    'Hủy yêu cầu'
  );

  return h(
    'div',
    { className: 'kv-setting-row is-primary-row' },
    h(
      'div',
      { className: 'kv-setting-left' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconClass()),
      h(
        'div',
        { className: 'kv-setting-meta' },
        h('h3', { className: 'kv-setting-name' }, title),
        h('p', { className: 'kv-setting-desc' }, 'Đang chờ giáo viên chủ nhiệm hoặc quản lý trường duyệt.')
      )
    ),
    h('div', { className: 'kv-setting-right' }, cancelBtn)
  );
}

/**
 * Thẻ nhập mã mời lớp.
 */
function buildClassCodeCard(me, { sb, onJoined }) {
  const codeInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 12,
    placeholder: 'Nhập mã mời lớp 8 ký tự',
    style: { textTransform: 'uppercase' },
  });

  const joinBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn',
      onClick: () => {
        if (!codeInput.value.trim()) {
          codeInput.focus();
          return;
        }
        submitClassInviteCode(sb, me, codeInput.value, joinBtn, onJoined);
      },
    },
    'Vào lớp'
  );

  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      joinBtn.click();
    }
  });

  return h(
    'div',
    { className: 'kv-app-card' },
    h('h3', { className: 'kv-app-card-title' }, 'Nhập mã mời lớp'),
    h('div', { className: 'kv-inline-form', style: { marginTop: '10px' } }, codeInput, joinBtn)
  );
}

/**
 * Lọc danh sách lớp theo khối và từ khóa không dấu (tên lớp hoặc tên GVCN).
 */
function filterSchoolClasses(classes, gradeKey, query) {
  const needle = normalizeSearchText(query);
  return classes.filter((cls) => {
    if (gradeKey !== 'all' && String(cls.grade_id) !== gradeKey) return false;
    if (!needle) return true;
    const classText = normalizeSearchText(cls.name);
    const teacherText = normalizeSearchText(cls.homeroom_name);
    return classText.includes(needle) || teacherText.includes(needle);
  });
}

/**
 * Vẽ danh sách lớp trong trường sau khi lọc.
 */
function paintClassList(listEl, classes, { gradeKey, query, me, sb, onRequested }) {
  clearEl(listEl);
  const filtered = filterSchoolClasses(classes, gradeKey, query);

  if (!filtered.length) {
    listEl.appendChild(
      h(
        'p',
        { className: 'kv-app-meta' },
        classes.length ? 'Không có lớp phù hợp.' : 'Trường chưa tạo lớp học nào.'
      )
    );
    return;
  }

  for (const cls of filtered.slice(0, CLASS_RENDER_LIMIT)) {
    const reqBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => submitClassRequest(sb, me, cls, reqBtn, onRequested),
      },
      'Gửi yêu cầu'
    );

    const meta = [
      `Khối ${cls.grade_id}`,
      cls.homeroom_name ? `GVCN: ${cls.homeroom_name}` : '',
      `${cls.member_count ?? 0} HS`,
    ]
      .filter(Boolean)
      .join(' · ');

    listEl.appendChild(
      h(
        'div',
        { className: 'kv-compact-row' },
        h(
          'div',
          { style: { minWidth: 0, flex: 1 } },
          h('div', { className: 'kv-compact-title' }, `Lớp ${cls.name}`),
          h('div', { className: 'kv-app-meta', style: { margin: 0 } }, meta)
        ),
        reqBtn
      )
    );
  }
}

/**
 * Thẻ tìm lớp trong trường kèm thanh lọc Khối (Tất cả / 10 / 11 / 12) và ô tìm kiếm không dấu.
 */
function buildClassSearchCard(classes, me, { sb, onRequested, registerCleanup }) {
  let activeGrade = 'all';

  const listEl = h('div', { className: 'kv-compact-list' });
  const searchBox = createSearchInputBox({
    placeholder: 'Tìm tên lớp hoặc giáo viên chủ nhiệm...',
    ariaLabel: 'Tìm tên lớp hoặc giáo viên chủ nhiệm',
    onInput: () => redraw(),
  });

  const redraw = () =>
    paintClassList(listEl, classes, {
      gradeKey: activeGrade,
      query: searchBox.input.value,
      me,
      sb,
      onRequested,
    });

  const gradeTabs = createSlidingTabs({
    items: GRADE_FILTER_ITEMS,
    activeKey: activeGrade,
    ariaLabel: 'Lọc lớp theo khối',
    className: 'is-full',
    onChange: (nextKey) => {
      activeGrade = nextKey || 'all';
      redraw();
    },
  });
  registerCleanup?.(() => gradeTabs.destroy());

  redraw();

  return h(
    'div',
    { className: 'kv-app-card' },
    h('h3', { className: 'kv-app-card-title' }, 'Tìm lớp trong trường'),
    h('div', { className: 'kv-app-stack', style: { marginTop: '10px' } }, gradeTabs.element, searchBox.element, listEl)
  );
}

/* ---------- Điều phối hiển thị dùng chung ---------- */

/**
 * Dựng khu vực Trường học vào container đích.
 * @param {HTMLElement} container
 * @param {{ onJoinedByCode?: (data?: object) => void, onStateChanged?: () => void }} [opts]
 */
export async function renderSchoolSection(container, opts = {}) {
  const { onJoinedByCode = null, onStateChanged = null } = opts;
  const token = nextRenderToken(container);
  clearEl(container);

  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) {
    container.appendChild(renderStateBox('error', 'Bạn cần đăng nhập trước.'));
    return;
  }

  const has05b = await probeSchema05b(sb);
  if (isStaleRender(container, token)) return;
  if (!has05b) {
    container.appendChild(renderStateBox('empty', 'Tính năng trường học hiện chưa khả dụng.'));
    return;
  }

  const reloadSelf = () => {
    if (typeof onStateChanged === 'function') onStateChanged();
    else renderSchoolSection(container, opts);
  };

  if (me.schoolId) {
    container.appendChild(buildCurrentSchoolBar(me, { sb, onStateChanged: reloadSelf }));
    return;
  }

  container.appendChild(renderStateBox('loading', 'Đang tải danh sách trường...'));
  const { schools, pendingReq } = await fetchSchoolMembershipData(sb, me.id);
  if (isStaleRender(container, token)) return;

  await swapLoadingToContent(container, () => {
    if (isStaleRender(container, token)) return;
    const onJoined = (data) => {
      if (typeof onJoinedByCode === 'function') onJoinedByCode(data);
      else reloadSelf();
    };

    container.appendChild(buildSchoolCodeCard(me, { sb, onJoined }));

    if (pendingReq) {
      const pendingSchool = schools.find((s) => s.id === pendingReq.school_id);
      container.appendChild(buildPendingSchoolCard(pendingSchool?.name, { sb, onStateChanged: reloadSelf }));
    } else {
      container.appendChild(buildSchoolSearchCard(schools, me, { sb, onRequested: reloadSelf }));
    }

    container.appendChild(
      h('p', { className: 'kv-app-meta' }, 'Hoặc gửi email cho quản lý trường để được thêm trực tiếp.')
    );
  });
}

/**
 * Dựng khu vực Lớp học vào container đích (chỉ hoạt động khi tài khoản đã thuộc trường).
 * @param {HTMLElement} container
 * @param {{ onJoinedByCode?: (data?: object) => void, onStateChanged?: () => void, registerCleanup?: (fn: () => void) => void }} [opts]
 */
export async function renderClassSection(container, opts = {}) {
  const { onJoinedByCode = null, onStateChanged = null, registerCleanup = null } = opts;
  const token = nextRenderToken(container);
  clearEl(container);

  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me || !me.schoolId) return;

  const has05b = await probeSchema05b(sb);
  if (isStaleRender(container, token)) return;
  if (!has05b) {
    container.appendChild(renderStateBox('empty', 'Tính năng lớp học hiện chưa khả dụng.'));
    return;
  }

  const reloadSelf = () => {
    if (typeof onStateChanged === 'function') onStateChanged();
    else renderClassSection(container, opts);
  };

  const studentClasses = getStudentClasses(me);
  if (studentClasses.length > 0) {
    for (const cls of studentClasses) {
      container.appendChild(buildCurrentClassCard(cls, { sb, onStateChanged: reloadSelf }));
    }
    return;
  }

  container.appendChild(renderStateBox('loading', 'Đang tải danh sách lớp...'));
  const { pendingReq, classes, listError } = await fetchClassMembershipData(sb, me.id, me.schoolId);
  if (isStaleRender(container, token)) return;

  await swapLoadingToContent(container, () => {
    if (isStaleRender(container, token)) return;
    const onJoined = (data) => {
      if (typeof onJoinedByCode === 'function') onJoinedByCode(data);
      else reloadSelf();
    };

    if (pendingReq) {
      container.appendChild(buildPendingClassCard(pendingReq, { sb, onStateChanged: reloadSelf }));
    }

    container.appendChild(buildClassCodeCard(me, { sb, onJoined }));

    if (!pendingReq && !listError) {
      container.appendChild(
        buildClassSearchCard(classes, me, {
          sb,
          onRequested: reloadSelf,
          registerCleanup,
        })
      );
    }

    container.appendChild(
      h('p', { className: 'kv-app-meta' }, 'Hoặc gửi email cho giáo viên chủ nhiệm để được thêm vào lớp.')
    );
  });
}

/**
 * Dựng tiêu đề nhóm card trên trang Trường & Lớp học.
 */
function buildSectionCardShell(iconFn, title, bodyEl) {
  return h(
    'section',
    { className: 'kv-shell-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-shell-card-head' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconFn()),
      h('div', null, h('h3', { className: 'kv-shell-card-title' }, title))
    ),
    bodyEl
  );
}

/**
 * Dựng toàn bộ nội dung quản lý Trường & Lớp học (trang con Cá nhân và hộp thoại mở trực tiếp):
 * - Chưa thuộc trường: chỉ hiển thị bảng tham gia trường.
 * - Đã thuộc trường: hiển thị 1 thanh thông tin trường ở trên và bảng lớp học ngay bên dưới.
 * @param {HTMLElement} container
 * @param {{ framed?: boolean, registerCleanup?: (fn: () => void) => void }} [opts]
 */
export async function renderSchoolClassManager(container, opts = {}) {
  const { framed = true, registerCleanup = null } = opts;
  const localCleanups = [];

  const runLocalCleanups = () => {
    while (localCleanups.length > 0) {
      try {
        localCleanups.pop()?.();
      } catch {
        // Bỏ qua lỗi dọn tài nguyên
      }
    }
  };

  registerCleanup?.(runLocalCleanups);

  const trackCleanup = (fn) => {
    if (typeof fn === 'function') localCleanups.push(fn);
  };

  const redraw = async () => {
    const token = nextRenderToken(container);
    runLocalCleanups();
    clearEl(container);

    const sb = window.KV_SB;
    const me = getMe();
    if (!sb || !me) {
      container.appendChild(renderStateBox('error', 'Bạn cần đăng nhập trước.'));
      return;
    }

    const has05b = await probeSchema05b(sb);
    if (isStaleRender(container, token)) return;
    if (!has05b) {
      container.appendChild(renderStateBox('empty', 'Tính năng trường và lớp học hiện chưa khả dụng.'));
      return;
    }

    if (!me.schoolId) {
      const schoolBody = h('div', { className: 'kv-app-stack' });
      container.appendChild(framed ? buildSectionCardShell(iconSchool, 'Tham gia trường học', schoolBody) : schoolBody);
      await renderSchoolSection(schoolBody, { onStateChanged: redraw });
      return;
    }

    const schoolBar = buildCurrentSchoolBar(me, { sb, onStateChanged: redraw, shellCard: framed });
    const classBody = h('div', { className: 'kv-app-stack' });
    const classTitle = getStudentClasses(me).length > 0 ? 'Lớp học của bạn' : 'Tham gia lớp học';

    if (framed) {
      container.append(schoolBar, buildSectionCardShell(iconClass, classTitle, classBody));
    } else {
      container.append(schoolBar, classBody);
    }

    await renderClassSection(classBody, {
      onStateChanged: redraw,
      registerCleanup: trackCleanup,
    });
  };

  await redraw();
}
