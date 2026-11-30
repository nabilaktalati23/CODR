// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { type ProxyEnv } from '../../worker/apiProxy.mjs';
import { API_BASE, HttpError, request as apiRequest, setCsrfToken, setFetchForTests } from '../api/http';

/* C1: the Pages Worker that answers «/api/*» and forwards it to the API. The API on Railway is a MOCK here (the global fetch is replaced): nothing goes to a network, no
   database is involved. Every secret, cookie and token below is a made-up value, and the tests prove none of them can leak into an answer or a log. */

const SECRET = 'a1b2c3d4'.repeat(8); // 64 characters, made up for these tests
const API = 'https://api.codr.example';
const SITE = 'https://codr.pages.dev';
const ENV: ProxyEnv = { API_ORIGIN: API, PROXY_SHARED_SECRET: SECRET };
const MAX_BODY = 5 * 1024 * 1024 + 4096;
const SESSION_COOKIE = '__Host-codr_session=SESSION-VALUE-9f8e7d';
const CSRF = 'CSRF-TOKEN-5c4b3a';
const LINK_TOKEN = 'LINK-TOKEN-1a2b3c';

type Seen = { url: string; method: string; headers: Headers; body: Uint8Array | undefined; init: RequestInit };
const seen: Seen[] = [];
const logs: string[] = [];
let answer: () => Response | Promise<Response>;
const upstream = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
  seen.push({ url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body as Uint8Array | undefined, init });
  return answer();
});
const json = (status = 200, body: unknown = { ok: true }, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

beforeEach(() => {
  seen.length = 0;
  logs.length = 0;
  upstream.mockClear();
  answer = () => json();
  vi.stubGlobal('fetch', upstream);
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setFetchForTests(null);
  setCsrfToken(null);
});

const call = (path: string, init: RequestInit = {}, env: ProxyEnv | undefined = ENV) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const sent = () => seen[0]!;
const text = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : '');
const everything = async (response: Response) => `${response.status} ${[...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n')}\n${await response.clone().text()}`;

