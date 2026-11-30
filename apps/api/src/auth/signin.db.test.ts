import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createPasswordService, hashPassword, type PasswordService } from './password.js';
import { LoginThrottle } from './throttle.js';
import { csrfTokenFor } from './tokens.js';

/* UA-1: POST /auth/sign-in, the ONE door for Owner, PM, Developer and platform administrator. Real HTTP requests into the real application,
   backed by the real PostgreSQL (limited role + row-level security), like auth.db.test.ts. Each test uses its own client IP so the per-IP
   limiter never couples one test to another. The old doors (/auth/login, /platform/auth/login) are covered by auth.db.test.ts and checked
   once more here, to prove they were not touched. */

const ORIGIN = 'http://localhost:5173';
const PASSWORDS = {
  owner: 'Owner-SignIn-Passphrase-5001',
  pm: 'Pm-SignIn-Passphrase-5002',
  dev: 'Developer-SignIn-Passphrase-5003',
  admin: 'Platform-SignIn-Passphrase-5004',
  other: 'Other-SignIn-Passphrase-5005',
  twin: 'Twin-SignIn-Passphrase-5006',
};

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
let expired: string;
let owner: Person;
let pm: Person;
let dev: Person;
let invited: Person;
let disabled: Person;
let ownerB: Person;
let frozenOwner: Person;
let expiredOwner: Person;
let platform: Person;
let suspendedPlatform: Person;

const email = (label: string) => `${label}-${randomUUID().slice(0, 8)}@signin.example`;
let ipCounter = 0;
const nextIp = () => `10.40.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

async function addCompany(name: string, status = 'active'): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into companies (name, status, subscription_start, subscription_end, seat_cap, language) values ($1, $2::company_status, '2026-01-01', '2027-01-01', 15, 'tr') returning id`,
    [name, status],
  );
  return rows[0]!.id;
}
async function addUser(companyId: string, role: string, state: string, password: string | null, address = email(role)): Promise<Person> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, $5::account_state, $6) returning id`,
    [companyId, address, `${role} ${state}`, role, state, password ? await hashPassword(password) : null],
  );
  return { id: rows[0]!.id, email: address };
}
/* UA-3 closed the gap that let one address live in BOTH tables (the registry «account_emails», kept by triggers). A «legacy twin» (a database from before UA-3,
   which sign-in must still handle safely) can therefore only be staged by switching the two INSERT triggers off while the pair goes in — the way other tests
   here switch a trigger off to stage a row the rules would refuse. Both triggers are switched back on at once, and the pair is deleted again in afterAll, so
   the registry in this database never holds a half-registered account. */
const twinMembers: string[] = [];
const twinAdmins: string[] = [];
async function legacyPair<A extends { id: string }, B extends { id: string }>(makeMember: () => Promise<A>, makeAdmin: () => Promise<B>): Promise<{ member: A; boss: B }> {
  await admin.query('alter table users disable trigger users_email_claim_ins');
  await admin.query('alter table platform_admins disable trigger admins_email_claim_ins');
  try {
    const member = await makeMember();
    const boss = await makeAdmin();
    twinMembers.push(member.id);
    twinAdmins.push(boss.id);
    return { member, boss };
  } finally {
    await admin.query('alter table users enable trigger users_email_claim_ins');
    await admin.query('alter table platform_admins enable trigger admins_email_claim_ins');
  }
}

async function addAdmin(state: string, password: string, address = email('platform')): Promise<Person> {
  const { rows } = await admin.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Platform Admin', $2::account_state, $3) returning id`, [address, state, await hashPassword(password)]);
  return { id: rows[0]!.id, email: address };
}

beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  db = createDatabase(must('TEST_DATABASE_URL'));
  shared = await createPasswordService();
  companyA = await addCompany('SignIn Company A');
  companyB = await addCompany('SignIn Company B');
  frozen = await addCompany('SignIn Frozen Company', 'frozen');
  expired = await addCompany('SignIn Expired Company', 'expired');
  owner = await addUser(companyA, 'owner', 'active', PASSWORDS.owner);
  pm = await addUser(companyA, 'pm', 'active', PASSWORDS.pm);
  dev = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
  invited = await addUser(companyA, 'pm', 'invited', null);
  disabled = await addUser(companyA, 'developer', 'disabled', PASSWORDS.dev);
  ownerB = await addUser(companyB, 'owner', 'active', PASSWORDS.other);
  frozenOwner = await addUser(frozen, 'owner', 'active', PASSWORDS.owner);
  expiredOwner = await addUser(expired, 'owner', 'active', PASSWORDS.owner);
  platform = await addAdmin('active', PASSWORDS.admin);
  suspendedPlatform = await addAdmin('disabled', PASSWORDS.admin);
});

