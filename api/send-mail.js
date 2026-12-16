// api/send-mail.js — Endpoint đẩy hàng đợi mail_outbox (được gọi tự động sau nộp/duyệt bài hoặc qua Cron).
import { sendJson, getSupabaseAdmin, resolveSiteUrl, authorizeCronOrUser } from './_server-utils.js';
import { processMailOutbox } from './_mail-worker.js';

export default async function handler(req, res) {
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
  const { isCronAuthorized } = auth;

  try {
    const result = await processMailOutbox(admin, {
      maxBatch: isCronAuthorized ? 20 : 10,
      siteUrl: resolveSiteUrl(req),
    });
    return sendJson(res, 200, { ok: true, ...result });
  } catch {
    return sendJson(res, 500, { error: 'mail_worker_failed' });
  }
}
