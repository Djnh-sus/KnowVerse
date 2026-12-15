// api/push.js — Endpoint Web Push: trả VAPID public key (GET), đẩy hàng đợi push_outbox hoặc gửi thông báo thử (POST).
import crypto from 'node:crypto';
import { sendJson, isSameOrigin, readJsonBody, getSupabaseAdmin, extractBearer } from './_server-utils.js';
import { getVapidConfig, processPushOutbox, sendTestPushToUser } from './_push-worker.js';

function timingSafeEquals(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const cfg = getVapidConfig();
    return sendJson(res, 200, {
      configured: Boolean(cfg),
      publicKey: cfg ? cfg.publicKey : null,
    });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return sendJson(res, 500, { error: 'server_misconfigured' });
  }

  const cronSecret = (process.env.MAIL_CRON_SECRET || '').trim();
  const providedCron = (req.headers?.['x-cron-secret'] || extractBearer(req) || '').trim();
  const isCronAuthorized = Boolean(cronSecret && providedCron && timingSafeEquals(cronSecret, providedCron));

  let authUser = null;
  if (!isCronAuthorized) {
    if (!isSameOrigin(req)) {
      return sendJson(res, 403, { error: 'forbidden_origin' });
    }
    const token = extractBearer(req);
    if (!token) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    authUser = who.user;
  }

  const bodyRes = await readJsonBody(req, 8 * 1024);
  if (bodyRes.error) {
    return sendJson(res, 400, { error: bodyRes.error });
  }
  const action = String(bodyRes.data?.action || 'flush').trim().toLowerCase();

  try {
    if (action === 'test') {
      if (!authUser?.id) {
        return sendJson(res, 401, { error: 'unauthorized' });
      }
      const testRes = await sendTestPushToUser(admin, authUser.id);
      return sendJson(res, testRes.ok ? 200 : 400, testRes);
    }

    const result = await processPushOutbox(admin, {
      maxBatch: isCronAuthorized ? 40 : 20,
    });
    return sendJson(res, 200, { ok: true, ...result });
  } catch {
    return sendJson(res, 500, { error: 'push_worker_failed' });
  }
}
