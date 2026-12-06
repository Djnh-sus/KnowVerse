// src/ui/user-picker.js — Ô tìm kiếm tài khoản theo Email HOẶC Tên hiển thị (dùng chung cho Admin, Trường, Lớp).
import { getMe } from '../app/session.js';
import { translateError } from '../app/errors.js';
import { isMissingSchemaError } from '../app/capabilities.js';
import { h, clearEl } from './dom.js';

export async function searchUsersByQuery(query, { schoolId = null, preferSchoolId = null, onlyTeachers = false } = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  const q = String(query || '').trim();
  if (!sb || q.length < 2) return [];

  const prioritySchool = preferSchoolId || schoolId || null;

  // 1. Admin: ưu tiên admin_search_users (có đủ role, banned_at, created_at và email đầy đủ)
  if (me?.isAdmin) {
    const { data, error } = await sb.rpc('admin_search_users', { p_query: q });
    if (!error && Array.isArray(data)) {
      const list = data
        .filter((u) => (!schoolId || u.school_id === schoolId) && (!onlyTeachers || u.is_teacher))
        .map((u) => ({
          id: u.user_id || u.id,
          email: u.email || '',
          display_name: u.display_name || 'Thành viên',
          avatar_path: u.avatar_path || null,
          role: u.role || 'user',
          is_teacher: Boolean(u.is_teacher),
          school_id: u.school_id || null,
          banned_at: u.banned_at || null,
          created_at: u.created_at || null,
        }));
      // Bổ sung avatar_path theo lô nếu RPC admin_search_users không trả cột avatar_path
      const missingAvtIds = list.filter((u) => !u.avatar_path && u.id).map((u) => u.id);
      if (missingAvtIds.length) {
        const { data: avtRows } = await sb.from('profiles').select('id, avatar_path').in('id', missingAvtIds);
        if (Array.isArray(avtRows)) {
          const avtById = new Map(avtRows.map((r) => [r.id, r.avatar_path || null]));
          for (const u of list) {
            if (!u.avatar_path && avtById.has(u.id)) u.avatar_path = avtById.get(u.id);
          }
        }
      }
      if (prioritySchool) {
        list.sort((a, b) => {
          const ra = a.school_id === prioritySchool ? 0 : !a.school_id ? 1 : 2;
          const rb = b.school_id === prioritySchool ? 0 : !b.school_id ? 1 : 2;
          return ra - rb;
        });
      }
      return list;
    }
  }

  // 2. GV quản lý trường / GVCN / GVBM: staff_search_users (06d: tìm theo tên hoặc đúng email, ưu tiên cùng trường / chưa có trường)
  const staffRes = await sb.rpc('staff_search_users', { p_query: q, p_school: prioritySchool });
  if (!staffRes.error && Array.isArray(staffRes.data)) {
    return staffRes.data
      .filter((u) => (!schoolId || u.school_id === schoolId) && (!onlyTeachers || u.is_teacher))
      .map((u) => ({
        id: u.user_id || u.id,
        email: u.email || '',
        display_name: u.display_name || 'Thành viên',
        avatar_path: u.avatar_path || null,
        role: u.role || 'user',
        is_teacher: Boolean(u.is_teacher),
        school_id: u.school_id || null,
        banned_at: u.banned_at || null,
      }));
  }

  // 3. Fallback profiles khi chưa bật staff_search_users
  if (staffRes.error && !isMissingSchemaError(staffRes.error) && !me?.isAdmin) {
    // Vẫn tiếp tục fallback profiles
  }

  let qb = sb
    .from('profiles')
    .select('id, display_name, avatar_path, role, is_teacher, school_id, banned_at')
    .ilike('display_name', `%${q}%`)
    .order('display_name')
    .range(0, 19);

  if (schoolId) qb = qb.eq('school_id', schoolId);
  if (onlyTeachers) qb = qb.eq('is_teacher', true);

  const { data: rows, error: pErr } = await qb;
  if (pErr) throw pErr;
  return (rows || []).map((u) => ({
    id: u.id,
    email: '',
    display_name: u.display_name || 'Thành viên',
    avatar_path: u.avatar_path || null,
    role: u.role || 'user',
    is_teacher: Boolean(u.is_teacher),
    school_id: u.school_id || null,
    banned_at: u.banned_at || null,
  }));
}

