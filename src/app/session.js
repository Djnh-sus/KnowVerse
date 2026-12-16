// src/app/session.js — Quản lý phiên người dùng, vai trò và cờ quyền (cache 0ms tức thời + đồng bộ 1 lượt Promise.all).
import { showToast } from '../ui/toast.js';
import { isMissingSchemaError, setCapability } from './capabilities.js';

const ME_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let currentMe = null;
let currentAuthUser = null;
let loadSeq = 0;
let pendingPromise = null;
const listeners = new Set();

function meCacheKey(uid) {
  return `kv_me_cache_v3_${uid}`;
}

function readCachedMe(uid) {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(meCacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.id !== uid) return null;
    const cachedAt = Number(parsed._cachedAt);
    if (!Number.isFinite(cachedAt) || Date.now() - cachedAt > ME_CACHE_TTL_MS) {
      localStorage.removeItem(meCacheKey(uid));
      return null;
    }
    return parsed;
  } catch {
    // Bỏ qua nếu bộ nhớ cục bộ bị khóa
  }
  return null;
}

function writeCachedMe(me) {
  if (!me?.id || me._isFallback) return;
  try {
    localStorage.removeItem(`kv_me_cache_v2_${me.id}`);
    const { _fromCache, _isFallback, _cachedAt, ...cleanMe } = me;
    localStorage.setItem(
      meCacheKey(me.id),
      JSON.stringify({ ...cleanMe, _cachedAt: Date.now() })
    );
  } catch {
    // Bỏ qua
  }
}

function removeCachedMe(uid) {
  if (!uid) return;
  try {
    localStorage.removeItem(`kv_me_cache_v2_${uid}`);
    localStorage.removeItem(meCacheKey(uid));
  } catch {
    // Bỏ qua
  }
}

function buildMeSignature(me) {
  if (!me?.id) return '';
  const sortStr = (arr) => (Array.isArray(arr) ? arr.filter(Boolean).map(String).sort() : []);
  const normClasses = Array.isArray(me.classes)
    ? me.classes
        .filter(Boolean)
        .map(
          (c) =>
            `${c.class_id || ''}:${c.school_id || ''}:${c.name || ''}:${c.grade_id ?? ''}:${c.my_role || ''}:${c.subject_id || ''}:${c.is_archived ? 1 : 0}`
        )
        .sort()
    : [];
  const normSchoolSubEntries = Array.isArray(me.schoolSubjectEntries)
    ? me.schoolSubjectEntries
        .filter(Boolean)
        .map((r) => `${r.school_id || ''}:${r.subject_id || ''}`)
        .sort()
    : [];
  const normBadges = Array.isArray(me.roleBadges)
    ? me.roleBadges
        .filter(Boolean)
        .map((b) => `${b.kind || ''}:${b.label || ''}`)
    : [];
  const normScopes = Array.isArray(me.scopes)
    ? me.scopes
        .filter(Boolean)
        .map((s) => `${s.scope || ''}:${s.scope_id || ''}:${s.name || ''}:${s.grade_id ?? ''}`)
    : null;

  return JSON.stringify({
    id: me.id,
    name: me.name || '',
    email: me.email || '',
    avatarPath: me.avatarPath || null,
    bio: me.bio ?? null,
    role: me.role || 'user',
    provider: me.provider || 'email',
    isAdmin: Boolean(me.isAdmin),
    isTeacher: Boolean(me.isTeacher),
    schoolId: me.schoolId || null,
    schoolName: me.schoolName || null,
    managedSchoolIds: sortStr(me.managedSchoolIds),
    managedSubjectIds: sortStr(me.managedSubjectIds),
    schoolSubjectIds: sortStr(me.schoolSubjectIds),
    schoolSubjectEntries: normSchoolSubEntries,
    classes: normClasses,
    roleBadges: normBadges,
    scopes: normScopes,
    pendingReviewCount: typeof me.pendingReviewCount === 'number' ? me.pendingReviewCount : null,
    isSchoolManager: Boolean(me.isSchoolManager),
    isSchoolSubjectManager: Boolean(me.isSchoolSubjectManager),
    canAdmin: Boolean(me.canAdmin),
    canManageSchool: Boolean(me.canManageSchool),
    canReview: Boolean(me.canReview),
    canTeachClass: Boolean(me.canTeachClass),
    hasManageMenu: Boolean(me.hasManageMenu),
  });
}

