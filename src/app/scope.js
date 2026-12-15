// src/app/scope.js — Quản lý bộ chọn Phạm vi (Cộng đồng / Trường / Lớp) từ my_scopes(), đồng bộ 2 chiều với 3D & Nhẹ.
import { getMe, onMeChange } from './session.js';
import { probeSchema05b } from './capabilities.js';
import { h } from '../ui/dom.js';

const KV_SCOPE_STORAGE_KEY = 'kv_scope';
const UI_SCOPE_STORAGE_KEY = 'knowverse_search_scope';

const TYPE_TO_UI = { public: 'chung', school: 'truong', class: 'lop' };
const UI_TO_TYPE = { chung: 'public', truong: 'school', lop: 'class' };

let availableScopes = [{ scope: 'public', scope_id: null, name: 'Cộng đồng', grade_id: null }];
let activeScope = { type: 'public', id: null, name: 'Cộng đồng', gradeId: null, schoolId: null };
let syncingUi = false;
const scopeListeners = new Set();
const extraScopeSelectCleanups = [];

function readSavedScope() {
  try {
    const raw = localStorage.getItem(KV_SCOPE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && ['public', 'school', 'class'].includes(parsed.type)) {
        return { type: parsed.type, id: parsed.id || null };
      }
    }
    const legacyUi = localStorage.getItem(UI_SCOPE_STORAGE_KEY);
    if (legacyUi && UI_TO_TYPE[legacyUi]) {
      return { type: UI_TO_TYPE[legacyUi], id: null };
    }
  } catch {
    // Bỏ qua lỗi đọc storage
  }
  return { type: 'public', id: null };
}

function writeSavedScope(scopeObj) {
  try {
    localStorage.setItem(KV_SCOPE_STORAGE_KEY, JSON.stringify({ type: scopeObj.type, id: scopeObj.id || null }));
    localStorage.setItem(UI_SCOPE_STORAGE_KEY, TYPE_TO_UI[scopeObj.type] || 'chung');
  } catch {
    // Bỏ qua
  }
}

function getSchoolScopes() {
  return availableScopes.filter((s) => s.scope === 'school' && s.scope_id);
}

function getClassScopes() {
  return availableScopes.filter((s) => s.scope === 'class' && s.scope_id);
}

function resolveSchoolIdForClass(classId, me) {
  if (!classId) return me?.schoolId || null;
  const found = me?.classes?.find((c) => c.class_id === classId);
  return found?.school_id || me?.schoolId || null;
}

function normalizeSelection(desired) {
  const me = getMe();
  const type = desired?.type || 'public';
  const reqId = desired?.id || null;

  if (type === 'school') {
    const schools = getSchoolScopes();
    const match = (reqId && schools.find((s) => s.scope_id === reqId)) || schools[0];
    if (match) {
      return {
        type: 'school',
        id: match.scope_id,
        name: match.name || 'Trường học',
        gradeId: null,
        schoolId: match.scope_id,
      };
    }
  }

  if (type === 'class') {
    const classes = getClassScopes();
    const match = (reqId && classes.find((c) => c.scope_id === reqId)) || classes[0];
    if (match) {
      return {
        type: 'class',
        id: match.scope_id,
        name: match.name || 'Lớp học',
        gradeId: match.grade_id || null,
        schoolId: resolveSchoolIdForClass(match.scope_id, me),
      };
    }
  }

  return {
    type: 'public',
    id: null,
    name: 'Cộng đồng',
    gradeId: null,
    schoolId: null,
  };
}