afterAll(async () => {
  while (apps.length) await apps.pop()?.close();
  await db.close();
  if (twinMembers.length) await admin.query('delete from users where id = any($1::uuid[])', [twinMembers]);
  if (twinAdmins.length) await admin.query('delete from platform_admins where id = any($1::uuid[])', [twinAdmins]);
  await admin.end();
});

type MakeOptions = { env?: Record<string, string>; throttle?: LoginThrottle; passwords?: PasswordService; logStream?: Writable };
async function makeApp(options: MakeOptions = {}) {
  const config = loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: options.logStream ? 'info' : 'silent', ...options.env });
  const app = await buildApp(config, { db, passwords: options.passwords ?? shared, ...(options.throttle ? { throttle: options.throttle } : {}), ...(options.logStream ? { logStream: options.logStream } : {}) });
  apps.push(app);
  return app;
}
type App = Awaited<ReturnType<typeof makeApp>>;

const JSON_HEADERS = { 'content-type': 'application/json', origin: ORIGIN };
type Extra = { ip?: string; headers?: Record<string, string> };
function post(app: App, url: string, payload: unknown, extra: Extra = {}) {
  return app.inject({ method: 'POST', url, headers: { ...JSON_HEADERS, ...extra.headers }, payload: payload as object, remoteAddress: extra.ip ?? nextIp() });
}
const signIn = (app: App, who: { email: string }, password: string, extra: Extra = {}) => post(app, '/auth/sign-in', { email: who.email, password }, extra);
const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }, name = 'codr_session') => res.cookies.find((c) => c.name === name)?.value;
const sessionRow = async (token: string) =>
  (await admin.query<{ id: string; revoked_at: Date | null; company_id: string | null; user_id: string | null; platform_admin_id: string | null }>(`select id, revoked_at, company_id, user_id, platform_admin_id from sessions where token_hash = $1`, [createHash('sha256').update(token).digest()])).rows[0];
const sessionCount = async () => (await admin.query<{ n: number }>(`select count(*)::int as n from sessions`)).rows[0]!.n;
const asCookie = (token: string, csrf?: string) => ({ cookie: `codr_session=${token}`, origin: ORIGIN, ...(csrf ? { 'x-csrf-token': csrf } : {}) });
const WRONG_BODY = { error: { code: 'invalid_credentials', message: 'E-mail or password is wrong.' } };

