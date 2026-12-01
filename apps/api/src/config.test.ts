import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

// A fake connection string: the tests below prove it is never printed back.
const DB = 'postgresql://app_user:fake-db-password-123@127.0.0.1:5432/codr';
const BASE = { DATABASE_URL: DB };
// Production now needs the mail settings (C2): a made-up key and a sender on a real-looking domain. Nothing is ever sent from these tests.
const PROD_MAIL = { RESEND_API_KEY: 're_made_up_key_for_tests_only', MAIL_FROM: 'CODR <no-reply@mail.codr-demo.dev>' };

const problems = (env: Record<string, string>) => {
  try {
    loadConfig({ ...BASE, ...env });
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
};

describe('loadConfig', () => {
  it('has safe defaults: development, loopback only, port 3001, proxy NOT trusted, 2 h idle / 12 h absolute sessions', () => {
    expect(loadConfig(BASE)).toEqual({
      nodeEnv: 'development',
      host: '127.0.0.1',
      port: 3001,
      logLevel: 'info',
      appOrigin: 'http://localhost:5173',
      trustProxy: false,
      proxyRequired: false,
      databaseUrl: DB,
      sessionIdleMinutes: 120,
      sessionMaxHours: 12,
      inviteTtlHours: 72,
      resetTtlMinutes: 60,
      mailEnabled: true,
      mailOutboxDir: '.outbox',
      mailFrom: 'CODR <no-reply@codr.invalid>',
    });
  });

  it('reads every setting and normalises the origin (no trailing slash, default port dropped)', () => {
    const config = loadConfig({ ...BASE, ...PROD_MAIL, NODE_ENV: 'production', HOST: '0.0.0.0', PORT: '8080', LOG_LEVEL: 'warn', APP_ORIGIN: 'https://app.codr.example:443/', TRUST_PROXY: 'true', SESSION_IDLE_MINUTES: '30', SESSION_MAX_HOURS: '8' });
    expect(config).toMatchObject({ nodeEnv: 'production', host: '0.0.0.0', port: 8080, logLevel: 'warn', appOrigin: 'https://app.codr.example', trustProxy: true, sessionIdleMinutes: 30, sessionMaxHours: 8 });
  });

  it('REQUIRES the database connection string (the server must not start half-configured)', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(problems({ DATABASE_URL: '' })[0]).toMatch(/^DATABASE_URL:/);
    expect(problems({ DATABASE_URL: 'not a url' })[0]).toMatch(/^DATABASE_URL:/);
  });

  it.each(['0', '65536', '-1', '30.5', 'abc'])('rejects the port «%s»', (port) => {
    expect(problems({ PORT: port })).toHaveLength(1);
    expect(problems({ PORT: port })[0]).toMatch(/^PORT:/);
  });

  it('keeps session lifetimes within sane bounds', () => {
    for (const bad of ['0', '4', '1441', 'x']) expect(problems({ SESSION_IDLE_MINUTES: bad })[0], bad).toMatch(/^SESSION_IDLE_MINUTES:/);
    for (const bad of ['0', '721', 'x']) expect(problems({ SESSION_MAX_HOURS: bad })[0], bad).toMatch(/^SESSION_MAX_HOURS:/);
    expect(problems({ SESSION_IDLE_MINUTES: '5', SESSION_MAX_HOURS: '720' })).toEqual([]);
  });

  it('rejects an unknown environment, log level and boolean', () => {
    expect(problems({ NODE_ENV: 'staging' })[0]).toMatch(/^NODE_ENV:/);
    expect(problems({ LOG_LEVEL: 'loud' })[0]).toMatch(/^LOG_LEVEL:/);
    expect(problems({ TRUST_PROXY: 'yes' })[0]).toMatch(/^TRUST_PROXY:/);
  });

  it('requires https for the web origin in production, but allows http locally', () => {
    expect(problems({ ...PROD_MAIL, NODE_ENV: 'production', APP_ORIGIN: 'http://app.codr.example' })).toEqual(['APP_ORIGIN: must use https:// in production']);
    expect(problems({ NODE_ENV: 'development', APP_ORIGIN: 'http://localhost:5173' })).toEqual([]);
  });

  it('accepts an origin only: no path, query or fragment', () => {
    for (const bad of ['http://localhost:5173/app', 'http://localhost:5173/?x=1', 'http://localhost:5173/#top']) {
      expect(problems({ APP_ORIGIN: bad }), bad).toEqual(['APP_ORIGIN: must be an origin only (no path, query or fragment)']);
    }
    expect(problems({ APP_ORIGIN: 'not a url' })[0]).toMatch(/^APP_ORIGIN:/);
  });

  it('production without HOST listens on every interface (the platform proxy cannot reach loopback); development and test stay on loopback', () => {
    const production = { ...PROD_MAIL, NODE_ENV: 'production', APP_ORIGIN: 'https://app.codr.example' };
    expect(loadConfig({ ...BASE, ...production }).host).toBe('0.0.0.0');
    expect(loadConfig({ ...BASE, NODE_ENV: 'development' }).host).toBe('127.0.0.1');
    expect(loadConfig({ ...BASE, NODE_ENV: 'test' }).host).toBe('127.0.0.1');
  });

  it('an explicit HOST wins in development; in production only a non-loopback one is accepted; an empty HOST is refused, not defaulted', () => {
    const production = { ...PROD_MAIL, NODE_ENV: 'production', APP_ORIGIN: 'https://app.codr.example' };
    expect(loadConfig({ ...BASE, HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
    expect(loadConfig({ ...BASE, HOST: '127.0.0.1' }).host).toBe('127.0.0.1'); // development: listening on loopback is the point
    expect(loadConfig({ ...BASE, ...production, HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
    expect(loadConfig({ ...BASE, ...production, HOST: '::' }).host).toBe('::');
    expect(problems({ HOST: '' })[0]).toMatch(/^HOST:/);
  });

  it.each(['127.0.0.1', '127.1.2.3', 'localhost', 'LOCALHOST', '::1', '[::1]'])('production refuses HOST=%s: a hosting platform cannot reach a loopback address (the deployment would look alive and answer 502)', (host) => {
    const found = problems({ ...PROD_MAIL, NODE_ENV: 'production', APP_ORIGIN: 'https://app.codr.example', HOST: host });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^HOST: must not be a loopback address in production/);
  });

  it('APP_PREVIEW_ORIGINS is off by default; on, it derives the accepted preview suffix from APP_ORIGIN itself', () => {
    expect(loadConfig(BASE).previewOriginSuffix).toBeUndefined();
    expect(loadConfig({ ...BASE, APP_ORIGIN: 'https://app.codr.example', APP_PREVIEW_ORIGINS: 'false' }).previewOriginSuffix).toBeUndefined();
    expect(loadConfig({ ...BASE, APP_ORIGIN: 'https://app.codr.example/', APP_PREVIEW_ORIGINS: 'true' }).previewOriginSuffix).toBe('.app.codr.example');
    expect(loadConfig({ ...BASE, APP_ORIGIN: 'https://app.codr.example:443', APP_PREVIEW_ORIGINS: 'true' }).previewOriginSuffix).toBe('.app.codr.example'); // the default port is dropped
  });

  it.each([
    ['http://app.codr.example', 'not https'],
    ['https://app.codr.example:8443', 'has a port'],
    ['http://localhost:5173', 'localhost'],
    ['https://localhost', 'a host without a dot'],
    ['https://203.0.113.9', 'an address'],
    ['https://[::1]', 'an IPv6 address'],
  ])('APP_PREVIEW_ORIGINS=true is refused with APP_ORIGIN %s (%s)', (origin) => {
    const found = problems({ APP_ORIGIN: origin, APP_PREVIEW_ORIGINS: 'true' });
    expect(found.some((problem) => problem.startsWith('APP_PREVIEW_ORIGINS: can be true only with an https APP_ORIGIN'))).toBe(true);
  });

  it('APP_PREVIEW_ORIGINS accepts only the exact words true and false', () => {
    expect(problems({ APP_PREVIEW_ORIGINS: 'yes' }).some((problem) => problem.startsWith('APP_PREVIEW_ORIGINS:'))).toBe(true);
  });

  it('a Railway-style production environment (platform PORT, https origin, e-mail switched off, nothing else) starts and listens on every interface at that port', () => {
    const config = loadConfig({ ...BASE, NODE_ENV: 'production', APP_ORIGIN: 'https://codr.pages.dev', PORT: '8080', MAIL_ENABLED: 'false' });
    expect(config).toMatchObject({ nodeEnv: 'production', host: '0.0.0.0', port: 8080, mailEnabled: false, appOrigin: 'https://codr.pages.dev' });
  });

  it.each(['postgresql://app_user:fake-db-password-123@db.internal:5432/codr', 'postgres://app_user:fake-db-password-123@db.internal/codr'])('DATABASE_URL %s is a PostgreSQL address and is accepted', (url) => {
    expect(loadConfig({ DATABASE_URL: url }).databaseUrl).toBe(url);
  });

  it.each(['https://app_user:fake-db-password-123@db.internal/codr', 'mysql://app_user:fake-db-password-123@db.internal/codr', 'file:///data/codr.db', '${{Postgres.DATABASE_URL}}', 'postgresql//app_user@db.internal/codr', 'db.internal:5432/codr', ''])('DATABASE_URL %j is refused by name, with the rule and never the value', (url) => {
    const found = problems({ DATABASE_URL: url });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^DATABASE_URL: must be a PostgreSQL address starting with postgresql:\/\//);
    expect(found[0]).not.toContain('fake-db-password-123');
  });

  it('takes the port the platform provides (a string in the environment), with no .env file involved', () => {
    expect(loadConfig({ ...BASE, ...PROD_MAIL, NODE_ENV: 'production', APP_ORIGIN: 'https://app.codr.example', PORT: '43117' }).port).toBe(43117);
    expect(loadConfig(BASE).port).toBe(3001); // no PORT: the local default
  });

  it('the start script needs no .env file and no flag (a platform has none; server.ts loads .env quietly when it exists), and tsx is a PRODUCTION dependency', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.scripts.start).toBe('tsx src/server.ts'); // no --env-file at all: «.env: not found» and the «.env not found» warning are both impossible
    expect(pkg.scripts.dev).toBe('tsx watch --env-file=.env src/server.ts'); // local development is unchanged
    expect(pkg.dependencies.tsx).toBeDefined(); // `start` runs it: a production install (npm ci --omit=dev) must contain it
    expect(pkg.devDependencies.tsx).toBeUndefined();
  });

  it('reports every problem at once', () => {
    expect(problems({ PORT: 'x', NODE_ENV: 'staging', TRUST_PROXY: 'maybe' })).toHaveLength(3);
  });

  it('never prints a configured VALUE in the error (a value could be a secret)', () => {
    try {
      loadConfig({ DATABASE_URL: 'postgresql://u:fake-db-password-123@bad host/x', PORT: 'super-secret-value-123', LOG_LEVEL: 'hunter2' });
      expect.unreachable();
    } catch (error) {
      const message = (error as ConfigError).message;
      for (const secret of ['super-secret-value-123', 'hunter2', 'fake-db-password-123']) expect(message).not.toContain(secret);
    }
  });
});
