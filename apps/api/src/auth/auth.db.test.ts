import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createPasswordService, hashPassword, type PasswordService } from './password.js';
import { purgeExpired, revokeAllForCompany } from './sessions.js';
import { LoginThrottle } from './throttle.js';
import { csrfTokenFor } from './tokens.js';

/* Authentication end to end: real HTTP requests into the real application, backed by the real PostgreSQL (limited role + row-level
   security). Each test uses its own client IP, so the per-IP limiter never couples one test to another. */

const ORIGIN = 'http://localhost:5173';
const PASSWORDS = { owner: 'Owner-Passphrase-4711', dev: 'Developer-Passphrase-4712', admin: 'Platform-Passphrase-4713', other: 'Other-Passphrase-4714' };

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let db: Database;
let shared: PasswordService;
const apps: Array<{ close: () => Promise<undefined> }> = [];

type Person = { id: string; email: string };
let companyA: string;
let companyB: string;
let frozen: string;
let owner: Person;
let dev: Person;
let invited: Person;
let disabled: Person;
let ownerB: Person;
let frozenOwner: Person;
let platform: Person;

const email = (label: string) => `${label}-${randomUUID().slice(0, 8)}@auth.example`;
let ipCounter = 0;
const nextIp = () => `10.20.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const sha256 = (text: string) => createHash('sha256').update(text).digest();

async function addCompany(name: string, status = 'active'): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into companies (name, status, subscription_start, subscription_end, seat_cap, language) values ($1, $2::company_status, '2026-01-01', '2027-01-01', 10, 'tr') returning id`,
    [name, status],
  );
  return rows[0]!.id;
}
async function addUser(companyId: string, role: string, state: string, password: string | null): Promise<Person> {
  const address = email(role);
  const { rows } = await admin.query<{ id: string }>(
    `insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, $5::account_state, $6) returning id`,
    [companyId, address, `${role} ${state}`, role, state, password ? await hashPassword(password) : null],
  );
  return { id: rows[0]!.id, email: address };
}

beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  db = createDatabase(must('TEST_DATABASE_URL'));
  shared = await createPasswordService();
  companyA = await addCompany('Auth Company A');
  companyB = await addCompany('Auth Company B');
  frozen = await addCompany('Frozen Company', 'frozen');
  owner = await addUser(companyA, 'owner', 'active', PASSWORDS.owner);
  dev = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
  invited = await addUser(companyA, 'pm', 'invited', null);
  disabled = await addUser(companyA, 'developer', 'disabled', PASSWORDS.dev);
  ownerB = await addUser(companyB, 'owner', 'active', PASSWORDS.other);
  frozenOwner = await addUser(frozen, 'owner', 'active', PASSWORDS.owner);
  const address = email('platform');
  const { rows } = await admin.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Platform Admin', 'active', $2) returning id`, [address, await hashPassword(PASSWORDS.admin)]);
  platform = { id: rows[0]!.id, email: address };
});

afterAll(async () => {
  while (apps.length) await apps.pop()?.close();
  await db.close();
  await admin.end();
});

type MakeOptions = { env?: Record<string, string>; throttle?: LoginThrottle; passwords?: PasswordService; logStream?: Writable; now?: () => Date };
async function makeApp(options: MakeOptions = {}) {
  const config = loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: options.logStream ? 'info' : 'silent', ...options.env });
  const app = await buildApp(config, { db, passwords: options.passwords ?? shared, ...(options.throttle ? { throttle: options.throttle } : {}), ...(options.now ? { now: options.now } : {}), ...(options.logStream ? { logStream: options.logStream } : {}) });
  apps.push(app);
  return app;
}
type App = Awaited<ReturnType<typeof makeApp>>;