// ---------------------------------------------------------------------------------------------------------------------------------
describe('POST /auth/sign-in — each kind of account', () => {
  it.each([
    ['Company Owner', () => owner, PASSWORDS.owner, 'owner'],
    ['PM', () => pm, PASSWORDS.pm, 'pm'],
    ['Developer', () => dev, PASSWORDS.dev, 'developer'],
  ] as const)('signs in a %s, with a company session and the company space', async (_label, who, password, role) => {
    const person = who();
    const app = await makeApp();
    const res = await signIn(app, person, password);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      kind: 'user',
      space: 'company',
      user: { id: person.id, email: person.email, role },
      company: { id: companyA, name: 'SignIn Company A', language: 'tr' },
    });
    expect(body.admin).toBeUndefined();
    expect(body.csrfToken).toBe(csrfTokenFor(cookieOf(res)!));
    expect(JSON.stringify(body)).not.toMatch(/hash|password|argon|token_hash/i);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(await sessionRow(cookieOf(res)!)).toMatchObject({ company_id: companyA, user_id: person.id, platform_admin_id: null, revoked_at: null });
  });

  it('signs in a Platform Admin, with a platform session, the platform space and NO company', async () => {
    const app = await makeApp();
    const res = await signIn(app, platform, PASSWORDS.admin);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ kind: 'platform_admin', space: 'platform', admin: { id: platform.id, email: platform.email, name: 'Platform Admin' } });
    expect(body.company).toBeUndefined();
    expect(body.user).toBeUndefined();
    expect(body.csrfToken).toBe(csrfTokenFor(cookieOf(res)!));
    expect(JSON.stringify(body)).not.toMatch(/hash|password|argon|token_hash/i);
    expect(await sessionRow(cookieOf(res)!)).toMatchObject({ platform_admin_id: platform.id, user_id: null, company_id: null, revoked_at: null });
  });

  it('sets the same ONE hardened cookie as the old doors, and keeps only its SHA-256', async () => {
    const app = await makeApp();
    const res = await signIn(app, owner, PASSWORDS.owner);
    const cookie = res.cookies.find((c) => c.name === 'codr_session')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
    expect(cookie.domain).toBeUndefined();
    expect(cookie.expires).toBeUndefined();
    const leaks = await admin.query(`select count(*)::int as n from sessions where sessions::text like $1`, [`%${cookie.value}%`]);
    expect(leaks.rows[0].n).toBe(0);
  });

  it('uses the __Host- cookie and the https origin in production', async () => {
    const prodOrigin = 'https://app.codr.example';
    const app = await makeApp({ env: { NODE_ENV: 'production', APP_ORIGIN: prodOrigin, RESEND_API_KEY: 're_made_up_key_for_tests_only', MAIL_FROM: 'CODR <no-reply@mail.codr-demo.dev>' } }); // production needs the mail settings (C2); nothing is sent
    const res = await app.inject({ method: 'POST', url: '/auth/sign-in', headers: { 'content-type': 'application/json', origin: prodOrigin }, payload: { email: owner.email, password: PASSWORDS.owner }, remoteAddress: nextIp() });
    expect(res.statusCode).toBe(200);
    expect(res.cookies.find((c) => c.name === '__Host-codr_session')).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' });
    expect((await signIn(app, owner, PASSWORDS.owner)).statusCode).toBe(403); // the development origin is refused in production
  });

  it('ignores case and surrounding spaces in the e-mail', async () => {
    const app = await makeApp();
    expect((await post(app, '/auth/sign-in', { email: `  ${owner.email.toUpperCase()}  `, password: PASSWORDS.owner })).statusCode).toBe(200);
    expect((await post(app, '/auth/sign-in', { email: ` ${platform.email.toUpperCase()} `, password: PASSWORDS.admin })).statusCode).toBe(200);
  });

  it('records the last sign-in time of whichever kind of account signed in', async () => {
    const app = await makeApp();
    const before = new Date(Date.now() - 1000);
    await signIn(app, dev, PASSWORDS.dev);
    await signIn(app, platform, PASSWORDS.admin);
    const member = await admin.query(`select last_login_at from users where id = $1`, [dev.id]);
    const adminRow = await admin.query(`select last_login_at from platform_admins where id = $1`, [platform.id]);
    expect(member.rows[0].last_login_at.getTime()).toBeGreaterThan(before.getTime());
    expect(adminRow.rows[0].last_login_at.getTime()).toBeGreaterThan(before.getTime());
  });

  it('refuses a body that tries to choose the kind of account (no `kind`, `area`, `role` or `company` field exists)', async () => {
    const verify = vi.fn(shared.verify);
    const app = await makeApp({ passwords: { ...shared, verify } });
    for (const extra of [{ kind: 'platform_admin' }, { area: 'platform' }, { role: 'owner' }, { companyId: companyA }]) {
      const res = await post(app, '/auth/sign-in', { email: owner.email, password: PASSWORDS.owner, ...extra });
      expect(res.statusCode, JSON.stringify(extra)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects malformed bodies with the NAMES of the bad fields (never their values) and never even hashes', async () => {
    const verify = vi.fn(shared.verify);
    const app = await makeApp({ passwords: { ...shared, verify } });
    const bad: unknown[] = [{}, { email: owner.email }, { password: 'x' }, { email: 5, password: 'x' }, { email: owner.email, password: 7 }, { email: owner.email, password: 'x'.repeat(129) }, { email: owner.email, password: '' }, { email: 'ab', password: 'x' }];
    for (const payload of bad) {
      const res = await post(app, '/auth/sign-in', payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
      expect(res.body).not.toContain('x'.repeat(129));
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it('refuses a request that does not come from OUR web app (exact Origin match), before any lookup', async () => {
    const verify = vi.fn(shared.verify);
    const app = await makeApp({ passwords: { ...shared, verify } });
    const res = await app.inject({ method: 'POST', url: '/auth/sign-in', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, payload: { email: owner.email, password: PASSWORDS.owner }, remoteAddress: nextIp() });
    expect(res.statusCode).toBe(403);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('POST /auth/sign-in — failures say the same thing and create no session', () => {
  it('gives the SAME answer for every kind of failure, sets no cookie, and creates no session', async () => {
    const app = await makeApp();
    const before = await sessionCount();
    const attempts = await Promise.all([
      signIn(app, { email: email('ghost') }, PASSWORDS.owner), // unknown e-mail
      signIn(app, owner, 'definitely-the-wrong-password'), // wrong password, a company account
      signIn(app, platform, 'definitely-the-wrong-password'), // wrong password, a platform account
      signIn(app, invited, 'anything-at-all-123'), // not activated yet (no password)
      signIn(app, disabled, PASSWORDS.dev), // disabled, RIGHT password
      signIn(app, suspendedPlatform, PASSWORDS.admin), // suspended platform administrator, RIGHT password
    ]);
    for (const res of attempts) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(WRONG_BODY);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    expect(await sessionCount()).toBe(before);
  });

  it('answers a wrong password for a company account and for a platform account in the same bytes (nothing tells the kind apart)', async () => {
    const app = await makeApp();
    const a = await signIn(app, owner, 'a-wrong-password-123');
    const b = await signIn(app, platform, 'a-wrong-password-123');
    const c = await signIn(app, { email: email('nobody') }, 'a-wrong-password-123');
    expect(a.body).toBe(b.body);
    expect(a.body).toBe(c.body);
    expect(Object.keys(a.headers).filter((h) => !['x-request-id', 'content-length', 'date'].includes(h)).sort()).toEqual(Object.keys(c.headers).filter((h) => !['x-request-id', 'content-length', 'date'].includes(h)).sort());
  });

  it('does the same work whichever table holds the address: BOTH hashes are verified, the missing side against the dummy hash', async () => {
    const verify = vi.fn(shared.verify);
    const app = await makeApp({ passwords: { ...shared, verify } });

    await signIn(app, { email: email('nobody') }, 'some-password-123'); // in neither table
    expect(verify.mock.calls.map((c) => c[0])).toEqual([shared.dummyHash, shared.dummyHash]);

    verify.mockClear();
    await signIn(app, owner, 'some-password-123'); // in the company table only
    const ownerHash = (await admin.query(`select password_hash from users where id = $1`, [owner.id])).rows[0].password_hash as string;
    expect(verify.mock.calls.map((c) => c[0])).toEqual([ownerHash, shared.dummyHash]);

    verify.mockClear();
    await signIn(app, platform, 'some-password-123'); // in the platform table only
    const adminHash = (await admin.query(`select password_hash from platform_admins where id = $1`, [platform.id])).rows[0].password_hash as string;
    expect(verify.mock.calls.map((c) => c[0])).toEqual([shared.dummyHash, adminHash]);

    verify.mockClear();
    await signIn(app, invited, 'some-password-123'); // exists, but has no password yet
    expect(verify.mock.calls.map((c) => c[0])).toEqual([shared.dummyHash, shared.dummyHash]);
  });

  it.each([
    ['frozen', () => frozenOwner, 'company_frozen', () => frozen],
    ['expired', () => expiredOwner, 'company_expired', () => expired],
  ] as const)('a %s company: staff learn it ONLY after the right password, get 403 and NO session, and it is audited for that company', async (_status, who, reason, companyId) => {
    const person = who();
    const app = await makeApp();
    const before = await sessionCount();
    const right = await signIn(app, person, PASSWORDS.owner);
    expect(right.statusCode).toBe(403);
    expect(right.json().error.code).toBe('company_unavailable');
    expect(right.headers['set-cookie']).toBeUndefined();
    const wrong = await signIn(app, person, 'a-wrong-password-123');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual(WRONG_BODY);
    expect(await sessionCount()).toBe(before);
    const { rows } = await admin.query(`select details from audit_log where company_id = $1 and action = 'auth.login_blocked' and actor_id = $2`, [companyId(), person.id]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].details).toEqual({ reason });
  });

  it('a company frozen AFTER someone signed in: the next sign-in is refused too, and the old session is already dead', async () => {
    const company = await addCompany('SignIn Freezing Company');
    const person = await addUser(company, 'owner', 'active', PASSWORDS.owner);
    const app = await makeApp();
    const first = await signIn(app, person, PASSWORDS.owner);
    expect(first.statusCode).toBe(200);
    await admin.query(`update companies set status = 'frozen' where id = $1`, [company]);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${cookieOf(first)}` } })).statusCode).toBe(401);
    expect((await signIn(app, person, PASSWORDS.owner)).statusCode).toBe(403);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('POST /auth/sign-in — the same e-mail in BOTH tables is handled safely', () => {
  it('can no longer be created through the normal path (UA-3): the second account of an address is refused, so the cases below exist only in a database from before UA-3', async () => {
    const address = email('twin');
    await addUser(companyA, 'developer', 'active', PASSWORDS.dev, address);
    await expect(addAdmin('active', PASSWORDS.admin, address)).rejects.toMatchObject({ code: '23505', message: 'email_unavailable' });
  });

  it('different passwords: the password decides, each one opens only ITS own account, anything else is the generic failure', async () => {
    const shared_email = email('twin');
    const { member, boss } = await legacyPair(() => addUser(companyA, 'developer', 'active', PASSWORDS.dev, shared_email), () => addAdmin('active', PASSWORDS.admin, shared_email));
    const app = await makeApp();

    const asMember = await post(app, '/auth/sign-in', { email: shared_email, password: PASSWORDS.dev });
    expect(asMember.statusCode).toBe(200);
    expect(asMember.json()).toMatchObject({ kind: 'user', space: 'company', user: { id: member.id } });
    expect(asMember.json().admin).toBeUndefined();
    expect(await sessionRow(cookieOf(asMember)!)).toMatchObject({ user_id: member.id, platform_admin_id: null });

    const asAdmin = await post(app, '/auth/sign-in', { email: shared_email, password: PASSWORDS.admin });
    expect(asAdmin.statusCode).toBe(200);
    expect(asAdmin.json()).toMatchObject({ kind: 'platform_admin', space: 'platform', admin: { id: boss.id } });
    expect(asAdmin.json().user).toBeUndefined();
    expect(await sessionRow(cookieOf(asAdmin)!)).toMatchObject({ platform_admin_id: boss.id, user_id: null });

    const neither = await post(app, '/auth/sign-in', { email: shared_email, password: 'a-wrong-password-123' });
    const ghost = await post(app, '/auth/sign-in', { email: email('ghost'), password: 'a-wrong-password-123' });
    expect(neither.statusCode).toBe(401);
    expect(neither.body).toBe(ghost.body); // nothing says the address exists, nor that it exists twice
  });

  it('the SAME password in both tables: nobody is signed in, one of two accounts is never picked, and the answer is the generic failure', async () => {
    const shared_email = email('twin');
    await legacyPair(() => addUser(companyA, 'developer', 'active', PASSWORDS.twin, shared_email), () => addAdmin('active', PASSWORDS.twin, shared_email));
    const app = await makeApp();
    const before = await sessionCount();

    const res = await post(app, '/auth/sign-in', { email: shared_email, password: PASSWORDS.twin });
    const ghost = await post(app, '/auth/sign-in', { email: email('ghost'), password: PASSWORDS.twin });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(WRONG_BODY);
    expect(res.body).toBe(ghost.body);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await sessionCount()).toBe(before);

    // the operator can see it in the audit log (never the e-mail), the client cannot
    const { rows } = await admin.query(`select company_id, details from audit_log where action = 'auth.login_failed' and details->>'reason' = 'ambiguous_account'`);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0]).toEqual({ company_id: null, details: { area: 'unified', reason: 'ambiguous_account' } });
    expect(JSON.stringify(rows)).not.toContain(shared_email);
  });

  it('an unusable twin does not block the usable one: a disabled company account never hides the active platform account (and vice versa)', async () => {
    const shared_email = email('twin');
    const { boss } = await legacyPair(() => addUser(companyA, 'developer', 'disabled', PASSWORDS.twin, shared_email), () => addAdmin('active', PASSWORDS.twin, shared_email));
    const other = email('twin2');
    const { member } = await legacyPair(() => addUser(companyA, 'developer', 'active', PASSWORDS.twin, other), () => addAdmin('disabled', PASSWORDS.twin, other));
    const app = await makeApp();

    const a = await post(app, '/auth/sign-in', { email: shared_email, password: PASSWORDS.twin });
    expect(a.statusCode).toBe(200);
    expect(a.json()).toMatchObject({ kind: 'platform_admin', admin: { id: boss.id } });
    const b = await post(app, '/auth/sign-in', { email: other, password: PASSWORDS.twin });
    expect(b.statusCode).toBe(200);
    expect(b.json()).toMatchObject({ kind: 'user', user: { id: member.id } });
  });

  it('a twin whose company is frozen: the company account is identified only by its own password, the platform account still works', async () => {
    const shared_email = email('twin');
    const frozenTwinCompany = await addCompany('SignIn Frozen Twin Company', 'frozen'); // a company has ONE owner: a new frozen company
    const { boss } = await legacyPair(() => addUser(frozenTwinCompany, 'owner', 'active', PASSWORDS.owner, shared_email), () => addAdmin('active', PASSWORDS.admin, shared_email));
    const app = await makeApp();
    expect((await post(app, '/auth/sign-in', { email: shared_email, password: PASSWORDS.owner })).json().error.code).toBe('company_unavailable');
    const ok = await post(app, '/auth/sign-in', { email: shared_email, password: PASSWORDS.admin });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ kind: 'platform_admin', admin: { id: boss.id } });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('POST /auth/sign-in — sessions and isolation stay exactly as they were', () => {
  async function appWithGuardedRoutes() {
    const app = await makeApp();
    app.get('/test/invite', { preHandler: app.auth.allowed('members.invite') }, async () => ({ ok: 'invite' }));
    app.get('/test/list', { preHandler: app.auth.allowed('members.list') }, async () => ({ ok: 'list' }));
    app.get('/test/platform', { preHandler: app.auth.allowed('platform.companies.manage') }, async () => ({ ok: 'platform' }));
    return app;
  }
  const get = (app: App, url: string, token?: string) => app.inject({ method: 'GET', url, headers: token ? { cookie: `codr_session=${token}` } : {} });

  it('a session opened here passes the same role guards as one from the old doors', async () => {
    const app = await appWithGuardedRoutes();
    const ownerToken = cookieOf(await signIn(app, owner, PASSWORDS.owner))!;
    const pmToken = cookieOf(await signIn(app, pm, PASSWORDS.pm))!;
    const devToken = cookieOf(await signIn(app, dev, PASSWORDS.dev))!;
    const adminToken = cookieOf(await signIn(app, platform, PASSWORDS.admin))!;

    expect((await get(app, '/test/invite', ownerToken)).statusCode).toBe(200);
    expect((await get(app, '/test/invite', pmToken)).json().error.code).toBe('forbidden'); // only the Owner invites
    expect((await get(app, '/test/list', pmToken)).statusCode).toBe(200);
    expect((await get(app, '/test/list', devToken)).json().error.code).toBe('forbidden'); // D-44
    expect((await get(app, '/test/platform', ownerToken)).statusCode).toBe(403); // a company Owner is no platform administrator
    expect((await get(app, '/test/platform', adminToken)).statusCode).toBe(200);
    expect((await get(app, '/test/invite', adminToken)).statusCode).toBe(403); // a platform administrator does not manage a company's staff
    expect((await get(app, '/test/list', adminToken)).statusCode).toBe(403);
  });

  it('never accepts a cookie belonging to another person\'s session or another company', async () => {
    const app = await makeApp();
    const a = cookieOf(await signIn(app, owner, PASSWORDS.owner))!;
    const b = cookieOf(await signIn(app, ownerB, PASSWORDS.other))!;
    const who = async (token: string) => (await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).json();
    expect((await who(a)).company.id).toBe(companyA);
    expect((await who(b)).company.id).toBe(companyB);
    expect((await who(b)).user.id).toBe(ownerB.id);
  });

  it('GET /auth/session returns the same person (the session system did not change), and logout kills the cookie', async () => {
    const app = await makeApp();
    const res = await signIn(app, platform, PASSWORDS.admin);
    const token = cookieOf(res)!;
    const session = await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } });
    expect(session.statusCode).toBe(200);
    expect(session.json()).toMatchObject({ kind: 'platform_admin', admin: { id: platform.id }, csrfToken: res.json().csrfToken });
    expect(session.json().space).toBeUndefined(); // `space` belongs to the sign-in answer only

    const out = await app.inject({ method: 'POST', url: '/auth/logout', headers: asCookie(token, res.json().csrfToken) });
    expect(out.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } })).statusCode).toBe(401);
  });

  it('is replaced at every sign-in: a cookie presented is revoked and a different one issued (no session fixation), across kinds too', async () => {
    const app = await makeApp();
    const first = cookieOf(await signIn(app, owner, PASSWORDS.owner))!;
    const second = cookieOf(await signIn(app, platform, PASSWORDS.admin, { headers: { cookie: `codr_session=${first}` } }))!;
    expect(second).not.toBe(first);
    expect((await sessionRow(first))!.revoked_at).not.toBeNull();
    expect((await sessionRow(second))!.revoked_at).toBeNull();
  });

  it('a disabled account\'s live session stays dead, and a company session never opens the platform area', async () => {
    const person = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
    const app = await appWithGuardedRoutes();
    const token = cookieOf(await signIn(app, person, PASSWORDS.dev))!;
    expect((await get(app, '/auth/session', token)).statusCode).toBe(200);
    await admin.query(`update users set state = 'disabled' where id = $1`, [person.id]);
    expect((await get(app, '/auth/session', token)).statusCode).toBe(401);
    expect((await signIn(app, person, PASSWORDS.dev)).statusCode).toBe(401);
  });

  it('the old doors still work exactly as before, and still refuse each other\'s credentials with the generic answer', async () => {
    const app = await makeApp();
    const member = await post(app, '/auth/login', { email: owner.email, password: PASSWORDS.owner });
    expect(member.statusCode).toBe(200);
    expect(member.json()).toMatchObject({ kind: 'user', user: { id: owner.id, role: 'owner' }, company: { id: companyA }, csrfToken: csrfTokenFor(cookieOf(member)!) });
    expect(member.json().space).toBeUndefined(); // the old answer is unchanged

    const boss = await post(app, '/platform/auth/login', { email: platform.email, password: PASSWORDS.admin });
    expect(boss.statusCode).toBe(200);
    expect(boss.json()).toMatchObject({ kind: 'platform_admin', admin: { id: platform.id } });
    expect(boss.json().space).toBeUndefined();

    for (const res of [await post(app, '/auth/login', { email: platform.email, password: PASSWORDS.admin }), await post(app, '/platform/auth/login', { email: owner.email, password: PASSWORDS.owner })]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(WRONG_BODY);
    }
    // a session from an old door and one from the new door are the same kind of thing
    const who = await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${cookieOf(member)}` } });
    expect(who.json()).toMatchObject({ kind: 'user', user: { id: owner.id } });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('POST /auth/sign-in — guessing is slowed down', () => {
  it('locks an e-mail + IP pair after 5 wrong passwords — even for the right password — and unlocks later', async () => {
    const clock = { ms: Date.now() };
    const app = await makeApp({ throttle: new LoginThrottle({ now: () => clock.ms }) });
    const target = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
    const ip = nextIp();
    for (let i = 0; i < 5; i++) expect((await signIn(app, target, `wrong-guess-${i}-xxxx`, { ip })).statusCode).toBe(401);

    const locked = await signIn(app, target, PASSWORDS.dev, { ip });
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.code).toBe('too_many_attempts');
    expect(locked.headers['retry-after']).toBe('900');
    expect(locked.headers['set-cookie']).toBeUndefined();

    expect((await signIn(app, target, PASSWORDS.dev, { ip: nextIp() })).statusCode).toBe(200); // the real person, from another address
    expect((await signIn(app, dev, PASSWORDS.dev, { ip })).statusCode).toBe(200); // another account from the attacker's address

    clock.ms += 16 * 60_000;
    expect((await signIn(app, target, PASSWORDS.dev, { ip })).statusCode).toBe(200); // lock over
  });

  it('counts a platform account the same way, and a lock does not say which kind of account it protects', async () => {
    const app = await makeApp({ throttle: new LoginThrottle() });
    const boss = await addAdmin('active', PASSWORDS.admin);
    const ghost = { email: email('ghost') };
    const ip = nextIp();
    const ipGhost = nextIp();
    for (let i = 0; i < 5; i++) {
      await signIn(app, boss, `wrong-guess-${i}-xxxx`, { ip });
      await signIn(app, ghost, `wrong-guess-${i}-xxxx`, { ip: ipGhost });
    }
    const real = await signIn(app, boss, PASSWORDS.admin, { ip });
    const nobody = await signIn(app, ghost, PASSWORDS.admin, { ip: ipGhost });
    expect(real.statusCode).toBe(429);
    expect(real.body).toBe(nobody.body); // an unknown address is locked in the same way: no oracle
  });

  it('a successful sign-in clears the failure count', async () => {
    const app = await makeApp();
    const target = await addUser(companyA, 'developer', 'active', PASSWORDS.dev);
    const ip = nextIp();
    for (let i = 0; i < 4; i++) await signIn(app, target, `wrong-guess-${i}-xxxx`, { ip });
    expect((await signIn(app, target, PASSWORDS.dev, { ip })).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) expect((await signIn(app, target, `wrong-guess-${i}-yyyy`, { ip })).statusCode).toBe(401);
  });

  it('limits one IP address to 20 sign-in requests a minute, whatever the e-mails', async () => {
    const app = await makeApp({ throttle: new LoginThrottle({ maxFailures: 1000 }) });
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) statuses.push((await signIn(app, { email: email('x') }, 'whatever-password-1', { ip })).statusCode);
    expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('POST /auth/sign-in — audit trail and logs never hold secrets', () => {
  it('writes success per company (or without one for the platform) and failure without a company — with a reason, never the e-mail or the password', async () => {
    const app = await makeApp();
    const secret = `Wrong-Secret-${randomUUID()}`;
    const ghost = email('ghost');
    await post(app, '/auth/sign-in', { email: ghost, password: secret });
    await signIn(app, owner, PASSWORDS.owner);
    await signIn(app, platform, PASSWORDS.admin);

    const failed = await admin.query(`select company_id, details from audit_log where action = 'auth.login_failed' and details->>'area' = 'unified' order by id desc limit 1`);
    expect(failed.rows[0]).toEqual({ company_id: null, details: { area: 'unified', reason: 'invalid_credentials' } });
    const ok = await admin.query(`select company_id, details from audit_log where action = 'auth.login' and actor_id = $1 order by id desc limit 1`, [owner.id]);
    expect(ok.rows[0]).toEqual({ company_id: companyA, details: { area: 'member', via: 'sign_in' } });
    const okAdmin = await admin.query(`select company_id, details from audit_log where action = 'auth.login' and actor_id = $1 order by id desc limit 1`, [platform.id]);
    expect(okAdmin.rows[0]).toEqual({ company_id: null, details: { area: 'platform', via: 'sign_in' } });
    const everything = await admin.query(`select string_agg(details::text, ' ') as t from audit_log`);
    for (const forbidden of [secret, ghost, PASSWORDS.owner, PASSWORDS.admin, owner.email, platform.email]) expect(everything.rows[0].t ?? '').not.toContain(forbidden);
  });

  it('keeps passwords, cookies and e-mail addresses out of the server log, also for failures', async () => {
    const lines: string[] = [];
    const logStream = new Writable({ write(chunk: Buffer, _enc, done) { lines.push(chunk.toString()); done(); } });
    const app = await makeApp({ logStream });
    const secret = `Log-Secret-${randomUUID()}`;
    const ghost = email('logghost');
    await post(app, '/auth/sign-in', { email: ghost, password: secret }); // unknown e-mail
    await signIn(app, owner, 'wrong-password-for-log-test'); // wrong password
    await signIn(app, frozenOwner, PASSWORDS.owner); // frozen company
    await post(app, '/auth/sign-in', { email: ghost, password: 'x'.repeat(200) }); // validation failure
    const token = cookieOf(await signIn(app, platform, PASSWORDS.admin))!;
    await app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}`, authorization: 'Bearer TOP-SECRET-BEARER' } });
    await app.close();

    const text = lines.join('');
    expect(text.length).toBeGreaterThan(100); // it did log
    for (const forbidden of [secret, ghost, PASSWORDS.owner, PASSWORDS.admin, 'wrong-password-for-log-test', token, 'TOP-SECRET-BEARER', owner.email, platform.email, frozenOwner.email]) expect(text, forbidden).not.toContain(forbidden);
  });
});
