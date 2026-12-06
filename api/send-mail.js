// api/send-mail.js — Endpoint đẩy hàng đợi mail_outbox (được gọi tự động sau nộp/duyệt bài hoặc qua Cron).
import crypto from 'node:crypto';
import { sendJson, isSameOrigin, getSupabaseAdmin, extractBearer, resolveSiteUrl } from './_server-utils.js';
import { processMailOutbox } from './_mail-worker.js';

function timingSafeEquals(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export default async function handler(req, res) {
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
  }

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
