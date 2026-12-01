import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/* DEVELOPMENT ONLY. The public landing page stays a separate static site (prototypes/landing, not part of this React app). In production the reverse proxy serves it
   at «/» next to the app on ONE origin; here the dev server does the same, so http://localhost:5173/ shows it. Exactly the landing's pages and its css/js/i18n/config
   folders are served — nothing else of that folder (no tests, no screenshots, no dev pages) — and every other address (/giris, /panel, /platform, …) is the app. */
const LANDING_DIR = fileURLToPath(new URL('../../prototypes/landing', import.meta.url));
const LANDING_PAGES = new Set(['/', '/index.html', '/404.html', '/login.html', '/iletisim.html', '/yakinda.html']);
const LANDING_FOLDERS = ['/css/', '/js/', '/i18n/', '/config/'];
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

function landingSite(): Plugin {
  return {
    name: 'codr-landing-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        let path: string;
        try {
          path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
        } catch {
          return next(); // a malformed address is not ours
        }
        if (!LANDING_PAGES.has(path) && !LANDING_FOLDERS.some((folder) => path.startsWith(folder))) return next();
        const file = normalize(join(LANDING_DIR, path === '/' ? 'index.html' : path));
        if (!file.startsWith(LANDING_DIR + sep)) return next(); // never leave the landing folder
        const type = TYPES[extname(file)];
        let isFile = false;
        try {
          isFile = statSync(file).isFile();
        } catch {
          isFile = false;
        }
        if (!type || !isFile) return next();
        res.setHeader('Content-Type', type);
        res.setHeader('Cache-Control', 'no-store');
        if (req.method === 'HEAD') return res.end();
        createReadStream(file).pipe(res);
      });
    },
  };
}

// One config for the app and its tests (Vitest reads the `test` block).
export default defineConfig({
  plugins: [react(), ...(process.env.VITEST ? [] : [landingSite()])],
  server: {
    // The API accepts state-changing requests only from ITS APP_ORIGIN (default http://localhost:5173). If this port is taken, Vite would move to
    // the next one by itself and every sign-in would then fail with 403 bad_origin: stop with a clear message instead.
    strictPort: true,
    // Only while Vitest runs: let the parity tests read prototypes/landing (tokens, i18n) from the repo root.
    // The dev server keeps Vite's default (project folder only).
    fs: process.env.VITEST ? { allow: ['../..'] } : {},
    // The page calls the server at /api/… on its OWN address; in development Vite forwards that to the API (apps/api, port 3001).
    // Same address = the HttpOnly session cookie and the server's Origin check work with no CORS. The browser's Origin header is
    // forwarded unchanged (changeOrigin stays off), which is exactly what the API compares with its APP_ORIGIN.
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3001',
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // see src/test/setup.ts: whole-app tests take 1–3 s each, more under load
    testTimeout: 15000,
    // Vitest replaces CSS with an empty string unless told otherwise; the token-parity test needs the real text of tokens.css.
    css: { include: [/tokens\.css/] },
  },
});