function emitMe(me, { skipCacheWrite = false, skipIfUnchanged = false } = {}) {
  const prevMe = currentMe;
  const prevSig = prevMe ? buildMeSignature(prevMe) : '';
  const nextSig = me ? buildMeSignature(me) : '';

  currentMe = me;
  window.KV_ME = me;
  if (me?.id && !me._fromCache && !me._isFallback && !skipCacheWrite) {
    writeCachedMe(me);
  }

  if (me && window.KnowVersePortal?.state?.user && window.KnowVersePortal.state.user.id === me.id) {
    Object.assign(window.KnowVersePortal.state.user, {
      name: me.name,
      email: me.email || window.KnowVersePortal.state.user.email || '',
      provider: me.provider || window.KnowVersePortal.state.user.provider || 'email',
      role: me.role,
      avatarPath: me.avatarPath,
      isTeacher: me.isTeacher,
      schoolId: me.schoolId,
      schoolName: me.schoolName,
    });
    window.KnowVersePortal?.syncTopAccount?.(window.KnowVersePortal.state.user);
  }

  // Nếu dữ liệu vừa nạp từ mạng giống hệt bản cache đã emit trước đó (và không thiếu dữ liệu nền DB cũ),
  // chỉ âm thầm cập nhật currentMe / gỡ _fromCache để tránh bắn lặp lại toàn bộ listeners gây bão nạp dữ liệu.
  const needsFreshLegacyHydration =
    Boolean(prevMe?._fromCache) &&
    Boolean(me && !me._fromCache) &&
    (
      !(Array.isArray(me.scopes) && me.scopes.length > 0) ||
      (Boolean(me.canReview) && typeof me.pendingReviewCount !== 'number')
    );

  const canSkipListeners =
    skipIfUnchanged &&
    Boolean(prevMe?.id && me?.id && prevMe.id === me.id) &&
    !prevMe._isFallback &&
    !me._isFallback &&
    !needsFreshLegacyHydration &&
    prevSig === nextSig;

  if (canSkipListeners) return;

  for (const fn of listeners) {
    try {
      fn(me);
    } catch (err) {
      console.error('[KV_SESSION] listener error:', err);
    }
  }
  window.dispatchEvent(new CustomEvent('kv:me', { detail: me }));
}

function clearSession() {
  const prevId = currentMe?.id || currentAuthUser?.id || null;
  loadSeq += 1;
  currentAuthUser = null;
  pendingPromise = null;
  if (prevId) removeCachedMe(prevId);
  emitMe(null);
}

