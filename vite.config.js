import { defineConfig, loadEnv } from 'vite';
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// js/, styles/ và vendor/ chứa script & stylesheet thường nạp động bởi portal.js nên chép nguyên sang dist khi build.
const copyLegacyAssets = () => ({
  name: 'copy-legacy-assets',
  apply: 'build',
  closeBundle() {
    for (const dir of ['js', 'styles', 'vendor']) {
      cpSync(dir, `dist/${dir}`, { recursive: true });
    }
  },
});

function mountLocalApiRoute(server, mountPath, relFilePath, fallbackError) {
  server.middlewares.use(mountPath, async (req, res, next) => {
    if (req.url && req.url !== '/' && !req.url.startsWith('/?')) {
      next();
      return;
    }
    try {
      const apiEntryUrl = `${pathToFileURL(resolve(process.cwd(), relFilePath)).href}?t=${Date.now()}`;
      const mod = await import(/* @vite-ignore */ apiEntryUrl);
      await mod.default(req, res);
    } catch (err) {
      console.error(`[vite local ${mountPath}]`, err?.message || err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: fallbackError }));
      }
    }
  });
}

// Middleware dev-only để chạy các serverless API ngay trên `npm run dev` mà không lộ khóa bí mật ra client bundle.
const localApiMiddleware = (env) => ({
  name: 'knowverse-local-api',
  apply: 'serve',
  configureServer(server) {
    const serverKeys = [
      'GEMINI_API_KEY',
      'GEMINI_MODEL',
      'GEMINI_LITE_MODEL',
      'SUPABASE_URL',
      'SUPABASE_PUBLISHABLE_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'VITE_SUPABASE_URL',
      'VITE_SUPABASE_PUBLISHABLE_KEY',
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_USER',
      'SMTP_PASS',
      'SMTP_FROM',
      'RESEND_API_KEY',
      'SITE_URL',
      'APP_URL',
      'VERCEL_URL',
      'MAIL_CRON_SECRET',
      'VAPID_PUBLIC_KEY',
      'VAPID_PRIVATE_KEY',
      'VAPID_SUBJECT',
    ];
    for (const key of serverKeys) {
      if (!process.env[key] && env[key]) {
        process.env[key] = env[key];
      }
    }

    mountLocalApiRoute(server, '/api/convert', 'api/convert.js', 'ai_failed');
    mountLocalApiRoute(server, '/api/send-mail', 'api/send-mail.js', 'mail_worker_failed');
    mountLocalApiRoute(server, '/api/push', 'api/push.js', 'push_worker_failed');
    mountLocalApiRoute(server, '/api/email-review', 'api/email-review.js', 'email_review_failed');
    mountLocalApiRoute(server, '/api/delete-account', 'api/delete-account.js', 'delete_account_failed');
  },
});

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [copyLegacyAssets(), localApiMiddleware(env)],
  };
});
