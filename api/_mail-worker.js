// api/_mail-worker.js — Xử lý hàng đợi mail_outbox (review_requested, review_result) qua Gmail SMTP hoặc Resend.
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { escapeHtml } from './_server-utils.js';

const KIND_VI = {
  knowledge: 'Bài kiến thức',
  quiz: 'Bộ đề tự luyện',
  summary: 'Tóm tắt & Công thức',
  artifact: 'Tệp HTML tương tác',
};

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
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

function getMailConfig() {
  const smtpUser = (process.env.SMTP_USER || process.env.GMAIL_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (smtpUser && smtpPass) {
    const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
    const port = Number(process.env.SMTP_PORT || 465) || 465;
    const from = (process.env.SMTP_FROM || `KnowVerse <${smtpUser}>`).trim();
    return { mode: 'smtp', host, port, secure: port === 465, user: smtpUser, pass: smtpPass, from };
  }

  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const resendFrom = (process.env.RESEND_FROM || '').trim();
  if (resendKey && resendFrom) {
    return { mode: 'resend', apiKey: resendKey, from: resendFrom };
  }

  return null;
}

function createTransporter(cfg) {
  return nodemailer.createTransport({
    pool: true,
    maxConnections: BATCH_CONCURRENCY,
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  });
}

async function deliverEmail(cfg, transporter, { to, subject, html, text }) {
  if (cfg.mode === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        from: cfg.from,
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
        text,
      }),
    });
    if (!res.ok) {
      throw new Error(`resend_http_${res.status}`);
    }
    return;
  }

  await transporter.sendMail({
    from: cfg.from,
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    html,
    text,
  });
}

async function resolveRecipients(admin, toUserId) {
  if (toUserId) {
    const { data, error } = await admin.auth.admin.getUserById(toUserId);
    if (error || !data?.user?.email) return [];
    return [data.user.email];
  }

  // to_user_id null -> gửi tới danh sách admin
  const { data: admins } = await admin.from('profiles').select('id').eq('role', 'admin').limit(10);
  const emails = new Set();
  const settledAdmins = await runInBatches(admins || [], BATCH_CONCURRENCY, (row) =>
    admin.auth.admin.getUserById(row.id)
  );
  for (const res of settledAdmins) {
    const email = res.status === 'fulfilled' ? res.value?.data?.user?.email : null;
    if (email) emails.add(email);
  }
  return Array.from(emails);
}

async function createReviewToken(admin, revisionId) {
  if (!revisionId) return null;
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  const { error } = await admin.from('review_tokens').insert({
    token_hash: tokenHash,
    revision_id: revisionId,
    expires_at: expiresAt,
  });
  if (error) return null;
  return rawToken;
}

function wrapEmailLayout(title, bodyHtml, ctaUrl, ctaLabel, footerNote) {
  return [
    '<!doctype html><html lang="vi"><body style="margin:0;padding:24px;background:#090b10;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#e8edf5;">',
    '<div style="max-width:560px;margin:0 auto;background:#12161f;border:1px solid #262d3d;border-radius:16px;padding:28px;">',
    '<div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#8fa3c4;margin-bottom:10px;">KnowVerse</div>',
    `<h1 style="margin:0 0 14px;font-size:20px;line-height:1.35;color:#ffffff;">${escapeHtml(title)}</h1>`,
    `<div style="font-size:14px;line-height:1.65;color:#cbd5e1;">${bodyHtml}</div>`,
    ctaUrl
      ? `<div style="margin:22px 0 16px;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:11px 20px;border-radius:999px;background:#ffffff;color:#0a0d14;font-size:14px;font-weight:600;text-decoration:none;">${escapeHtml(ctaLabel)}</a></div>`
      : '',
    `<p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #222938;font-size:12px;line-height:1.5;color:#7b889e;">${escapeHtml(footerNote)}</p>`,
    '</div></body></html>',
  ].join('');
}

