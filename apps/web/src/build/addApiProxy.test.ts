import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { API_ROUTES, ROUTES_FILE, WORKER_FILE, addApiProxy, apiRedirectRule, routesFile, workerProblem } from '../../scripts/addApiProxy.mjs';
import { assemblePages } from '../../scripts/assemblePages.mjs';

/* C1, build integration: dist-pages (the H4 output) gets the API proxy as _worker.js and a _routes.json that lets ONLY /api run it. These tests build a real H4 output from
   the real landing folder and a stand-in app build (a temp folder shaped like Vite's output), add the proxy, and read files only: no network, no database. */

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const LANDING = here('../../../../prototypes/landing');
const WORKER = here('../../worker/apiProxy.mjs');
const temp: string[] = [];
afterEach(() => {
  for (const folder of temp.splice(0)) rmSync(folder, { recursive: true, force: true });
});
const tempFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), 'codr-proxy-'));
  temp.push(folder);
  return folder;
};

const APP_INDEX = '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-AbC123.js"></script></head><body><div id="root"></div></body></html>';
function h4Output() {
  const dist = tempFolder();
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), APP_INDEX);
  writeFileSync(join(dist, 'assets', 'index-AbC123.js'), 'console.log("app")');
  cpSync(join(LANDING, 'favicon.svg'), join(dist, 'favicon.svg'));
  const outDir = join(tempFolder(), 'dist-pages');
  assemblePages({ landingDir: LANDING, spaDir: dist, outDir });
  return outDir;
}
const filesUnder = (dir: string, prefix = ''): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]));
const hashes = (dir: string) => Object.fromEntries(filesUnder(dir).sort().map((file) => [file, createHash('sha256').update(readFileSync(join(dir, file))).digest('hex')]));
const workerFile = (source: string) => {
  const file = join(tempFolder(), 'worker.mjs');
  writeFileSync(file, source);
  return file;
};
// how a pattern of _routes.json / _redirects matches: «*» matches everything that follows (zero or more characters)
const matches = (pattern: string, path: string) => (pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path);

describe('the proxy is added to the Pages output, and nothing else changes', () => {
  it('adds exactly two files: _worker.js (a byte copy of the Worker) and _routes.json', () => {
    const outDir = h4Output();
    const before = filesUnder(outDir).sort();
    const { files } = addApiProxy({ workerSource: WORKER, outDir });
    expect(files).toEqual([WORKER_FILE, ROUTES_FILE]);
    expect(filesUnder(outDir).sort()).toEqual([...before, ROUTES_FILE, WORKER_FILE].sort());
    expect(readFileSync(join(outDir, WORKER_FILE)).equals(readFileSync(WORKER))).toBe(true);
    expect(readFileSync(join(outDir, ROUTES_FILE), 'utf8')).toBe(routesFile());
  });

  it('every file the H4 assembly produced is byte for byte what it was: the landing, the app, _redirects', () => {
    const outDir = h4Output();
    const before = hashes(outDir);
    addApiProxy({ workerSource: WORKER, outDir });
    const after = hashes(outDir);
    for (const [file, hash] of Object.entries(before)) expect(after[file], file).toBe(hash);
    expect(Object.keys(after).length).toBe(Object.keys(before).length + 2);
  });

  it('is repeatable: a second run gives the same files and the same bytes', () => {
    const outDir = h4Output();
    addApiProxy({ workerSource: WORKER, outDir });
    const first = hashes(outDir);
    addApiProxy({ workerSource: WORKER, outDir });
    expect(hashes(outDir)).toEqual(first);
  });
});

