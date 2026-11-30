import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { PATHS } from '../app/paths';
import { appRoutes } from '../app/routes';
import {
  LANDING_FILES,
  LANDING_FOLDERS,
  LANDING_PAGES,
  SIGN_IN_PAGES,
  SIGN_IN_PATH,
  SPA_ENTRY,
  SPA_EXACT,
  SPA_PREFIXES,
  SPA_REWRITE_TARGET,
  assemblePages,
  checkAppUrl,
  pointSignInAtTheApp,
  redirectsFile,
  rootAbsoluteUrls,
  signInUrl,
} from '../../scripts/assemblePages.mjs';

/* H4: ONE Cloudflare Pages output with the landing at «/» and the app on its routes. These tests build it from the REAL landing folder and a stand-in app build
   (a temp folder shaped like Vite's output), read files only, and open no network and no database. */

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const LANDING = here('../../../../prototypes/landing');
const temp: string[] = [];
afterEach(() => {
  for (const folder of temp.splice(0)) rmSync(folder, { recursive: true, force: true });
});
const tempFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), 'codr-pages-'));
  temp.push(folder);
  return folder;
};

const APP_INDEX = '<!doctype html><html lang="tr" dir="ltr"><head><meta charset="utf-8" /><title>CODR</title><link rel="icon" href="/favicon.svg" type="image/svg+xml" /><script type="module" crossorigin src="/assets/index-AbC123.js"></script><link rel="stylesheet" crossorigin href="/assets/index-XyZ789.css"></head><body><div id="root"></div></body></html>';

/** What `vite build` leaves in dist/: index.html, hashed assets and the public/ files (favicon.svg). */
function standInAppBuild(index = APP_INDEX) {
  const dist = tempFolder();
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), index);
  writeFileSync(join(dist, 'assets', 'index-AbC123.js'), 'console.log("app")');
  writeFileSync(join(dist, 'assets', 'index-XyZ789.css'), 'body{}');
  cpSync(join(LANDING, 'favicon.svg'), join(dist, 'favicon.svg'));
  return dist;
}
const build = (options: { appUrl?: string; spaDir?: string } = {}) => {
  const outDir = join(tempFolder(), 'dist-pages');
  const { files } = assemblePages({ landingDir: LANDING, spaDir: options.spaDir ?? standInAppBuild(), outDir, ...(options.appUrl === undefined ? {} : { appUrl: options.appUrl }) });
  return { outDir, files };
};
const filesUnder = (dir: string, prefix = ''): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]));
const same = (a: string, b: string) => readFileSync(a).equals(readFileSync(b));
// The ONE thing the output changes on the landing's pages (besides 404.html's root-absolute URLs): the sign-in links. Undoing it must give the source back.
const undoSignIn = (html: string) => html.replaceAll(`href="${SIGN_IN_PATH}"`, 'href="login.html"');

type Rule = { from: string; to: string; status: string };
const parseRules = (text: string): Rule[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const [from, to, status] = line.split(/\s+/);
      return { from: from!, to: to!, status: status! };
    });
// the documented behaviour: a splat matches everything after the prefix; every other rule matches the exact path
const rewriteOf = (rules: Rule[], path: string) => rules.find((rule) => (rule.from.endsWith('/*') ? path.startsWith(rule.from.slice(0, -1)) : rule.from === path));