async function buildEmailMessage(admin, row, siteUrl) {
  const p = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const title = String(p.title || 'Bài đóng góp mới');

  if (row.event === 'review_requested') {
    const kindLabel = KIND_VI[p.kind] || 'Bài đóng góp';
    const authorName = String(p.author_name || 'Một thành viên');
    const isEdit = Boolean(p.is_edit);
    const hasErrors = Boolean(p.has_errors);

    const rawToken = await createReviewToken(admin, p.revision_id);
    const reviewUrl = rawToken ? `${siteUrl}/?review_token=${rawToken}` : siteUrl;

    const subject = `[KnowVerse] Có bài cần duyệt: ${title}`;
    const bodyHtml = [
      `<p style="margin:0 0 10px;"><strong>${escapeHtml(authorName)}</strong> vừa gửi ${isEdit ? 'bản chỉnh sửa cho' : ''} một <strong>${escapeHtml(kindLabel)}</strong>:</p>`,
      `<p style="margin:0 0 12px;padding:12px 14px;background:#191f2c;border-radius:10px;color:#ffffff;font-weight:600;">${escapeHtml(title)}</p>`,
      hasErrors
        ? '<p style="margin:0 0 10px;color:#fca5a5;">Lưu ý: bài viết có cảnh báo từ bộ kiểm tra tự động, hãy rà soát kỹ trước khi duyệt.</p>'
        : '',
      '<p style="margin:0;">Bạn có thể bấm nút bên dưới để xem nội dung và duyệt hoặc từ chối trực tiếp.</p>',
    ].join('');

    const html = wrapEmailLayout(
      'Bài đóng góp chờ duyệt',
      bodyHtml,
      reviewUrl,
      'Xem và duyệt bài',
      'Liên kết duyệt nhanh chỉ dùng một lần và có hiệu lực trong 7 ngày. Bạn cũng có thể mở mục Quản lý trên KnowVerse.'
    );

    const text = [
      `KnowVerse - Có bài cần duyệt: ${title}`,
      `Tác giả: ${authorName} (${kindLabel})`,
      hasErrors ? 'Lưu ý: Bài có cảnh báo lỗi từ bộ kiểm tra.' : '',
      `Mở để xem và duyệt: ${reviewUrl}`,
      'Liên kết chỉ dùng một lần và có hiệu lực trong 7 ngày.',
    ]
      .filter(Boolean)
      .join('\n');

    return { subject, html, text };
  }

  if (row.event === 'class_post_reminder') {
    const className = String(p.class_name || 'Lớp học');
    const subjectName = String(p.subject_name || '');
    const teacherName = String(p.teacher_name || 'Giáo viên');
    const dueIso = typeof p.due_at === 'string' && p.due_at ? p.due_at : '';
    const dueLabel = dueIso
      ? new Date(dueIso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
      : '';
    const postUrl = p.post_id ? `${siteUrl}/bai/lop-${encodeURIComponent(String(p.post_id))}` : siteUrl;
    const subject = `[KnowVerse] Nhắc hoàn thành bài tập: ${title}`;

    const bodyHtml = [
      `<p style="margin:0 0 10px;"><strong>${escapeHtml(teacherName)}</strong> nhắc bạn hoàn thành bài được giao cho <strong>${escapeHtml(className)}</strong>${subjectName ? ` (${escapeHtml(subjectName)})` : ''}:</p>`,
      `<p style="margin:0 0 12px;padding:12px 14px;background:#191f2c;border-radius:10px;color:#ffffff;font-weight:600;">${escapeHtml(title)}</p>`,
      dueLabel
        ? `<p style="margin:0 0 10px;color:#fcd34d;">Hạn nộp: <strong>${escapeHtml(dueLabel)}</strong></p>`
        : '',
      '<p style="margin:0;">Mở KnowVerse để xem chi tiết và hoàn thành bài đúng hạn.</p>',
    ].join('');

    const html = wrapEmailLayout(
      'Nhắc hoàn thành bài tập',
      bodyHtml,
      postUrl,
      'Mở bài tập',
      'Bạn có thể tắt thông báo bài lớp qua email trong Cài đặt > Thông báo học tập.'
    );

    const text = [
      subject,
      `Lớp: ${className}${subjectName ? ` - ${subjectName}` : ''}`,
      dueLabel ? `Hạn nộp: ${dueLabel}` : '',
      `Mở KnowVerse: ${postUrl}`,
    ]
      .filter(Boolean)
      .join('\n');

    return { subject, html, text };
  }

  // review_result
  const approved = Boolean(p.approved);
  const note = typeof p.note === 'string' ? p.note.trim() : '';
  const subject = approved
    ? `[KnowVerse] Bài của bạn đã được duyệt: ${title}`
    : `[KnowVerse] Bài của bạn chưa được duyệt: ${title}`;

  const bodyHtml = [
    `<p style="margin:0 0 10px;">Bài đóng góp của bạn đã có kết quả duyệt:</p>`,
    `<p style="margin:0 0 12px;padding:12px 14px;background:#191f2c;border-radius:10px;color:#ffffff;font-weight:600;">${escapeHtml(title)}</p>`,
    approved
      ? '<p style="margin:0 0 10px;color:#86efac;">Trạng thái: <strong>Đã duyệt và hiển thị</strong>.</p>'
      : '<p style="margin:0 0 10px;color:#fca5a5;">Trạng thái: <strong>Chưa được duyệt</strong>. Hãy mở mục Bài của tôi để chỉnh sửa và gửi lại.</p>',
    note
      ? `<p style="margin:0;padding:10px 12px;background:#171c27;border-left:3px solid #64748b;border-radius:6px;">Ghi chú người duyệt: ${escapeHtml(note)}</p>`
      : '',
  ].join('');

  const html = wrapEmailLayout(
    approved ? 'Bài của bạn đã được duyệt' : 'Bài của bạn cần chỉnh sửa thêm',
    bodyHtml,
    siteUrl,
    'Mở KnowVerse',
    'Bạn có thể tắt thông báo qua email bất cứ lúc nào trong phần Cài đặt > Thông báo học tập.'
  );

  const text = [
    subject,
    approved ? 'Trạng thái: Đã duyệt.' : 'Trạng thái: Chưa được duyệt.',
    note ? `Ghi chú người duyệt: ${note}` : '',
    `Mở KnowVerse: ${siteUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

export async function processMailOutbox(admin, { maxBatch = 10, siteUrl = 'https://knowverse-rho.vercel.app' } = {}) {
  const cfg = getMailConfig();
  if (!cfg) {
    return { processed: 0, sent: 0, failed: 0, skipped: true, reason: 'mail_not_configured' };
  }

  const { data: rows, error } = await admin
    .from('mail_outbox')
    .select('id, event, to_user_id, payload, attempts')
    .eq('status', 'queued')
    .lt('attempts', MAX_ATTEMPTS)
    .order('created_at', { ascending: true })
    .limit(Math.max(1, Math.min(20, maxBatch)));

  if (error || !Array.isArray(rows) || rows.length === 0) {
    return { processed: 0, sent: 0, failed: 0, skipped: false };
  }

  const transporter = cfg.mode === 'smtp' ? createTransporter(cfg) : null;
  let processed = 0;
  let sent = 0;
  let failed = 0;

  const processRow = async (row) => {
    // Khóa lạc quan tránh 2 request song song gửi trùng 1 mail
    const nextAttempt = Number(row.attempts || 0) + 1;
    const { data: claimed } = await admin
      .from('mail_outbox')
      .update({ attempts: nextAttempt })
      .eq('id', row.id)
      .eq('status', 'queued')
      .eq('attempts', row.attempts)
      .select('id');

    if (!Array.isArray(claimed) || claimed.length === 0) {
      return { claimed: false, sent: false };
    }

    try {
      const recipients = await resolveRecipients(admin, row.to_user_id);
      if (!recipients.length) {
        await admin
          .from('mail_outbox')
          .update({ status: 'failed', last_error: 'no_recipient_email' })
          .eq('id', row.id);
        return { claimed: true, sent: false };
      }

      const message = await buildEmailMessage(admin, row, siteUrl);
      await deliverEmail(cfg, transporter, { to: recipients, ...message });

      await admin
        .from('mail_outbox')
        .update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null })
        .eq('id', row.id);
      return { claimed: true, sent: true };
    } catch (err) {
      const errMsg = String(err?.code || err?.message || 'send_failed').slice(0, 280);
      await admin
        .from('mail_outbox')
        .update({
          status: nextAttempt >= MAX_ATTEMPTS ? 'failed' : 'queued',
          last_error: errMsg,
        })
        .eq('id', row.id);
      return { claimed: true, sent: false };
    }
  };

  const settledRows = await runInBatches(rows, BATCH_CONCURRENCY, processRow);
  for (const r of settledRows) {
    if (r.status === 'fulfilled') {
      if (!r.value?.claimed) continue;
      processed += 1;
      if (r.value.sent) sent += 1;
      else failed += 1;
    } else {
      processed += 1;
      failed += 1;
    }
  }

  if (transporter && typeof transporter.close === 'function') {
    try {
      transporter.close();
    } catch {
      // Bỏ qua
    }
  }

  return { processed, sent, failed, skipped: false };
}
