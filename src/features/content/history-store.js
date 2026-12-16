// src/features/content/history-store.js — Lưu & truy vấn lịch sử Đã xem, Yêu thích và Lịch sử làm Quiz.
import { getMe } from '../../app/session.js';
import { isMissingSchemaError, setCapability } from '../../app/capabilities.js';

function storageKey(prefix, uid) {
  return `kv_${prefix}_${uid || 'guest'}`;
}

function readJsonList(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, 60)));
  } catch {
    // Bỏ qua nếu đầy bộ nhớ
  }
}

export function recordLocalView(entry) {
  const me = getMe();
  if (!me?.id || !entry?.contributionId) return;
  const key = storageKey('views', me.id);
  const list = readJsonList(key).filter((x) => x.contributionId !== entry.contributionId);
  list.unshift({
    contributionId: entry.contributionId,
    revisionId: entry.revisionId || null,
    title: entry.title || 'Bài học',
    kind: entry.kind || 'knowledge',
    subjectName: entry.subjectName || '',
    lessonTitle: entry.lessonTitle || '',
    authorName: entry.authorName || '',
    viewedAt: new Date().toISOString(),
  });
  writeJsonList(key, list);
}

export async function fetchMyViewHistory() {
  const me = getMe();
  const sb = window.KV_SB;
  if (!me?.id) return [];

  if (sb) {
    const { data, error } = await sb.rpc('my_view_history', { p_limit: 30, p_offset: 0 });
    if (!error && Array.isArray(data)) {
      setCapability('ext06ViewHistory', true);
      return data.map((row) => ({
        contributionId: row.contribution_id,
        revisionId: row.revision_id || null,
        title: row.title || 'Bài học',
        kind: row.kind || 'knowledge',
        subjectName: row.subject_name || '',
        lessonTitle: row.lesson_title || '',
        viewedAt: row.last_day || row.viewed_at || null,
      }));
    }
    if (error && isMissingSchemaError(error)) {
      setCapability('ext06ViewHistory', false);
    }
  }

  return readJsonList(storageKey('views', me.id));
}

export function isLocalFavorite(contributionId) {
  const me = getMe();
  if (!me?.id || !contributionId) return false;
  return readJsonList(storageKey('favs', me.id)).some((x) => x.contributionId === contributionId);
}

export async function checkFavoriteStatus(contributionId) {
  const me = getMe();
  const sb = window.KV_SB;
  if (!me?.id || !contributionId) return false;
  if (sb) {
    const { data, error } = await sb
      .from('favorites')
      .select('contribution_id')
      .eq('user_id', me.id)
      .eq('contribution_id', contributionId)
      .maybeSingle();
    if (!error) {
      return Boolean(data?.contribution_id);
    }
  }
  return isLocalFavorite(contributionId);
}

export async function toggleFavoriteContribution(item) {
  const me = getMe();
  const sb = window.KV_SB;
  if (!me?.id || !item?.contributionId) return false;

  if (sb) {
    const { data, error } = await sb.rpc('toggle_favorite', { p_contribution: item.contributionId });
    if (!error && typeof data === 'boolean') {
      setCapability('ext06Favorites', true);
      syncLocalFav(me.id, item, data);
      return data;
    }
    if (error && isMissingSchemaError(error)) {
      setCapability('ext06Favorites', false);
    }
  }

  const next = !isLocalFavorite(item.contributionId);
  syncLocalFav(me.id, item, next);
  return next;
}

function syncLocalFav(uid, item, shouldKeep) {
  const key = storageKey('favs', uid);
  let list = readJsonList(key).filter((x) => x.contributionId !== item.contributionId);
  if (shouldKeep) {
    list.unshift({
      contributionId: item.contributionId,
      revisionId: item.revisionId || null,
      title: item.title || 'Bài học',
      kind: item.kind || 'knowledge',
      subjectName: item.subjectName || '',
      lessonTitle: item.lessonTitle || '',
      savedAt: new Date().toISOString(),
    });
  }
  writeJsonList(key, list);
}

export async function fetchMyQuizAttempts(limit = 25) {
  const me = getMe();
  const sb = window.KV_SB;
  if (!me?.id || !sb) return [];

  let res = await sb
    .from('quiz_attempts')
    .select(
      'id, lesson_id, subject_id, source, contribution_id, revision_id, question_count, correct_count, score, time_limit_sec, duration_sec, submitted_at, subjects(name, full_name, grade_id), lessons(title, subjects(name, full_name, grade_id))'
    )
    .eq('user_id', me.id)
    .order('submitted_at', { ascending: false })
    .range(0, Math.max(0, limit - 1));

  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('quiz_attempts')
      .select(
        'id, lesson_id, source, contribution_id, revision_id, question_count, correct_count, score, time_limit_sec, duration_sec, submitted_at, lessons(title, subjects(name, grade_id))'
      )
      .eq('user_id', me.id)
      .order('submitted_at', { ascending: false })
      .range(0, Math.max(0, limit - 1));
  }

  if (res.error || !Array.isArray(res.data)) return [];
  return res.data;
}