describe('the output: the landing at «/», the app next to it, nothing else', () => {
  it('«/» and the landing pages are the landing\'s own files; the app\'s index.html does not replace them', () => {
    const { outDir } = build();
    // every page is the source page, except that its sign-in links lead to the app (the sign-in describe below says how)
    for (const page of LANDING_PAGES.filter((name) => name !== '404.html')) expect(undoSignIn(readFileSync(join(outDir, page), 'utf8')), page).toBe(readFileSync(join(LANDING, page), 'utf8'));
    expect(readFileSync(join(outDir, 'index.html'), 'utf8')).not.toContain('id="root"');
    expect(readFileSync(join(outDir, 'index.html'), 'utf8')).toContain('data-i18n'); // the landing's markup
    expect(readFileSync(join(outDir, SPA_ENTRY), 'utf8')).toBe(APP_INDEX); // the app's, under its own name
  });

  it('carries the landing\'s css/js/i18n folders unchanged, and the app\'s hashed assets', () => {
    const { outDir } = build();
    for (const folder of ['css', 'js', 'i18n']) {
      const source = filesUnder(join(LANDING, folder));
      expect(source.length).toBeGreaterThan(0);
      expect(filesUnder(join(outDir, folder))).toEqual(source);
      for (const file of source) expect(same(join(outDir, folder, file), join(LANDING, folder, file)), `${folder}/${file}`).toBe(true);
    }
    expect(filesUnder(join(outDir, 'assets')).sort()).toEqual(['index-AbC123.js', 'index-XyZ789.css']);
    expect(same(join(outDir, 'favicon.svg'), join(LANDING, 'favicon.svg'))).toBe(true);
  });

  it('publishes ONLY the landing\'s pages and four folders: no tests, screenshots, dev pages or dev server', () => {
    const { outDir, files } = build();
    const allowed = new Set<string>([...LANDING_FILES, SPA_ENTRY, '_redirects']);
    for (const file of files) {
      const top = file.split('/')[0]!;
      expect(allowed.has(file) || [...LANDING_FOLDERS, 'assets'].includes(top), file).toBe(true);
    }
    expect(files.filter((file) => /\.png$|^tests\/|^dev\/|serve\.js$/.test(file))).toEqual([]);
    expect(existsSync(join(outDir, 'serve.js'))).toBe(false);
    expect(files).toEqual([...files].sort());
  });

  it('is repeatable: a second run into the same folder leaves exactly the same files', () => {
    const outDir = join(tempFolder(), 'dist-pages');
    const options = { landingDir: LANDING, spaDir: standInAppBuild(), outDir };
    const first = assemblePages(options).files;
    writeFileSync(join(outDir, 'stale.txt'), 'left over');
    expect(assemblePages(options).files).toEqual(first);
  });

  it('stops instead of guessing: no app build, a relative asset URL, a file both sides own with different content', () => {
    const outDir = join(tempFolder(), 'dist-pages');
    expect(() => assemblePages({ landingDir: LANDING, spaDir: tempFolder(), outDir })).toThrow(/run the app build/);
    expect(() => build({ spaDir: standInAppBuild(APP_INDEX.replace('src="/assets/', 'src="assets/')) })).toThrow(/relative URL/);
    const clash = standInAppBuild();
    writeFileSync(join(clash, 'favicon.svg'), '<svg/>');
    expect(() => build({ spaDir: clash })).toThrow(/different content/);
  });

  it('never wipes a folder it reads from, or one that contains them', () => {
    const spaDir = standInAppBuild();
    expect(() => assemblePages({ landingDir: LANDING, spaDir, outDir: LANDING })).toThrow(/refusing/);
    expect(() => assemblePages({ landingDir: LANDING, spaDir, outDir: spaDir })).toThrow(/refusing/);
    expect(() => assemblePages({ landingDir: LANDING, spaDir, outDir: join(spaDir, 'assets') })).toThrow(/refusing/);
    expect(() => assemblePages({ landingDir: LANDING, spaDir, outDir: here('../../../../') })).toThrow(/refusing/);
  });
});