function buildSessionMeObject(authUser, raw) {
  const uid = authUser.id;
  const profile = raw?.profile || null;
  const schoolName = raw?.schoolName ?? profile?.school_name ?? profile?.schools?.name ?? null;
  const managedSchoolIds = Array.isArray(raw?.managedSchoolIds)
    ? raw.managedSchoolIds.filter(Boolean)
    : [];
  const managedSubjectIds = Array.isArray(raw?.managedSubjectIds)
    ? raw.managedSubjectIds.filter(Boolean)
    : [];
  const schoolSubjectEntries = Array.isArray(raw?.schoolSubjectEntries)
    ? raw.schoolSubjectEntries.filter((r) => r && r.subject_id)
    : [];

  const classes = Array.isArray(raw?.classes) ? raw.classes.slice() : [];
  const seenClassRoleKeys = new Set(
    classes.map((c) => `${c?.class_id || ''}:${c?.my_role || ''}:${c?.subject_id || ''}`)
  );
  const myDisplayName = profile?.display_name || authUser.name || null;

  if (Array.isArray(raw?.homeroomClasses)) {
    for (const c of raw.homeroomClasses) {
      if (!c?.id || c.is_archived) continue;
      const key = `${c.id}:homeroom:`;
      if (seenClassRoleKeys.has(key)) continue;
      seenClassRoleKeys.add(key);
      classes.push({
        class_id: c.id,
        school_id: c.school_id,
        name: c.name,
        grade_id: c.grade_id,
        homeroom_name: myDisplayName,
        is_archived: Boolean(c.is_archived),
        my_role: 'homeroom',
        subject_id: null,
      });
    }
  }

  if (Array.isArray(raw?.classSubTeachers)) {
    for (const row of raw.classSubTeachers) {
      const c = row?.classes;
      if (!row?.class_id || !c || c.is_archived) continue;
      const key = `${row.class_id}:subject_teacher:${row.subject_id || ''}`;
      if (seenClassRoleKeys.has(key)) continue;
      seenClassRoleKeys.add(key);
      classes.push({
        class_id: row.class_id,
        school_id: c.school_id,
        name: c.name,
        grade_id: c.grade_id,
        homeroom_name: null,
        is_archived: Boolean(c.is_archived),
        my_role: 'subject_teacher',
        subject_id: row.subject_id || null,
      });
    }
  }

  const studentClasses = classes.filter((c) => c && c.my_role === 'student');
  const managedClasses = classes.filter(
    (c) => c && (c.my_role === 'homeroom' || c.my_role === 'subject_teacher')
  );
  const roleBadges = Array.isArray(raw?.roleBadges) ? raw.roleBadges : [];
  const scopes = Array.isArray(raw?.scopes) && raw.scopes.length > 0 ? raw.scopes : null;
  const pendingReviewCount =
    typeof raw?.pendingReviewCount === 'number' ? raw.pendingReviewCount : null;

  const schoolSubjectIds = [...new Set(schoolSubjectEntries.map((r) => r.subject_id))];
  const isAdmin = (profile?.role || authUser.role) === 'admin';
  const isTeacher = Boolean(profile?.is_teacher);
  const schoolId = profile?.school_id || null;

  const canAdmin = isAdmin;
  const isSchoolManager = managedSchoolIds.length > 0;
  const isSchoolSubjectManager = schoolSubjectEntries.length > 0;
  // Tách biệt chặt chẽ: Admin Web không tự động mở mục Quản lý trường hay Lớp của tôi nếu không được gán trực tiếp
  const canManageSchool = isSchoolManager;
  const canTeachClass = managedClasses.length > 0;
  const canReview =
    isAdmin ||
    managedSubjectIds.length > 0 ||
    isSchoolSubjectManager ||
    isSchoolManager ||
    canTeachClass;
  const hasManageMenu =
    canAdmin || isSchoolManager || isSchoolSubjectManager || canTeachClass || canReview;

  return {
    id: uid,
    name: profile?.display_name || authUser.name || 'Bạn',
    email: authUser.email || '',
    avatarPath: profile?.avatar_path ?? authUser.avatarPath ?? null,
    bio: profile?.bio ?? null,
    role: profile?.role || authUser.role || 'user',
    createdAt: profile?.created_at ?? authUser.createdAt ?? null,
    provider: authUser.provider || 'email',
    isAdmin,
    isTeacher,
    schoolId,
    schoolName,
    managedSchoolIds,
    managedSubjectIds,
    schoolSubjectIds,
    schoolSubjectEntries,
    classes,
    studentClasses,
    managedClasses,
    roleBadges,
    scopes,
    pendingReviewCount,
    isSchoolManager,
    isSchoolSubjectManager,
    canAdmin,
    canManageSchool,
    canReview,
    canTeachClass,
    hasManageMenu,
    _fromCache: false,
  };
}

async function handleBannedAccount(uid) {
  removeCachedMe(uid);
  showToast('Tài khoản của bạn đang bị khóa.', 4500);
  try {
    await window.KV_AUTH?.signOut?.();
  } catch (err) {
    console.error('[KV_SESSION] signOut banned user error:', err);
  }
  return { __banned: true };
}

async function fetchMeViaBootstrapRpc(sb, authUser) {
  const { data, error } = await sb.rpc('my_bootstrap_session');
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  if (!data || typeof data !== 'object') return null;

  setCapability('schema05b', true);
  if (data.banned || data.profile?.banned_at) {
    return handleBannedAccount(authUser.id);
  }

  return buildSessionMeObject(authUser, {
    profile: data.profile || null,
    schoolName: data.profile?.school_name || null,
    managedSchoolIds: Array.isArray(data.managed_school_ids) ? data.managed_school_ids : [],
    managedSubjectIds: Array.isArray(data.managed_subject_ids) ? data.managed_subject_ids : [],
    schoolSubjectEntries: Array.isArray(data.school_subject_entries) ? data.school_subject_entries : [],
    classes: Array.isArray(data.classes) ? data.classes : [],
    homeroomClasses: Array.isArray(data.homeroom_classes) ? data.homeroom_classes : [],
    classSubTeachers: Array.isArray(data.class_subject_teachers) ? data.class_subject_teachers : [],
    roleBadges: Array.isArray(data.role_badges) ? data.role_badges : [],
    scopes: Array.isArray(data.scopes) ? data.scopes : null,
    pendingReviewCount: typeof data.pending_review_count === 'number' ? data.pending_review_count : 0,
  });
}