export function createUserPicker({
  placeholder = 'Nhập email hoặc tên tài khoản (ít nhất 2 ký tự)...',
  schoolId = null,
  preferSchoolId = null,
  onlyTeachers = false,
  actionLabel = 'Chọn',
  onSelect,
} = {}) {
  const input = h('input', {
    type: 'search',
    className: 'kv-app-input',
    placeholder,
  });
  const hint = h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Gõ ít nhất 2 ký tự (email hoặc tên hiển thị).');
  const resultsEl = h('div', { className: 'kv-compact-list' });
  const wrap = h('div', { className: 'kv-app-stack' }, input, hint, resultsEl);

  let timer = 0;
  let seq = 0;

  async function runSearch() {
    const q = input.value.trim();
    clearEl(resultsEl);
    if (q.length < 2) {
      hint.textContent = 'Gõ ít nhất 2 ký tự (email hoặc tên hiển thị).';
      return;
    }
    const mySeq = ++seq;
    hint.textContent = 'Đang tìm tài khoản...';
    try {
      const users = await searchUsersByQuery(q, { schoolId, preferSchoolId, onlyTeachers });
      if (mySeq !== seq) return;
      clearEl(resultsEl);
      if (!users.length) {
        hint.textContent = 'Không tìm thấy tài khoản nào khớp.';
        return;
      }
      hint.textContent = `Tìm thấy ${users.length} tài khoản:`;
      const badgeByUser = new Map();
      if (window.KV_SB && users.length > 0) {
        try {
          const { data: bRows } = await window.KV_SB.rpc('list_user_role_badges', {
            p_users: users.map((x) => x.id).filter(Boolean),
            p_school: schoolId || null,
          });
          for (const br of bRows || []) {
            if (br?.user_id && Array.isArray(br.badges)) {
              badgeByUser.set(br.user_id, br.badges);
            }
          }
        } catch {
          // Bỏ qua nếu chưa có hàm
        }
      }

      if (mySeq !== seq) return;
      for (const u of users) {
        const pickBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: async () => {
              pickBtn.disabled = true;
              try {
                await onSelect?.(u);
              } finally {
                pickBtn.disabled = false;
              }
            },
          },
          actionLabel
        );

        const roleBadges = badgeByUser.get(u.id) || [];
        const tags = roleBadges.length
          ? roleBadges.slice(0, 3).map((b) => b.label)
          : [
              u.role === 'admin' ? 'Admin Web' : '',
              u.is_teacher ? 'Giáo viên' : '',
              u.banned_at ? 'Đã khóa' : '',
            ].filter(Boolean);

        const initial = (Array.from(String(u.display_name || 'T').trim())[0] || 'T').toUpperCase();
        const miniAvt = h('span', { className: 'kv-user-mini-avatar', 'aria-hidden': 'true' }, initial);
        if (u.avatar_path && window.KV_PROFILE?.resolveAvatarUrl) {
          const mountImg = (url) => {
            clearEl(miniAvt);
            const img = h('img', { src: url, alt: u.display_name || '' });
            img.onerror = () => {
              clearEl(miniAvt);
              miniAvt.textContent = initial;
            };
            miniAvt.appendChild(img);
          };
          const syncUrl = window.KV_PROFILE.getCachedAvatarUrlSync?.(u.avatar_path);
          if (syncUrl) {
            mountImg(syncUrl);
          } else {
            window.KV_PROFILE.resolveAvatarUrl(u.avatar_path)
              .then((url) => {
                if (url && miniAvt.isConnected) mountImg(url);
              })
              .catch(() => {});
          }
        }

        const avtBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-avatar-btn',
            title: `Xem hồ sơ ${u.display_name || 'thành viên'}`,
            onClick: (e) => {
              e.stopPropagation();
              if (u.id) window.KV_CONTENT?.openPublicProfile?.(u.id, u.display_name);
            },
          },
          miniAvt
        );

        resultsEl.appendChild(
          h(
            'div',
            { className: 'kv-compact-row' },
            h(
              'div',
              { style: { minWidth: 0, flex: 1, display: 'flex', alignItems: 'center', gap: '10px' } },
              avtBtn,
              h(
                'div',
                { style: { minWidth: 0, flex: 1 } },
                h(
                  'div',
                  { className: 'kv-compact-title' },
                  u.display_name,
                  tags.length ? ` · ${tags.join(' · ')}` : ''
                ),
                u.email ? h('div', { className: 'kv-app-meta', style: { margin: 0 } }, u.email) : null
              )
            ),
            pickBtn
          )
        );
      }
    } catch (err) {
      if (mySeq !== seq) return;
      hint.textContent = translateError(err);
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(runSearch, 400);
  });

  return {
    element: wrap,
    input,
    clear() {
      input.value = '';
      clearEl(resultsEl);
      hint.textContent = 'Gõ ít nhất 2 ký tự (email hoặc tên hiển thị).';
    },
    destroy() {
      clearTimeout(timer);
    },
  };
}