describe('forwarding: path, query, method and body', () => {
  it('GET: «/api/auth/session» reaches the API as «/auth/session» (the prefix is removed, as in development), and its answer comes back', async () => {
    answer = () => json(200, { kind: 'member' }, { 'x-request-id': 'req-1' });
    const response = await call('/api/auth/session', { headers: { accept: 'application/json' } });
    expect(seen).toHaveLength(1);
    expect(sent()).toMatchObject({ url: `${API}/auth/session`, method: 'GET', body: undefined });
    expect(sent().headers.get('accept')).toBe('application/json');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ kind: 'member' });
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('x-request-id')).toBe('req-1');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('POST with a JSON body: the body reaches the API byte for byte, with its content type and the CSRF token', async () => {
    const payload = JSON.stringify({ email: 'person@example.com', password: 'pässword ✓' });
    await call('/api/auth/sign-in', { method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'x-csrf-token': CSRF, origin: SITE } });
    expect(sent()).toMatchObject({ url: `${API}/auth/sign-in`, method: 'POST' });
    expect(text(sent().body)).toBe(payload);
    expect(sent().headers.get('content-type')).toBe('application/json');
    expect(sent().headers.get('x-csrf-token')).toBe(CSRF);
  });

  it('keeps the query string exactly as it came (encoded characters, repeated names, order)', async () => {
    const query = '?status=open&status=done&limit=5&q=%C3%A7a%20va&empty=&plus=a+b';
    await call(`/api/projects${query}`);
    expect(sent().url).toBe(`${API}/projects${query}`);
  });

  it.each([
    ['/api/auth/session', '/auth/session'],
    ['/api', '/'],
    ['/api/', '/'],
    ['/api/projects/1/tasks/2', '/projects/1/tasks/2'],
    ['/api/a%20b/c', '/a%20b/c'],
    ['/api/a%2Fb', '/a%2Fb'],
    ['/api//evil.example/x', '//evil.example/x'], // a path of the API, never a different host
    ['/api///evil.example', '///evil.example'],
  ])('%s is forwarded as the API path «%s» and never leaves the API\'s host', async (incoming, path) => {
    await call(incoming);
    expect(sent().url).toBe(`${API}${path}`);
    expect(new URL(sent().url).host).toBe('api.codr.example');
  });

  it.each(['/', '/giris', '/panel/projeler', '/apix', '/apis/x', '/api@evil.example/x', '/API/auth/session', '/x/api/y'])('%s is not an API address: it goes to the static assets, and the API is never called', async (path) => {
    const assets = vi.fn(async () => new Response('static page', { status: 200 }));
    const response = await call(path, {}, { ...ENV, ASSETS: { fetch: assets } });
    expect(await response.text()).toBe('static page');
    expect(assets).toHaveBeenCalledOnce();
    expect(upstream).not.toHaveBeenCalled();
    expect((await call(path, {}, ENV)).status).toBe(404); // no assets binding: a plain 404, still nothing sent to the API
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(['HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('%s is forwarded with the same method', async (method) => {
    await call('/api/projects/1', { method });
    expect(sent().method).toBe(method);
  });

  it('a method it does not know is refused (405 with the list of the allowed ones) without calling the API', async () => {
    const response = await call('/api/projects', { method: 'PROPFIND' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toContain('GET');
    expect(await response.json()).toMatchObject({ error: { code: 'method_not_allowed' } });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('an attachment: binary bytes, its content type and file-name header arrive intact', async () => {
    const bytes = Uint8Array.from({ length: 1024 }, (_, i) => i % 256);
    await call('/api/projects/1/tasks/2/attachments', { method: 'POST', body: bytes, headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'r%C3%A9sum%C3%A9.pdf', 'x-csrf-token': CSRF } });
    expect(Array.from(sent().body ?? [])).toEqual(Array.from(bytes));
    expect(sent().headers.get('content-type')).toBe('application/octet-stream');
    expect(sent().headers.get('x-file-name')).toBe('r%C3%A9sum%C3%A9.pdf');
  });

  it('a body of exactly the API\'s largest size passes; one byte more is refused (413) before anything is sent', async () => {
    await call('/api/projects/1/tasks/2/attachments', { method: 'POST', body: new Uint8Array(MAX_BODY).fill(7), headers: { 'content-type': 'application/octet-stream' } });
    expect(sent().body?.byteLength).toBe(MAX_BODY);
    upstream.mockClear();
    const tooLarge = await call('/api/x', { method: 'POST', body: new Uint8Array(MAX_BODY + 1), headers: { 'content-type': 'application/octet-stream' } });
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({ error: { code: 'payload_too_large' } });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a too-large body whether it announces its size or arrives as an endless-looking stream', async () => {
    const announced = await call('/api/x', { method: 'POST', body: 'x', headers: { 'content-length': String(MAX_BODY + 1) } });
    expect(announced.status).toBe(413);
    const chunk = new Uint8Array(2 * 1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 3; i++) controller.enqueue(chunk);
        controller.close();
      },
    });
    const streamed = await call('/api/x', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    expect(streamed.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('cookies, Origin and CSRF are the browser\'s, passed on untouched', () => {
  it('forwards the Cookie header exactly', async () => {
    await call('/api/auth/session', { headers: { cookie: `${SESSION_COOKIE}; theme=dark` } });
    expect(sent().headers.get('cookie')).toBe(`${SESSION_COOKIE}; theme=dark`);
  });

  it('forwards the Origin header exactly, and invents none when the browser sent none', async () => {
    await call('/api/auth/logout', { method: 'POST', headers: { origin: SITE } });
    expect(sent().headers.get('origin')).toBe(SITE);
    seen.length = 0;
    await call('/api/auth/session');
    expect(sent().headers.has('origin')).toBe(false);
    seen.length = 0;
    await call('/api/auth/logout', { method: 'POST', headers: { origin: 'https://evil.example' } });
    expect(sent().headers.get('origin')).toBe('https://evil.example'); // not «fixed»: the API's own Origin check is what refuses it
  });

  it('returns EVERY Set-Cookie of the API as its own header, with all its attributes', async () => {
    const headers = new Headers({ 'content-type': 'application/json' });
    headers.append('set-cookie', '__Host-codr_session=NEW-SESSION-1; Path=/; HttpOnly; Secure; SameSite=Strict');
    headers.append('set-cookie', 'other=2; Path=/; Max-Age=60; Secure');
    answer = () => new Response('{}', { status: 200, headers });
    const response = await call('/api/auth/sign-in', { method: 'POST', body: '{}', headers: { origin: SITE, 'content-type': 'application/json' } });
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-codr_session=NEW-SESSION-1; Path=/; HttpOnly; Secure; SameSite=Strict',
      'other=2; Path=/; Max-Age=60; Secure',
    ]);
  });

  it('a request that asks to clear the session passes the API\'s clearing cookie back', async () => {
    const headers = new Headers();
    headers.append('set-cookie', '__Host-codr_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict');
    answer = () => new Response(null, { status: 204, headers });
    const response = await call('/api/auth/logout', { method: 'POST', headers: { origin: SITE } });
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toHaveLength(1);
  });
});

describe('what the browser cannot choose: the secret, the visitor\'s address, the forwarding headers', () => {
  it('X-CODR-Client-IP comes from Cloudflare\'s CF-Connecting-IP; a value the browser put in X-CODR-Client-IP is dropped', async () => {
    await call('/api/auth/session', { headers: { 'cf-connecting-ip': '203.0.113.9', 'x-codr-client-ip': '6.6.6.6' } });
    expect(sent().headers.get('x-codr-client-ip')).toBe('203.0.113.9');
  });

  it('with no Cloudflare address the header is left out entirely, whatever the browser claims (the API then uses its own connection)', async () => {
    const response = await call('/api/auth/session', { headers: { 'x-codr-client-ip': '6.6.6.6', 'x-real-ip': '7.7.7.7' } });
    expect(response.status).toBe(200);
    expect(sent().headers.has('x-codr-client-ip')).toBe(false);
  });

  it('X-CODR-Proxy-Secret is always the server\'s secret: a browser-sent one, in any spelling, never reaches the API', async () => {
    await call('/api/auth/session', { headers: { 'x-codr-proxy-secret': 'ATTACKER-SECRET-1', 'X-Codr-Proxy-Secret': 'ATTACKER-SECRET-2' } });
    expect(sent().headers.get('x-codr-proxy-secret')).toBe(SECRET);
    for (const [, value] of sent().headers) expect(value).not.toContain('ATTACKER');
  });

  it('X-Forwarded-For and every other forwarding header of the browser is dropped, and does not change the address that is sent', async () => {
    await call('/api/auth/session', {
      headers: {
        'cf-connecting-ip': '203.0.113.9',
        'x-forwarded-for': '6.6.6.6, 7.7.7.7',
        'x-forwarded-host': 'evil.example',
        'x-forwarded-proto': 'http',
        forwarded: 'for=6.6.6.6;host=evil.example',
        'x-real-ip': '7.7.7.7',
        'true-client-ip': '8.8.8.8',
        'x-codr-anything': 'x',
        'x-codr-client-ip': '9.9.9.9',
      },
    });
    const names = [...sent().headers.keys()];
    expect(names.filter((name) => name.startsWith('x-forwarded-') || ['forwarded', 'x-real-ip', 'true-client-ip', 'cf-connecting-ip', 'x-codr-anything'].includes(name))).toEqual([]);
    expect(sent().headers.get('x-codr-client-ip')).toBe('203.0.113.9');
  });

  it('only the allow-listed headers and the proxy\'s own two ever reach the API (authorization, referer, host, accept-encoding… are not among them)', async () => {
    await call('/api/auth/session', {
      method: 'POST',
      body: '{}',
      headers: {
        accept: 'application/json',
        'accept-language': 'tr',
        'content-type': 'application/json',
        cookie: SESSION_COOKIE,
        origin: SITE,
        'user-agent': 'TestBrowser/1',
        'x-csrf-token': CSRF,
        authorization: 'Bearer SHOULD-NOT-PASS',
        referer: `${SITE}/giris?token=${LINK_TOKEN}`,
        'accept-encoding': 'gzip',
        'cf-ray': 'abc',
        'cf-connecting-ip': '203.0.113.9',
        'sec-fetch-site': 'same-origin',
        'x-custom': 'nope',
      },
    });
    const allowed = new Set(['accept', 'accept-language', 'content-type', 'cookie', 'origin', 'user-agent', 'x-csrf-token', 'x-file-name', 'x-codr-proxy-secret', 'x-codr-client-ip']);
    expect([...sent().headers.keys()].filter((name) => !allowed.has(name))).toEqual([]);
    expect([...sent().headers].some(([, value]) => value.includes('SHOULD-NOT-PASS') || value.includes(LINK_TOKEN))).toBe(false);
  });

  it.each(['203.0.113.9', '0.0.0.0', '2001:db8::1', '::1', '::ffff:203.0.113.9'])('a plain address «%s» from Cloudflare is passed on', async (address) => {
    await call('/api/auth/session', { headers: { 'cf-connecting-ip': address } });
    expect(sent().headers.get('x-codr-client-ip')).toBe(address);
  });

  it('an IPv6 address is passed on in lower case', async () => {
    await call('/api/auth/session', { headers: { 'cf-connecting-ip': '2001:DB8::ABCD' } });
    expect(sent().headers.get('x-codr-client-ip')).toBe('2001:db8::abcd');
  });

  it.each([
    '',
    '203.0.113.9, 198.51.100.1',
    '203.0.113.9,198.51.100.1',
    '203.0.113.9:443',
    '[2001:db8::1]',
    '[2001:db8::1]:443',
    'fe80::1%eth0',
    'client.example.com',
    'unknown',
    '203.0.113',
    '203.0.113.9.1',
    '203.0.113.256',
    '203.0.113.09',
    '3405803785',
    '0xcb007109',
    '203.0.113.0/24',
    '2001:db8::1::2',
    '2001:db8:::1',
    'g::1',
    '::ffff:1.2.3.4.5',
    ':',
    '1:2:3:4:5:6:7:8:9',
    'a'.repeat(46),
  ])('a malformed Cloudflare address «%s» is not passed on: the header is left out and the request is still served', async (value) => {
    const response = await call('/api/auth/session', { headers: { 'cf-connecting-ip': value } });
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    expect(sent().headers.has('x-codr-client-ip')).toBe(false);
    expect(sent().headers.get('x-codr-proxy-secret')).toBe(SECRET); // still the proxy: only the address is missing
  });
});

describe('configuration: no secret, no forwarding', () => {
  const SERVICE_DOWN = { error: { code: 'proxy_not_configured', message: 'The service is not available right now.' } };

  it('without the server-side secret nothing is forwarded: 503, a generic body, the API never called', async () => {
    const noEnvironment = worker.fetch(new Request(`${SITE}/api/auth/session`, { headers: { cookie: SESSION_COOKIE } })); // not even an environment object
    for (const response of [
      await call('/api/auth/session', { headers: { cookie: SESSION_COOKIE } }, { API_ORIGIN: API }),
      await call('/api/auth/session', { headers: { cookie: SESSION_COOKIE } }, { API_ORIGIN: API, PROXY_SHARED_SECRET: '' }),
      await noEnvironment,
    ]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual(SERVICE_DOWN);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['too short (31)', 'a'.repeat(31)],
    ['too long (257)', 'a'.repeat(257)],
    ['with a space', `${'a'.repeat(20)} ${'b'.repeat(20)}`],
    ['with a new line', `${'a'.repeat(40)}\n`],
    ['with a non-ASCII character', `${'a'.repeat(40)}é`],
  ])('a secret that is %s is refused like a missing one (the same rule as the API\'s)', async (_name, secret) => {
    const response = await call('/api/auth/session', {}, { API_ORIGIN: API, PROXY_SHARED_SECRET: secret });
    expect(response.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
    expect(await everything(response)).not.toContain(secret.trim());
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['plain http', 'http://api.codr.example'],
    ['this machine', 'https://localhost'],
    ['a .localhost name', 'https://api.localhost'],
    ['loopback', 'https://127.0.0.1'],
    ['IPv6 loopback', 'https://[::1]'],
    ['0.0.0.0', 'https://0.0.0.0'],
    ['with credentials', 'https://user:PASSWORD-1@api.codr.example'],
    ['with a path', 'https://api.codr.example/v1'],
    ['with a query', 'https://api.codr.example/?x=1'],
    ['with a fragment', 'https://api.codr.example/#x'],
    ['no scheme', 'api.codr.example'],
    ['another scheme', 'ftp://api.codr.example'],
    ['not a string', 42 as unknown as string],
  ])('an API_ORIGIN that is %s is refused: 503, nothing forwarded, the secret and the address stay out of the answer and the log', async (_name, origin) => {
    const response = await call('/api/auth/session', {}, { API_ORIGIN: origin, PROXY_SHARED_SECRET: SECRET });
    expect(response.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
    const output = `${await everything(response)}\n${logs.join('\n')}`;
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain('PASSWORD-1');
  });

  it('an API_ORIGIN that is this very site is refused (it would call itself for ever)', async () => {
    const response = await call('/api/auth/session', {}, { API_ORIGIN: SITE, PROXY_SHARED_SECRET: SECRET });
    expect(response.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('a trailing slash or spaces around API_ORIGIN are fine', async () => {
    await call('/api/auth/session', {}, { API_ORIGIN: `  ${API}/ `, PROXY_SHARED_SECRET: SECRET });
    expect(sent().url).toBe(`${API}/auth/session`);
  });
});

describe('the API answers badly, or not at all', () => {
  it.each([
    [400, { error: { code: 'bad_request', message: 'The request is not valid.' } }],
    [401, { error: { code: 'unauthenticated', message: 'Authentication is required.' } }],
    [403, { error: { code: 'bad_origin', message: 'This request does not come from the application.' } }],
    [404, { error: { code: 'not_found', message: 'Not found.' } }],
    [429, { error: { code: 'rate_limited', message: 'Too many requests. Try again later.' } }],
    [500, { error: { code: 'internal_error', message: 'Something went wrong on our side.' } }],
  ])('%i from the API arrives unchanged: status and body', async (status, body) => {
    answer = () => json(status, body, status === 429 ? { 'retry-after': '37' } : {});
    const response = await call('/api/projects');
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(body);
    if (status === 429) expect(response.headers.get('retry-after')).toBe('37');
  });

  it('a platform error page (HTML, not the API\'s JSON) is passed on as it is, so the app can tell it is not the API\'s answer', async () => {
    answer = () => new Response('<html>Application failed to respond</html>', { status: 502, headers: { 'content-type': 'text/html' } });
    const response = await call('/api/projects');
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('Application failed to respond');
  });

  it('an API that cannot be reached: 502 with the usual error shape and none of the underlying error text', async () => {
    answer = () => Promise.reject(new TypeError(`fetch failed: connect ECONNREFUSED ${API} (${SECRET})`));
    const response = await call('/api/projects', { headers: { cookie: SESSION_COOKIE } });
    const output = await everything(response); // before the body is read
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: { code: 'upstream_unavailable', message: 'The service is temporarily unavailable.' } });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(output).not.toContain('ECONNREFUSED');
    expect(output).not.toContain(SECRET);
  });

  it.each(['TimeoutError', 'AbortError'])('an API that takes too long (%s): 504', async (name) => {
    answer = () => Promise.reject(new DOMException('too slow', name));
    const response = await call('/api/projects');
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ error: { code: 'upstream_timeout' } });
  });

  it('every request to the API has a time limit and never follows a redirect', async () => {
    await call('/api/projects');
    await call('/api/projects', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    for (const one of seen) {
      expect(one.init.redirect).toBe('manual');
      expect(one.init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('no-content answers have no body, and a HEAD answer never has one', async () => {
    answer = () => new Response(null, { status: 204 });
    expect((await call('/api/x', { method: 'DELETE' })).status).toBe(204);
    answer = () => new Response(null, { status: 304 });
    expect((await call('/api/x')).status).toBe(304);
    answer = () => new Response('would-be body', { status: 200, headers: { 'content-type': 'text/plain' } });
    const head = await call('/api/x', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('a file download keeps its disposition and its sandboxing headers; the platform\'s own headers are not passed on', async () => {
    answer = () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf",
          'content-security-policy': "sandbox; default-src 'none'",
          'x-content-type-options': 'nosniff',
          'x-request-id': 'req-9',
          server: 'railway-edge',
          'x-powered-by': 'express',
          'x-railway-request-id': 'rw-1',
          via: '1.1 something',
          'cf-ray': 'abc',
          'strict-transport-security': 'max-age=1',
          'access-control-allow-origin': '*',
          location: 'https://evil.example/',
        },
      });
    const response = await call('/api/projects/1/tasks/2/attachments/3');
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([1, 2, 3]);
    expect(response.headers.get('content-disposition')).toContain('attachment');
    expect(response.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-request-id')).toBe('req-9');
    for (const name of ['server', 'x-powered-by', 'x-railway-request-id', 'via', 'cf-ray', 'strict-transport-security', 'access-control-allow-origin', 'location']) {
      expect(response.headers.has(name), name).toBe(false);
    }
  });
});

describe('a redirect from the API never carries the secret anywhere', () => {
  it.each([301, 302, 303, 307, 308])('%i with a Location is NOT followed and NOT passed on: a plain 502 error, one call to the API only', async (status) => {
    const headers = new Headers({ location: 'https://evil.example/steal' });
    headers.append('set-cookie', 'planted=1; Path=/');
    answer = () => new Response(null, { status, headers });
    const response = await call('/api/auth/session', { headers: { cookie: SESSION_COOKIE } });
    const output = await everything(response); // before the body is read
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: { code: 'upstream_redirect', message: 'The service answered in an unexpected way.' } });
    expect(response.headers.has('location')).toBe(false);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(upstream).toHaveBeenCalledOnce(); // the destination was never fetched
    expect(seen.map((one) => new URL(one.url).host)).toEqual(['api.codr.example']); // and the only host that ever saw the secret is the API's
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain('evil.example');
  });

  it('a relative Location is treated the same way', async () => {
    answer = () => new Response(null, { status: 302, headers: { location: '/login' } });
    const response = await call('/api/auth/session');
    expect(response.status).toBe(502);
    expect(response.headers.has('location')).toBe(false);
  });
});

describe('nothing secret leaks: answers and logs', () => {
  it('across success, errors, refusals and failures, the secret, the cookie, the CSRF token, the link token and the address never appear in an answer or a log line', async () => {
    const SENSITIVE = [SECRET, 'SESSION-VALUE-9f8e7d', CSRF, LINK_TOKEN, 'SHOULD-NOT-PASS', '203.0.113.77'];
    const request = { headers: { cookie: SESSION_COOKIE, 'x-csrf-token': CSRF, authorization: 'Bearer SHOULD-NOT-PASS', 'cf-connecting-ip': '203.0.113.77', origin: SITE } };
    const outputs: string[] = [];
    const run = async (path: string, init: RequestInit = {}, env: ProxyEnv | undefined = ENV) => outputs.push(await everything(await call(path, { ...request, ...init }, env)));

    await run(`/api/auth/invitation?token=${LINK_TOKEN}`); // 200
    answer = () => json(401, { error: { code: 'unauthenticated', message: 'Authentication is required.' } });
    await run(`/api/auth/session?token=${LINK_TOKEN}`); // 401
    answer = () => Promise.reject(new TypeError(`boom ${SECRET} ${LINK_TOKEN}`));
    await run(`/api/auth/session?token=${LINK_TOKEN}`); // 502
    answer = () => Promise.reject(new DOMException(`slow ${SECRET}`, 'TimeoutError'));
    await run(`/api/auth/session?token=${LINK_TOKEN}`); // 504
    answer = () => new Response(null, { status: 302, headers: { location: `https://evil.example/?token=${LINK_TOKEN}` } });
    await run(`/api/auth/session?token=${LINK_TOKEN}`); // redirect
    await run(`/api/auth/session?token=${LINK_TOKEN}`, {}, { API_ORIGIN: API }); // no secret
    await run(`/api/auth/session?token=${LINK_TOKEN}`, {}, { API_ORIGIN: 'http://localhost', PROXY_SHARED_SECRET: SECRET }); // bad origin
    await run(`/api/auth/session?token=${LINK_TOKEN}`, { method: 'PROPFIND' }); // refused method
    await run(`/api/x?token=${LINK_TOKEN}`, { method: 'POST', body: new Uint8Array(MAX_BODY + 1) }); // too large

    expect(outputs).toHaveLength(9);
    expect(logs.length).toBeGreaterThan(0); // the failures were logged...
    for (const line of logs) expect(line, line).toMatch(/^\[api-proxy\] [a-z_]+$/); // ...as one fixed word each
    for (const value of SENSITIVE) {
      for (const output of outputs) expect(output, value).not.toContain(value);
      for (const line of logs) expect(line, value).not.toContain(value);
    }
  });
});

describe('the app\'s own API client works through it, unchanged', () => {
  const throughTheProxy = () => setFetchForTests(async (input, init) => worker.fetch(new Request(new URL(String(input), SITE), init), ENV));

  it('the client\'s base address is the prefix this Worker answers', () => {
    expect(API_BASE).toBe('/api');
  });

  it('GET: the client\'s «/api/auth/session» is answered by the API\'s «/auth/session»', async () => {
    throughTheProxy();
    answer = () => json(200, { kind: 'member', name: 'Test Person' });
    expect(await apiRequest<{ kind: string }>('GET', '/auth/session')).toEqual({ kind: 'member', name: 'Test Person' });
    expect(sent().url).toBe(`${API}/auth/session`);
    expect(sent().headers.get('accept')).toBe('application/json');
  });

  it('POST: the JSON body and the CSRF token the client adds reach the API', async () => {
    throughTheProxy();
    setCsrfToken(CSRF);
    await apiRequest('POST', '/projects', { body: { name: 'Project' }, query: { draft: 1 } });
    expect(sent()).toMatchObject({ url: `${API}/projects?draft=1`, method: 'POST' });
    expect(text(sent().body)).toBe('{"name":"Project"}');
    expect(sent().headers.get('x-csrf-token')).toBe(CSRF);
    expect(sent().headers.get('content-type')).toBe('application/json');
  });

  it('the API\'s error envelope and Retry-After arrive as the client expects them', async () => {
    throughTheProxy();
    answer = () => json(429, { error: { code: 'rate_limited', message: 'Too many requests. Try again later.' } }, { 'retry-after': '12' });
    await expect(apiRequest('GET', '/projects')).rejects.toMatchObject({ status: 429, code: 'rate_limited', retryAfterSeconds: 12 });
  });

  it('an API that is down reaches the client as an error it understands (not a hang, not a crash)', async () => {
    throughTheProxy();
    answer = () => Promise.reject(new TypeError('fetch failed'));
    const error = await apiRequest('GET', '/projects').catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 502, code: 'upstream_unavailable' });
  });
});