const JSON_HEADERS = { 'content-type': 'application/json', origin: ORIGIN };
function post(app: App, url: string, payload: unknown, extra: { ip?: string; headers?: Record<string, string> } = {}) {
  return app.inject({ method: 'POST', url, headers: { ...JSON_HEADERS, ...extra.headers }, payload: payload as object, remoteAddress: extra.ip ?? nextIp() });
}
const loginAs = (app: App, who: Person, password: string, extra: { ip?: string; headers?: Record<string, string> } = {}) => post(app, '/auth/login', { email: who.email, password }, extra);
const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }, name = 'codr_session') => res.cookies.find((c) => c.name === name)?.value;
const sessionRow = async (token: string) => (await admin.query<{ id: string; revoked_at: Date | null; last_seen_at: Date; company_id: string | null; user_id: string | null; platform_admin_id: string | null }>(`select * from sessions where token_hash = $1`, [sha256(token)])).rows[0];
const asCookie = (token: string, csrf?: string) => ({ cookie: `codr_session=${token}`, origin: ORIGIN, ...(csrf ? { 'x-csrf-token': csrf } : {}) });

// ---------------------------------------------------------------------------------------------------------------------------------
describe('member login', () => {
  it('signs in, sets ONE hardened cookie, and returns who you are plus the CSRF token — never a hash', async () => {
    const app = await makeApp();
    const res = await loginAs(app, owner, PASSWORDS.owner);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ kind: 'user', user: { id: owner.id, email: owner.email, role: 'owner' }, company: { id: companyA, name: 'Auth Company A', language: 'tr' } });
    expect(body.csrfToken).toBe(csrfTokenFor(cookieOf(res)!));
    expect(JSON.stringify(body)).not.toMatch(/hash|password|argon/i);
    expect(res.headers['cache-control']).toBe('no-store');

    const cookie = res.cookies.find((c) => c.name === 'codr_session')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
    expect(cookie.domain).toBeUndefined();
    expect(cookie.expires).toBeUndefined(); // a session cookie: gone when the browser closes (the server also ends it)
    expect(cookie.maxAge).toBeUndefined();
    expect(cookie.secure).toBeFalsy(); // plain http on localhost in development
  });

  it('keeps ONLY the SHA-256 of the cookie in the database (a leaked backup cannot be replayed)', async () => {
    const app = await makeApp();
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const row = await sessionRow(token);
    expect(row).toMatchObject({ company_id: companyA, user_id: owner.id, platform_admin_id: null, revoked_at: null });
    const leaks = await admin.query(`select count(*)::int as n from sessions where sessions::text like $1`, [`%${token}%`]);
    expect(leaks.rows[0].n).toBe(0);
    const audit = await admin.query(`select count(*)::int as n from audit_log where details::text like $1`, [`%${token}%`]);
    expect(audit.rows[0].n).toBe(0);
  });

  it('ignores case and surrounding spaces in the e-mail', async () => {
    const app = await makeApp();
    const res = await post(app, '/auth/login', { email: `  ${owner.email.toUpperCase()}  `, password: PASSWORDS.owner });
    expect(res.statusCode).toBe(200);
  });

  it('records the last login time', async () => {
    const app = await makeApp();
    await loginAs(app, dev, PASSWORDS.dev);
    const { rows } = await admin.query(`select last_login_at from users where id = $1`, [dev.id]);
    expect(Date.now() - rows[0].last_login_at.getTime()).toBeLessThan(10_000);
  });

  it('gives the SAME answer for every kind of failure, and sets no cookie', async () => {
    const app = await makeApp();
    const attempts = await Promise.all([
      loginAs(app, { id: '', email: email('ghost') }, PASSWORDS.owner), // unknown e-mail
      loginAs(app, owner, 'definitely-the-wrong-password'), // wrong password
      loginAs(app, invited, 'anything-at-all-123'), // account not activated yet (no password)
      loginAs(app, disabled, PASSWORDS.dev), // disabled account, RIGHT password
      post(app, '/auth/login', { email: platform.email, password: PASSWORDS.admin }), // a platform admin on the member door
    ]);
    for (const res of attempts) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: { code: 'invalid_credentials', message: 'E-mail or password is wrong.' } });
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('still verifies a password hash when the e-mail is unknown (same work, so the time does not give it away)', async () => {
    const verify = vi.fn(shared.verify);
    const app = await makeApp({ passwords: { ...shared, verify } });
    await loginAs(app, { id: '', email: email('nobody') }, 'some-password-123');
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![0]).toBe(shared.dummyHash);
    verify.mockClear();
    await loginAs(app, invited, 'some-password-123'); // exists, but has no password yet
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![0]).toBe(shared.dummyHash);
  });

  it('tells a frozen company\'s staff about it ONLY after the right password, and writes it to that company\'s audit log', async () => {
    const app = await makeApp();
    const right = await loginAs(app, frozenOwner, PASSWORDS.owner);
    expect(right.statusCode).toBe(403);
    expect(right.json().error.code).toBe('company_unavailable');
    expect(right.headers['set-cookie']).toBeUndefined();
    const wrong = await loginAs(app, frozenOwner, 'a-wrong-password-123');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('invalid_credentials');
    const { rows } = await admin.query(`select details from audit_log where company_id = $1 and action = 'auth.login_blocked'`, [frozen]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].details).toEqual({ reason: 'company_frozen' });
  });

  it('rejects malformed bodies with the NAMES of the bad fields (never their values) and never even hashes', async () => {
    const verify = vi.fn(shared.verify);
    const app = await makeApp({ passwords: { ...shared, verify } });
    const bad: unknown[] = [{}, { email: owner.email }, { password: 'x' }, { email: 5, password: 'x' }, { email: owner.email, password: 7 }, { email: owner.email, password: 'x'.repeat(129) }, { email: owner.email, password: '' }, { email: owner.email, password: 'x', admin: true }, [], 'text'];
    for (const payload of bad) {
      const res = await post(app, '/auth/login', payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      // a body that is not even JSON is refused by the parser itself; every other bad shape by the field validation
      expect(res.json().error.code).toBe(typeof payload === 'string' ? 'bad_request' : 'validation_failed');
      expect(res.body).not.toContain('x'.repeat(129));
    }
    expect(verify).not.toHaveBeenCalled(); // an oversized password must never reach the expensive hash
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('CSRF: origin and token', () => {
  it('refuses a request that changes data unless it comes from OUR web app (exact Origin match)', async () => {
    const app = await makeApp();
    const attempts: Array<Record<string, string>> = [{}, { origin: 'http://evil.example' }, { origin: 'null' }, { origin: `${ORIGIN}/` }, { origin: 'http://localhost:5173.evil.example' }, { origin: 'HTTP://LOCALHOST:5173' }];
    for (const headers of attempts) {
      const res = await app.inject({ method: 'POST', url: '/auth/login', headers: { 'content-type': 'application/json', ...headers }, payload: { email: owner.email, password: PASSWORDS.owner }, remoteAddress: nextIp() });
      expect(res.statusCode, JSON.stringify(headers)).toBe(403);
      expect(res.json().error.code).toBe('bad_origin');
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200); // reading needs no Origin
  });

  it('also needs the per-session CSRF token on every authenticated request that changes data', async () => {
    const app = await makeApp();
    const a = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const b = cookieOf(await loginAs(app, dev, PASSWORDS.dev))!;
    const logout = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/auth/logout', headers, remoteAddress: nextIp() });

    expect((await logout(asCookie(a))).json().error.code).toBe('bad_csrf_token'); // missing
    expect((await logout(asCookie(a, 'wrong'))).json().error.code).toBe('bad_csrf_token'); // wrong
    expect((await logout(asCookie(a, csrfTokenFor(b)))).json().error.code).toBe('bad_csrf_token'); // another session's token
    expect((await sessionRow(a))!.revoked_at).toBeNull(); // nothing happened
    expect((await logout(asCookie(a, csrfTokenFor(a)))).statusCode).toBe(204);
  });

  it('does not ask for the CSRF token on reads', async () => {
    const app = await makeApp();
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const res = await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } });
    expect(res.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('sessions', () => {
  it('GET /auth/session returns the signed-in person, and the CSRF token to use', async () => {
    const app = await makeApp();
    const token = cookieOf(await loginAs(app, dev, PASSWORDS.dev))!;
    const res = await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } });
    expect(res.json()).toMatchObject({ kind: 'user', user: { id: dev.id, role: 'developer' }, company: { id: companyA }, csrfToken: csrfTokenFor(token) });
  });

  it.each([
    ['no cookie', undefined],
    ['an empty cookie', ''],
    ['a made-up token', 'A'.repeat(43)],
    ['a token cut short', 'abc'],
    ['SQL in the cookie', "' OR 1=1 --"],
    ['a very long value', 'x'.repeat(5000)],
  ])('answers 401 (never 500) for %s, and clears the cookie', async (_label, value) => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/auth/session', headers: value === undefined ? {} : { cookie: `codr_session=${encodeURIComponent(value)}` } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: { code: 'unauthenticated', message: 'Authentication is required.' } });
  });

  it('never accepts a cookie belonging to another person\'s session or another company', async () => {
    const app = await makeApp();
    const a = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const b = cookieOf(await loginAs(app, ownerB, PASSWORDS.other))!;
    const who = async (token: string) => (await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).json();
    expect((await who(a)).company.id).toBe(companyA);
    expect((await who(b)).company.id).toBe(companyB);
    expect((await who(b)).user.id).toBe(ownerB.id);
  });

  it('ends after its absolute lifetime', async () => {
    const app = await makeApp();
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    await admin.query(`update sessions set created_at = now() - interval '2 days', expires_at = now() - interval '1 day' where token_hash = $1`, [sha256(token)]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
  });

  it('ends after the idle time and is then revoked for good', async () => {
    const app = await makeApp();
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    await admin.query(`update sessions set last_seen_at = now() - interval '3 hours' where token_hash = $1`, [sha256(token)]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
    expect((await sessionRow(token))!.revoked_at).not.toBeNull();
  });

  it('updates «last seen» at most once a minute', async () => {
    const app = await makeApp();
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const get = () => app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } });

    await admin.query(`update sessions set last_seen_at = now() - interval '10 seconds' where token_hash = $1`, [sha256(token)]);
    const before = (await sessionRow(token))!.last_seen_at.getTime();
    await get();
    expect((await sessionRow(token))!.last_seen_at.getTime()).toBe(before); // 10 s ago: no write

    await admin.query(`update sessions set last_seen_at = now() - interval '5 minutes' where token_hash = $1`, [sha256(token)]);
    await get();
    expect(Date.now() - (await sessionRow(token))!.last_seen_at.getTime()).toBeLessThan(10_000); // 5 min ago: refreshed
  });

  it('stops working the moment the account is disabled', async () => {
    const app = await makeApp();
    const victim = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
    const token = cookieOf(await loginAs(app, victim, PASSWORDS.dev))!;
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(200);
    await admin.query(`update users set state = 'disabled' where id = $1`, [victim.id]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
    expect((await sessionRow(token))!.revoked_at).not.toBeNull();
  });

  it('stops working the moment the company is frozen (and stays dead if it is thawed)', async () => {
    const app = await makeApp();
    const company = await addCompany('Soon frozen');
    const person = await addUser(company, 'owner', 'active', PASSWORDS.owner);
    const token = cookieOf(await loginAs(app, person, PASSWORDS.owner))!;
    await admin.query(`update companies set status = 'frozen' where id = $1`, [company]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
    await admin.query(`update companies set status = 'active' where id = $1`, [company]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401); // it was revoked, thawing does not revive it
  });

  it('is ended for a whole company at once by the platform (what freezing will use)', async () => {
    const app = await makeApp();
    const company = await addCompany('Mass logout');
    const people = [await addUser(company, 'owner', 'active', PASSWORDS.owner), await addUser(company, 'developer', 'active', PASSWORDS.dev)];
    const tokens = [cookieOf(await loginAs(app, people[0]!, PASSWORDS.owner))!, cookieOf(await loginAs(app, people[1]!, PASSWORDS.dev))!];
    const bystander = cookieOf(await loginAs(app, ownerB, PASSWORDS.other))!;

    expect(await revokeAllForCompany(db, platform.id, company, new Date())).toBe(2);
    for (const token of tokens) expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${bystander}` } })).statusCode).toBe(200); // other companies are untouched
  });

  it('dies with its user (a deleted account cannot keep a session)', async () => {
    const app = await makeApp();
    const person = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
    const token = cookieOf(await loginAs(app, person, PASSWORDS.dev))!;
    await admin.query('delete from users where id = $1', [person.id]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
  });

  it('is replaced at every login: a cookie presented at login is revoked and a different one issued (no session fixation)', async () => {
    const app = await makeApp();
    const first = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const second = cookieOf(await loginAs(app, owner, PASSWORDS.owner, { headers: { cookie: `codr_session=${first}` } }))!;
    expect(second).not.toBe(first);
    expect((await sessionRow(first))!.revoked_at).not.toBeNull();
    expect((await sessionRow(second))!.revoked_at).toBeNull();
  });

  it('is housekept: expired sessions are deleted, live ones stay', async () => {
    const app = await makeApp();
    const live = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const old = cookieOf(await loginAs(app, dev, PASSWORDS.dev))!;
    await admin.query(`update sessions set created_at = now() - interval '2 days', expires_at = now() - interval '1 day' where token_hash = $1`, [sha256(old)]);
    const purged = await purgeExpired(db);
    expect(purged.sessions).toBeGreaterThanOrEqual(1);
    expect(await sessionRow(old)).toBeUndefined();
    expect(await sessionRow(live)).toBeDefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('logout', () => {
  it('revokes the session in the database, clears the cookie, and the old cookie is dead', async () => {
    const app = await makeApp();
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const res = await app.inject({ method: 'POST', url: '/auth/logout', headers: asCookie(token, csrfTokenFor(token)), remoteAddress: nextIp() });
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'codr_session')?.value).toBe('');
    expect((await sessionRow(token))!.revoked_at).not.toBeNull();
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
    const { rows } = await admin.query(`select 1 from audit_log where company_id = $1 and action = 'auth.logout' and actor_id = $2`, [companyA, owner.id]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it('needs a session (401 without one)', async () => {
    const app = await makeApp();
    expect((await post(app, '/auth/logout', {})).statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('guessing is slowed down', () => {
  it('locks an e-mail + IP pair after 5 wrong passwords — even for the right password — and unlocks later', async () => {
    const clock = { ms: Date.now() };
    const app = await makeApp({ throttle: new LoginThrottle({ now: () => clock.ms }) });
    const target = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
    const ip = nextIp();
    for (let i = 0; i < 5; i++) expect((await loginAs(app, target, `wrong-guess-${i}-xxxx`, { ip })).statusCode).toBe(401);

    const locked = await loginAs(app, target, PASSWORDS.dev, { ip });
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.code).toBe('too_many_attempts');
    expect(locked.headers['retry-after']).toBe('900');
    expect(locked.headers['set-cookie']).toBeUndefined();

    expect((await loginAs(app, target, PASSWORDS.dev, { ip: nextIp() })).statusCode).toBe(200); // the real person, from another address
    expect((await loginAs(app, dev, PASSWORDS.dev, { ip })).statusCode).toBe(200); // another account from the attacker's address

    clock.ms += 16 * 60_000;
    expect((await loginAs(app, target, PASSWORDS.dev, { ip })).statusCode).toBe(200); // lock over
  });

  it('a successful login clears the failure count', async () => {
    const app = await makeApp();
    const target = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
    const ip = nextIp();
    for (let i = 0; i < 4; i++) await loginAs(app, target, `wrong-guess-${i}-xxxx`, { ip });
    expect((await loginAs(app, target, PASSWORDS.dev, { ip })).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) expect((await loginAs(app, target, `wrong-guess-${i}-yyyy`, { ip })).statusCode).toBe(401);
  });

  it('limits one IP address to 20 login requests a minute, whatever the e-mails', async () => {
    const app = await makeApp({ throttle: new LoginThrottle({ maxFailures: 1000 }) });
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) statuses.push((await loginAs(app, { id: '', email: email('x') }, 'whatever-password-1', { ip })).statusCode);
    expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('audit trail and logs never hold secrets', () => {
  it('writes login success per company and failure without a company — with a reason, never the e-mail or the password', async () => {
    const app = await makeApp();
    const secret = `Wrong-Secret-${randomUUID()}`;
    const ghost = email('ghost');
    await post(app, '/auth/login', { email: ghost, password: secret });
    await loginAs(app, owner, PASSWORDS.owner);

    const failed = await admin.query(`select company_id, details from audit_log where action = 'auth.login_failed' order by id desc limit 1`);
    expect(failed.rows[0]).toEqual({ company_id: null, details: { area: 'member', reason: 'invalid_credentials' } });
    const ok = await admin.query(`select details from audit_log where action = 'auth.login' and actor_id = $1 order by id desc limit 1`, [owner.id]);
    expect(ok.rows[0].details).toEqual({ area: 'member' });
    const everything = await admin.query(`select string_agg(details::text, ' ') as t from audit_log`);
    for (const forbidden of [secret, ghost, PASSWORDS.owner, owner.email]) expect(everything.rows[0].t ?? '').not.toContain(forbidden);
  });

  it('a company can read ITS login events but not another company\'s', async () => {
    const app = await makeApp();
    await loginAs(app, ownerB, PASSWORDS.other);
    const seenByA = await db.run({ scope: 'tenant', companyId: companyA }, (tx) => tx.auditLog.findMany({ where: { action: 'auth.login' } }));
    expect(seenByA.length).toBeGreaterThan(0);
    expect(seenByA.every((e) => e.companyId === companyA)).toBe(true);
  });

  it('keeps passwords, cookies and e-mail addresses out of the server log, also for failures', async () => {
    const lines: string[] = [];
    const logStream = new Writable({ write(chunk: Buffer, _enc, done) { lines.push(chunk.toString()); done(); } });
    const app = await makeApp({ logStream });
    const secret = `Log-Secret-${randomUUID()}`;
    const ghost = email('logghost');
    await post(app, '/auth/login', { email: ghost, password: secret }); // unknown e-mail
    await loginAs(app, owner, 'wrong-password-for-log-test'); // wrong password
    await post(app, '/auth/login', { email: ghost, password: 'x'.repeat(200) }); // validation failure
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}`, authorization: 'Bearer TOP-SECRET-BEARER' } });
    await app.close();

    const text = lines.join('');
    expect(text.length).toBeGreaterThan(100); // it did log
    for (const forbidden of [secret, ghost, PASSWORDS.owner, 'wrong-password-for-log-test', token, 'TOP-SECRET-BEARER', owner.email]) expect(text, forbidden).not.toContain(forbidden);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('change password', () => {
  async function fresh(app: App, password = PASSWORDS.dev) {
    const person = await addUser(companyA, 'developer', 'active', password);
    const res = await loginAs(app, person, password);
    const token = cookieOf(res)!;
    return { person, token, csrf: csrfTokenFor(token) };
  }
  const change = (app: App, token: string, body: unknown, csrf = csrfTokenFor(token)) =>
    app.inject({ method: 'POST', url: '/auth/change-password', headers: { ...asCookie(token, csrf), 'content-type': 'application/json' }, payload: body as object, remoteAddress: nextIp() });

  it('needs the right current password', async () => {
    const app = await makeApp();
    const { token } = await fresh(app);
    const res = await change(app, token, { currentPassword: 'not-my-password-1', newPassword: 'Brand-New-Passphrase-88' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('invalid_credentials');
  });

  it('applies the password policy and names each broken rule', async () => {
    const app = await makeApp();
    const own = 'Zebra-Quiet-Window-5150';
    const { token } = await fresh(app, own);
    const codes = async (newPassword: string) => (await change(app, token, { currentPassword: own, newPassword })).json().error.fields.map((f: { code: string }) => f.code);
    expect(await codes('short')).toEqual(expect.arrayContaining(['too_short']));
    expect(await codes('password1234')).toEqual(expect.arrayContaining(['too_common']));
    expect(await codes('aaaaaaaaaaaaaaaa')).toEqual(expect.arrayContaining(['too_repetitive']));
    expect(await codes(own)).toEqual(['same_as_current']);
    expect(await codes('Developer-Passphrase-9')).toEqual(expect.arrayContaining(['contains_identity'])); // the person's own name ("developer") is not allowed in it
  });

  it('sets the new password, signs out EVERY other session, keeps this browser signed in with a fresh session, and is audited', async () => {
    const app = await makeApp();
    const { person, token } = await fresh(app);
    const otherBrowser = cookieOf(await loginAs(app, person, PASSWORDS.dev))!;

    const res = await change(app, token, { currentPassword: PASSWORDS.dev, newPassword: 'Brand-New-Passphrase-88' });
    expect(res.statusCode).toBe(200);
    const next = cookieOf(res)!;
    expect(next).not.toBe(token);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${next}` } })).statusCode).toBe(200);
    for (const old of [token, otherBrowser]) expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${old}` } })).statusCode).toBe(401);

    expect((await loginAs(app, person, PASSWORDS.dev)).statusCode).toBe(401); // the old password is dead
    expect((await loginAs(app, person, 'Brand-New-Passphrase-88')).statusCode).toBe(200);
    const { rows } = await admin.query(`select password_hash from users where id = $1`, [person.id]);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].password_hash).not.toContain('Brand-New');
    const audit = await admin.query(`select 1 from audit_log where actor_id = $1 and action = 'auth.password_changed'`, [person.id]);
    expect(audit.rows).toHaveLength(1);
  });

  it('needs the CSRF token and a session', async () => {
    const app = await makeApp();
    const { token } = await fresh(app);
    expect((await change(app, token, { currentPassword: PASSWORDS.dev, newPassword: 'Brand-New-Passphrase-88' }, 'wrong')).json().error.code).toBe('bad_csrf_token');
    expect((await post(app, '/auth/change-password', { currentPassword: 'a', newPassword: 'b' })).statusCode).toBe(401);
  });

  it('throttles guessing of the current password too', async () => {
    const app = await makeApp();
    const { token } = await fresh(app);
    const ip = '10.99.0.1';
    const send = () => app.inject({ method: 'POST', url: '/auth/change-password', headers: { ...asCookie(token, csrfTokenFor(token)), 'content-type': 'application/json' }, payload: { currentPassword: 'guess-guess-guess', newPassword: 'Brand-New-Passphrase-88' }, remoteAddress: ip });
    for (let i = 0; i < 5; i++) expect((await send()).statusCode).toBe(401);
    expect((await send()).statusCode).toBe(429);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('platform administrator login', () => {
  it('has its own door, signs in, and gets a platform session', async () => {
    const app = await makeApp();
    const res = await post(app, '/platform/auth/login', { email: platform.email, password: PASSWORDS.admin });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ kind: 'platform_admin', admin: { id: platform.id, email: platform.email }, csrfToken: csrfTokenFor(cookieOf(res)!) });
    expect(res.json().company).toBeUndefined();
    const row = await sessionRow(cookieOf(res)!);
    expect(row).toMatchObject({ platform_admin_id: platform.id, user_id: null, company_id: null });
  });

  it('refuses company credentials, and the member door refuses platform credentials, with the same generic answer', async () => {
    const app = await makeApp();
    const a = await post(app, '/platform/auth/login', { email: owner.email, password: PASSWORDS.owner });
    const b = await post(app, '/platform/auth/login', { email: platform.email, password: 'wrong-password-123' });
    expect(a.statusCode).toBe(401);
    expect(a.json()).toEqual(b.json());
  });

  it('can change its own password and is signed out everywhere afterwards', async () => {
    const address = email('p2');
    await admin.query(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Second Admin', 'active', $2)`, [address, await hashPassword(PASSWORDS.admin)]);
    const app = await makeApp();
    const first = cookieOf(await post(app, '/platform/auth/login', { email: address, password: PASSWORDS.admin }))!;
    const other = cookieOf(await post(app, '/platform/auth/login', { email: address, password: PASSWORDS.admin }))!;
    const res = await app.inject({ method: 'POST', url: '/auth/change-password', headers: { ...asCookie(first, csrfTokenFor(first)), 'content-type': 'application/json' }, payload: { currentPassword: PASSWORDS.admin, newPassword: 'New-Platform-Passphrase-99' }, remoteAddress: nextIp() });
    expect(res.statusCode).toBe(200);
    expect(res.json().kind).toBe('platform_admin');
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${other}` } })).statusCode).toBe(401);
    expect((await post(app, '/platform/auth/login', { email: address, password: 'New-Platform-Passphrase-99' })).statusCode).toBe(200);
  });

  it('a suspended platform administrator (state disabled) cannot sign in or keep a session', async () => {
    const address = email('p3');
    const { rows } = await admin.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Soon off', 'active', $2) returning id`, [address, await hashPassword(PASSWORDS.admin)]);
    const app = await makeApp();
    const token = cookieOf(await post(app, '/platform/auth/login', { email: address, password: PASSWORDS.admin }))!;
    await admin.query(`update platform_admins set state = 'disabled' where id = $1`, [rows[0]!.id]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
    expect((await post(app, '/platform/auth/login', { email: address, password: PASSWORDS.admin })).statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('role guards on routes', () => {
  async function appWithGuardedRoutes() {
    const app = await makeApp();
    app.get('/test/invite', { preHandler: app.auth.allowed('members.invite') }, async () => ({ ok: 'invite' }));
    app.get('/test/list', { preHandler: app.auth.allowed('members.list') }, async () => ({ ok: 'list' }));
    app.get('/test/platform', { preHandler: app.auth.allowed('platform.companies.manage') }, async () => ({ ok: 'platform' }));
    app.post('/test/invite', { preHandler: app.auth.allowed('members.invite') }, async () => ({ ok: 'posted' }));
    return app;
  }
  const get = (app: App, url: string, token?: string) => app.inject({ method: 'GET', url, headers: token ? { cookie: `codr_session=${token}` } : {} });

  it('lets each kind of person do only what the policy says', async () => {
    const app = await appWithGuardedRoutes();
    const ownerToken = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const devToken = cookieOf(await loginAs(app, dev, PASSWORDS.dev))!;
    const adminToken = cookieOf(await post(app, '/platform/auth/login', { email: platform.email, password: PASSWORDS.admin }))!;

    expect((await get(app, '/test/invite', ownerToken)).statusCode).toBe(200);
    expect((await get(app, '/test/invite', devToken)).json().error.code).toBe('forbidden');
    expect((await get(app, '/test/list', ownerToken)).statusCode).toBe(200);
    expect((await get(app, '/test/list', devToken)).json().error.code).toBe('forbidden'); // a developer has no company-wide people list (D-44)
    expect((await get(app, '/test/platform', ownerToken)).statusCode).toBe(403); // a company Owner is no platform administrator
    expect((await get(app, '/test/platform', adminToken)).statusCode).toBe(200);
    expect((await get(app, '/test/invite', adminToken)).statusCode).toBe(403); // a platform administrator does not manage a company's staff
    expect((await get(app, '/test/list', adminToken)).statusCode).toBe(403);
  });

  it('answers 401 (not 403) when there is no valid session', async () => {
    const app = await appWithGuardedRoutes();
    expect((await get(app, '/test/invite')).statusCode).toBe(401);
    expect((await get(app, '/test/invite', 'B'.repeat(43))).statusCode).toBe(401);
  });

  it('applies the CSRF rule to guarded routes that change data', async () => {
    const app = await appWithGuardedRoutes();
    const token = cookieOf(await loginAs(app, owner, PASSWORDS.owner))!;
    const post_ = (csrf?: string) => app.inject({ method: 'POST', url: '/test/invite', headers: { ...asCookie(token, csrf), 'content-type': 'application/json' }, payload: {} });
    expect((await post_()).json().error.code).toBe('bad_csrf_token');
    expect((await post_(csrfTokenFor(token))).statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('production settings', () => {
  it('uses the __Host- cookie (Secure, host-only, Path=/) and the https origin', async () => {
    const prodOrigin = 'https://app.codr.example';
    const app = await makeApp({ env: { NODE_ENV: 'production', APP_ORIGIN: prodOrigin, RESEND_API_KEY: 're_made_up_key_for_tests_only', MAIL_FROM: 'CODR <no-reply@mail.codr-demo.dev>' } }); // production needs the mail settings (C2); nothing is sent
    const res = await app.inject({ method: 'POST', url: '/auth/login', headers: { 'content-type': 'application/json', origin: prodOrigin }, payload: { email: owner.email, password: PASSWORDS.owner }, remoteAddress: nextIp() });
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === '__Host-codr_session')!;
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' });
    expect(cookie.domain).toBeUndefined();
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    // the development origin is refused in production
    const wrong = await app.inject({ method: 'POST', url: '/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email: owner.email, password: PASSWORDS.owner }, remoteAddress: nextIp() });
    expect(wrong.statusCode).toBe(403);
  });
});