describe('_routes.json: only /api runs the Worker', () => {
  const routes = JSON.parse(routesFile()) as { version: number; include: string[]; exclude: string[] };

  it('has the shape and the limits Cloudflare documents (version 1; 1 to 100 rules of at most 100 characters)', () => {
    expect(routes.version).toBe(1);
    expect(routes.include).toEqual(['/api', '/api/*']);
    expect(routes.include).toEqual(API_ROUTES);
    expect(routes.exclude).toEqual([]);
    const all = [...routes.include, ...routes.exclude];
    expect(all.length).toBeGreaterThanOrEqual(1);
    expect(all.length).toBeLessThanOrEqual(100);
    for (const rule of all) expect(rule.length).toBeLessThanOrEqual(100);
  });

  it.each(['/api', '/api/auth/session', '/api/projects/1/tasks/2', '/api/health'])('%s runs the Worker', (path) => {
    expect(routes.include.some((pattern) => matches(pattern, path))).toBe(true);
  });

  it.each([
    '/',
    '/index.html',
    '/login.html',
    '/login',
    '/iletisim.html',
    '/404.html',
    '/giris',
    '/panel',
    '/panel/projeler/42/plan',
    '/platform/sirketler/yeni',
    '/activate',
    '/reset-password',
    '/app',
    '/css/tokens.css',
    '/js/i18n.js',
    '/i18n/ar.json',
    '/config/app.json',
    '/assets/index-AbC123.js',
    '/favicon.svg',
    '/apix',
    '/apis/x',
    '/_redirects',
  ])('%s does NOT run the Worker: it stays a plain static file, exactly as in H4', (path) => {
    expect(routes.include.some((pattern) => matches(pattern, path))).toBe(false);
  });

  it('/api is never rewritten to the app shell: _redirects has no rule that could capture it, and no rule of the app or the landing overlaps /api', () => {
    const outDir = h4Output();
    addApiProxy({ workerSource: WORKER, outDir });
    const rules = readFileSync(join(outDir, '_redirects'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'))
      .map((line) => line.split(/\s+/)[0]!);
    expect(rules.length).toBeGreaterThan(0);
    for (const probe of ['/api', '/api/', '/api/auth/session', '/api/projects/1/tasks/2', '/api/x?token=1']) {
      expect(rules.some((rule) => matches(rule, probe)), probe).toBe(false);
    }
    expect(apiRedirectRule(readFileSync(join(outDir, '_redirects'), 'utf8'))).toBeNull();
  });
});

describe('it stops instead of guessing', () => {
  it('refuses a folder that is not the output of «npm run build:pages»', () => {
    expect(() => addApiProxy({ workerSource: WORKER, outDir: tempFolder() })).toThrow(/not the output of «npm run build:pages»/);
    const partial = h4Output();
    rmSync(join(partial, 'app.html'));
    expect(() => addApiProxy({ workerSource: WORKER, outDir: partial })).toThrow(/app\.html is missing/);
    expect(existsSync(join(partial, WORKER_FILE))).toBe(false); // nothing was written
  });

  it.each(['/api/* /app 200', '/api /app 200', '/api/auth/session /somewhere 302', '/api* /app 200'])('refuses a _redirects with the rule «%s» (a _redirects rule is not applied to the Worker, and /api is its)', (rule) => {
    const outDir = h4Output();
    writeFileSync(join(outDir, '_redirects'), `${readFileSync(join(outDir, '_redirects'), 'utf8')}${rule}\n`);
    expect(() => addApiProxy({ workerSource: WORKER, outDir })).toThrow(/\/api belongs to the Worker/);
    expect(existsSync(join(outDir, WORKER_FILE))).toBe(false);
  });

  it('does not mistake a path that merely starts with the letters «api» for /api', () => {
    expect(apiRedirectRule('/apiary /x 301\n/apis/* /y 301\n# /api/* /app 200\n')).toBeNull();
    expect(apiRedirectRule('# comment\n/panel/* /app 200\n')).toBeNull();
  });

  it.each([
    ['an import', "import x from './other.js';\nexport default { fetch() {} };", /imports another module/],
    ['a dynamic import', "export default { async fetch() { await import('./x.js'); } };", /imports another module/],
    ['require()', "const x = require('x');\nexport default { fetch() {} };", /require/],
    ['a named export', 'export const helper = 1;\nexport default { fetch() {} };', /named export/],
    ['a re-export', "export { a } from './a.js';\nexport default { fetch() {} };", /named export/],
    ['no default export', 'const x = 1;', /no «export default»/],
  ])('refuses a Worker with %s (the advanced mode is verified for one file with a default export only)', (_name, source, reason) => {
    const outDir = h4Output();
    expect(workerProblem(source)).toMatch(reason);
    expect(() => addApiProxy({ workerSource: workerFile(source), outDir })).toThrow(reason);
    expect(existsSync(join(outDir, WORKER_FILE))).toBe(false);
  });

  it('accepts a Worker that is one file with one default export', () => {
    expect(workerProblem('const x = 1;\nexport default { fetch() { return x; } };')).toBeNull();
  });

  it('the real Worker is exactly that, and small', () => {
    const source = readFileSync(WORKER, 'utf8');
    expect(workerProblem(source)).toBeNull();
    expect(statSync(WORKER).size).toBeLessThan(40 * 1024);
  });
});

describe('wiring in package.json: `npm run build:pages` ends with the proxy', () => {
  it('npm runs «postbuild:pages» by itself right after «build:pages», and «build:pages» is the H4 line, untouched', () => {
    const scripts = JSON.parse(readFileSync(here('../../package.json'), 'utf8')).scripts as Record<string, string>;
    expect(scripts['build:pages']).toBe('npm run build && node scripts/assemblePages.mjs');
    expect(scripts['postbuild:pages']).toBe('node scripts/addApiProxy.mjs');
    expect(scripts.build).toBe('npm run typecheck && vite build');
  });
});
