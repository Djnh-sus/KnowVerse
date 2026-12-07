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

// Middleware dev-only để test /api/convert ngay trên `npm run dev` mà KHÔNG để lộ GEMINI_API_KEY ra client bundle.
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
      'VITE_SUPABASE_URL',
      'VITE_SUPABASE_PUBLISHABLE_KEY',
    ];
    for (const key of serverKeys) {
      if (!process.env[key] && env[key]) {
        process.env[key] = env[key];
      }
    }

    server.middlewares.use('/api/convert', async (req, res, next) => {
      if (req.url && req.url !== '/' && !req.url.startsWith('/?')) {
        next();
        return;
      }
      try {
        const apiEntryUrl = `${pathToFileURL(resolve(process.cwd(), 'api/convert.js')).href}?t=${Date.now()}`;
        const mod = await import(/* @vite-ignore */ apiEntryUrl);
        await mod.default(req, res);
      } catch (err) {
        console.error('[vite local api/convert]', err?.message || err);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'ai_failed' }));
        }
      }
    });
  },
});

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [copyLegacyAssets(), localApiMiddleware(env)],
  };
});