describe('_redirects: every route of the app, and nothing of the landing or the API', () => {
  const rules = parseRules(redirectsFile());

  it('is written into the output, and every rule is a 200 rewrite to the app shell', () => {
    const { outDir } = build();
    expect(readFileSync(join(outDir, '_redirects'), 'utf8')).toBe(redirectsFile());
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).toMatchObject({ to: SPA_REWRITE_TARGET, status: '200' });
    expect(SPA_REWRITE_TARGET).toBe(`/${SPA_ENTRY.replace(/\.html$/, '')}`); // /app is how Pages serves app.html
  });

  it('keeps the shape Cloudflare asks for: static rules first, then splat rules; within the limits; one per line', () => {
    const firstSplat = rules.findIndex((rule) => rule.from.includes('*'));
    expect(firstSplat).toBeGreaterThan(0);
    expect(rules.slice(firstSplat).every((rule) => rule.from.endsWith('/*'))).toBe(true);
    expect(rules.slice(0, firstSplat).some((rule) => rule.from.includes('*'))).toBe(false);
    expect(rules.length - firstSplat).toBeLessThanOrEqual(100); // dynamic
    expect(firstSplat).toBeLessThanOrEqual(2000); // static
    expect(new Set(rules.map((rule) => rule.from)).size).toBe(rules.length); // no source twice
    for (const line of redirectsFile().split('\n')) expect(line.length).toBeLessThanOrEqual(1000);
  });

  it.each([
    '/giris',
    '/giris/',
    '/activate',
    '/activate/',
    '/reset-password',
    '/reset-password/',
    '/panel',
    '/panel/',
    '/panel/projeler',
    '/panel/projeler/42',
    '/panel/projeler/42/plan',
    '/panel/projeler/42/blueprint',
    '/platform',
    '/platform/',
    '/platform/giris',
    '/platform/sirketler/yeni',
  ])('%s is answered by the app', (path) => {
    expect(rewriteOf(rules, path)?.to).toBe('/app');
  });

  it.each([
    '/',
    '/index.html',
    '/login.html',
    '/login',
    '/iletisim.html',
    '/yakinda.html',
    '/404.html',
    '/favicon.svg',
    '/css/tokens.css',
    '/js/i18n.js',
    '/i18n/ar.json',
    '/config/app.json',
    '/assets/index-AbC123.js',
    '/app',
    '/api',
    '/api/auth/session',
    '/panelx',
    '/platformer',
    '/foo/bar',
  ])('%s is NOT rewritten (the landing, its files, the API and unknown paths keep their own answer)', (path) => {
    expect(rewriteOf(rules, path)).toBeUndefined();
  });

  it('follows the router: every top-level route of the app is covered, and every listed path is a real route', () => {
    const routes = appRoutes().filter((route) => route.path !== PATHS.home && route.path !== '*');
    expect(routes.length).toBeGreaterThanOrEqual(5);
    for (const route of routes) {
      const path = route.path!;
      expect(rewriteOf(rules, path), `${path} is a route of the app but has no rewrite`).toBeDefined();
      if (route.children) expect(rewriteOf(rules, `${path}/anything/below`), `${path}/… has no rewrite`).toBeDefined();
    }
    const routePaths = new Set(routes.map((route) => route.path));
    for (const listed of [...SPA_EXACT, ...SPA_PREFIXES]) expect(routePaths.has(listed), `${listed} is listed but is not a route`).toBe(true);
    // the landing keeps «/» and the app answers an address it does not know with its own «not found» page
    expect(appRoutes().some((route) => route.path === '*')).toBe(true);
    expect(rewriteOf(rules, PATHS.home)).toBeUndefined();
  });
});

