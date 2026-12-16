// src/app/study-data/queries.js — Truy vấn Supabase cho Khối, Môn, Bài học, Bài đóng góp đã duyệt và Bài giao lớp.
import { isMissingSchemaError } from '../capabilities.js';

let gradesSynced = false;
let gradesSyncPromise = null;

export function resetGradesSyncCache() {
  gradesSynced = false;
}

// Đồng bộ trạng thái mở/đóng của các khối lớp từ DB (cache 1 lần mỗi phiên).
export async function syncGradesFromDb(sb, { force = false } = {}) {
  const SD = typeof window !== 'undefined' ? window.StudyData : null;
  if (!sb || !SD || !Array.isArray(SD.GRADES)) return;
  if (gradesSynced && !force) return;
  if (gradesSyncPromise && !force) return gradesSyncPromise;

  const task = (async () => {
    try {
      const { data, error } = await sb.from('grades').select('id, name, is_open').order('id');
      if (error || !Array.isArray(data) || !data.length) return;
      for (const row of data) {
        const target = SD.GRADES.find((g) => g.grade === Number(row.id));
        if (target) {
          target.active = Boolean(row.is_open);
          target.status = row.is_open ? 'Đang mở' : 'Sắp mở';
        }
      }
      gradesSynced = true;
    } finally {
      if (gradesSyncPromise === task) gradesSyncPromise = null;
    }
  })();

  gradesSyncPromise = task;
  return task;
}

// Nạp danh sách môn theo khối; ưu tiên cột full_name/màu/visuals (06k) và dự phòng về schema 05b/cũ.
export async function fetchSubjectsForScope(sb, gradeId, has05b) {
  let subjectRows = [];
  let subjectQueryFailed = false;

  if (has05b) {
    const res06 = await sb
      .from('subjects')
      .select('id, grade_id, name, full_name, slug, sort, is_hidden, school_id, color_light, color_dark, visuals')
      .eq('grade_id', gradeId)
      .order('sort', { ascending: true });
    if (!res06.error && Array.isArray(res06.data)) {
      subjectRows = res06.data;
    } else if (res06.error && isMissingSchemaError(res06.error)) {
      const res05 = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, sort, is_hidden, school_id')
        .eq('grade_id', gradeId)
        .order('sort', { ascending: true });
      if (!res05.error && Array.isArray(res05.data)) {
        subjectRows = res05.data;
      } else {
        const fb = await sb
          .from('subjects')
          .select('id, grade_id, name, slug, sort')
          .eq('grade_id', gradeId)
          .order('sort', { ascending: true });
        if (fb.error) subjectQueryFailed = true;
        subjectRows = Array.isArray(fb.data) ? fb.data : [];
      }
    } else if (res06.error) {
      subjectQueryFailed = true;
    }
  } else {
    const fb = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, sort')
      .eq('grade_id', gradeId)
      .order('sort', { ascending: true });
    if (fb.error) subjectQueryFailed = true;
    subjectRows = Array.isArray(fb.data) ? fb.data : [];
  }

  return { subjectRows, subjectQueryFailed };
}

// Truy vấn môn được bật cho lớp theo nguyên tắc fail-closed: lỗi mạng phải trả failed=true để không lộ môn toàn trường.
export async function fetchClassSubjectsSafe(sb, scope, has05b) {
  if (!(has05b && scope?.type === 'class' && scope?.id)) {
    return { ok: true, allowedClassSubjectIds: null };
  }
  const csRes = await sb.from('class_subjects').select('subject_id').eq('class_id', scope.id);
  if (csRes?.error) {
    if (!isMissingSchemaError(csRes.error)) {
      console.warn('[KV_ADAPTER] Lỗi tải danh sách môn của lớp:', csRes.error);
      return { ok: false, error: csRes.error, allowedClassSubjectIds: null };
    }
    return { ok: true, allowedClassSubjectIds: null };
  }
  if (Array.isArray(csRes?.data)) {
    return { ok: true, allowedClassSubjectIds: new Set(csRes.data.map((r) => r.subject_id)) };
  }
  return { ok: true, allowedClassSubjectIds: new Set() };
}

export async function fetchLessonsForSubjects(sb, subjectIds) {
  if (!Array.isArray(subjectIds) || subjectIds.length === 0) return [];
  let res = await sb
    .from('lessons')
    .select('id, subject_id, school_id, title, slug, sort')
    .in('subject_id', subjectIds)
    .order('sort', { ascending: true });
  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('lessons')
      .select('id, subject_id, title, slug, sort')
      .in('subject_id', subjectIds)
      .order('sort', { ascending: true });
  }
  return Array.isArray(res.data) ? res.data : [];
}

function recordCardStats(statsById, cards) {
  for (const card of cards || []) {
    if (!card?.contribution_id) continue;
    statsById.set(card.contribution_id, {
      rating_avg: card.rating_avg != null ? Number(card.rating_avg) : null,
      rating_count: Number(card.rating_count || 0),
      my_stars: card.my_stars != null ? Number(card.my_stars) : 0,
      view_count: Number(card.view_count || 0),
    });
  }
}

