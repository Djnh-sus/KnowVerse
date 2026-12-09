// src/app/session.js — Quản lý phiên người dùng, vai trò và cờ quyền (cache 0ms tức thời + đồng bộ 1 lượt Promise.all).
import { showToast } from '../ui/toast.js';
import { isMissingSchemaError, setCapability } from './capabilities.js';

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
    if (parsed && parsed.id === uid) return parsed;
  } catch {
    // Bỏ qua nếu bộ nhớ cục bộ bị khóa
  }
  return null;
}

function writeCachedMe(me) {
  if (!me?.id) return;
  try {
    localStorage.removeItem(`kv_me_cache_v2_${me.id}`);
    localStorage.setItem(meCacheKey(me.id), JSON.stringify(me));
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

function emitMe(me) {
  currentMe = me;
  window.KV_ME = me;
  if (me?.id) writeCachedMe(me);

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

async function fetchMeFromSupabase(authUser) {
  const sb = window.KV_SB;
  if (!sb || !authUser?.id) return null;

  const uid = authUser.id;

  // Chạy song song toàn bộ truy vấn trong 1 chặng mạng duy nhất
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
    removeCachedMe(uid);
    showToast('Tài khoản của bạn đang bị khóa.', 4500);
    try {
      await window.KV_AUTH?.signOut?.();
    } catch (err) {
      console.error('[KV_SESSION] signOut banned user error:', err);
    }
    return { __banned: true };
  }

  if (!schoolName && profile?.school_id) {
    const { data: sData } = await sb.from('schools').select('name').eq('id', profile.school_id).maybeSingle();
    schoolName = sData?.name || null;
  }

  const managedSchoolIds = Array.isArray(schoolManagersRes.data)
    ? schoolManagersRes.data.map((r) => r.school_id).filter(Boolean)
    : [];
  const managedSubjectIds = Array.isArray(subjectManagersRes.data)
    ? subjectManagersRes.data.map((r) => r.subject_id).filter(Boolean)
    : [];
  const schoolSubjectEntries = Array.isArray(schoolSubjectsRes.data)
    ? schoolSubjectsRes.data.filter((r) => r && r.subject_id)
    : [];
  const classes = Array.isArray(classesRes.data) ? classesRes.data.slice() : [];
  const seenClassRoleKeys = new Set(
    classes.map((c) => `${c?.class_id || ''}:${c?.my_role || ''}:${c?.subject_id || ''}`)
  );
  const myDisplayName = profile?.display_name || authUser.name || null;

  if (!homeroomClassesRes?.error && Array.isArray(homeroomClassesRes.data)) {
    for (const c of homeroomClassesRes.data) {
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

  if (!classSubTeachersRes?.error && Array.isArray(classSubTeachersRes.data)) {
    for (const row of classSubTeachersRes.data) {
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

  let roleBadges = [];
  if (!badgesRes?.error && Array.isArray(badgesRes?.data) && badgesRes.data[0]?.badges) {
    roleBadges = Array.isArray(badgesRes.data[0].badges) ? badgesRes.data[0].badges : [];
  }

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
    isSchoolManager,
    isSchoolSubjectManager,
    canAdmin,
    canManageSchool,
    canReview,
    canTeachClass,
    hasManageMenu,
  };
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
      emitMe(me);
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
      };
      emitMe(fallbackMe);
      return fallbackMe;
    }
  })();

  pendingPromise = task;
  return task;
}

export function getMe() {
  return currentMe;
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
