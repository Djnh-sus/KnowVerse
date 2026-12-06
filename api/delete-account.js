// api/delete-account.js — Vercel Serverless Function xóa vĩnh viễn tài khoản theo chính sách ẩn danh (06d).
// Lưu ý bảo mật: không CORS mở, kiểm tra JWT thật, kiểm tra action_confirmations (xác nhận mật khẩu 5 phút).
import { sendJson, isSameOrigin, readJsonBody, getSupabaseAdmin, extractBearer } from './_server-utils.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: 'forbidden_origin' });
  }

  try {
    const admin = getSupabaseAdmin();
    if (!admin) {
      return sendJson(res, 500, { error: 'server_misconfigured' });
    }

    const token = extractBearer(req);
    if (!token) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }

    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    const user = who.user;

    const parsed = await readJsonBody(req, 4096);
    if (parsed.error) {
      return sendJson(res, 400, { error: parsed.error });
    }
    if (parsed.data?.confirm !== true) {
      return sendJson(res, 400, { error: 'bad_request' });
    }

    // Kiểm tra đã xác nhận mật khẩu trong 5 phút gần nhất
    const { data: confRow, error: confErr } = await admin
      .from('action_confirmations')
      .select('confirmed_until')
      .eq('user_id', user.id)
      .maybeSingle();

    if (confErr) {
      return sendJson(res, 500, { error: 'server_error' });
    }
    const untilMs = confRow?.confirmed_until ? new Date(confRow.confirmed_until).getTime() : 0;
    if (!untilMs || untilMs <= Date.now()) {
      return sendJson(res, 403, { error: 'confirmation_required' });
    }

    const { data: prof } = await admin
      .from('profiles')
      .select('avatar_path, role')
      .eq('id', user.id)
      .maybeSingle();

    if (prof?.role === 'admin') {
      return sendJson(res, 403, { error: 'admin_cannot_delete' });
    }

    const { data: prepData, error: prepErr } = await admin.rpc('_delete_account_prepare', {
      p_user: user.id,
    });
    if (prepErr) {
      const msg = String(prepErr.message || '');
      if (msg.includes('admin_cannot_delete')) {
        return sendJson(res, 403, { error: 'admin_cannot_delete' });
      }
      return sendJson(res, 500, { error: 'server_error' });
    }

    try {
      const paths = new Set();
      if (prof?.avatar_path && typeof prof.avatar_path === 'string') {
        paths.add(prof.avatar_path);
      }
      const listed = await admin.storage.from('avatars').list(user.id, { limit: 100 });
      for (const f of listed.data || []) {
        if (f?.name) paths.add(`${user.id}/${f.name}`);
      }
      if (paths.size > 0) {
        await admin.storage.from('avatars').remove([...paths]);
      }
    } catch {
      // Không chặn xóa tài khoản nếu dọn ảnh đại diện lỗi
    }

    const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
    if (delErr) {
      return sendJson(res, 500, { error: 'delete_failed' });
    }

    return sendJson(res, 200, {
      ok: true,
      deleted: true,
      deleted_contributions: prepData?.deleted_contributions ?? 0,
      kept_anonymous: prepData?.kept_anonymous ?? 0,
    });
  } catch {
    return sendJson(res, 500, { error: 'server_error' });
  }
}
