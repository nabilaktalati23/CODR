import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HttpError,
  activate,
  changeCompanyStatus,
  changePassword,
  confirmPasswordReset,
  createCompany,
  describeLink,
  getCompany,
  getOverview,
  getSession,
  listAudit,
  listCompanies,
  signIn,
  logout,
  onSessionLost,
  readLinkToken,
  request,
  requestPasswordReset,
  resendInvitation,
  setCsrfToken,
  updateCompany,
  setFetchForTests,
  validateCompany,
  type NewCompanyInput,
} from '.';

type Call = { url: string; init: RequestInit };

function network(...answers: Array<Response | Error | (() => Response)>) {
  const calls: Call[] = [];
  const queue = [...answers];
  setFetchForTests(async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    const next = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next.clone();
  });
  return calls;
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const empty = (status = 204) => new Response(null, { status });
const apiError = (status: number, code: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => json({ error: { code, message: `server says ${code}`, ...extra } }, status, headers);
const headersOf = (call: Call) => new Headers(call.init.headers as Record<string, string>);

const PLATFORM_SESSION = { kind: 'platform_admin', admin: { id: 'a1', name: 'Boss', email: 'boss@platform.example' }, csrfToken: 'csrf-token-1' };

beforeEach(() => {
  setCsrfToken(null);
  onSessionLost(null);
});
afterEach(() => {
  setFetchForTests(null);
  vi.restoreAllMocks();
});

describe('request()', () => {
  it('sends a plain GET: /api prefix, same-origin credentials, JSON accepted, never cached, no body, no content type, no CSRF header', async () => {
    setCsrfToken('secret-csrf');
    const calls = network(json({ ok: true }));
    await expect(request('GET', '/platform/overview')).resolves.toEqual({ ok: true });
    const [call] = calls;
    expect(call!.url).toBe('/api/platform/overview');
    expect(call!.init).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store' });
    expect(call!.init.body).toBeUndefined();
    const headers = headersOf(call!);
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('content-type')).toBeNull();
    expect(headers.get('x-csrf-token')).toBeNull(); // reads never carry it
  });

  it('sends JSON bodies with the content type, and the CSRF token on every request that changes data', async () => {
    setCsrfToken('secret-csrf');
    const calls = network(json({}));
    for (const method of ['POST', 'PATCH', 'DELETE'] as const) await request(method, '/x', { body: { a: 1 } });
    for (const call of calls) {
      expect(headersOf(call).get('content-type')).toBe('application/json');
      expect(headersOf(call).get('x-csrf-token')).toBe('secret-csrf');
      expect(call.init.body).toBe('{"a":1}');
    }
  });

  it('puts the CSRF header on a bodyless POST too (logout), but only when a token is known', async () => {
    const calls = network(json({}));
    await request('POST', '/auth/logout');
    expect(headersOf(calls[0]!).get('x-csrf-token')).toBeNull();
    setCsrfToken('t');
    await request('POST', '/auth/logout');
    expect(headersOf(calls[1]!).get('x-csrf-token')).toBe('t');
    expect(headersOf(calls[1]!).get('content-type')).toBeNull(); // no body, no content type
  });

  it('builds the query string, skips undefined values and encodes the rest', async () => {
    const calls = network(json({}));
    await request('GET', '/platform/audit', { query: { companyId: 'a b', limit: 20, before: undefined, action: 'x&y=z' } });
    expect(calls[0]!.url).toBe('/api/platform/audit?companyId=a+b&limit=20&action=x%26y%3Dz');
  });

  it('refuses a path that does not start with «/» as a programming mistake (not a network error)', async () => {
    network(json({}));
    await expect(request('GET', 'platform/overview')).rejects.toThrow(TypeError);
  });

  it('returns undefined for 204 and for an empty body', async () => {
    network(empty(204));
    await expect(request('POST', '/auth/logout')).resolves.toBeUndefined();
    network(new Response('', { status: 200 }));
    await expect(request('GET', '/x')).resolves.toBeUndefined();
  });

  it('turns an API error into HttpError with status, code, server message and the field problems', async () => {
    network(apiError(400, 'validation_failed', { fields: [{ field: 'seatCap', code: 'seat_cap_range' }, { field: 'name', code: 'required' }] }));
    const error = await request('POST', '/platform/companies', { body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 400, code: 'validation_failed', message: 'server says validation_failed', isNetwork: false, retryAfterSeconds: null });
    expect((error as HttpError).fields).toEqual([{ field: 'seatCap', code: 'seat_cap_range' }, { field: 'name', code: 'required' }]);
  });

  it('ignores malformed «fields» entries instead of crashing', async () => {
    network(apiError(400, 'validation_failed', { fields: [{ field: 'a', code: 'x' }, 'junk', { field: 5, code: 'y' }, null, { field: 'b' }] }));
    const error = (await request('GET', '/x').catch((e: unknown) => e)) as HttpError;
    expect(error.fields).toEqual([{ field: 'a', code: 'x' }]);
  });

  it('reads Retry-After (seconds) from a 429', async () => {
    network(apiError(429, 'too_many_attempts', {}, { 'retry-after': '900' }));
    const error = (await request('POST', '/auth/login', { body: {}, expectUnauthenticated: true }).catch((e: unknown) => e)) as HttpError;
    expect(error).toMatchObject({ status: 429, code: 'too_many_attempts', retryAfterSeconds: 900 });
  });

  it('does not echo an HTML error page from a proxy: generic code and message', async () => {
    network(new Response('<html><body>502 Bad Gateway: secret-internal-host</body></html>', { status: 502, headers: { 'content-type': 'text/html' } }));
    const error = (await request('GET', '/x').catch((e: unknown) => e)) as HttpError;
    expect(error).toMatchObject({ status: 502, code: 'unexpected_response' });
    expect(error.message).not.toContain('secret-internal-host');
  });

  it('copes with JSON that has no error envelope', async () => {
    network(json({ something: 'else' }, 500));
    expect(await request('GET', '/x').catch((e: unknown) => e)).toMatchObject({ status: 500, code: 'unexpected_response' });
  });

  it('reports an unreachable server as a network error (status 0), also on timeout', async () => {
    network(new TypeError('Failed to fetch'));
    const lost = (await request('GET', '/x').catch((e: unknown) => e)) as HttpError;
    expect(lost).toMatchObject({ status: 0, code: 'network', isNetwork: true });
    expect(lost.message).not.toContain('Failed to fetch');
    network(new DOMException('The operation timed out', 'TimeoutError'));
    expect(await request('GET', '/x').catch((e: unknown) => e)).toMatchObject({ status: 0, isNetwork: true });
  });

  it('gives every request a time limit', async () => {
    const calls = network(json({}));
    await request('GET', '/x');
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('never puts the request body (a password) into an error', async () => {
    network(apiError(401, 'invalid_credentials'));
    const error = await request('POST', '/auth/login', { body: { email: 'a@b.example', password: 'Super-Secret-Passphrase-1' }, expectUnauthenticated: true }).catch((e: unknown) => e);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('Super-Secret-Passphrase-1');
  });
});

describe('a lost session', () => {
  it('forgets the CSRF token and tells the app ONCE when the server says «unauthenticated»', async () => {
    const lost = vi.fn();
    onSessionLost(lost);
    setCsrfToken('old');
    const calls = network(apiError(401, 'unauthenticated'), json({}));
    await expect(request('GET', '/platform/companies')).rejects.toBeInstanceOf(HttpError);
    expect(lost).toHaveBeenCalledTimes(1);
    await request('POST', '/x', { body: {} });
    expect(headersOf(calls[1]!).get('x-csrf-token')).toBeNull();
  });

  it.each([
    ['a wrong password (401 invalid_credentials)', apiError(401, 'invalid_credentials')],
    ['a forbidden action (403)', apiError(403, 'forbidden')],
    ['a validation error (400)', apiError(400, 'validation_failed')],
    ['an unreachable server', new TypeError('x')],
  ])('does NOT call it for %s', async (_label, answer) => {
    const lost = vi.fn();
    onSessionLost(lost);
    network(answer);
    await request('POST', '/x', { body: {} }).catch(() => undefined);
    expect(lost).not.toHaveBeenCalled();
  });

  it('does not call it when the caller expects a 401 (the sign-in page asking «who am I?»)', async () => {
    const lost = vi.fn();
    onSessionLost(lost);
    network(apiError(401, 'unauthenticated'));
    await request('GET', '/auth/session', { expectUnauthenticated: true }).catch(() => undefined);
    expect(lost).not.toHaveBeenCalled();
  });
});

describe('session calls', () => {
  it('signIn sends the credentials to the ONE door, returns the person WITHOUT the token (and without `space`), and keeps the CSRF token for later changes', async () => {
    const calls = network(json({ ...PLATFORM_SESSION, space: 'platform' }), json({}));
    const session = await signIn('boss@platform.example', 'Pass-Phrase-1');
    expect(calls[0]!.url).toBe('/api/auth/sign-in');
    expect(calls[0]!.init.body).toBe('{"email":"boss@platform.example","password":"Pass-Phrase-1"}');
    expect(session).toEqual({ kind: 'platform_admin', admin: { id: 'a1', name: 'Boss', email: 'boss@platform.example' } });
    expect(JSON.stringify(session)).not.toContain('csrf');
    expect(JSON.stringify(session)).not.toContain('space');
    await request('POST', '/platform/companies', { body: {} });
    expect(headersOf(calls[1]!).get('x-csrf-token')).toBe('csrf-token-1');
  });

  it('a wrong password is a plain error: no session-lost signal, no CSRF token kept', async () => {
    const lost = vi.fn();
    onSessionLost(lost);
    network(apiError(401, 'invalid_credentials'));
    const error = (await signIn('a@b.example', 'nope-nope-nope').catch((e: unknown) => e)) as HttpError;
    expect(error).toMatchObject({ status: 401, code: 'invalid_credentials' });
    expect(lost).not.toHaveBeenCalled();
  });

  it('signIn also signs a company member in through the same door, and gives their role', async () => {
    const calls = network(json({ kind: 'user', space: 'company', user: { id: 'u', name: 'N', email: 'n@x.example', role: 'pm' }, company: { id: 'c', name: 'C', language: 'tr' }, csrfToken: 't' }));
    const session = await signIn('n@x.example', 'Pass-Phrase-1');
    expect(calls[0]!.url).toBe('/api/auth/sign-in');
    expect(session).toMatchObject({ kind: 'user', user: { role: 'pm' } });
  });

  it('getSession returns the person and stores the token; 401 means «nobody», quietly', async () => {
    const lost = vi.fn();
    onSessionLost(lost);
    const calls = network(json(PLATFORM_SESSION), apiError(401, 'unauthenticated'), json({}));
    expect((await getSession())?.kind).toBe('platform_admin');
    expect(await getSession()).toBeNull();
    expect(lost).not.toHaveBeenCalled();
    await request('POST', '/x', { body: {} });
    expect(headersOf(calls[2]!).get('x-csrf-token')).toBeNull(); // «nobody» cleared it
  });

  it('getSession lets a server or network failure through (it is not «nobody»)', async () => {
    network(apiError(500, 'internal_error'));
    await expect(getSession()).rejects.toMatchObject({ status: 500 });
    network(new TypeError('offline'));
    await expect(getSession()).rejects.toMatchObject({ isNetwork: true });
  });

  it('logout sends the token, clears it, and treats «already signed out» as success', async () => {
    setCsrfToken('t');
    const calls = network(empty(), apiError(401, 'unauthenticated'), apiError(500, 'internal_error'), json({}));
    await expect(logout()).resolves.toBeUndefined();
    expect(headersOf(calls[0]!).get('x-csrf-token')).toBe('t');
    setCsrfToken('t');
    await expect(logout()).resolves.toBeUndefined(); // 401
    setCsrfToken('t');
    await expect(logout()).rejects.toMatchObject({ status: 500 }); // other errors are reported…
    await request('POST', '/x', { body: {} });
    expect(headersOf(calls[3]!).get('x-csrf-token')).toBeNull(); // …but the token is gone either way
  });

  it('changePassword sends both passwords and takes over the new session\'s token', async () => {
    setCsrfToken('old-token');
    const calls = network(json({ ...PLATFORM_SESSION, csrfToken: 'new-token' }), json({}));
    await changePassword('Old-Pass-Phrase-1', 'New-Pass-Phrase-2');
    expect(calls[0]!.url).toBe('/api/auth/change-password');
    expect(calls[0]!.init.body).toBe('{"currentPassword":"Old-Pass-Phrase-1","newPassword":"New-Pass-Phrase-2"}');
    expect(headersOf(calls[0]!).get('x-csrf-token')).toBe('old-token');
    await request('POST', '/x', { body: {} });
    expect(headersOf(calls[1]!).get('x-csrf-token')).toBe('new-token');
  });
});

describe('platform calls', () => {
  const COMPANY = { id: 'c-1', name: 'Atlas', status: 'active' };
  const INPUT: NewCompanyInput = { name: 'Atlas', ownerName: 'Ayşe', ownerEmail: 'a@atlas.example', seatCap: 10, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'tr' };

  it('reads the overview, the list and one company', async () => {
    const calls = network(json({ companies: { total: 1 } }), json({ companies: [COMPANY] }), json({ company: COMPANY }));
    expect(await getOverview()).toEqual({ companies: { total: 1 } });
    expect(await listCompanies()).toEqual([COMPANY]);
    expect(await getCompany('c-1')).toEqual(COMPANY);
    expect(calls.map((c) => c.url)).toEqual(['/api/platform/overview', '/api/platform/companies', '/api/platform/companies/c-1']);
  });

  it('encodes ids so they can never change the path', async () => {
    const calls = network(json({ company: COMPANY }));
    await getCompany('../../auth/session');
    await updateCompany('a/b?x=1', { name: 'n' });
    expect(calls[0]!.url).toBe('/api/platform/companies/..%2F..%2Fauth%2Fsession');
    expect(calls[1]!.url).toBe('/api/platform/companies/a%2Fb%3Fx%3D1');
  });

  it('creates a company: POST the input, get the company AND whether the invitation e-mail went out', async () => {
    setCsrfToken('t');
    const calls = network(json({ company: COMPANY, invitation: { sentTo: 'a@atlas.example', expiresAt: '2026-11-10T12:00:00.000Z', delivered: true } }, 201));
    const result = await createCompany(INPUT);
    expect(calls[0]).toMatchObject({ url: '/api/platform/companies', init: { method: 'POST' } });
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(INPUT);
    expect(result.invitation).toEqual({ sentTo: 'a@atlas.example', expiresAt: '2026-11-10T12:00:00.000Z', delivered: true });
  });

  it('surfaces the server\'s field problems (e.g. an e-mail already in use) for the form', async () => {
    network(apiError(400, 'validation_failed', { fields: [{ field: 'ownerEmail', code: 'email_taken' }] }));
    const error = (await createCompany(INPUT).catch((e: unknown) => e)) as HttpError;
    expect(error.fields).toEqual([{ field: 'ownerEmail', code: 'email_taken' }]);
  });

  it('edits with PATCH, and changes status with POST (reason only when given)', async () => {
    const calls = network(json({ company: COMPANY }));
    await updateCompany('c-1', { seatCap: 8 });
    await changeCompanyStatus('c-1', 'frozen', 'Not renewed');
    await changeCompanyStatus('c-1', 'active');
    expect(calls[0]).toMatchObject({ url: '/api/platform/companies/c-1', init: { method: 'PATCH', body: '{"seatCap":8}' } });
    expect(calls[1]).toMatchObject({ url: '/api/platform/companies/c-1/status', init: { method: 'POST', body: '{"status":"frozen","reason":"Not renewed"}' } });
    expect(calls[2]!.init.body).toBe('{"status":"active"}');
  });

  it('resends the invitation and lists the audit log with its filters', async () => {
    const calls = network(json({ invitation: { sentTo: 'a@b.example', expiresAt: null, delivered: false } }), json({ items: [], nextBefore: null }));
    expect((await resendInvitation('c-1')).delivered).toBe(false);
    await listAudit({ companyId: 'c-1', action: 'company.updated', limit: 25 });
    expect(calls[0]).toMatchObject({ url: '/api/platform/companies/c-1/resend-invitation', init: { method: 'POST' } });
    expect(calls[1]!.url).toBe('/api/platform/audit?companyId=c-1&action=company.updated&limit=25');
  });
});

describe('links from e-mails', () => {
  const TOKEN = 'A'.repeat(43);
  const fakeHistory = () => ({ replaceState: vi.fn() });

  it('reads the token from #token=… and removes it from the address bar and the history entry', () => {
    const history = fakeHistory();
    expect(readLinkToken({ hash: `#token=${TOKEN}`, pathname: '/activate', search: '' }, history)).toBe(TOKEN);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/activate');
  });

  it('keeps the rest of the address (path and query) when it removes the hash', () => {
    const history = fakeHistory();
    readLinkToken({ hash: `#token=${TOKEN}`, pathname: '/reset-password', search: '?lang=ar' }, history);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/reset-password?lang=ar');
  });

  it('returns null and changes nothing when there is no token', () => {
    const history = fakeHistory();
    expect(readLinkToken({ hash: '', pathname: '/activate', search: '' }, history)).toBeNull();
    expect(readLinkToken({ hash: '#other=1', pathname: '/activate', search: '' }, history)).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it('returns null for a token of the wrong shape, but still removes it from the address', () => {
    const history = fakeHistory();
    expect(readLinkToken({ hash: '#token=short', pathname: '/activate', search: '' }, history)).toBeNull();
    expect(history.replaceState).toHaveBeenCalledTimes(1);
  });

  it('asks the server who a link is for, sending the token in the query of a GET', async () => {
    const calls = network(json({ purpose: 'activation', kind: 'member', name: 'Ayşe', email: 'a@b.example', company: { name: 'Atlas' }, language: 'tr' }));
    expect((await describeLink(TOKEN)).name).toBe('Ayşe');
    expect(calls[0]!.url).toBe(`/api/auth/invitation?token=${TOKEN}`);
  });

  it('activates: sends token + password, returns the signed-in person, keeps the CSRF token', async () => {
    const calls = network(json({ kind: 'user', user: { id: 'u', name: 'N', email: 'n@x.example', role: 'owner' }, company: { id: 'c', name: 'C', language: 'tr' }, csrfToken: 'fresh' }), json({}));
    const session = await activate(TOKEN, 'Harbor-Lantern-Quartz-8101');
    expect(calls[0]!.url).toBe('/api/auth/activate');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ token: TOKEN, password: 'Harbor-Lantern-Quartz-8101' });
    expect(session.kind).toBe('user');
    await request('POST', '/x', { body: {} });
    expect(headersOf(calls[1]!).get('x-csrf-token')).toBe('fresh');
  });

  it('requests a reset through the right door and always «succeeds» when the server answers 202', async () => {
    const calls = network(json({ status: 'accepted' }, 202));
    await expect(requestPasswordReset('a@b.example', 'member')).resolves.toBeUndefined();
    await expect(requestPasswordReset('a@b.example', 'platform')).resolves.toBeUndefined();
    expect(calls.map((c) => c.url)).toEqual(['/api/auth/password-reset/request', '/api/platform/auth/password-reset/request']);
  });

  it('confirms a reset (nobody is signed in by it)', async () => {
    const calls = network(json({ status: 'password_changed' }));
    await expect(confirmPasswordReset(TOKEN, 'Harbor-Lantern-Quartz-8101')).resolves.toBeUndefined();
    expect(calls[0]!.url).toBe('/api/auth/password-reset/confirm');
  });

  it('reports an invalid link as the single «invalid_link» error', async () => {
    network(apiError(400, 'invalid_link'));
    expect(await activate(TOKEN, 'x').catch((e: unknown) => e)).toMatchObject({ status: 400, code: 'invalid_link' });
  });
});

describe('validateCompany (same rules and codes as the server)', () => {
  const ok: NewCompanyInput = { name: 'Atlas', ownerName: 'Ayşe Tan', ownerEmail: 'ayse@atlas.example', seatCap: 10, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'tr' };
  const codes = (over: Partial<NewCompanyInput>) => validateCompany({ ...ok, ...over }).map((i) => `${i.field}:${i.code}`);

  it('accepts a complete input', () => expect(codes({})).toEqual([]));
  it.each([0, -1, 16, 100, 2.5, Number.NaN])('refuses a seat cap of %s', (seatCap) => expect(codes({ seatCap })).toEqual(['seatCap:seat_cap_range']));
  it.each([1, 8, 15])('accepts a seat cap of %s', (seatCap) => expect(codes({ seatCap })).toEqual([]));
  it('requires names and trims them, up to 120 characters', () => {
    expect(codes({ name: '   ', ownerName: '' })).toEqual(['name:required', 'ownerName:required']);
    expect(codes({ name: 'N'.repeat(120) })).toEqual([]);
    expect(codes({ name: 'N'.repeat(121) })).toEqual(['name:too_long']);
  });
  it.each(['', 'ali', 'ali@', 'ali@x', '@x.example', 'a li@x.example'])('checks the e-mail «%s»', (ownerEmail) => {
    expect(codes({ ownerEmail })).toEqual([ownerEmail === '' ? 'ownerEmail:required' : 'ownerEmail:invalid_email']);
  });
  it('checks real calendar dates and their order', () => {
    expect(codes({ subscriptionStart: '2026-13-01' })).toEqual(['subscriptionStart:invalid_date']);
    expect(codes({ subscriptionEnd: '2027-02-30' })).toEqual(['subscriptionEnd:invalid_date']);
    expect(codes({ subscriptionEnd: '06.11.2027' })).toEqual(['subscriptionEnd:invalid_date']);
    expect(codes({ subscriptionEnd: '2026-11-01' })).toEqual(['subscriptionEnd:date_order']);
    expect(codes({ subscriptionEnd: '2026-10-01' })).toEqual(['subscriptionEnd:date_order']);
  });
  it('reports every problem at once, in a stable order', () => {
    expect(codes({ name: '', seatCap: 99, subscriptionEnd: '2020-01-01' })).toEqual(['name:required', 'seatCap:seat_cap_range', 'subscriptionEnd:date_order']);
  });
});