function pushScopeToDualUI() {
  const schools = getSchoolScopes();
  const classes = getClassScopes();

  const chosenSchool =
    (activeScope.type === 'school' && schools.find((s) => s.scope_id === activeScope.id)) ||
    (activeScope.schoolId && schools.find((s) => s.scope_id === activeScope.schoolId)) ||
    schools[0] ||
    null;

  const chosenClass =
    (activeScope.type === 'class' && classes.find((c) => c.scope_id === activeScope.id)) ||
    classes[0] ||
    null;

  const ctx = {
    school: chosenSchool ? { id: chosenSchool.scope_id, name: chosenSchool.name } : null,
    classInfo: chosenClass ? { id: chosenClass.scope_id, name: chosenClass.name, gradeId: chosenClass.grade_id } : null,
  };

  const uiKey = TYPE_TO_UI[activeScope.type] || 'chung';

  syncingUi = true;
  try {
    if (window.KnowVerse3D?.setScopeContext) {
      window.KnowVerse3D.setScopeContext(ctx, { silent: true });
      window.KnowVerse3D.setSearchScope?.(uiKey, { silent: true });
    }
    if (window.LiteApp?.setScopeContext) {
      window.LiteApp.setScopeContext(ctx, { silent: true });
      window.LiteApp.setSearchScope?.(uiKey, { silent: true });
    }
    enhancePopoversWithMultiSelect();
  } finally {
    syncingUi = false;
  }
}

function clearExtraScopeSelects() {
  while (extraScopeSelectCleanups.length > 0) {
    const cleanup = extraScopeSelectCleanups.pop();
    try {
      cleanup();
    } catch {
      // Bỏ qua lỗi dọn dẹp
    }
  }
}

function buildInlineScopeAccordion({ label, options, value, ariaLabel, onChange }) {
  const current = options.find((o) => o.value === value) || options[0];
  let open = false;

  const listEl = h(
    'div',
    { className: 'kv-scope-sublist', hidden: true, role: 'listbox', 'aria-label': ariaLabel },
    options.map((opt) =>
      h(
        'button',
        {
          type: 'button',
          role: 'option',
          'aria-selected': String(opt.value === value),
          className: `kv-scope-subopt${opt.value === value ? ' is-selected' : ''}`,
          onClick: (e) => {
            e.stopPropagation();
            open = false;
            listEl.hidden = true;
            headBtn.setAttribute('aria-expanded', 'false');
            wrap.classList.remove('is-open');
            if (opt.value !== value) onChange(opt.value);
          },
        },
        opt.label
      )
    )
  );

  const headBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-scope-subhead',
      'aria-expanded': 'false',
      'aria-label': ariaLabel,
      onClick: (e) => {
        e.stopPropagation();
        open = !open;
        listEl.hidden = !open;
        headBtn.setAttribute('aria-expanded', String(open));
        wrap.classList.toggle('is-open', open);
      },
    },
    h('span', { className: 'kv-scope-sublabel' }, `${label}: `, h('strong', null, current?.label || '')),
    h('span', { className: 'kv-scope-subchev', 'aria-hidden': 'true' }, '▾')
  );

  const wrap = h(
    'div',
    {
      className: 'kv-scope-extra-ctrl kv-scope-subbox',
      onClick: (e) => e.stopPropagation(),
      onPointerdown: (e) => e.stopPropagation(),
    },
    headBtn,
    listEl
  );
  return wrap;
}

function mountExtraScopeSelect(anchorEl, { label, options, value, ariaLabel, onChange }) {
  if (!anchorEl) return;
  const el = buildInlineScopeAccordion({ label, options, value, ariaLabel, onChange });
  anchorEl.after(el);
  extraScopeSelectCleanups.push(() => el.remove());
}

function enhancePopoversWithMultiSelect() {
  clearExtraScopeSelects();
  const schools = getSchoolScopes();
  const classes = getClassScopes();

  const targets = [
    { root: document.querySelector('#subjectFinder .kv-finder-popover'), mode: '3d' },
    { root: document.querySelector('#liteGradePopover'), mode: 'lite' },
  ];

  for (const { root } of targets) {
    if (!root) continue;
    root.querySelectorAll('.kv-scope-extra-ctrl').forEach((el) => el.remove());

    // Giữ nguyên 100% bố cục popover gốc khi chỉ có 0-1 trường/lớp; chỉ hiện ô đổi nhanh khi có >= 2 trường hoặc >= 2 lớp
    if (activeScope.type === 'school' && schools.length > 1) {
      mountExtraScopeSelect(root.querySelector('.kv-finder-school-card, .lite-school-card'), {
        label: 'Đổi trường',
        options: schools.map((s) => ({ value: s.scope_id, label: s.name })),
        value: activeScope.id,
        ariaLabel: 'Chọn trường hiển thị',
        onChange: (val) => setScope({ type: 'school', id: val }),
      });
    }

    if (activeScope.type === 'class' && classes.length > 1) {
      mountExtraScopeSelect(root.querySelector('.kv-finder-class-card, .lite-class-card'), {
        label: 'Đổi lớp',
        options: classes.map((c) => ({
          value: c.scope_id,
          label: c.grade_id ? `Lớp ${c.name} (Khối ${c.grade_id})` : `Lớp ${c.name}`,
        })),
        value: activeScope.id,
        ariaLabel: 'Chọn lớp hiển thị',
        onChange: (val) => setScope({ type: 'class', id: val }),
      });
    }
  }
}

