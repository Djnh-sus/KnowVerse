// api/_convert/supabase-quota.js — Gọi RPC hạn mức AI, hoàn lượt best-effort và xác thực quyền quản trị qua Supabase.
import { QUOTA_FETCH_TIMEOUT_MS } from './constants.js';

export async function fetchTakeQuotaWithRetry(sbBase, sbHeaders, rpcName = 'take_ai_quota') {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 350));
    }
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), QUOTA_FETCH_TIMEOUT_MS);
    try {
      const qRes = await fetch(`${sbBase}/rest/v1/rpc/${rpcName}`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { ...sbHeaders, 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (qRes.ok) {
        const data = await qRes.json().catch(() => null);
        return { ok: true, data };
      }
      const errTxt = await qRes.text().catch(() => '');
      if (qRes.status === 401 || errTxt.includes('not_authenticated') || errTxt.includes('JWT')) {
        return { ok: false, status: 401, error: 'unauthorized' };
      }
      if (errTxt.includes('quota_ai_reached')) {
        return { ok: false, status: 429, error: 'quota_ai_reached' };
      }
      if (errTxt.includes('banned')) {
        return { ok: false, status: 403, error: 'banned' };
      }
      if (errTxt.includes('forbidden')) {
        return { ok: false, status: 403, error: 'forbidden' };
      }
      if (attempt === 0 && qRes.status >= 500) {
        lastErr = { tag: 'quota_rpc_error', status: qRes.status };
        continue;
      }
      return { ok: false, status: 502, error: 'ai_failed', logTag: 'quota_rpc_error', httpStatus: qRes.status };
    } catch (err) {
      lastErr = { tag: 'quota_fetch_error', errName: err?.name || 'FETCH_ERROR' };
      if (attempt === 0) continue;
    } finally {
      clearTimeout(tid);
    }
  }
  return { ok: false, status: 502, error: 'ai_failed', logTag: lastErr?.tag || 'quota_fetch_error' };
}

export async function refundQuotaBestEffort(sbBase, userId) {
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!serviceKey || !userId) {
    console.warn('[api/convert] refund_skipped_missing_config');
    return;
  }
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 3000);
  try {
    await fetch(`${sbBase}/rest/v1/rpc/refund_ai_quota_for_user`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_user: userId }),
    });
  } catch {
    // Hoàn lượt best-effort; không che lỗi gốc
  } finally {
    clearTimeout(tid);
  }
}

export async function verifyAdminViaSupabase(sbBase, sbHeaders, externalSignal = null) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (externalSignal?.aborted) return { ok: false, aborted: true };
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 300));
    }
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    externalSignal?.addEventListener('abort', onAbort, { once: true });
    const tid = setTimeout(() => ctrl.abort(), QUOTA_FETCH_TIMEOUT_MS);
    try {
      const aRes = await fetch(`${sbBase}/rest/v1/rpc/is_admin`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { ...sbHeaders, 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (aRes.ok) {
        const isAdmin = await aRes.json().catch(() => false);
        if (isAdmin === true) return { ok: true };
        return { ok: false, status: 403, error: 'forbidden' };
      }
      const errTxt = await aRes.text().catch(() => '');
      if (aRes.status === 401 || errTxt.includes('not_authenticated') || errTxt.includes('JWT')) {
        return { ok: false, status: 401, error: 'unauthorized' };
      }
      if (aRes.status === 403 || errTxt.includes('forbidden')) {
        return { ok: false, status: 403, error: 'forbidden' };
      }
      if (attempt === 0 && aRes.status >= 500) {
        lastErr = { tag: 'admin_rpc_error', status: aRes.status };
        continue;
      }
      return { ok: false, status: 502, error: 'ai_failed', logTag: 'admin_rpc_error', httpStatus: aRes.status };
    } catch (err) {
      if (externalSignal?.aborted) return { ok: false, aborted: true };
      lastErr = { tag: 'admin_fetch_error', errName: err?.name || 'FETCH_ERROR' };
      if (attempt === 0) continue;
    } finally {
      clearTimeout(tid);
      externalSignal?.removeEventListener('abort', onAbort);
    }
  }
  return { ok: false, status: 502, error: 'ai_failed', logTag: lastErr?.tag || 'admin_fetch_error' };
}
