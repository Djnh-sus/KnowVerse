// Edge Function `confirm-action`: người dùng nhập lại mật khẩu để mở "xác nhận 5 phút"
// (cần cho submit_revision và delete_contribution của chính mình).
// Triển khai với verify_jwt = false.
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

type Begin = { locked: boolean; retry_after_sec?: number; attempt?: number };
type Fail = { locked: boolean; retry_after_sec?: number; attempts_left?: number };

export async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  try {
    const url = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = req.headers.get('apikey') || Deno.env.get('SUPABASE_ANON_KEY');
    if (!url || !serviceKey || !anonKey) return json(500, { error: 'server_misconfigured' });

    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return json(401, { error: 'unauthorized' });
    const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    const admin = createClient(url, serviceKey, noSession);
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) return json(401, { error: 'unauthorized' });
    const user = who.user;
    if (!user.email) return json(400, { error: 'no_email' });

    const hasPwRes = await admin.rpc('_has_password', { p_user: user.id });
    if (!hasPwRes.error && hasPwRes.data === false) {
      return json(409, { error: 'password_not_set' });
    }

    let password: unknown;
    try {
      ({ password } = await req.json());
    } catch {
      return json(400, { error: 'bad_request' });
    }
    if (typeof password !== 'string' || password.length < 1 || password.length > 256) {
      return json(400, { error: 'bad_request' });
    }

    const begin = await admin.rpc('_confirm_begin', { p_user: user.id });
    if (begin.error || !begin.data) return json(500, { error: 'server_error' });
    const b = begin.data as Begin;
    if (b.locked) return json(429, { error: 'locked', retry_after_sec: b.retry_after_sec ?? 900 });

    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    const verifier = createClient(url, anonKey, {
      ...noSession,
      global: { headers: ip ? { 'x-forwarded-for': ip } : {} },
    });
    const { error: pwErr } = await verifier.auth.signInWithPassword({ email: user.email, password });

    if (pwErr) {
      const wrong = pwErr.code === 'invalid_credentials' ||
        (pwErr.status === 400 && /invalid login credentials/i.test(pwErr.message ?? ''));
      if (!wrong) {
        await admin.rpc('_confirm_refund', { p_user: user.id });
        return json(503, { error: 'auth_unavailable' });
      }
      const fail = await admin.rpc('_confirm_fail', { p_user: user.id });
      if (fail.error || !fail.data) return json(500, { error: 'server_error' });
      const f = fail.data as Fail;
      if (f.locked) return json(429, { error: 'locked', retry_after_sec: f.retry_after_sec ?? 900 });
      return json(401, { error: 'wrong_password', attempts_left: f.attempts_left ?? 0 });
    }

    await verifier.auth.signOut({ scope: 'local' }).catch(() => {});

    const ok = await admin.rpc('_confirm_ok', { p_user: user.id });
    if (ok.error || !ok.data) return json(500, { error: 'server_error' });
    return json(200, { confirmed_until: ok.data });
  } catch (_e) {
    return json(500, { error: 'server_error' });
  }
}

Deno.serve(handle);
