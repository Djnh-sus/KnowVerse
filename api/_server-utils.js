// api/_server-utils.js — Tiện ích dùng chung phía máy chủ Vercel (không public route).
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export function timingSafeEquals(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function authorizeCronOrUser(req, admin) {
  const cronSecret = (process.env.MAIL_CRON_SECRET || '').trim();
  const providedCron = (req.headers?.['x-cron-secret'] || extractBearer(req) || '').trim();
  const isCronAuthorized = Boolean(cronSecret && providedCron && timingSafeEquals(cronSecret, providedCron));

  if (isCronAuthorized) {
    return { ok: true, isCronAuthorized: true, authUser: null };
  }

  if (!isSameOrigin(req)) {
    return { ok: false, status: 403, error: 'forbidden_origin' };
  }
  const token = extractBearer(req);
  if (!token) {
    return { ok: false, status: 401, error: 'unauthorized' };
  }
  const { data: who, error: whoErr } = await admin.auth.getUser(token);
  if (whoErr || !who?.user) {
    return { ok: false, status: 401, error: 'unauthorized' };
  }
  return { ok: true, isCronAuthorized: false, authUser: who.user };
}

export function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export function isSameOrigin(req) {
  const origin = req.headers?.origin;
  if (!origin) return true;
  const rawHost = req.headers?.['x-forwarded-host'] || req.headers?.host;
  if (!rawHost) return false;
  const host = String(rawHost).split(',')[0].trim();
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

export async function readJsonBody(req, maxBytes = 16 * 1024) {
  if (req.body && typeof req.body === 'object') {
    const size = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
    if (size > maxBytes) return { error: 'too_large' };
    return { data: req.body };
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) return { error: 'too_large' };
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return { data: {} };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { error: 'bad_request' };
    return { data: parsed };
  } catch {
    return { error: 'bad_request' };
  }
}

export function getSupabaseAdmin() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function extractBearer(req) {
  const raw = req.headers?.authorization || '';
  if (!/^Bearer\s+/i.test(raw)) return '';
  return raw.replace(/^Bearer\s+/i, '').trim();
}

export function resolveSiteUrl(req) {
  const envUrl = (process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl;
  const rawHost = req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
  const host = String(rawHost).split(',')[0].trim();
  if (host) {
    const proto = String(req?.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
    return `${proto}://${host}`;
  }
  return 'https://knowverse-rho.vercel.app';
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
