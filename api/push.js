// api/push.js — Endpoint Web Push: trả VAPID public key (GET), đẩy hàng đợi push_outbox hoặc gửi thông báo thử (POST).
import { sendJson, readJsonBody, getSupabaseAdmin, authorizeCronOrUser } from './_server-utils.js';
import { getVapidConfig, processPushOutbox, sendTestPushToUser } from './_push-worker.js';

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

  const auth = await authorizeCronOrUser(req, admin);
  if (!auth.ok) {
    return sendJson(res, auth.status, { error: auth.error });
  }
  const { isCronAuthorized, authUser } = auth;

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