async function fetchMeFromSupabase(authUser) {
  const sb = window.KV_SB;
  if (!sb || !authUser?.id) return null;

  const uid = authUser.id;

  // Ưu tiên 1 chặng mạng duy nhất qua my_bootstrap_session(), tự fallback về luồng cũ nếu DB chưa có hàm
  try {
    const fastMe = await fetchMeViaBootstrapRpc(sb, authUser);
    if (fastMe) return fastMe;
  } catch (err) {
    if (!isMissingSchemaError(err)) {
      console.warn('[KV_SESSION] Bootstrap RPC lỗi, chuyển sang luồng dự phòng:', err);
    }
  }

  // Luồng dự phòng cho DB cũ: chạy song song trong 1 lượt Promise.all
  const [
    profileFullRes,
    schoolManagersRes,
    subjectManagersRes,
    schoolSubjectsRes,
    classesRes,
    badgesRes,
    homeroomClassesRes,
    classSubTeachersRes,
  ] = await Promise.all([
    sb
      .from('profiles')
      .select(
        'id, display_name, avatar_path, role, is_teacher, school_id, banned_at, bio, created_at, schools!profiles_school_id_fkey(name)'
      )
      .eq('id', uid)
      .maybeSingle(),
    sb.from('school_managers').select('school_id').eq('user_id', uid),
    sb.from('subject_managers').select('subject_id').eq('user_id', uid),
    sb.from('school_subject_teachers').select('school_id, subject_id').eq('teacher_id', uid),
    sb.rpc('my_classes'),
    sb.rpc('list_user_role_badges', { p_users: [uid], p_school: null }),
    sb
      .from('classes')
      .select('id, school_id, name, grade_id, is_archived')
      .eq('homeroom_teacher_id', uid)
      .eq('is_archived', false),
    sb
      .from('class_subject_teachers')
      .select('class_id, subject_id, classes(id, school_id, name, grade_id, is_archived)')
      .eq('teacher_id', uid),
  ]);

  let profile = null;
  let schoolName = null;

  if (!profileFullRes.error) {
    setCapability('schema05b', true);
    profile = profileFullRes.data || null;
    schoolName = profile?.schools?.name || null;
  } else if (isMissingSchemaError(profileFullRes.error)) {
    const basicRes = await sb
      .from('profiles')
      .select('id, display_name, avatar_path, role, created_at')
      .eq('id', uid)
      .maybeSingle();
    if (basicRes.error) throw basicRes.error;
    profile = basicRes.data || null;
  } else {
    throw profileFullRes.error;
  }

  if (profile?.banned_at) {
    return handleBannedAccount(uid);
  }

  if (!schoolName && profile?.school_id) {
    const { data: sData } = await sb.from('schools').select('name').eq('id', profile.school_id).maybeSingle();
    schoolName = sData?.name || null;
  }

  return buildSessionMeObject(authUser, {
    profile,
    schoolName,
    managedSchoolIds: Array.isArray(schoolManagersRes.data)
      ? schoolManagersRes.data.map((r) => r.school_id)
      : [],
    managedSubjectIds: Array.isArray(subjectManagersRes.data)
      ? subjectManagersRes.data.map((r) => r.subject_id)
      : [],
    schoolSubjectEntries: Array.isArray(schoolSubjectsRes.data) ? schoolSubjectsRes.data : [],
    classes: Array.isArray(classesRes.data) ? classesRes.data : [],
    homeroomClasses: !homeroomClassesRes?.error && Array.isArray(homeroomClassesRes.data)
      ? homeroomClassesRes.data
      : [],
    classSubTeachers: !classSubTeachersRes?.error && Array.isArray(classSubTeachersRes.data)
      ? classSubTeachersRes.data
      : [],
    roleBadges: !badgesRes?.error && Array.isArray(badgesRes?.data) && Array.isArray(badgesRes.data[0]?.badges)
      ? badgesRes.data[0].badges
      : [],
    scopes: null,
    pendingReviewCount: null,
  });
}