describe('the landing\'s 404.html answers deep addresses', () => {
  it('turns every relative href/src into a root-absolute one (and only those)', () => {
    expect(rootAbsoluteUrls('<link rel="stylesheet" href="css/tokens.css"><script src="js/i18n.js" defer></script><link href="favicon.svg"><a href="index.html">')).toBe(
      '<link rel="stylesheet" href="/css/tokens.css"><script src="/js/i18n.js" defer></script><link href="/favicon.svg"><a href="/index.html">',
    );
    for (const untouched of ['href="#main"', 'href="https://fonts.googleapis.com"', 'href="/already"', 'href="mailto:a@b.c"', 'src="data:image/png;base64,AAA"', 'href="//cdn.example/x"', 'href="?x=1"']) {
      expect(rootAbsoluteUrls(`<a ${untouched}>`)).toBe(`<a ${untouched}>`);
    }
  });

  it('in the output, 404.html loads css/js/i18n from the root whatever the depth of the missing address; the other pages are untouched', () => {
    const { outDir } = build();
    const page = readFileSync(join(outDir, '404.html'), 'utf8');
    const urls = [...page.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((match) => match[1]!);
    expect(urls.length).toBeGreaterThan(10);
    for (const url of urls) expect(/^(\/|#|[a-zA-Z][a-zA-Z0-9+.-]*:)/.test(url), url).toBe(true);
    expect(page).toContain('href="/css/tokens.css"');
    expect(page).toContain('src="/js/i18n.js"');
    expect(page).toContain('href="#main"'); // the skip link still works in place
    expect(undoSignIn(page).replace(/(href|src)="\//g, '$1="')).toBe(readFileSync(join(LANDING, '404.html'), 'utf8')); // nothing else changed
  });
});

describe('the address of the app (config/app.json): no localhost in production, development untouched', () => {
  it('the output says «/» (the same origin) by default and carries no development address', () => {
    const { outDir } = build();
    const raw = readFileSync(join(outDir, 'config', 'app.json'), 'utf8');
    expect(JSON.parse(raw).appUrl).toBe('/');
    expect(raw).not.toMatch(/localhost|127\.0\.0\.1/);
    expect(same(join(outDir, 'config', 'contact.json'), join(LANDING, 'config', 'contact.json'))).toBe(true);
  });

  it('can be set to an https address or to nothing (no link), and nothing else', () => {
    expect(JSON.parse(readFileSync(join(build({ appUrl: 'https://app.codr.example' }).outDir, 'config', 'app.json'), 'utf8')).appUrl).toBe('https://app.codr.example');
    expect(JSON.parse(readFileSync(join(build({ appUrl: '' }).outDir, 'config', 'app.json'), 'utf8')).appUrl).toBe('');
    expect(() => build({ appUrl: 'http://localhost:5173' })).toThrow(/localhost|https/);
  });

  it.each(['', '/', ' / ', 'https://codr.example', 'https://app.codr.example/x'])('accepts «%s»', (value) => {
    expect(() => checkAppUrl(value)).not.toThrow();
  });

  it.each(['http://codr.example', 'http://localhost:5173', 'https://localhost', 'https://x.localhost', 'https://127.0.0.1:3000', 'https://0.0.0.0', 'https://[::1]/', 'ftp://codr.example', 'codr.example', '//codr.example', 'javascript:alert(1)'])(
    'refuses «%s»',
    (value) => {
      expect(() => checkAppUrl(value)).toThrow();
    },
  );

  it('the SOURCE copy keeps the development address, so local development is unchanged', () => {
    expect(JSON.parse(readFileSync(join(LANDING, 'config', 'app.json'), 'utf8')).appUrl).toBe('http://localhost:5173');
  });

  it('the landing\'s own code (js/login.js) turns «/» into a link on its own origin, and every address it accepted before still works', () => {
    const source = readFileSync(join(LANDING, 'js', 'login.js'), 'utf8');
    const line = source.split('\n').find((candidate) => candidate.trim().startsWith('const door ='));
    expect(line, 'login.js has no `door` helper').toBeDefined();
    expect(source).toContain("const reset = base && door(base, 'reset-password');"); // an empty address still means «no link»
    // The line is the repository's own shipped code, not input from anywhere else. It runs in an empty vm context that offers only `URL` and a fake `location`.
    const door = runInNewContext(`${line!.trim()}\ndoor`, { URL, location: { href: 'https://codr.example/login.html' } }) as (base: string, path: string) => string | null;
    expect(door('/', 'reset-password')).toBe('https://codr.example/reset-password');
    expect(door('https://app.example.com', 'reset-password')).toBe('https://app.example.com/reset-password');
    expect(door('https://app.example.com/sub/', 'reset-password')).toBe('https://app.example.com/sub/reset-password');
    expect(door('http://localhost:5173', 'reset-password')).toBe('http://localhost:5173/reset-password'); // the development value
    expect(door('javascript:alert(1)', 'reset-password')).toBeNull();
    expect(door('ftp://files.example', 'reset-password')).toBeNull();
  });
});

/* The landing's «Giriş Yap» buttons and links led to login.html, a prototype form that never signs anybody in. In the production output they lead to the real
   sign-in page of the app (/giris). The sources keep login.html: the dev server and the landing's own tests use it. */
describe('the landing\'s sign-in buttons lead to the real sign-in page, not to the prototype', () => {
  const flatten = (value: unknown, prefix = ''): Array<[string, string]> =>
    Object.entries(value as Record<string, unknown>).flatMap(([key, entry]): Array<[string, string]> =>
      typeof entry === 'string' ? [[`${prefix}${key}`, entry]] : entry && typeof entry === 'object' ? flatten(entry, `${prefix}${key}.`) : [],
    );
  const locale = (code: string) => flatten(JSON.parse(readFileSync(join(LANDING, 'i18n', `${code}.json`), 'utf8')));
  // the translation keys whose Turkish text is «Giriş Yap» (or «Giriş»): these are the labels of a sign-in button or link
  const SIGN_IN_KEYS = new Set(locale('tr').filter(([, text]) => text === 'Giriş Yap' || text === 'Giriş').map(([key]) => key));
  const anchors = (html: string) =>
    [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({
      href: /\bhref="([^"]*)"/.exec(match[1]!)?.[1] ?? null,
      keys: [...`${match[1]}${match[2]}`.matchAll(/data-i18n="([^"]+)"/g)].map((key) => key[1]!),
    }));
  const signInLinks = (html: string) => anchors(html).filter((anchor) => anchor.keys.some((key) => SIGN_IN_KEYS.has(key)));
  const page = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8');
  const count = (html: string, text: string) => html.split(text).length - 1;
  const PER_PAGE: Record<string, number> = { 'index.html': 4, 'iletisim.html': 2, '404.html': 1, 'yakinda.html': 0 }; // desktop nav, header/mobile nav, hero button, footer / two nav links / one button

  it('«Giriş Yap» is the label of exactly two translation keys, nav.login and the hero button, and both exist in English and Arabic', () => {
    expect([...SIGN_IN_KEYS].filter((key) => !key.startsWith('login.')).sort()).toEqual(['hero.ctaPrimary', 'nav.login']);
    for (const code of ['en', 'ar']) {
      const keys = new Map(locale(code));
      for (const key of ['hero.ctaPrimary', 'nav.login']) expect(keys.get(key)?.length ?? 0, `${code} ${key}`).toBeGreaterThan(0);
    }
    expect(new Map(locale('en')).get('nav.login')).toBe('Log in');
  });

  it('in the output EVERY sign-in button and link of the landing pages leads to /giris: 7 of them, and none leads to login.html', () => {
    const { outDir } = build();
    let total = 0;
    for (const name of SIGN_IN_PAGES) {
      const html = page(outDir, name);
      const links = signInLinks(html);
      expect(links.length, `${name}: how many sign-in links`).toBe(PER_PAGE[name]);
      for (const link of links) expect(link.href, `${name}: ${link.keys.join(' ')}`).toBe('/giris');
      expect(html, name).not.toMatch(/href="login\.html"/);
      total += links.length;
    }
    expect(total).toBe(7);
  });

  it('is the same set of links as in the sources: each link that led to login.html now leads to /giris, and the pages are otherwise unchanged', () => {
    const { outDir } = build();
    for (const name of SIGN_IN_PAGES) {
      expect(count(page(LANDING, name), 'href="login.html"'), `${name} (source)`).toBe(PER_PAGE[name]);
      expect(count(page(outDir, name), 'href="/giris"'), `${name} (output)`).toBe(PER_PAGE[name]);
      expect(count(page(outDir, name), 'href="/giris"') + count(page(outDir, name), 'login.html'), name).toBe(PER_PAGE[name]);
    }
  });

  it('the prototype page itself is still shipped, byte for byte (compatibility), with its own link to itself', () => {
    const { outDir } = build();
    expect(same(join(outDir, 'login.html'), join(LANDING, 'login.html'))).toBe(true);
    expect(page(outDir, 'login.html')).toContain('href="login.html"');
    expect(page(outDir, 'login.html')).not.toContain('href="/giris"');
  });

  it('the SOURCES still lead to login.html, so the dev server and the landing\'s own tests are unaffected', () => {
    for (const name of SIGN_IN_PAGES) {
      expect(count(page(LANDING, name), 'href="login.html"'), name).toBe(PER_PAGE[name]);
      expect(page(LANDING, name), name).not.toContain('href="/giris"');
    }
  });

  it('follows the address of the app: another origin gets its own /giris; with no app address the buttons keep the landing\'s login page', () => {
    for (const [appUrl, target] of [['https://app.codr.example', 'https://app.codr.example/giris'], ['https://app.codr.example/sub/', 'https://app.codr.example/sub/giris']] as const) {
      const { outDir } = build({ appUrl });
      for (const name of SIGN_IN_PAGES) for (const link of signInLinks(page(outDir, name))) expect(link.href, `${appUrl} ${name}`).toBe(target);
    }
    const { outDir } = build({ appUrl: '' });
    for (const name of SIGN_IN_PAGES) {
      expect(count(page(outDir, name), 'href="login.html"') + count(page(outDir, name), 'href="/login.html"'), name).toBe(PER_PAGE[name]); // 404.html is made root-absolute
      expect(page(outDir, name), name).not.toContain('/giris');
    }
  });

  it('signInUrl and pointSignInAtTheApp, on their own', () => {
    expect(signInUrl('/')).toBe('/giris');
    expect(signInUrl('https://app.codr.example')).toBe('https://app.codr.example/giris');
    expect(signInUrl('https://app.codr.example/sub')).toBe('https://app.codr.example/sub/giris');
    expect(signInUrl('')).toBeNull();
    expect(pointSignInAtTheApp('<a href="login.html" class="x">Giriş Yap</a><a href="iletisim.html">İletişim</a><a href="#top">Top</a><p data-x="login.html">login.html</p>', '/giris')).toBe(
      '<a href="/giris" class="x">Giriş Yap</a><a href="iletisim.html">İletişim</a><a href="#top">Top</a><p data-x="login.html">login.html</p>',
    );
  });

  // A copy of the landing in which index.html gets one more link at its end.
  const landingWithLink = (link: string) => {
    const dir = tempFolder();
    for (const name of LANDING_FILES) cpSync(join(LANDING, name), join(dir, name));
    for (const folder of LANDING_FOLDERS) cpSync(join(LANDING, folder), join(dir, folder), { recursive: true });
    writeFileSync(join(dir, 'index.html'), page(LANDING, 'index.html').replace('</body>', `${link}</body>`));
    return dir;
  };
  const assembleWith = (landingDir: string) => assemblePages({ landingDir, spaDir: standInAppBuild(), outDir: join(tempFolder(), 'dist-pages') });

  it('a link to the prototype in a spelling the rewrite does not know STOPS the build instead of shipping it', () => {
    for (const link of ['<a href=\'login.html\'>x</a>', '<a href="/login">x</a>', '<a href="login">x</a>', '<a href="login.html#top">x</a>', '<a href=login.html>x</a>']) {
      expect(() => assembleWith(landingWithLink(link)), link).toThrow(/still links to the prototype sign-in page/);
    }
  });

  it('…but a link that only looks similar is fine', () => {
    for (const link of ['<a href="login-help.html">x</a>', '<a href="mylogin.html">x</a>', '<a href="/giris">x</a>', '<a href="iletisim.html">login.html</a>']) {
      expect(() => assembleWith(landingWithLink(link)), link).not.toThrow();
    }
  });
});

describe('development and the plain build are untouched', () => {
  it('the dev server\'s landing allow-list is the production one (they cannot drift apart)', () => {
    const config = readFileSync(here('../../vite.config.ts'), 'utf8');
    const quoted = (pattern: RegExp) => [...(pattern.exec(config)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]!);
    const pages = quoted(/const LANDING_PAGES = new Set\(\[([^\]]*)\]\)/).filter((entry) => entry !== '/').map((entry) => entry.slice(1));
    const folders = quoted(/const LANDING_FOLDERS = \[([^\]]*)\]/).map((entry) => entry.replaceAll('/', ''));
    expect(pages.sort()).toEqual([...LANDING_PAGES].sort());
    expect(folders.sort()).toEqual([...LANDING_FOLDERS].sort());
  });

  it('`build` is still the plain app build; the Pages output is a separate script', () => {
    const scripts = JSON.parse(readFileSync(here('../../package.json'), 'utf8')).scripts as Record<string, string>;
    expect(scripts.build).toBe('npm run typecheck && vite build');
    expect(scripts.dev).toBe('vite');
    expect(scripts.preview).toBe('vite preview');
    expect(scripts['build:pages']).toBe('npm run build && node scripts/assemblePages.mjs');
  });
});
