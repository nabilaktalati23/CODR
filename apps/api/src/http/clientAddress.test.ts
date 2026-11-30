import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { ConfigError, loadConfig } from '../config.js';
import { LoginThrottle } from '../auth/throttle.js';
import type { Database } from '../db/database.js';
import { createClientAddress, createProxyCheck, isHealthCheck, parseClientAddress, PROXY_CLIENT_IP_HEADER, PROXY_SECRET_HEADER, rateLimitKey } from './clientAddress.js';

/* H3: the client's address behind a trusted front proxy. It is believed only when the request proves it comes from the proxy (a shared secret); in every other
   case the socket's address counts. The database is a stub that fails loudly: every request is stopped by validation (400) or by a limit (429) before it.
   Every secret below is a fake made up for the test. */

const ORIGIN = 'http://localhost:5173';
const PEER = '10.0.0.5'; // the socket: the platform's edge in front of the API, or the caller itself on a direct connection
const SECRET = '348142995e9e7cb8fdf64ae2cd3f5c872f04dd6fc02894da6141487360a198ec';
const noDb: Database = { run: async () => { throw new Error('the database must not be used in this test'); }, close: async () => undefined };

const opened: Array<{ close: () => Promise<undefined> }> = [];
afterEach(async () => {
  while (opened.length) await opened.pop()?.close();
});

async function make(env: Record<string, string> = {}, logStream?: Writable, throttle?: LoginThrottle) {
  const config = loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', LOG_LEVEL: logStream ? 'trace' : 'silent', ...env });
  const app = await buildApp(config, { db: noDb, ...(logStream ? { logStream } : {}), ...(throttle ? { throttle } : {}) });
  app.get('/client-ip', async (request) => ({ clientIp: request.clientIp, ip: request.ip }));
  opened.push(app);
  return app;
}
const withSecret = () => make({ PROXY_SHARED_SECRET: SECRET });
type App = Awaited<ReturnType<typeof make>>;

const asProxy = (clientIp: string | undefined, extra: Record<string, string> = {}) => ({
  [PROXY_SECRET_HEADER]: SECRET,
  ...(clientIp === undefined ? {} : { [PROXY_CLIENT_IP_HEADER]: clientIp }),
  ...extra,
});

const whoIs = async (app: App, headers: Record<string, string>) =>
  (await app.inject({ method: 'GET', url: '/client-ip', remoteAddress: PEER, headers })).json<{ clientIp: string; ip: string }>();

// An empty body fails validation (400), so nothing is hashed, yet every request counts against the route's limit: 20 a minute per client address.
const signIn = (app: App, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url: '/auth/sign-in', remoteAddress: PEER, headers: { origin: ORIGIN, ...headers }, payload: {} });
const statusesOf = async (app: App, headers: (i: number) => Record<string, string>, count = 21) => {
  const statuses: number[] = [];
  for (let i = 0; i < count; i++) statuses.push((await signIn(app, headers(i))).statusCode);
  return statuses;
};
const never429 = (statuses: number[]) => statuses.every((status) => status === 400);
const onlyTheLastIs429 = (statuses: number[]) => statuses.slice(0, 20).every((status) => status === 400) && statuses[20] === 429;

describe('parseClientAddress: one plain address, nothing else', () => {
  it.each(['203.0.113.9', '0.0.0.0', '255.255.255.255', '2001:db8::1', '::1', '::ffff:203.0.113.9', '2001:db8:85a3:0:0:8a2e:370:7334'])('accepts «%s»', (value) => {
    expect(parseClientAddress(value)).toBe(value);
  });

  it('lower-cases IPv6, so one client cannot own several spellings', () => {
    expect(parseClientAddress('2001:DB8::ABCD')).toBe('2001:db8::abcd');
  });

  it.each([
    ['empty', ''],
    ['a list', '203.0.113.9, 198.51.100.1'],
    ['two values joined by a comma', '203.0.113.9,198.51.100.1'],
    ['a port', '203.0.113.9:443'],
    ['an IPv6 with brackets', '[2001:db8::1]'],
    ['an IPv6 with a port', '[2001:db8::1]:443'],
    ['an IPv6 zone', 'fe80::1%eth0'],
    ['leading space', ' 203.0.113.9'],
    ['trailing space', '203.0.113.9 '],
    ['a name', 'client.example.com'],
    ['unknown', 'unknown'],
    ['too few parts', '203.0.113'],
    ['too many parts', '203.0.113.9.1'],
    ['an octet over 255', '203.0.113.256'],
    ['a leading zero', '203.0.113.09'],
    ['a decimal integer', '3405803785'],
    ['hexadecimal', '0xcb007109'],
    ['a CIDR', '203.0.113.0/24'],
    ['a newline', '203.0.113.9\n'],
    ['a NUL byte', '203.0.113.9\0'],
    ['too long', `2001:db8::${'1'.repeat(40)}`],
  ])('refuses %s', (_name, value) => {
    expect(parseClientAddress(value)).toBeUndefined();
  });

  it('refuses a value that is not a string (a repeated header arrives as a list, a missing one as undefined)', () => {
    for (const value of [undefined, null, 42, ['203.0.113.9'], ['203.0.113.9', '198.51.100.1'], {}]) expect(parseClientAddress(value)).toBeUndefined();
  });
});