async function loadSession(authUser, { preferCache = true } = {}) {
  if (!authUser || !authUser.id) {
    clearSession();
    return null;
  }
  currentAuthUser = authUser;
  const seq = ++loadSeq;

  // Phát ngay bản cache (0ms) để mở Cài đặt / Menu / Avatar không bao giờ phải chờ mạng
  if (preferCache && (!currentMe || currentMe.id !== authUser.id)) {
    const cached = readCachedMe(authUser.id);
    if (cached) {
      emitMe({
        ...cached,
        email: authUser.email || cached.email || '',
        provider: authUser.provider || cached.provider || 'email',
        _fromCache: true,
      });
    }
  }

  const task = (async () => {
    try {
      const me = await fetchMeFromSupabase(authUser);
      if (seq !== loadSeq) return currentMe;
      if (!me || me.__banned) {
        emitMe(null);
        return null;
      }
      emitMe(me, { skipIfUnchanged: Boolean(preferCache) });
      return me;
    } catch (err) {
      if (seq !== loadSeq) return currentMe;
      console.error('[KV_SESSION] Lỗi nạp phiên:', err);
      if (currentMe && currentMe.id === authUser.id) return currentMe;
      const fallbackMe = {
        id: authUser.id,
        name: authUser.name || 'Bạn',
        email: authUser.email || '',
        avatarPath: authUser.avatarPath || null,
        bio: null,
        role: authUser.role || 'user',
        createdAt: authUser.createdAt || null,
        provider: authUser.provider || 'email',
        isAdmin: authUser.role === 'admin',
        isTeacher: false,
        schoolId: null,
        schoolName: null,
        managedSchoolIds: [],
        managedSubjectIds: [],
        schoolSubjectIds: [],
        schoolSubjectEntries: [],
        classes: [],
        studentClasses: [],
        managedClasses: [],
        roleBadges: authUser.role === 'admin' ? [{ kind: 'admin', label: 'Admin Web' }] : [],
        isSchoolManager: false,
        isSchoolSubjectManager: false,
        canAdmin: authUser.role === 'admin',
        canManageSchool: false,
        canReview: authUser.role === 'admin',
        canTeachClass: false,
        hasManageMenu: authUser.role === 'admin',
        _isFallback: true,
      };
      emitMe(fallbackMe, { skipCacheWrite: true });
      return fallbackMe;
    }
  })();

  pendingPromise = task;
  return task;
}

export function getMe() {
  return currentMe;
}

export function dedupeMyStudentClasses(me) {
  const rows = Array.isArray(me?.studentClasses)
    ? me.studentClasses
    : Array.isArray(me?.classes)
      ? me.classes.filter((r) => r && r.my_role === 'student')
      : [];
  const map = new Map();
  for (const r of rows) {
    if (!r?.class_id || r.my_role !== 'student' || map.has(r.class_id)) continue;
    map.set(r.class_id, {
      class_id: r.class_id,
      school_id: r.school_id,
      name: r.name,
      grade_id: r.grade_id,
      is_archived: Boolean(r.is_archived),
    });
  }
  return Array.from(map.values());
}

/**
 * Tải danh sách quản lý trường kèm thông tin profiles theo 2 bước độc lập,
 * tránh lỗi PostgREST khi FK giữa school_managers và profiles khác tên hoặc trỏ auth.users.
 */
export async function fetchSchoolManagersWithProfiles(sb, { schoolId = null, limit = 300 } = {}) {
  if (!sb) return { data: [], error: null };
  let q = sb.from('school_managers').select('school_id, user_id');
  if (schoolId) q = q.eq('school_id', schoolId);
  if (limit > 0) q = q.range(0, limit - 1);

  const { data: rows, error } = await q;
  if (error) return { data: null, error };

  const list = Array.isArray(rows) ? rows : [];
  const userIds = [...new Set(list.map((r) => r?.user_id).filter(Boolean))];
  const profileMap = new Map();
  if (userIds.length > 0) {
    const { data: profiles, error: pErr } = await sb
      .from('profiles')
      .select('id, display_name, avatar_path')
      .in('id', userIds);
    if (pErr) return { data: null, error: pErr };
    for (const p of profiles || []) {
      if (p?.id) profileMap.set(p.id, p);
    }
  }

  return {
    data: list.map((r) => ({ ...r, profiles: profileMap.get(r.user_id) || null })),
    error: null,
  };
}

export function refreshSession() {
  if (!currentAuthUser) return Promise.resolve(null);
  return loadSession(currentAuthUser, { preferCache: false });
}

export function waitForMe() {
  if (currentMe) return Promise.resolve(currentMe);
  if (pendingPromise) return pendingPromise;
  return Promise.resolve(currentMe);
}

export function onMeChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function initSession() {
  window.KV_ME = null;
  window.KV_SESSION = {
    getMe,
    refreshSession,
    waitForMe,
    onMeChange,
  };

  window.addEventListener('kv:auth', (e) => {
    const authUser = e?.detail || null;
    if (!authUser) {
      clearSession();
      return;
    }
    loadSession(authUser, { preferCache: true });
  });
}
