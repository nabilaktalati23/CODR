import { Writable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { redactUrl, serializeRequest } from './logging.js';

describe('redactUrl', () => {
  it('hides the value of a token in the query string and keeps the rest of the URL', () => {
    const token = 'KBvPq3x7Yw0Zr1TtUuVvWwXxYyZz_0123456789-AB'; // 42 characters, the shape of a real link token
    expect(redactUrl(`/auth/invitation?token=${token}`)).toBe('/auth/invitation?token=[redacted]');
  });

  it('leaves a URL without a query string untouched', () => {
    expect(redactUrl('/')).toBe('/');
    expect(redactUrl('/projects/6b1f/tasks')).toBe('/projects/6b1f/tasks');
  });

  it('drops an empty query string', () => {
    expect(redactUrl('/health?')).toBe('/health');
    expect(redactUrl('/health?&&')).toBe('/health');
  });

  it('keeps the value of the harmless parameters the API really uses', () => {
    expect(redactUrl('/projects?status=archived')).toBe('/projects?status=archived');
    expect(redactUrl('/overview/approvals?period=week')).toBe('/overview/approvals?period=week');
    expect(redactUrl('/platform/audit?companyId=6b1f0c1e-0000-4000-8000-000000000000&action=member.invited&before=281&limit=50')).toBe(
      '/platform/audit?companyId=6b1f0c1e-0000-4000-8000-000000000000&action=member.invited&before=281&limit=50',
    );
  });

  it('hides every other value, whatever the name (fails closed)', () => {
    const url = '/x?password=p1&secret=s2&access_token=a3&api_key=k4&csrf=c5&session=s6&code=c7&Authorization=Bearer-z8&token=t9&unknown=u0';
    const out = redactUrl(url);
    expect(out).toBe('/x?password=[redacted]&secret=[redacted]&access_token=[redacted]&api_key=[redacted]&csrf=[redacted]&session=[redacted]&code=[redacted]&Authorization=[redacted]&token=[redacted]&unknown=[redacted]');
    for (const value of ['p1', 's2', 'a3', 'k4', 'c5', 's6', 'c7', 'z8', 't9', 'u0']) expect(out).not.toContain(`=${value}`);
  });

  it('mixes: a harmless value stays, the token next to it goes', () => {
    expect(redactUrl('/projects?status=open&token=SECRET&limit=5')).toBe('/projects?status=open&token=[redacted]&limit=5');
  });

  it('hides a harmless parameter when its value does not look harmless', () => {
    expect(redactUrl('/projects?status=open%20SECRET')).toBe('/projects?status=[redacted]');
    expect(redactUrl(`/projects?status=${'a'.repeat(81)}`)).toBe('/projects?status=[redacted]');
  });

  it('does not trust a bare word, an encoded name or a name that is too long (any of them could be the secret)', () => {
    expect(redactUrl('/x?SECRETVALUE')).toBe('/x?[redacted]');
    expect(redactUrl('/x?%74oken=SECRET')).toBe('/x?[redacted]');
    expect(redactUrl(`/x?${'n'.repeat(33)}=SECRET`)).toBe('/x?[redacted]');
    expect(redactUrl('/x?=SECRET')).toBe('/x?[redacted]');
  });

  it('keeps a duplicated or semicolon-joined token out of the result', () => {
    expect(redactUrl('/x?token=A&token=B')).toBe('/x?token=[redacted]&token=[redacted]');
    expect(redactUrl('/x?token=A;status=B')).toBe('/x?token=[redacted]');
  });

  it('never logs a fragment', () => {
    expect(redactUrl('/auth/activate#token=SECRET')).toBe('/auth/activate');
    expect(redactUrl('/x?status=open#token=SECRET')).toBe('/x?status=open');
  });
});

describe('serializeRequest', () => {
  it('has the fields Fastify logs by default, with only the URL redacted', () => {
    const out = serializeRequest({ method: 'GET', url: '/auth/invitation?token=SECRET', headers: { 'accept-version': '1.0.0', cookie: 'x' }, host: 'api.test', ip: '10.0.0.7', socket: { remotePort: 4242 } });
    expect(out).toEqual({ method: 'GET', url: '/auth/invitation?token=[redacted]', version: '1.0.0', host: 'api.test', remoteAddress: '10.0.0.7', remotePort: 4242 });
  });

  it('copes with a request that has no URL, headers or socket', () => {
    expect(serializeRequest({})).toEqual({ method: undefined, url: undefined, version: undefined, host: undefined, remoteAddress: undefined, remotePort: undefined });
  });
});

describe('redactUrl: edges and hostile shapes', () => {
  it('keeps a harmless value of exactly 80 characters and hides one of 81', () => {
    expect(redactUrl(`/x?action=${'a'.repeat(80)}`)).toBe(`/x?action=${'a'.repeat(80)}`);
    expect(redactUrl(`/x?action=${'a'.repeat(81)}`)).toBe('/x?action=[redacted]');
  });

  it('keeps the NAME of a parameter up to 32 characters, and hides one that starts with a digit or holds anything but letters, digits, _ and -', () => {
    expect(redactUrl(`/x?${'n'.repeat(32)}=v`)).toBe(`/x?${'n'.repeat(32)}=[redacted]`);
    expect(redactUrl('/x?1st=v')).toBe('/x?[redacted]');
    expect(redactUrl('/x?a.b=v')).toBe('/x?[redacted]');
    expect(redactUrl('/x?a[b]=v')).toBe('/x?[redacted]');
  });

  it('reads names exactly as written: «Status» is not «status», so another spelling stays hidden', () => {
    expect(redactUrl('/x?Status=archived&PERIOD=week')).toBe('/x?Status=[redacted]&PERIOD=[redacted]');
  });

  it('hides a listed parameter whose value smuggles a separator, a second parameter, a space or a control character', () => {
    for (const value of ['open?token=SECRET', 'open=SECRET', 'open\nSECRET', 'open\rSECRET', 'open\u0000SECRET', 'open SECRET', 'open;SECRET', 'open/SECRET', 'open%26token%3DSECRET']) {
      expect(redactUrl(`/x?status=${value}`), JSON.stringify(value)).toBe('/x?status=[redacted]');
    }
  });

  it('decodes nothing: an encoded «=» makes the whole parameter a bare word, which is hidden', () => {
    expect(redactUrl('/x?status%3Dopen')).toBe('/x?[redacted]');
    expect(redactUrl('/x?token%3DSECRET')).toBe('/x?[redacted]');
  });

  it('redacts the query of an absolute-form request target too, and keeps scheme and host as they are', () => {
    expect(redactUrl('http://api.test/auth/invitation?token=SECRET')).toBe('http://api.test/auth/invitation?token=[redacted]');
  });

  it('splits at the FIRST question mark only: a second one belongs to a value or a name, which is then hidden', () => {
    expect(redactUrl('/x?a=1?token=SECRET')).toBe('/x?a=[redacted]');
    expect(redactUrl('/x??token=SECRET')).toBe('/x?[redacted]');
  });

  it('never logs a value for these names: adding one of them to LOGGED_PARAMS must fail here, on purpose, so that it is a decision', () => {
    const names = [
      ...['token', 'password', 'passwd', 'secret', 'key', 'api_key', 'apikey', 'access_token', 'refresh_token', 'id_token'],
      ...['jwt', 'code', 'otp', 'pin', 'session', 'sessionid', 'sid', 'csrf', 'xsrf', 'auth'],
      ...['authorization', 'bearer', 'cookie', 'signature', 'sig', 'hash', 'nonce', 'state', 'email', 'phone'],
    ];
    for (const name of names) expect(redactUrl(`/x?${name}=SECRET-VALUE-0123`), name).toBe(`/x?${name}=[redacted]`);
  });

  it('is idempotent: redacting an already redacted URL changes nothing and leaks nothing', () => {
    for (const url of ['/auth/invitation?token=SECRET', '/x?status=open&token=SECRET&limit=5', '/x?SECRET', '/x?a=1?token=SECRET', '/health?']) {
      const once = redactUrl(url);
      expect(redactUrl(once), url).toBe(once);
      expect(once, url).not.toContain('SECRET');
    }
  });

  it('leaves the path itself alone (the API has no route that carries a secret in its path)', () => {
    expect(redactUrl('/projects/6b1f0c1e-0000-4000-8000-000000000000/tasks/12?status=open')).toBe('/projects/6b1f0c1e-0000-4000-8000-000000000000/tasks/12?status=open');
  });
});

describe('serializeRequest: a closed set of fields', () => {
  const SECRET = 'SECRET-5f3a9c';
  // everything a request object may carry besides the six fields: headers, cookies, body, query, params, session…
  const hostile = {
    method: 'POST',
    url: `/auth/activate?token=${SECRET}`,
    headers: { cookie: `codr_session=${SECRET}`, authorization: `Bearer ${SECRET}`, 'x-csrf-token': SECRET, 'x-review-token': SECRET, 'set-cookie': SECRET, 'accept-version': '2.0.0' },
    host: 'api.test',
    ip: '203.0.113.9',
    socket: { remotePort: 4242, remoteAddress: SECRET },
    body: { password: SECRET, token: SECRET },
    query: { token: SECRET },
    params: { token: SECRET },
    cookies: { codr_session: SECRET },
    session: { id: SECRET },
    id: SECRET,
  };

  it('copies exactly six fields and nothing else, whatever else the request carries', () => {
    const out = serializeRequest(hostile);
    expect(Object.keys(out).sort()).toEqual(['host', 'method', 'remoteAddress', 'remotePort', 'url', 'version']);
    expect(out).toEqual({ method: 'POST', url: '/auth/activate?token=[redacted]', version: '2.0.0', host: 'api.test', remoteAddress: '203.0.113.9', remotePort: 4242 });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it('takes the API version only from a string header: an array or a number is dropped', () => {
    expect(serializeRequest({ headers: { 'accept-version': ['1.0.0', SECRET] } }).version).toBeUndefined();
    expect(serializeRequest({ headers: { 'accept-version': 2 } }).version).toBeUndefined();
  });
});

/* The same logger options as buildApp (app.ts), on a bare Fastify instance: this shows the module works with the Fastify that is installed, without
   the database or the rest of the application. */
describe('with a real Fastify instance', () => {
  const SECRET = 'SECRET-b7d41e';
  type LogLine = { msg?: string; responseTime?: number; req?: { method?: string; url?: string; host?: string; remoteAddress?: string }; res?: { statusCode?: number } };
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    while (apps.length) await apps.pop()?.close();
  });

  async function make() {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const app = Fastify({
      logger: {
        level: 'info',
        stream,
        redact: { paths: ['headers.authorization', 'headers.cookie', '*.headers.authorization', '*.headers.cookie', 'headers["set-cookie"]', '*.headers["set-cookie"]'], censor: '[redacted]' },
        serializers: { req: serializeRequest },
      },
    });
    app.get('/auth/invitation', async () => ({ ok: true }));
    app.post('/auth/activate', async (_request, reply) => reply.status(204).send());
    app.get('/boom', async () => {
      throw new Error('boom');
    });
    // The application's own 404 handler (app.ts, setNotFoundHandler). It is part of the protection: Fastify's DEFAULT one writes «Route GET:/path?query not found»
    // into the log itself (Fastify 5.12.8), a message text that no request serializer can reach, with the raw query string in it.
    app.setNotFoundHandler((_request, reply) => reply.status(404).send({}));
    await app.ready();
    apps.push(app);
    const text = () => lines.join('');
    const logged = () =>
      text()
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as LogLine);
    return { app, text, logged };
  }

  it('logs the request line with the token hidden and the ordinary facts kept, and nothing from the headers', async () => {
    const { app, text, logged } = await make();
    const res = await app.inject({
      method: 'GET',
      url: `/auth/invitation?token=${SECRET}&status=open`,
      headers: { cookie: `codr_session=${SECRET}`, authorization: `Bearer ${SECRET}`, 'x-csrf-token': SECRET, 'x-review-token': SECRET },
      remoteAddress: '203.0.113.9',
    });
    expect(res.statusCode).toBe(200);
    expect(text()).not.toContain(SECRET);

    const incoming = logged().find((line) => line.msg === 'incoming request');
    expect(incoming?.req).toMatchObject({ method: 'GET', url: '/auth/invitation?token=[redacted]&status=open', remoteAddress: '203.0.113.9' });
    expect(incoming?.req?.host).toEqual(expect.any(String));
    const completed = logged().find((line) => line.msg === 'request completed');
    expect(completed?.res?.statusCode).toBe(200);
    expect(completed?.responseTime).toEqual(expect.any(Number));
  });

  it('keeps a password and a token sent in the BODY out of the log (a body is never logged)', async () => {
    const { app, text } = await make();
    const res = await app.inject({ method: 'POST', url: '/auth/activate', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ token: SECRET, password: SECRET }) });
    expect(res.statusCode).toBe(204);
    expect(text()).not.toContain(SECRET);
  });

  it('hides the token in what is logged for a failing request (500) and for an unknown route (404, with the application\'s own not-found handler)', async () => {
    const { app, text } = await make();
    const failing = await app.inject({ method: 'GET', url: `/boom?token=${SECRET}` });
    const missing = await app.inject({ method: 'GET', url: `/no-such-route?token=${SECRET}` });
    expect(failing.statusCode).toBe(500);
    expect(missing.statusCode).toBe(404);
    expect(text()).toContain('boom'); // the failure itself is still logged…
    expect(text()).not.toContain(SECRET); // …without the token, wherever Fastify would have written it
  });
});
