// Edge Function `delete-account`: xóa vĩnh viễn tài khoản người dùng theo chính sách ẩn danh (06d).
// - Xác thực JWT từ header Authorization.
// - Yêu cầu { confirm: true } và đã xác nhận mật khẩu trong 5 phút gần nhất (action_confirmations).
// - Gọi _delete_account_prepare(user.id) để xóa bài riêng tư/nháp và ẩn danh bài đã duyệt công khai.
// - Dọn ảnh đại diện (nếu có) trong bucket `avatars`, sau đó gọi auth.admin.deleteUser(user.id).
// Triển khai với verify_jwt = false (hàm tự xác thực JWT bên trong giống confirm-action).
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  try {
    const url = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !serviceKey) return json(500, { error: 'server_misconfigured' });

    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return json(401, { error: 'unauthorized' });

    const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    const admin = createClient(url, serviceKey, noSession);
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) return json(401, { error: 'unauthorized' });
    const user = who.user;

    let body: { confirm?: unknown };
    try {
      body = await req.json();
    } catch {
      return json(400, { error: 'bad_request' });
    }
    if (body?.confirm !== true) {
      return json(400, { error: 'bad_request' });
    }

    // Kiểm tra đã xác nhận mật khẩu trong 5 phút gần đây
    const { data: confRow, error: confErr } = await admin
      .from('action_confirmations')
      .select('confirmed_until')
      .eq('user_id', user.id)
      .maybeSingle();

    if (confErr) return json(500, { error: 'server_error' });
    const untilMs = confRow?.confirmed_until ? new Date(confRow.confirmed_until).getTime() : 0;
    if (!untilMs || untilMs <= Date.now()) {
      return json(403, { error: 'confirmation_required' });
    }

    // Lấy avatar_path trước khi xóa tài khoản để dọn file trong bucket avatars
    const { data: prof } = await admin
      .from('profiles')
      .select('avatar_path, role')
      .eq('id', user.id)
      .maybeSingle();

    if (prof?.role === 'admin') {
      return json(403, { error: 'admin_cannot_delete' });
    }

    // Chuẩn bị dữ liệu theo chính sách ẩn danh (06d)
    const { data: prepData, error: prepErr } = await admin.rpc('_delete_account_prepare', {
      p_user: user.id,
    });
    if (prepErr) {
      const msg = String(prepErr.message || '');
      if (msg.includes('admin_cannot_delete')) {
        return json(403, { error: 'admin_cannot_delete' });
      }
      return json(500, { error: 'server_error' });
    }

    // Dọn ảnh đại diện (không chặn xóa nếu file không tồn tại)
    if (prof?.avatar_path && typeof prof.avatar_path === 'string') {
      await admin.storage.from('avatars').remove([prof.avatar_path]).catch(() => {});
    }

    // Xóa tài khoản khỏi auth.users (cascade xóa profiles và bảng con)
    const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
    if (delErr) {
      return json(500, { error: 'server_error' });
    }

    return json(200, {
      ok: true,
      deleted_contributions: prepData?.deleted_contributions ?? 0,
      kept_anonymous: prepData?.kept_anonymous ?? 0,
    });
  } catch (_e) {
    return json(500, { error: 'server_error' });
  }
}

Deno.serve(handle);
