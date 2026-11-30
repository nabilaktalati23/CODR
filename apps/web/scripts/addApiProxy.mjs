/* Adds the API proxy (C1) to the Cloudflare Pages output that assemblePages.mjs built (H4): `npm run build:pages` runs this by itself afterwards (the `postbuild:pages` script),
   so dist-pages always holds the Worker. It adds exactly two files and changes nothing else:
     _worker.js    a byte copy of worker/apiProxy.mjs (Cloudflare «advanced mode»: it answers /api and nothing else)
     _routes.json  only «/api» and «/api/*» run that Worker; every other address is served as a plain static file, so the landing, the app and their _redirects work exactly as in H4
   and it stops (exit 1) instead of guessing when the output is not an H4 output, when _redirects has a rule of its own for /api, or when the Worker is not the one-file,
   default-export-only module that the advanced mode is verified for. */

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKER_FILE = '_worker.js';
export const ROUTES_FILE = '_routes.json';
/** The addresses that run the Worker. «/api» alone and «/api/*»: it is not documented whether the second also matches the first, so both are listed. */
export const API_ROUTES = ['/api', '/api/*'];

/** The _routes.json text (version 1; Cloudflare allows at least one and at most 100 rules of at most 100 characters). */
export function routesFile() {
  return `${JSON.stringify({ version: 1, include: API_ROUTES, exclude: [] }, null, 2)}\n`;
}

/** Why a Worker source is not acceptable, or null. One file: no import, no require, no re-export, no named export; exactly one default export. */
export function workerProblem(source) {
  if (/^\s*import\b/m.test(source) || /\bimport\s*\(/.test(source)) return 'it imports another module: the advanced mode is verified for ONE file only';
  if (/\brequire\s*\(/.test(source)) return 'it uses require(): it must be a module worker';
  if (/^\s*export\s+(?!default\b)/m.test(source)) return 'it has a named export or a re-export: only «export default» is allowed';
  if (!/^\s*export\s+default\b/m.test(source)) return 'it has no «export default»: a module worker needs one';
  return null;
}

/** A rule of _redirects whose source is /api or below it, or null. A _redirects rule is not applied to what a Worker answers, and /api is the Worker's. */
export function apiRedirectRule(redirects) {
  for (const raw of redirects.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const source = line.split(/\s+/)[0] ?? '';
    if (source === '/api' || source.startsWith('/api/') || source.startsWith('/api*')) return line;
  }
  return null;
}

/** @param {{ workerSource: string, outDir: string }} options @returns {{ files: string[] }} the two files written, relative to outDir */
export function addApiProxy({ workerSource, outDir }) {
  const out = resolve(outDir);
  for (const required of ['index.html', 'app.html', '_redirects']) {
    if (!existsSync(join(out, required))) throw new Error(`${join(out, required)} is missing: this is not the output of «npm run build:pages» (run it first)`);
  }
  const rule = apiRedirectRule(readFileSync(join(out, '_redirects'), 'utf8'));
  if (rule) throw new Error(`_redirects has a rule for /api («${rule}»): /api belongs to the Worker, and a _redirects rule is not applied to it`);
  const source = readFileSync(resolve(workerSource), 'utf8');
  const problem = workerProblem(source);
  if (problem) throw new Error(`the API proxy cannot be used as ${WORKER_FILE}: ${problem}`);

  writeFileSync(join(out, WORKER_FILE), source);
  writeFileSync(join(out, ROUTES_FILE), routesFile());
  return { files: [WORKER_FILE, ROUTES_FILE] };
}

// Command line: `node scripts/addApiProxy.mjs` (run by npm after `build:pages`, see package.json).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const outDir = join(webDir, 'dist-pages');
  try {
    addApiProxy({ workerSource: join(webDir, 'worker', 'apiProxy.mjs'), outDir });
    process.stdout.write(`dist-pages: ${WORKER_FILE} (${(statSync(join(outDir, WORKER_FILE)).size / 1024).toFixed(1)} KB) and ${ROUTES_FILE}: only ${API_ROUTES.join(' and ')} run the API proxy\n`);
  } catch (error) {
    process.stderr.write(`addApiProxy: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