describe('createClientAddress: who the client is', () => {
  const request = (headers: Record<string, string | string[]>) => ({ ip: PEER, headers });

  it('with no secret configured the connection decides and BOTH proxy headers are ignored (missing secret → no trust)', () => {
    const resolve = createClientAddress(undefined);
    expect(resolve(request(asProxy('203.0.113.9', { 'x-forwarded-for': '198.51.100.7' })))).toBe(PEER);
    expect(resolve(request({}))).toBe(PEER);
  });

  it('with the right secret and a valid address, that address is the client', () => {
    expect(createClientAddress(SECRET)(request(asProxy('203.0.113.9')))).toBe('203.0.113.9');
    expect(createClientAddress(SECRET)(request(asProxy('2001:DB8::1')))).toBe('2001:db8::1');
  });

  it('a missing, empty or wrong secret is a direct call: the connection decides, whatever address is claimed', () => {
    const resolve = createClientAddress(SECRET);
    expect(resolve(request({ [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' }))).toBe(PEER);
    expect(resolve(request({ [PROXY_SECRET_HEADER]: '', [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' }))).toBe(PEER);
    expect(resolve(request({ [PROXY_SECRET_HEADER]: `${SECRET.slice(0, -1)}x`, [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' }))).toBe(PEER);
    expect(resolve(request({ [PROXY_SECRET_HEADER]: SECRET.slice(0, 20), [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' }))).toBe(PEER); // a prefix is not the secret
    expect(resolve(request({ [PROXY_SECRET_HEADER]: `${SECRET}${SECRET}`, [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' }))).toBe(PEER); // neither is a longer value
    expect(resolve(request({ [PROXY_SECRET_HEADER]: SECRET.toUpperCase(), [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' }))).toBe(PEER);
  });

  it('a repeated secret header (a list) is not the secret', () => {
    expect(createClientAddress(SECRET)(request({ [PROXY_SECRET_HEADER]: [SECRET, SECRET], [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' }))).toBe(PEER);
  });

  it('with the right secret but a missing or malformed address, the connection decides (the value is never «repaired»)', () => {
    const resolve = createClientAddress(SECRET);
    expect(resolve(request(asProxy(undefined)))).toBe(PEER);
    for (const bad of ['', '203.0.113.9, 198.51.100.1', '203.0.113.9:443', 'fe80::1%eth0', 'client.example.com', '203.0.113.256', ' 203.0.113.9']) {
      expect(resolve(request(asProxy(bad))), bad).toBe(PEER);
    }
    expect(resolve(request({ [PROXY_SECRET_HEADER]: SECRET, [PROXY_CLIENT_IP_HEADER]: ['203.0.113.9', '198.51.100.1'] }))).toBe(PEER);
  });

  it('never reads X-Forwarded-For, with or without the secret', () => {
    const resolve = createClientAddress(SECRET);
    expect(resolve(request({ 'x-forwarded-for': '198.51.100.7' }))).toBe(PEER);
    expect(resolve(request(asProxy(undefined, { 'x-forwarded-for': '198.51.100.7' })))).toBe(PEER);
    expect(resolve(request(asProxy('203.0.113.9', { 'x-forwarded-for': '198.51.100.7' })))).toBe('203.0.113.9');
  });
});

describe('rateLimitKey: the bucket of an address', () => {
  it('keeps an IPv4 address as it is and maps an IPv4-mapped IPv6 address to the same bucket', () => {
    expect(rateLimitKey('203.0.113.9')).toBe('203.0.113.9');
    expect(rateLimitKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(rateLimitKey('::ffff:cb00:7109')).toBe('203.0.113.9');
  });

  it('puts every address of one IPv6 /56 into ONE bucket (a person owns a whole /64) and different networks into different ones', () => {
    expect(rateLimitKey('2001:db8:1:ab00::1')).toBe(rateLimitKey('2001:db8:1:abff:ffff:ffff:ffff:ffff'));
    expect(rateLimitKey('2001:db8:1:ab00::1')).not.toBe(rateLimitKey('2001:db8:1:ac00::1'));
    expect(rateLimitKey('2001:db8:1:ab00::1')).not.toBe(rateLimitKey('2001:db8:2:ab00::1'));
    expect(rateLimitKey('2001:db8:1:ab00::1')).not.toBe(rateLimitKey('203.0.113.9'));
  });

  it('copes with the spellings of the same IPv6 address', () => {
    expect(rateLimitKey('2001:DB8:0:0:0:0:0:1')).toBe(rateLimitKey('2001:db8::1'));
    expect(rateLimitKey('::1')).toBe(rateLimitKey('0:0:0:0:0:0:0:1'));
    expect(rateLimitKey('::')).toBe(rateLimitKey('0:0:0:0:0:0:0:0'));
  });
});

describe('PROXY_SHARED_SECRET in the configuration', () => {
  const DB = 'postgresql://stub:stub@127.0.0.1:5432/stub';
  const problems = (env: Record<string, string>) => {
    try {
      loadConfig({ DATABASE_URL: DB, ...env });
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
    return [];
  };

  it('is optional: unset means no trusted proxy', () => {
    expect(loadConfig({ DATABASE_URL: DB }).proxySharedSecret).toBeUndefined();
  });

  it('accepts 32 to 256 printable characters', () => {
    expect(loadConfig({ DATABASE_URL: DB, PROXY_SHARED_SECRET: SECRET }).proxySharedSecret).toBe(SECRET);
    expect(problems({ PROXY_SHARED_SECRET: 'a'.repeat(32) })).toEqual([]);
    expect(problems({ PROXY_SHARED_SECRET: 'a'.repeat(256) })).toEqual([]);
  });

  it.each([
    ['empty (a half-finished setting is not «off»)', ''],
    ['31 characters', 'a'.repeat(31)],
    ['257 characters', 'a'.repeat(257)],
    ['a space inside', `${'a'.repeat(20)} ${'b'.repeat(20)}`],
    ['a newline', `${'a'.repeat(40)}\n`],
    ['a non-ASCII character', `${'a'.repeat(40)}é`],
  ])('refuses %s, and says only the NAME and the rule', (_name, secret) => {
    const found = problems({ PROXY_SHARED_SECRET: secret });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^PROXY_SHARED_SECRET: must be 32 to 256 printable characters/);
  });

  it('cannot be combined with TRUST_PROXY=true (that would let X-Forwarded-For decide the address again), and never prints the secret', () => {
    const found = problems({ PROXY_SHARED_SECRET: SECRET, TRUST_PROXY: 'true' });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^TRUST_PROXY: must be false when PROXY_SHARED_SECRET is set/);
    expect(found.join('\n')).not.toContain(SECRET);
    expect(problems({ PROXY_SHARED_SECRET: SECRET, TRUST_PROXY: 'false' })).toEqual([]);
    expect(problems({ TRUST_PROXY: 'true' })).toEqual([]); // the legacy mode without a secret is unchanged
  });

  it('a wrong secret is reported without its value', () => {
    const bad = 'short secret value 123';
    expect(problems({ PROXY_SHARED_SECRET: bad }).join('\n')).not.toContain(bad);
  });
});

describe('behind the trusted proxy (secret configured)', () => {
  it('request.clientIp is the address the proxy vouches for; request.ip stays the connection', async () => {
    const app = await withSecret();
    expect(await whoIs(app, asProxy('203.0.113.9'))).toEqual({ clientIp: '203.0.113.9', ip: PEER });
  });

  it('gives each client behind the proxy its own budget of requests', async () => {
    const app = await withSecret();
    expect(never429(await statusesOf(app, (i) => asProxy(`203.0.113.${i + 1}`)))).toBe(true);
  });

  it('still limits ONE client: its 21st request in a minute is answered 429, while another client is untouched', async () => {
    const app = await withSecret();
    expect(onlyTheLastIs429(await statusesOf(app, () => asProxy('203.0.113.9')))).toBe(true);
    expect((await signIn(app, asProxy('203.0.113.10'))).statusCode).toBe(400);
  });

  it('keeps the IPv6 /56 grouping of the default limit: 21 addresses of one /56 are ONE client', async () => {
    const app = await withSecret();
    const statuses = await statusesOf(app, (i) => asProxy(`2001:db8:1:ab${i.toString(16).padStart(2, '0')}::1`)); // differ in the 4th group, still inside one /56
    expect(onlyTheLastIs429(statuses)).toBe(true);
    expect(never429(await statusesOf(app, (i) => asProxy(`2001:db8:2:${(i + 1).toString(16)}00::1`)))).toBe(true); // 21 different /56 networks: no limit
  });

  it('ignores X-Forwarded-For even from the proxy: the client address is the one in X-CODR-Client-IP only', async () => {
    const app = await withSecret();
    expect(await whoIs(app, asProxy('203.0.113.9', { 'x-forwarded-for': '198.51.100.7' }))).toMatchObject({ clientIp: '203.0.113.9' });
    // an APPENDING proxy (the case that breaks TRUST_PROXY=true) changes nothing: the client picks neither the bucket nor the address
    expect(onlyTheLastIs429(await statusesOf(app, (i) => asProxy('203.0.113.9', { 'x-forwarded-for': `198.51.100.${i + 1}, 203.0.113.9` })))).toBe(true);
  });
});

describe('direct requests and spoofed headers (secret configured): the connection decides', () => {
  it('a direct call is the connection, and X-CODR-Client-IP / X-Forwarded-For cannot change that', async () => {
    const app = await withSecret();
    expect(await whoIs(app, {})).toEqual({ clientIp: PEER, ip: PEER });
    expect(await whoIs(app, { [PROXY_CLIENT_IP_HEADER]: '203.0.113.9', 'x-forwarded-for': '198.51.100.7' })).toEqual({ clientIp: PEER, ip: PEER });
  });

  it('cannot pick another address with X-CODR-Client-IP alone: 21 «different» callers are one, and the 21st is limited', async () => {
    const app = await withSecret();
    expect(onlyTheLastIs429(await statusesOf(app, (i) => ({ [PROXY_CLIENT_IP_HEADER]: `203.0.113.${i + 1}` })))).toBe(true);
  });

  it('cannot pick another address with X-Forwarded-For: 21 «different» callers are one, and the 21st is limited', async () => {
    const app = await withSecret();
    expect(onlyTheLastIs429(await statusesOf(app, (i) => ({ 'x-forwarded-for': `203.0.113.${i + 1}` })))).toBe(true);
  });

  it('a WRONG secret changes nothing: the connection decides', async () => {
    const app = await withSecret();
    const wrong = (i: number) => ({ [PROXY_SECRET_HEADER]: `${SECRET.slice(0, -1)}0`, [PROXY_CLIENT_IP_HEADER]: `203.0.113.${i + 1}` });
    expect(await whoIs(app, wrong(0))).toEqual({ clientIp: PEER, ip: PEER });
    expect(onlyTheLastIs429(await statusesOf(app, wrong))).toBe(true);
  });

  it('a direct caller who exhausts the connection budget cannot lock out a client behind the proxy', async () => {
    const app = await withSecret();
    expect(onlyTheLastIs429(await statusesOf(app, (i) => ({ [PROXY_CLIENT_IP_HEADER]: `203.0.113.${i + 1}` })))).toBe(true);
    expect((await signIn(app, asProxy('203.0.113.77'))).statusCode).toBe(400); // the proxied client has its own budget
  });

  it('a MALFORMED address from the proxy is not used: the budget is the connection\'s, never a value somebody chose', async () => {
    const app = await withSecret();
    const malformed = ['203.0.113.9, 198.51.100.1', '203.0.113.9:443', '[2001:db8::1]', 'fe80::1%eth0', 'client.example.com', '203.0.113.256', '', '203.0.113.9/24'];
    for (const bad of malformed) expect(await whoIs(app, asProxy(bad)), bad).toEqual({ clientIp: PEER, ip: PEER });
    expect(onlyTheLastIs429(await statusesOf(app, (i) => asProxy(`198.51.100.${i + 1}:443`)))).toBe(true);
  });
});

describe('no secret configured: the proxy headers mean nothing', () => {
  it('both headers and X-Forwarded-For are ignored, whatever they claim', async () => {
    const app = await make();
    expect(await whoIs(app, asProxy('203.0.113.9', { 'x-forwarded-for': '198.51.100.7' }))).toEqual({ clientIp: PEER, ip: PEER });
    expect(onlyTheLastIs429(await statusesOf(app, (i) => asProxy(`203.0.113.${i + 1}`)))).toBe(true);
  });

  it('the legacy TRUST_PROXY=true is unchanged (and still ignores the new headers)', async () => {
    const app = await make({ TRUST_PROXY: 'true' });
    expect(await whoIs(app, { 'x-forwarded-for': '203.0.113.9' })).toEqual({ clientIp: '203.0.113.9', ip: '203.0.113.9' });
    expect(await whoIs(app, asProxy('198.51.100.7'))).toEqual({ clientIp: PEER, ip: PEER });
  });
});

describe('the sign-in lock-out is keyed by the same address (e-mail + address)', () => {
  // The key is built and checked BEFORE the database is used; the stub database then fails (500), which this test does not care about.
  class RecordingThrottle extends LoginThrottle {
    readonly keys: string[] = [];
    override check(key: string) {
      this.keys.push(key);
      return super.check(key);
    }
  }
  const attempt = (app: App, headers: Record<string, string>) =>
    app.inject({ method: 'POST', url: '/auth/sign-in', remoteAddress: PEER, headers: { origin: ORIGIN, ...headers }, payload: { email: 'someone@example.com', password: 'a password' } });
  const addressesOf = (throttle: RecordingThrottle) => throttle.keys.map((key) => key.slice(key.lastIndexOf(':') + 1));

  it('a trusted proxy request locks out «e-mail + the client behind the proxy», not the proxy', async () => {
    const throttle = new RecordingThrottle();
    const app = await make({ PROXY_SHARED_SECRET: SECRET }, undefined, throttle);
    await attempt(app, asProxy('203.0.113.9'));
    await attempt(app, asProxy('203.0.113.10'));
    expect(addressesOf(throttle)).toEqual(['203.0.113.9', '203.0.113.10']);
    expect(new Set(throttle.keys).size).toBe(2); // two clients, two lock-out keys: one cannot lock the other out
  });

  it('a direct call, a wrong secret and a malformed address all count as the connection: a spoofed address cannot dodge or poison the lock-out', async () => {
    const throttle = new RecordingThrottle();
    const app = await make({ PROXY_SHARED_SECRET: SECRET }, undefined, throttle);
    await attempt(app, { [PROXY_CLIENT_IP_HEADER]: '203.0.113.9', 'x-forwarded-for': '198.51.100.7' });
    await attempt(app, { [PROXY_SECRET_HEADER]: `${SECRET.slice(0, -1)}0`, [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' });
    await attempt(app, asProxy('203.0.113.9:443'));
    expect(addressesOf(throttle)).toEqual([PEER, PEER, PEER]);
    expect(new Set(throttle.keys).size).toBe(1); // one lock-out key for all of them
  });

  it('without a secret the connection is used (the default)', async () => {
    const throttle = new RecordingThrottle();
    const app = await make({}, undefined, throttle);
    await attempt(app, asProxy('203.0.113.9', { 'x-forwarded-for': '198.51.100.7' }));
    expect(addressesOf(throttle)).toEqual([PEER]);
  });
});

describe('PROXY_REQUIRED in the configuration', () => {
  const DB = 'postgresql://stub:stub@127.0.0.1:5432/stub';
  const problems = (env: Record<string, string>) => {
    try {
      loadConfig({ DATABASE_URL: DB, ...env });
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
    return [];
  };

  it('is off by default (local development and tests are unchanged)', () => {
    expect(loadConfig({ DATABASE_URL: DB }).proxyRequired).toBe(false);
    expect(loadConfig({ DATABASE_URL: DB, PROXY_SHARED_SECRET: SECRET }).proxyRequired).toBe(false);
  });

  it('can be switched on together with a secret, and explicitly off with or without one', () => {
    expect(loadConfig({ DATABASE_URL: DB, PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'true' }).proxyRequired).toBe(true);
    expect(loadConfig({ DATABASE_URL: DB, PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'false' }).proxyRequired).toBe(false);
    expect(problems({ PROXY_REQUIRED: 'false' })).toEqual([]);
  });

  it('true WITHOUT a secret stops the server: with no secret no request could prove that it comes from the proxy', () => {
    expect(problems({ PROXY_REQUIRED: 'true' })).toEqual(['PROXY_REQUIRED: can be true only when PROXY_SHARED_SECRET is set (without a secret no request could prove that it comes from the proxy)']);
  });

  it.each(['yes', '1', 'TRUE', 'on', ''])('accepts only true or false: «%s» is refused by name', (value) => {
    expect(problems({ PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: value }).some((problem) => problem.startsWith('PROXY_REQUIRED:'))).toBe(true);
  });

  it('true together with TRUST_PROXY=true is still refused (one problem, about TRUST_PROXY), and the secret is never printed', () => {
    const found = problems({ PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'true', TRUST_PROXY: 'true' });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^TRUST_PROXY:/);
    expect(found.join('\n')).not.toContain(SECRET);
  });

  it('a malformed secret with PROXY_REQUIRED=true is reported by name only, never by value', () => {
    const bad = 'short secret value 123';
    const found = problems({ PROXY_SHARED_SECRET: bad, PROXY_REQUIRED: 'true' });
    expect(found.some((problem) => problem.startsWith('PROXY_SHARED_SECRET:'))).toBe(true);
    expect(found.join('\n')).not.toContain(bad);
  });
});

describe('createProxyCheck and isHealthCheck: the two pieces behind PROXY_REQUIRED', () => {
  it('createProxyCheck is true only for the exact secret (the one place it is compared, in constant time)', () => {
    const check = createProxyCheck(SECRET);
    expect(check({ [PROXY_SECRET_HEADER]: SECRET })).toBe(true);
    const refused = [
      {},
      { [PROXY_SECRET_HEADER]: '' },
      { [PROXY_SECRET_HEADER]: `${SECRET.slice(0, -1)}0` },
      { [PROXY_SECRET_HEADER]: SECRET.slice(0, 20) },
      { [PROXY_SECRET_HEADER]: `${SECRET}${SECRET}` },
      { [PROXY_SECRET_HEADER]: SECRET.toUpperCase() },
      { [PROXY_SECRET_HEADER]: [SECRET, SECRET] },
      { [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' },
    ];
    for (const headers of refused) expect(check(headers), JSON.stringify(headers).replace(SECRET, '«secret»')).toBe(false);
  });

  it('with no secret configured nothing is ever proven', () => {
    expect(createProxyCheck(undefined)({ [PROXY_SECRET_HEADER]: SECRET })).toBe(false);
    expect(createProxyCheck(undefined)({})).toBe(false);
  });

  it('it agrees with the client-address rule on every input: one check, two uses', () => {
    const check = createProxyCheck(SECRET);
    const resolve = createClientAddress(SECRET);
    const inputs = [
      { [PROXY_SECRET_HEADER]: SECRET, [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' },
      { [PROXY_SECRET_HEADER]: `${SECRET.slice(0, -1)}0`, [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' },
      { [PROXY_SECRET_HEADER]: '', [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' },
      { [PROXY_SECRET_HEADER]: [SECRET, SECRET], [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' },
      { [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' },
    ];
    // a valid address is claimed in every input: the answer differs from the connection exactly when the secret was proven
    for (const headers of inputs) expect(check(headers)).toBe(resolve({ ip: PEER, headers }) !== PEER);
  });

  it.each([
    ['GET', '/health'],
    ['HEAD', '/health'],
    ['GET', '/health?probe=1'],
    ['GET', '/health?'],
  ])('%s %s is the health check', (method, url) => {
    expect(isHealthCheck({ method, url })).toBe(true);
  });

  it.each([
    ['POST', '/health'],
    ['PUT', '/health'],
    ['PATCH', '/health'],
    ['DELETE', '/health'],
    ['OPTIONS', '/health'],
    ['get', '/health'],
    ['GET', '/health/'],
    ['GET', '/health/x'],
    ['GET', '/healthz'],
    ['GET', '/Health'],
    ['GET', '/HEALTH'],
    ['GET', '//health'],
    ['GET', '/health%2F'],
    ['GET', '/%68ealth'],
    ['GET', '/health;x'],
    ['GET', '/x/health'],
    ['GET', '/'],
    ['GET', ''],
    ['GET', '/auth/session'],
  ])('%s «%s» is NOT the health check', (method, url) => {
    expect(isHealthCheck({ method, url })).toBe(false);
  });
});

describe('PROXY_REQUIRED=true: the API accepts only what comes from the proxy', () => {
  const strict = () => make({ PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'true' });
  const REFUSED = { error: { code: 'untrusted_source', message: 'This request does not come from an accepted source.' } };
  const get = (app: App, url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, remoteAddress: PEER, headers });

  it('refuses a direct call with 403 in the usual error shape (and the answer says nothing about the secret)', async () => {
    const app = await strict();
    const answer = await get(app, '/client-ip');
    expect(answer.statusCode).toBe(403);
    expect(answer.json()).toEqual(REFUSED);
    expect(answer.body).not.toContain(SECRET);
  });

  it('refuses a missing, empty, wrong, shortened, lengthened or upper-case secret, whatever address is claimed', async () => {
    const app = await strict();
    const claimed = { [PROXY_CLIENT_IP_HEADER]: '203.0.113.9', 'x-forwarded-for': '198.51.100.7' };
    const secrets = ['', `${SECRET.slice(0, -1)}0`, SECRET.slice(0, 20), `${SECRET}${SECRET}`, SECRET.toUpperCase()];
    expect((await get(app, '/client-ip', claimed)).statusCode).toBe(403);
    for (const given of secrets) expect((await get(app, '/client-ip', { ...claimed, [PROXY_SECRET_HEADER]: given })).statusCode, given.slice(0, 8)).toBe(403);
  });

  it('refuses before routing and validation: an unknown path and an invalid sign-in answer 403, not 404 or 400', async () => {
    const app = await strict();
    expect((await get(app, '/does-not-exist')).statusCode).toBe(403);
    expect((await signIn(app, {})).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/auth/sign-in', remoteAddress: PEER, payload: {} })).statusCode).toBe(403); // not even the Origin rule is reached
  });

  it('serves a request that carries the right secret exactly as before, whatever happens to its address header', async () => {
    const app = await strict();
    expect((await get(app, '/client-ip', asProxy('203.0.113.9'))).json()).toEqual({ clientIp: '203.0.113.9', ip: PEER });
    expect((await get(app, '/client-ip', asProxy(undefined))).json()).toEqual({ clientIp: PEER, ip: PEER }); // no address: served, the connection counts
    expect((await get(app, '/client-ip', asProxy('203.0.113.9:443'))).json()).toEqual({ clientIp: PEER, ip: PEER }); // malformed: served, never used
    expect((await get(app, '/does-not-exist', asProxy('203.0.113.9'))).statusCode).toBe(404);
    expect((await signIn(app, asProxy('203.0.113.9'))).statusCode).toBe(400);
  });

  it('GET and HEAD /health are the one exception: they answer 200 without the secret (and with a wrong one), query string or not', async () => {
    const app = await strict();
    expect(await get(app, '/health')).toMatchObject({ statusCode: 200, body: '{"status":"ok"}' });
    expect((await get(app, '/health?probe=1')).statusCode).toBe(200);
    expect((await get(app, '/health', { [PROXY_SECRET_HEADER]: 'wrong' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'HEAD', url: '/health', remoteAddress: PEER })).statusCode).toBe(200);
  });

  it('nothing else is exempt: other methods on /health and every other spelling of the path are refused', async () => {
    const app = await strict();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const) {
      expect((await app.inject({ method, url: '/health', remoteAddress: PEER, headers: { origin: ORIGIN } })).statusCode, method).toBe(403);
    }
    for (const url of ['/health/', '/health/x', '/healthz', '/Health', '/HEALTH', '/health%2F', '/%68ealth', '/health;x', '/x/health', '/auth/session']) {
      expect((await get(app, url)).statusCode, url).toBe(403);
    }
  });

  it('a refused request costs NO budget: 650 refused calls (over the 600 a minute ceiling) leave the same address its whole budget', async () => {
    const app = await strict();
    const statuses = new Set<number>();
    for (let i = 0; i < 650; i++) statuses.add((await get(app, '/client-ip')).statusCode);
    expect([...statuses]).toEqual([403]);
    expect((await get(app, '/client-ip', asProxy(undefined))).statusCode).toBe(200); // same address (no client address claimed): not limited
  });

  it('…and the sign-in limit of 20 a minute starts from zero after refused sign-ins on the same address', async () => {
    const app = await strict();
    for (let i = 0; i < 25; i++) expect((await signIn(app, { [PROXY_CLIENT_IP_HEADER]: `203.0.113.${i + 1}` })).statusCode).toBe(403);
    expect(onlyTheLastIs429(await statusesOf(app, () => asProxy(undefined)))).toBe(true); // 20 × 400, then 429: the refused ones were not counted
  });

  it('left unset or false it changes nothing: a direct call is served, with the connection as its address', async () => {
    const variants: Array<Record<string, string>> = [{ PROXY_SHARED_SECRET: SECRET }, { PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'false' }, {}];
    for (const env of variants) {
      const app = await make(env);
      expect(await whoIs(app, {})).toEqual({ clientIp: PEER, ip: PEER });
      expect((await get(app, '/does-not-exist')).statusCode).toBe(404);
    }
  });

  it('logs the refusal with its code and the connection address, and never the secret', async () => {
    const lines: string[] = [];
    const app = await make({ PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'true' }, new Writable({ write: (chunk, _encoding, done) => { lines.push(String(chunk)); done(); } }));
    await get(app, '/client-ip', { [PROXY_SECRET_HEADER]: `${SECRET.slice(0, -1)}0`, [PROXY_CLIENT_IP_HEADER]: '203.0.113.9' });
    expect(lines.some((line) => line.includes('untrusted_source'))).toBe(true);
    const addresses = lines.flatMap((line) => ((JSON.parse(line) as { req?: { remoteAddress?: string } }).req?.remoteAddress ? [(JSON.parse(line) as { req: { remoteAddress: string } }).req.remoteAddress] : []));
    expect(new Set(addresses)).toEqual(new Set([PEER]));
    for (const line of lines) {
      expect(line).not.toContain(SECRET);
      expect(line).not.toContain(SECRET.slice(0, -1));
    }
  });
});

describe('/health is outside the rate limit (and only /health): the platform probe cannot be answered 429', () => {
  const get = (app: App, url: string) => app.inject({ method: 'GET', url, remoteAddress: PEER });
  const ceiling = 600; // the global limit per address and minute (auth/plugin.ts)
  const statusesOfGet = async (app: App, url: string, count: number) => {
    const statuses: number[] = [];
    for (let i = 0; i < count; i++) statuses.push((await get(app, url)).statusCode);
    return statuses;
  };
  const exactly = (statuses: number[], ok: number) => statuses.slice(0, ceiling).every((status) => status === ok) && statuses.slice(ceiling).every((status) => status === 429);

  it('GET and HEAD /health answer 200 far beyond the ceiling, with or without PROXY_REQUIRED', async () => {
    for (const app of [await make(), await make({ PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'true' })]) {
      expect((await statusesOfGet(app, '/health', ceiling + 100)).every((status) => status === 200)).toBe(true);
      const heads: number[] = [];
      for (let i = 0; i < ceiling + 100; i++) heads.push((await app.inject({ method: 'HEAD', url: '/health', remoteAddress: PEER })).statusCode);
      expect(heads.every((status) => status === 200)).toBe(true);
    }
  });

  it('a /health flood spends NONE of the budget the other routes share: the next 600 requests of that address are served, the 601st is limited', async () => {
    const app = await make();
    await statusesOfGet(app, '/health', ceiling + 100);
    expect(exactly(await statusesOfGet(app, '/auth/session', ceiling + 1), 401)).toBe(true); // 401 = served (no session), then 429
  });

  it('the exemption is the exact route, not a prefix or a similar name: /health/anything, /healthz, /healthy and the real routes keep their limit (each on a fresh app: the budget is per address)', async () => {
    for (const url of ['/health/anything', '/healthz', '/healthy', '/client-ip', '/auth/session']) {
      const app = await make();
      app.get('/health/anything', async () => ({ ok: true }));
      app.get('/healthz', async () => ({ ok: true }));
      app.get('/healthy', async () => ({ ok: true }));
      expect(exactly(await statusesOfGet(app, url, ceiling + 1), url === '/auth/session' ? 401 : 200), url).toBe(true);
    }
  });

  it('another METHOD on the same path is not exempt: a POST /health route is limited (the exemption belongs to the GET route only)', async () => {
    const app = await make();
    app.post('/health', async () => ({ ok: true }));
    const statuses: number[] = [];
    for (let i = 0; i < ceiling + 1; i++) statuses.push((await app.inject({ method: 'POST', url: '/health', remoteAddress: PEER, headers: { origin: ORIGIN } })).statusCode);
    expect(exactly(statuses, 200)).toBe(true);
    expect((await get(app, '/health')).statusCode).toBe(200); // …while GET /health on the same address is still served
  });

  it('PROXY_REQUIRED is unchanged: with it on, neighbours are still refused (403) and /health is still served', async () => {
    const app = await make({ PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'true' });
    expect((await get(app, '/health')).statusCode).toBe(200);
    expect((await get(app, '/health/anything')).statusCode).toBe(403);
    expect((await get(app, '/healthz')).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/health', remoteAddress: PEER, headers: { origin: ORIGIN } })).statusCode).toBe(403);
  });
});

describe('/health writes no access log (an unlimited probe cannot fill the log), but only /health, and never its errors', () => {
  const collect = (lines: string[]) => new Writable({ write: (chunk, _encoding, done) => { lines.push(String(chunk)); done(); } });
  const get = (app: App, url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, remoteAddress: PEER, headers });
  const probe = async (app: App) => {
    for (let i = 0; i < 5; i++) {
      expect(await get(app, '/health')).toMatchObject({ statusCode: 200, body: '{"status":"ok"}' });
      expect((await app.inject({ method: 'HEAD', url: '/health', remoteAddress: PEER })).statusCode).toBe(200);
    }
  };

  it('answers 200 to GET and HEAD and writes NO log line at all, even at the most talkative level (trace); another route is still logged', async () => {
    const lines: string[] = [];
    const app = await make({}, collect(lines)); // LOG_LEVEL=trace
    expect((await get(app, '/client-ip')).statusCode).toBe(200);
    const usual = lines.length;
    expect(usual).toBeGreaterThanOrEqual(2); // «incoming request» + «request completed»: the logger is really on
    lines.length = 0;
    await probe(app);
    expect(lines).toEqual([]); // ten probes, not one line
    await get(app, '/client-ip');
    expect(lines).toHaveLength(usual); // the same two lines as before: nothing else was silenced
  });

  it('the same with PROXY_REQUIRED=true: the probe is not logged, a refused request still is', async () => {
    const lines: string[] = [];
    const app = await make({ PROXY_SHARED_SECRET: SECRET, PROXY_REQUIRED: 'true' }, collect(lines));
    await probe(app);
    expect(lines).toEqual([]);
    expect((await get(app, '/client-ip')).statusCode).toBe(403);
    expect(lines.some((line) => line.includes('untrusted_source'))).toBe(true);
  });

  it('an ERROR on /health is still logged (this is why the level is warn, not silent), while its two access lines are not', async () => {
    const lines: string[] = [];
    const app = await make({}, collect(lines));
    app.addHook('onRequest', async (request) => {
      if (request.headers['x-test-failure']) throw new Error('simulated failure');
    });
    const answer = await get(app, '/health', { 'x-test-failure': '1' });
    expect(answer.statusCode).toBe(500);
    const entries = lines.map((line) => JSON.parse(line) as { level: number; msg?: string });
    expect(entries.some((entry) => entry.level >= 50 && entry.msg === 'unhandled error')).toBe(true); // the error line is there
    expect(entries.every((entry) => entry.level >= 40)).toBe(true); // …and nothing below warn: no «incoming request», no «request completed»
  });

  it('with the logger off (LOG_LEVEL=silent, as in most tests) /health is simply served', async () => {
    const app = await make({ LOG_LEVEL: 'silent' });
    await probe(app);
  });
});

describe('the logs', () => {
  const addressesIn = (lines: string[]) =>
    lines.map((line) => JSON.parse(line) as { req?: { remoteAddress?: string } }).flatMap((entry) => (entry.req?.remoteAddress ? [entry.req.remoteAddress] : []));
  const stream = (lines: string[]) => new Writable({ write: (chunk, _encoding, done) => { lines.push(String(chunk)); done(); } });

  it('write the address the proxy vouches for, and the connection for a direct call', async () => {
    const lines: string[] = [];
    const app = await make({ PROXY_SHARED_SECRET: SECRET }, stream(lines));
    await signIn(app, asProxy('203.0.113.77'));
    expect(new Set(addressesIn(lines))).toEqual(new Set(['203.0.113.77']));
    lines.length = 0;
    await signIn(app, { [PROXY_CLIENT_IP_HEADER]: '203.0.113.88', 'x-forwarded-for': '198.51.100.7' });
    expect(new Set(addressesIn(lines))).toEqual(new Set([PEER]));
  });

  it('never contain the secret, whether the request was trusted, wrong or failed (the log level here is the most talkative: trace)', async () => {
    const lines: string[] = [];
    const app = await make({ PROXY_SHARED_SECRET: SECRET }, stream(lines));
    await signIn(app, asProxy('203.0.113.77'));
    await signIn(app, { [PROXY_SECRET_HEADER]: `${SECRET.slice(0, -1)}0` });
    await app.inject({ method: 'POST', url: '/auth/sign-in', remoteAddress: PEER, headers: asProxy('203.0.113.77'), payload: {} }); // refused by the Origin rule (403)
    await app.inject({ method: 'GET', url: '/does-not-exist', remoteAddress: PEER, headers: asProxy('203.0.113.77') }); // 404
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain(SECRET);
      expect(line).not.toContain(SECRET.slice(0, -1));
    }
  });
});
