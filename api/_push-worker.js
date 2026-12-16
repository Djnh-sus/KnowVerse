// api/_push-worker.js — Xử lý hàng đợi push_outbox và gửi Web Push qua VAPID (web-push).
import * as webPush from 'web-push';

const MAX_ATTEMPTS = 4;
const BATCH_CONCURRENCY = 5;

async function runInBatches(items, concurrency, workerFn) {
  const results = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    const settled = await Promise.allSettled(batch.map((item) => workerFn(item)));
    results.push(...settled);
  }
  return results;
}

export function getVapidConfig() {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:knowverse1225@gmail.com').trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

export function buildPushTargetUrl(linkRef) {
  if (!linkRef || typeof linkRef !== 'object') return '/';
  if (linkRef.type === 'class_post' && linkRef.post_id) {
    return `/bai/lop-${encodeURIComponent(String(linkRef.post_id))}`;
  }
  if (linkRef.type === 'revision' && linkRef.contribution_id) {
    return `/bai/${encodeURIComponent(String(linkRef.contribution_id))}`;
  }
  return '/';
}

export function buildPushPayload({ title, body, kind, linkRef }) {
  return {
    title: String(title || 'KnowVerse').slice(0, 120),
    body: String(body || '').slice(0, 240),
    kind: String(kind || 'general'),
    tag: `kv-${String(kind || 'general')}-${linkRef?.post_id || linkRef?.contribution_id || linkRef?.class_id || linkRef?.school_id || 'item'}`,
    url: buildPushTargetUrl(linkRef),
    linkRef: linkRef && typeof linkRef === 'object' ? linkRef : null,
  };
}

function configureWebPush(cfg) {
  webPush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
}

async function deliverToUserSubscriptions(admin, subs, payloadObj) {
  const payloadStr = JSON.stringify(payloadObj);
  let sentCount = 0;
  let lastErr = '';
  const staleIds = [];

  const settled = await runInBatches(subs, BATCH_CONCURRENCY, async (sub) => {
    const pushSub = {
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
    };
    try {
      await webPush.sendNotification(pushSub, payloadStr, { TTL: 86400 });
      return { ok: true, id: sub.id };
    } catch (err) {
      const statusCode = Number(err?.statusCode || 0);
      const errMsg = String(err?.message || `push_http_${statusCode || 'err'}`).slice(0, 260);
      return { ok: false, id: sub.id, stale: statusCode === 404 || statusCode === 410, errMsg };
    }
  });

  for (const r of settled) {
    if (r.status === 'fulfilled' && r.value?.ok) {
      sentCount += 1;
    } else if (r.status === 'fulfilled') {
      if (r.value?.errMsg) lastErr = r.value.errMsg;
      if (r.value?.stale && r.value?.id) staleIds.push(r.value.id);
    } else {
      lastErr = String(r.reason?.message || 'push_err').slice(0, 260);
    }
  }

  if (staleIds.length > 0) {
    await admin.from('push_subscriptions').delete().in('id', staleIds);
  }

  return { sentCount, staleRemoved: staleIds.length, lastErr };
}

export async function sendTestPushToUser(admin, userId) {
  const cfg = getVapidConfig();
  if (!cfg) return { ok: false, error: 'vapid_not_configured' };
  configureWebPush(cfg);

  const { data: subs, error } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId)
    .limit(12);

  if (error) return { ok: false, error: 'load_subscriptions_failed' };
  if (!Array.isArray(subs) || subs.length === 0) {
    return { ok: false, error: 'no_subscription' };
  }

  const payload = buildPushPayload({
    title: 'KnowVerse',
    body: 'Thiết bị này đã sẵn sàng nhận thông báo từ KnowVerse.',
    kind: 'test',
    linkRef: null,
  });

  const res = await deliverToUserSubscriptions(admin, subs, payload);
  return {
    ok: res.sentCount > 0,
    sent: res.sentCount,
    staleRemoved: res.staleRemoved,
    error: res.sentCount > 0 ? null : res.lastErr || 'delivery_failed',
  };
}

export async function processPushOutbox(admin, { maxBatch = 25 } = {}) {
  const cfg = getVapidConfig();
  if (!cfg) {
    return { configured: false, processed: 0, sent: 0, skipped: 0, failed: 0 };
  }
  configureWebPush(cfg);

  const { data: jobs, error: loadErr } = await admin
    .from('push_outbox')
    .select('id, user_id, kind, title, body, link_ref, attempts')
    .eq('status', 'pending')
    .lt('attempts', MAX_ATTEMPTS)
    .order('created_at', { ascending: true })
    .limit(maxBatch);

  if (loadErr || !Array.isArray(jobs) || jobs.length === 0) {
    return { configured: true, processed: 0, sent: 0, skipped: 0, failed: 0 };
  }

  const userIds = [...new Set(jobs.map((j) => j.user_id).filter(Boolean))];
  const subsByUser = new Map();
  if (userIds.length > 0) {
    const { data: allSubs } = await admin
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth')
      .in('user_id', userIds);

    for (const s of allSubs || []) {
      if (!subsByUser.has(s.user_id)) subsByUser.set(s.user_id, []);
      subsByUser.get(s.user_id).push(s);
    }
  }

  let processed = 0;
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  const processJob = async (job) => {
    // Khóa lạc quan từng bản ghi (giống _mail-worker.js) để 2 request /api/push song song không gửi trùng
    const curAttempts = Number(job.attempts || 0);
    const nextAttempts = curAttempts + 1;
    const { data: claimed } = await admin
      .from('push_outbox')
      .update({ attempts: nextAttempts })
      .eq('id', job.id)
      .eq('status', 'pending')
      .eq('attempts', curAttempts)
      .select('id');

    if (!Array.isArray(claimed) || claimed.length === 0) {
      return { claimed: false, outcome: 'none' };
    }

    const subs = subsByUser.get(job.user_id) || [];
    if (subs.length === 0) {
      await admin
        .from('push_outbox')
        .update({ status: 'skipped', last_error: 'no_subscription' })
        .eq('id', job.id);
      return { claimed: true, outcome: 'skipped' };
    }

    const payload = buildPushPayload({
      title: job.title,
      body: job.body,
      kind: job.kind,
      linkRef: job.link_ref,
    });

    const delivery = await deliverToUserSubscriptions(admin, subs, payload);

    if (delivery.sentCount > 0) {
      await admin
        .from('push_outbox')
        .update({
          status: 'sent',
          sent_at: new Date().toISOString(),
          last_error: null,
        })
        .eq('id', job.id);
      return { claimed: true, outcome: 'sent' };
    }

    const exhausted = nextAttempts >= MAX_ATTEMPTS;
    await admin
      .from('push_outbox')
      .update({
        status: exhausted ? 'failed' : 'pending',
        last_error: delivery.lastErr || 'delivery_failed',
      })
      .eq('id', job.id);
    return { claimed: true, outcome: 'failed' };
  };

  const settledJobs = await runInBatches(jobs, BATCH_CONCURRENCY, processJob);
  for (const r of settledJobs) {
    if (r.status === 'fulfilled') {
      if (!r.value?.claimed) continue;
      processed += 1;
      if (r.value.outcome === 'sent') sent += 1;
      else if (r.value.outcome === 'skipped') skipped += 1;
      else failed += 1;
    } else {
      processed += 1;
      failed += 1;
    }
  }

  return {
    configured: true,
    processed,
    sent,
    skipped,
    failed,
  };
}
