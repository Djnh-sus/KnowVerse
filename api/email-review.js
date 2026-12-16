// api/email-review.js — Xem trước và duyệt/từ chối bài đóng góp từ link email một lần (review_tokens).
// Luôn dùng POST JSON (không bao giờ duyệt qua GET để tránh bộ quét link email tự bấm).
import crypto from 'node:crypto';
import { sendJson, isSameOrigin, readJsonBody, getSupabaseAdmin, resolveSiteUrl } from './_server-utils.js';
import { processMailOutbox } from './_mail-worker.js';
import { processPushOutbox } from './_push-worker.js';

const TOKEN_RE = /^[a-f0-9]{64}$/i;

function hashToken(raw) {
  return crypto.createHash('sha256').update(raw.toLowerCase()).digest('hex');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: 'forbidden_origin' });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return sendJson(res, 500, { error: 'server_misconfigured' });
  }

  const parsed = await readJsonBody(req, 16 * 1024);
  if (parsed.error) {
    return sendJson(res, 400, { error: parsed.error });
  }

  const action = String(parsed.data?.action || '').trim();
  const rawToken = String(parsed.data?.token || '').trim();
  if (!['preview', 'review'].includes(action) || !TOKEN_RE.test(rawToken)) {
    return sendJson(res, 400, { error: 'token_invalid' });
  }

  try {
    const tokenHash = hashToken(rawToken);
    const { data: tokRow, error: tokErr } = await admin
      .from('review_tokens')
      .select('token_hash, revision_id, expires_at, used_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (tokErr) return sendJson(res, 500, { error: 'server_error' });
    if (!tokRow) return sendJson(res, 404, { error: 'token_invalid' });
    if (tokRow.used_at) return sendJson(res, 409, { error: 'token_used' });
    if (new Date(tokRow.expires_at).getTime() <= Date.now()) {
      return sendJson(res, 410, { error: 'token_expired' });
    }

    const { data: rev, error: revErr } = await admin
      .from('revisions')
      .select('id, contribution_id, rev_no, status, title, body, validation, has_errors, reviewer_id, submitted_at')
      .eq('id', tokRow.revision_id)
      .maybeSingle();

    if (revErr || !rev) return sendJson(res, 404, { error: 'not_found' });

    const { data: contrib } = await admin
      .from('contributions')
      .select('id, kind, scope, state, author_id, lesson_id, lessons(title, subjects(name, grade_id)), profiles!contributions_author_id_fkey(display_name)')
      .eq('id', rev.contribution_id)
      .maybeSingle();

    if (!contrib || contrib.state !== 'active') {
      return sendJson(res, 404, { error: 'not_found' });
    }

    if (action === 'preview') {
      let questions = [];
      if (contrib.kind === 'quiz') {
        const { data: qRows } = await admin
          .from('questions')
          .select('id, position, qtype, content, options, answer, explain, valid')
          .eq('revision_id', rev.id)
          .order('position', { ascending: true });
        questions = Array.isArray(qRows) ? qRows : [];
      }

      return sendJson(res, 200, {
        ok: true,
        revision: {
          id: rev.id,
          contribution_id: rev.contribution_id,
          rev_no: rev.rev_no,
          status: rev.status,
          title: rev.title,
          body: rev.body,
          validation: Array.isArray(rev.validation) ? rev.validation : [],
          has_errors: Boolean(rev.has_errors),
          submitted_at: rev.submitted_at,
          kind: contrib.kind,
          scope: contrib.scope || 'public',
          author_name: contrib.profiles?.display_name || 'Ẩn danh',
          lesson_title: contrib.lessons?.title || '',
          subject_name: contrib.lessons?.subjects?.name || '',
          grade_id: contrib.lessons?.subjects?.grade_id ?? null,
        },
        questions,
      });
    }

    // action === 'review'
    const approve = parsed.data?.approve;
    if (typeof approve !== 'boolean') {
      return sendJson(res, 400, { error: 'bad_request' });
    }
    const cleanNote = typeof parsed.data?.note === 'string' ? parsed.data.note.trim().slice(0, 1000) : '';
    if (!approve && !cleanNote) {
      return sendJson(res, 400, { error: 'note_required' });
    }
    if (rev.status !== 'pending') {
      return sendJson(res, 409, { error: 'already_reviewed', status: rev.status });
    }

    // Khóa lạc quan token để chống bấm đúp; hoàn nguyên used_at = null nếu _apply_review lỗi tạm thời
    const claimedAt = new Date().toISOString();
    const { data: usedRows, error: useErr } = await admin
      .from('review_tokens')
      .update({ used_at: claimedAt })
      .eq('token_hash', tokenHash)
      .is('used_at', null)
      .select('token_hash');

    if (useErr) return sendJson(res, 500, { error: 'server_error' });
    if (!Array.isArray(usedRows) || usedRows.length === 0) {
      return sendJson(res, 409, { error: 'token_used' });
    }

    const rollbackTokenClaim = async () => {
      try {
        await admin
          .from('review_tokens')
          .update({ used_at: null })
          .eq('token_hash', tokenHash)
          .eq('used_at', claimedAt);
      } catch {
        // Bỏ qua lỗi hoàn nguyên best-effort
      }
    };

    let applyErr = null;
    try {
      let reviewerId = rev.reviewer_id || null;
      if (!reviewerId || reviewerId === contrib.author_id) {
        let q = admin.from('profiles').select('id').eq('role', 'admin').limit(1);
        if (contrib.author_id) q = q.neq('id', contrib.author_id);
        const { data: adminProf } = await q.maybeSingle();
        reviewerId = adminProf?.id || rev.reviewer_id || null;
      }

      const rpcRes = await admin.rpc('_apply_review', {
        p_revision: rev.id,
        p_approve: approve,
        p_note: cleanNote || null,
        p_by: reviewerId,
      });
      applyErr = rpcRes?.error || null;
    } catch {
      await rollbackTokenClaim();
      return sendJson(res, 500, { error: 'server_error' });
    }

    if (applyErr) {
      const msg = String(applyErr.message || '');
      if (msg.includes('invalid_state')) {
        return sendJson(res, 409, { error: 'already_reviewed' });
      }
      await rollbackTokenClaim();
      if (msg.includes('note_required')) {
        return sendJson(res, 400, { error: 'note_required' });
      }
      return sendJson(res, 500, { error: 'server_error' });
    }

    // Đẩy ngay mail và Web Push kết quả duyệt cho tác giả (best-effort giới hạn ~5s để không gây 504 sau khi đã duyệt xong)
    const NOTIFY_TIMEOUT_MS = 5000;
    let notifyTimer = null;
    try {
      await Promise.race([
        Promise.allSettled([
          processMailOutbox(admin, {
            maxBatch: 5,
            siteUrl: resolveSiteUrl(req),
          }),
          processPushOutbox(admin, { maxBatch: 5 }),
        ]),
        new Promise((resolve) => {
          notifyTimer = setTimeout(resolve, NOTIFY_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (notifyTimer) clearTimeout(notifyTimer);
    }

    return sendJson(res, 200, { ok: true, approved: approve });
  } catch {
    return sendJson(res, 500, { error: 'server_error' });
  }
}