function emitScopeChange() {
  const detail = { ...activeScope };
  for (const fn of scopeListeners) {
    try {
      fn(detail);
    } catch (err) {
      console.error('[KV_SCOPE] listener error:', err);
    }
  }
  window.dispatchEvent(new CustomEvent('kv:scope', { detail }));
}

let reloadScopesInflight = null;

function applyAvailableScopes(rows) {
  availableScopes =
    Array.isArray(rows) && rows.length > 0
      ? rows
      : [{ scope: 'public', scope_id: null, name: 'Cộng đồng', grade_id: null }];

  const saved = readSavedScope();
  activeScope = normalizeSelection(saved);
  writeSavedScope(activeScope);
  pushScopeToDualUI();
  emitScopeChange();
  return activeScope;
}

export async function reloadScopes() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) {
    return applyAvailableScopes(null);
  }

  if (reloadScopesInflight) return reloadScopesInflight;

  reloadScopesInflight = (async () => {
    const has05b = await probeSchema05b(sb);
    if (has05b) {
      const { data, error } = await sb.rpc('my_scopes');
      if (!error && Array.isArray(data) && data.length > 0) {
        return applyAvailableScopes(data);
      }
    }
    return applyAvailableScopes(null);
  })().finally(() => {
    reloadScopesInflight = null;
  });

  return reloadScopesInflight;
}

export function getScope() {
  return { ...activeScope };
}

export function getAvailableScopeRows() {
  return availableScopes.map((r) => ({ ...r }));
}

export function getScopeKey(scope = activeScope) {
  if (!scope || scope.type === 'public') return 'public';
  return `${scope.type}:${scope.id || 'none'}`;
}

export function setScope(nextSelection) {
  const prevKey = getScopeKey(activeScope);
  activeScope = normalizeSelection(nextSelection);
  writeSavedScope(activeScope);
  pushScopeToDualUI();
  if (getScopeKey(activeScope) !== prevKey) {
    emitScopeChange();
  }
  return { ...activeScope };
}

export function onScopeChange(fn) {
  if (typeof fn !== 'function') return () => {};
  scopeListeners.add(fn);
  return () => scopeListeners.delete(fn);
}

export function syncScopeToMountedMode() {
  pushScopeToDualUI();
}

function syncScopesFromMe(me) {
  if (!me) {
    applyAvailableScopes(null);
    return;
  }
  if (Array.isArray(me.scopes) && me.scopes.length > 0) {
    applyAvailableScopes(me.scopes);
    return;
  }
  if (!me._fromCache) {
    reloadScopes();
  }
}

export function initScope() {
  onMeChange((me) => {
    syncScopesFromMe(me);
  });

  // Nhận thay đổi khi người dùng bấm chọn Chung / Trường / Lớp từ popover 3D hoặc Nhẹ
  window.addEventListener('knowverse:scopechange', (e) => {
    if (syncingUi) return;
    const uiKey = e?.detail?.key || 'chung';
    const nextType = UI_TO_TYPE[uiKey] || 'public';
    const nextId =
      nextType === 'school'
        ? e?.detail?.school?.id || activeScope.schoolId || null
        : nextType === 'class'
          ? e?.detail?.classInfo?.id || activeScope.id || null
          : null;
    setScope({ type: nextType, id: nextId });
  });

  window.KV_SCOPE = {
    getScope,
    getScopeKey,
    getAvailableScopeRows,
    setScope,
    reloadScopes,
    syncScopeToMountedMode,
    onScopeChange,
  };

  const initialMe = getMe();
  if (initialMe) {
    syncScopesFromMe(initialMe);
  }
}
