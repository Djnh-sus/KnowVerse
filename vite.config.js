import { defineConfig, loadEnv } from 'vite';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function extractModeAssetsFromManifest(manifestSource) {
  const assets = [];
  for (const name of ['MODE_CSS', 'MODE_JS']) {
    const blockMatch = manifestSource.match(new RegExp(`const\\s+${name}\\s*=\\s*\\{([^}]*)\\};`));
    if (!blockMatch) {
      throw new Error(`[copy-legacy-assets] Không tìm thấy khai báo ${name} trong js/portal/asset-manifest.js`);
    }
    const strRe = /['"]((?:js|styles)\/[^'"]+)['"]/g;
    let m;
    while ((m = strRe.exec(blockMatch[1])) !== null) {
      assets.push(m[1]);
    }
  }
  return [...new Set(assets)];
}

function extractHtmlJsScripts(htmlSource) {
  const scripts = [];
  const scriptRe = /<script\b[^>]*?\bsrc=["'](js\/[^"'?#]+)(?:\?[^"'#]*)?["'][^>]*>/gi;
  let m;
  while ((m = scriptRe.exec(htmlSource)) !== null) {
    scripts.push(m[1]);
  }
  return [...new Set(scripts)];
}

function createBuildVerStore() {
  let ver = '';
  return {
    reset() {
      ver = Date.now().toString(36);
      return ver;
    },
    get() {
      if (!ver) ver = Date.now().toString(36);
      return ver;
    },
  };
}

// Chống Version Skew trên bản build HTTP: gắn ?v=BUILD_VER cho asset tĩnh js/ & styles/ và khai báo window.__KV_ASSET_VER__ cho portal.
const assetVersioning = (buildVerStore) => ({
  name: 'knowverse-asset-versioning',
  apply: 'build',
  buildStart() {
    buildVerStore.reset();
  },
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      if (!ctx?.bundle) return html;
      const ver = buildVerStore.get();
      let out = html.replace(
        /(<(?:link|script)\b[^>]*?\b(?:href|src)=["'])((?:styles|js)\/[^"'?#]+(?:\?[^"'#]*)?)(["'])/gi,
        (match, prefix, url, suffix) => {
          if (/[?&]v=/.test(url)) return match;
          const sep = url.includes('?') ? '&' : '?';
          return `${prefix}${url}${sep}v=${ver}${suffix}`;
        }
      );
      out = out.replace(
        /l\.rel\s*=\s*['"]preload['"];\s*l\.as\s*=\s*as;\s*l\.href\s*=\s*href;/,
        `l.rel = 'preload'; l.as = as; l.href = (window.__KV_ASSET_VER__ && location.protocol !== 'file:' && /^(?:js|styles)\\//.test(href) && href.indexOf('?v=') === -1) ? (href + '?v=' + window.__KV_ASSET_VER__) : href;`
      );
      const verScript = `  <script>window.__KV_ASSET_VER__=${JSON.stringify(ver)};</script>`;
      if (out.includes('<title>')) {
        out = out.replace('<title>', `${verScript}\n  <title>`);
      } else if (out.includes('</head>')) {
        out = out.replace('</head>', `${verScript}\n</head>`);
      } else {
        out = `${verScript}\n${out}`;
      }
      return out;
    },
  },
});

// js/, styles/ và vendor/ chứa script & stylesheet classic nạp trực tiếp / động bởi portal nên chép nguyên sang dist khi build.
const copyLegacyAssets = (buildVerStore) => ({
  name: 'copy-legacy-assets',
  apply: 'build',
  closeBundle() {
    for (const dir of ['js', 'styles', 'vendor']) {
      cpSync(dir, `dist/${dir}`, { recursive: true });
    }

    const manifestSource = readFileSync(resolve(process.cwd(), 'js/portal/asset-manifest.js'), 'utf8');
    const declaredAssets = extractModeAssetsFromManifest(manifestSource);
    if (!declaredAssets.length) {
      throw new Error('[copy-legacy-assets] Danh sách MODE_CSS/MODE_JS trong js/portal/asset-manifest.js rỗng.');
    }

    const indexSource = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const htmlScripts = extractHtmlJsScripts(indexSource);

    const allRequiredAssets = [...new Set([...declaredAssets, ...htmlScripts])];
    const missing = allRequiredAssets.filter((relPath) => !existsSync(resolve(process.cwd(), 'dist', relPath)));
    if (missing.length > 0) {
      throw new Error(
        `[copy-legacy-assets] Thiếu ${missing.length} tệp tài nguyên trong dist/ được khai báo tại asset-manifest.js / index.html: ${missing.join(', ')}`
      );
    }

    // Tự động nâng phiên bản cache Service Worker theo buildVer mà không làm bẩn public/sw.js trong git
    const swDistPath = resolve(process.cwd(), 'dist/sw.js');
    if (existsSync(swDistPath)) {
      const swSource = readFileSync(swDistPath, 'utf8');
      if (swSource.includes('__KV_SW_VER__')) {
        const ver = buildVerStore.get();
        writeFileSync(swDistPath, swSource.replaceAll('__KV_SW_VER__', ver), 'utf8');
      }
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
  const buildVerStore = createBuildVerStore();
  return {
    plugins: [assetVersioning(buildVerStore), copyLegacyAssets(buildVerStore), localApiMiddleware(env)],
  };
});