async function attachContributionStats(sb, rows, scope, has05b) {
  const scopeIds = rows
    .filter((row) => row?.id && (!row.visibility || row.visibility === 'scope'))
    .map((row) => row.id);
  if (scopeIds.length === 0) return;

  const statsById = new Map();
  let batchOk = false;
  try {
    const batchRes = await sb.rpc('list_scope_contribution_stats', { p_contributions: scopeIds });
    if (!batchRes.error && Array.isArray(batchRes.data)) {
      batchOk = true;
      recordCardStats(statsById, batchRes.data);
    }
  } catch {
    batchOk = false;
  }

  if (!batchOk) {
    const pairMap = new Map();
    for (const row of rows) {
      const subId = row?.subject_id || row?.lessons?.subject_id;
      const kind = row?.kind;
      if (!subId || !kind) continue;
      if (row.visibility && row.visibility !== 'scope') continue;
      const key = `${subId}::${kind}`;
      if (!pairMap.has(key)) pairMap.set(key, { subjectId: subId, kind });
    }
    if (pairMap.size > 0) {
      const pScope = has05b ? scope?.type || 'public' : null;
      const pScopeId = has05b && scope?.type !== 'public' ? scope?.id || null : null;
      const cardResults = await Promise.all(
        Array.from(pairMap.values()).map(({ subjectId, kind }) =>
          Promise.resolve(
            sb.rpc('list_subject_contribution_cards', {
              p_subject: subjectId,
              p_kind: kind,
              p_scope: pScope,
              p_scope_id: pScopeId,
              p_unassigned_only: false,
            })
          ).catch(() => ({ data: null }))
        )
      );
      for (const r of cardResults) {
        if (!r?.error && Array.isArray(r?.data)) recordCardStats(statsById, r.data);
      }
    }
  }

  if (statsById.size === 0) return;
  for (const row of rows) {
    const st = statsById.get(row.id);
    if (!st) continue;
    row.rating_avg = st.rating_avg;
    row.rating_count = st.rating_count;
    row.my_stars = st.my_stars;
    row.view_count = st.view_count;
  }
}

export async function fetchPublishedContributionsForScope(sb, subjectIds, scope, has05b, me) {
  if (!Array.isArray(subjectIds) || subjectIds.length === 0) return [];
  let q = sb
    .from('contributions')
    .select(
      'id, subject_id, lesson_id, author_id, kind, scope, visibility, school_id, class_id, is_class_assignment, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name), revisions!revisions_contribution_id_fkey(id, title, reviewed_at)'
    )
    .in('subject_id', subjectIds)
    .eq('state', 'active')
    .eq('is_class_assignment', false)
    .not('published_revision_id', 'is', null)
    .order('created_at', { ascending: false });

  if (has05b) {
    q = q.eq('scope', scope?.type || 'public');
    if (scope?.type === 'school' && scope.id) q = q.eq('school_id', scope.id);
    if (scope?.type === 'class' && scope.id) q = q.eq('class_id', scope.id);
    if (me?.id) {
      q = q.or(`visibility.eq.scope,and(author_id.eq.${me.id},visibility.in.(unlisted,private))`);
    } else {
      q = q.eq('visibility', 'scope');
    }
  }

  let res = await q.range(0, 499);
  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('contributions')
      .select(
        'id, subject_id, lesson_id, author_id, kind, scope, school_id, class_id, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name), revisions!revisions_contribution_id_fkey(id, title, reviewed_at)'
      )
      .in('subject_id', subjectIds)
      .eq('state', 'active')
      .not('published_revision_id', 'is', null)
      .order('created_at', { ascending: false })
      .range(0, 499);
  }

  if (res.error) {
    console.error('[KV_ADAPTER] Lỗi tải danh sách bài đã duyệt:', res.error);
    return [];
  }
  const rows = (Array.isArray(res.data) ? res.data : []).filter((r) => !r?.is_class_assignment);
  if (rows.length > 0) {
    await attachContributionStats(sb, rows, scope, has05b);
  }
  return rows;
}

// Tải dữ liệu phạm vi Lớp: phân công GV bộ môn, bài giao lớp, GVCN và tài liệu tóm tắt/HTML do GV đăng trong lớp.
export async function fetchClassPostsForScope(sb, scope, subjectIds, has05b) {
  if (!(has05b && scope?.type === 'class' && scope?.id && Array.isArray(subjectIds) && subjectIds.length > 0)) {
    return null;
  }

  const fetchPosts = async () => {
    let res = await sb
      .from('class_posts')
      .select(
        'id, class_id, subject_id, author_id, kind, section, title, body, due_at, max_attempts, last_reminded_at, contribution_id, state, created_at'
      )
      .eq('class_id', scope.id)
      .eq('state', 'active')
      .in('subject_id', subjectIds)
      .order('created_at', { ascending: false })
      .range(0, 99);
    if (res.error && isMissingSchemaError(res.error)) {
      res = await sb
        .from('class_posts')
        .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
        .eq('class_id', scope.id)
        .eq('state', 'active')
        .in('subject_id', subjectIds)
        .order('created_at', { ascending: false })
        .range(0, 99);
    }
    return res;
  };

  const [teachersRes, postsRes, classRes, contribRes] = await Promise.all([
    sb
      .from('class_subject_teachers')
      .select('class_id, subject_id, teacher_id, profiles(display_name)')
      .eq('class_id', scope.id),
    fetchPosts(),
    sb.from('classes').select('id, homeroom_teacher_id').eq('id', scope.id).maybeSingle(),
    sb
      .from('contributions')
      .select(
        'id, subject_id, lesson_id, author_id, kind, scope, class_id, is_class_assignment, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name, is_teacher, role), revisions!revisions_contribution_id_fkey(id, title)'
      )
      .eq('scope', 'class')
      .eq('class_id', scope.id)
      .eq('state', 'active')
      .eq('visibility', 'scope')
      .eq('is_class_assignment', false)
      .in('kind', ['summary', 'artifact'])
      .not('published_revision_id', 'is', null)
      .order('created_at', { ascending: false })
      .range(0, 99),
  ]);

  return { teachersRes, postsRes, classRes, contribRes };
}
