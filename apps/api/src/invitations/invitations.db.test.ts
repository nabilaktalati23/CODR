import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, verifyPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail, type Mailer } from '../mail/mailer.js';

/* One-time links end to end: first activation, resend, password reset — real HTTP, real PostgreSQL (limited role + row-level
   security), an in-memory mailer that lets the test read exactly what a person would receive. */

const ORIGIN = 'http://localhost:5173';
const STRONG = { first: 'Harbor-Lantern-Quartz-8101', second: 'Willow-Anchor-Meadow-8102', third: 'Cobalt-Maple-Orbit-8103', admin: 'Platform-Passphrase-8104' };
const WEAK = 'password1234';

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let db: Database;
let passwords: PasswordService;
let ipCounter = 0;
const nextIp = () => `10.40.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const unique = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;
const sha256 = (text: string) => createHash('sha256').update(text).digest();
const tokenIn = (mail: Mail | undefined): string => {
  const match = mail?.text.match(/#token=([A-Za-z0-9_-]{43})/);
  if (!match) throw new Error('no link in the e-mail');
  return match[1]!;
};

type Harness = { app: Awaited<ReturnType<typeof buildApp>>; mailer: ReturnType<typeof createMemoryMailer>; staff: { cookie: string; csrf: string; adminId: string } };
const apps: Array<{ close: () => Promise<undefined> }> = [];

async function harness(options: { env?: Record<string, string>; mailer?: Mailer & { sent: Mail[] }; logStream?: Writable } = {}): Promise<Harness> {
  const mailer = options.mailer ?? createMemoryMailer();
  const config = loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: options.logStream ? 'info' : 'silent', ...options.env });
  const app = await buildApp(config, { db, passwords, mailer, ...(options.logStream ? { logStream: options.logStream } : {}) });
  apps.push(app);
  // a signed-in platform administrator
  const email = `${unique('padmin')}@platform.example`;
  const { rows } = await admin.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Platform Admin', 'active', $2) returning id`, [email, await hashPassword(STRONG.admin)]);
  const login = await app.inject({ method: 'POST', url: '/platform/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: STRONG.admin }, remoteAddress: nextIp() });
  const token = login.cookies.find((c) => c.name === 'codr_session')!.value;
  return { app, mailer, staff: { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), adminId: rows[0]!.id } };
}

beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  db = createDatabase(must('TEST_DATABASE_URL'));
  passwords = await createPasswordService();
});
afterAll(async () => {
  while (apps.length) await apps.pop()?.close();
  await db.close();
  await admin.end();
});

type H = Harness;
function asStaff(h: H, method: 'GET' | 'POST', url: string, payload?: unknown) {
  return h.app.inject({ method, url, headers: { origin: ORIGIN, cookie: h.staff.cookie, 'x-csrf-token': h.staff.csrf, ...(payload !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(payload !== undefined ? { payload: payload as object } : {}), remoteAddress: nextIp() });
}
function pub(h: H, method: 'GET' | 'POST', url: string, payload?: unknown, extra: { ip?: string; headers?: Record<string, string> } = {}) {
  return h.app.inject({ method, url, headers: { origin: ORIGIN, ...(payload !== undefined ? { 'content-type': 'application/json' } : {}), ...extra.headers }, ...(payload !== undefined ? { payload: payload as object } : {}), remoteAddress: extra.ip ?? nextIp() });
}
const company = (over: Record<string, unknown> = {}) => ({ name: `Agency ${unique('co')}`, ownerName: 'Ayşe Tan', ownerEmail: `${unique('owner')}@agency.example`, seatCap: 8, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'tr', ...over });

/** Creates a company through the API and returns what the Owner received. */
async function onboard(h: H, over: Record<string, unknown> = {}) {
  const body = company(over);
  const res = await asStaff(h, 'POST', '/platform/companies', body);
  expect(res.statusCode).toBe(201);
  const created = res.json();
  const mail = h.mailer.sent.at(-1);
  return { body, id: created.company.id as string, email: body.ownerEmail as string, invitation: created.invitation, mail, token: created.invitation.delivered ? tokenIn(mail) : '' };
}
const loginMember = (h: H, email: string, password: string) => pub(h, 'POST', '/auth/login', { email, password });
const sessionStatus = (h: H, cookie: string) => h.app.inject({ method: 'GET', url: '/auth/session', headers: { cookie } });
const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }) => res.cookies.find((c) => c.name === 'codr_session')?.value;
const row = async (sql: string, params: unknown[] = []) => (await admin.query(sql, params)).rows[0];

// ---------------------------------------------------------------------------------------------------------------------------------
describe('creating a company sends the Owner their activation link', () => {
  it('e-mails exactly one message to the Owner, with a #fragment link, and returns no link or token to the administrator', async () => {
    const h = await harness();
    const { body, id, invitation, mail, token } = await onboard(h);

    expect(h.mailer.sent).toHaveLength(1);
    expect(mail!.to).toBe((body.ownerEmail as string).toLowerCase());
    expect(mail!.text).toContain(`${ORIGIN}/activate#token=${token}`);
    expect(mail!.text).toContain(body.name as string);
    expect(mail!.text).toContain('Ayşe Tan');
    expect(mail!.text).not.toMatch(/parola:|password:|şifre:/i); // never a password
    expect(invitation).toMatchObject({ sentTo: mail!.to, delivered: true });
    expect(Math.abs(new Date(invitation.expiresAt).getTime() - (Date.now() + 72 * 3_600_000))).toBeLessThan(60_000);
    expect(JSON.stringify(invitation)).not.toContain(token);

    const inv = await row(`select purpose, company_id, user_id, used_at, token_hash from invitations where company_id = $1`, [id]);
    expect(inv.purpose).toBe('activation');
    expect(inv.used_at).toBeNull();
    expect(Buffer.from(inv.token_hash).equals(sha256(token))).toBe(true);
    const audit = await row(`select details from audit_log where company_id = $1 and action = 'invitation.sent'`, [id]);
    expect(audit.details).toEqual({ purpose: 'activation' });
  });

  it('writes the e-mail in the company language', async () => {
    const h = await harness();
    const arabic = await onboard(h, { language: 'ar', ownerName: 'نور حداد' });
    expect(arabic.mail!.text).toContain('تفعيل');
    const english = await onboard(h, { language: 'en' });
    expect(english.mail!.text).toContain('Activate'.toLowerCase() === 'activate' ? 'activate' : '');
    expect(english.mail!.subject).toMatch(/^Activate your CODR account/);
  });

  it('honours the configured lifetime', async () => {
    const h = await harness({ env: { INVITE_TTL_HOURS: '6' } });
    const { invitation, mail } = await onboard(h);
    expect(Math.abs(new Date(invitation.expiresAt).getTime() - (Date.now() + 6 * 3_600_000))).toBeLessThan(60_000);
    expect(mail!.text).toContain('6');
  });

  it('keeps the token OUT of every database table, audit entry and the server log', async () => {
    const lines: string[] = [];
    const logStream = new Writable({ write(chunk: Buffer, _enc, done) { lines.push(chunk.toString()); done(); } });
    const h = await harness({ logStream });
    const { token, email } = await onboard(h);
    await h.app.close();

    for (const table of ['invitations', 'audit_log', 'sessions', 'users', 'companies']) {
      const found = await row(`select count(*)::int as n from ${table} t where t::text like $1`, [`%${token}%`]);
      expect(found.n, table).toBe(0);
    }
    const log = lines.join('');
    expect(log.length).toBeGreaterThan(50);
    expect(log).not.toContain(token);
    expect(log).not.toContain(email);
  });

  it('still creates the company when the mail cannot be sent, says so, audits it, and lets the administrator resend', async () => {
    const failing: Mailer & { sent: Mail[] } = { sent: [], send: async () => { throw new Error('smtp down'); } };
    const h = await harness({ mailer: failing });
    const body = company();
    const res = await asStaff(h, 'POST', '/platform/companies', body);
    expect(res.statusCode).toBe(201);
    expect(res.json().invitation).toMatchObject({ delivered: false, sentTo: (body.ownerEmail as string).toLowerCase() });
    const id = res.json().company.id as string;
    expect((await row(`select count(*)::int n from audit_log where company_id = $1 and action = 'invitation.delivery_failed'`, [id])).n).toBe(1);
    expect(JSON.stringify(res.json())).not.toContain('smtp down');

    const working = await harness();
    const retry = await asStaff(working, 'POST', `/platform/companies/${id}/resend-invitation`);
    expect(retry.statusCode).toBe(200);
    expect(retry.json().invitation.delivered).toBe(true);
    expect(tokenIn(working.mailer.sent[0])).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('what the link page may ask', () => {
  it('shows the holder who they are and which company, and nothing more', async () => {
    const h = await harness();
    const { token, body, email } = await onboard(h);
    const res = await pub(h, 'GET', `/auth/invitation?token=${token}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ purpose: 'activation', kind: 'member', name: 'Ayşe Tan', email, company: { name: body.name }, language: 'tr' });
  });

  it('gives ONE identical answer for malformed, unknown, expired and used links', async () => {
    const h = await harness();
    const live = await onboard(h);
    const expired = await onboard(h);
    await admin.query(`update invitations set created_at = now() - interval '5 days', expires_at = now() - interval '1 day' where company_id = $1`, [expired.id]);
    const used = await onboard(h);
    await admin.query(`update invitations set used_at = now() where company_id = $1`, [used.id]);

    const answers = await Promise.all(
      ['x', 'A'.repeat(43), 'B'.repeat(43), expired.token, used.token, "' or 1=1 --", encodeURIComponent('A'.repeat(43) + '/')].map((token) => pub(h, 'GET', `/auth/invitation?token=${token}`)),
    );
    for (const res of answers) {
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: { code: 'invalid_link', message: 'This link is not valid or has expired.' } });
    }
    expect((await pub(h, 'GET', `/auth/invitation?token=${live.token}`)).statusCode).toBe(200);
    expect((await pub(h, 'GET', '/auth/invitation')).json().error.code).toBe('validation_failed');
  });

  it('answers «company unavailable» (not «invalid») to the holder of a good link when the company is frozen', async () => {
    const h = await harness();
    const { token, id } = await onboard(h);
    await asStaff(h, 'POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: 'test' });
    const res = await pub(h, 'GET', `/auth/invitation?token=${token}`);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('company_unavailable');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('activating the account', () => {
  it('refuses a weak password with the reasons, and the link still works afterwards', async () => {
    const h = await harness();
    const { token } = await onboard(h);
    const weak = await pub(h, 'POST', '/auth/activate', { token, password: WEAK });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.fields).toEqual([{ field: 'password', code: 'too_common' }]);
    const tooShort = await pub(h, 'POST', '/auth/activate', { token, password: 'Ab1-xyz' });
    expect(tooShort.json().error.fields.map((f: { code: string }) => f.code)).toContain('too_short');
    const withName = await pub(h, 'POST', '/auth/activate', { token, password: 'Ayşe-Strong-Passphrase-77' });
    expect(withName.json().error.fields.map((f: { code: string }) => f.code)).toContain('contains_identity');
    expect((await pub(h, 'POST', '/auth/activate', { token, password: STRONG.first })).statusCode).toBe(200);
  });

  it('activates, signs the person in, stores only an Argon2id hash, spends the link, and audits it', async () => {
    const h = await harness();
    const { token, id, email } = await onboard(h);
    const res = await pub(h, 'POST', '/auth/activate', { token, password: STRONG.first });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ kind: 'user', user: { email, role: 'owner', name: 'Ayşe Tan' }, company: { id } });
    expect(body.csrfToken).toBe(csrfTokenFor(cookieOf(res)!));
    expect(res.cookies.find((c) => c.name === 'codr_session')).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
    expect(JSON.stringify(body)).not.toMatch(/hash|argon|password/i);
    expect((await sessionStatus(h, `codr_session=${cookieOf(res)}`)).statusCode).toBe(200);

    const user = await row(`select state, password_hash, last_login_at from users where company_id = $1 and role = 'owner'`, [id]);
    expect(user.state).toBe('active');
    expect(user.password_hash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(user.password_hash, STRONG.first)).toBe(true);
    expect(user.password_hash).not.toContain(STRONG.first);
    expect((await row(`select used_at from invitations where company_id = $1`, [id])).used_at).not.toBeNull();
    expect((await row(`select count(*)::int n from audit_log where company_id = $1 and action = 'auth.activated'`, [id])).n).toBe(1);
    expect((await loginMember(h, email, STRONG.first)).statusCode).toBe(200); // and the password works for a normal login
  });

  it('works ONCE: the same link a second time is «invalid_link»', async () => {
    const h = await harness();
    const { token } = await onboard(h);
    expect((await pub(h, 'POST', '/auth/activate', { token, password: STRONG.first })).statusCode).toBe(200);
    const again = await pub(h, 'POST', '/auth/activate', { token, password: STRONG.second });
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe('invalid_link');
  });

  it('two simultaneous uses of one link: exactly ONE wins, and its password is the one that works', async () => {
    const h = await harness();
    const { token, email } = await onboard(h);
    const results = await Promise.all([pub(h, 'POST', '/auth/activate', { token, password: STRONG.first }), pub(h, 'POST', '/auth/activate', { token, password: STRONG.second })]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
    const winner = results[0]!.statusCode === 200 ? STRONG.first : STRONG.second;
    const loser = winner === STRONG.first ? STRONG.second : STRONG.first;
    expect((await loginMember(h, email, winner)).statusCode).toBe(200);
    expect((await loginMember(h, email, loser)).statusCode).toBe(401);
  });

  it('refuses an expired link and one whose account is no longer waiting', async () => {
    const h = await harness();
    const expired = await onboard(h);
    await admin.query(`update invitations set created_at = now() - interval '5 days', expires_at = now() - interval '1 day' where company_id = $1`, [expired.id]);
    expect((await pub(h, 'POST', '/auth/activate', { token: expired.token, password: STRONG.first })).json().error.code).toBe('invalid_link');

    const taken = await onboard(h);
    await admin.query(`update users set state = 'active', password_hash = $2 where company_id = $1`, [taken.id, await hashPassword(STRONG.third)]);
    expect((await pub(h, 'POST', '/auth/activate', { token: taken.token, password: STRONG.first })).json().error.code).toBe('invalid_link');
    expect((await loginMember(h, taken.email, STRONG.third)).statusCode).toBe(200); // untouched
  });

  it('while the company is frozen the link does nothing and is NOT spent; after re-activation it works', async () => {
    const h = await harness();
    const { token, id } = await onboard(h);
    await asStaff(h, 'POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: 'test' });
    const blocked = await pub(h, 'POST', '/auth/activate', { token, password: STRONG.first });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('company_unavailable');
    expect((await row(`select used_at from invitations where company_id = $1`, [id])).used_at).toBeNull();
    await asStaff(h, 'POST', `/platform/companies/${id}/status`, { status: 'active' });
    expect((await pub(h, 'POST', '/auth/activate', { token, password: STRONG.first })).statusCode).toBe(200);
  });

  it('a link only ever activates ITS OWN account', async () => {
    const h = await harness();
    const a = await onboard(h);
    const b = await onboard(h);
    expect((await pub(h, 'POST', '/auth/activate', { token: a.token, password: STRONG.first })).statusCode).toBe(200);
    expect((await row(`select state from users where company_id = $1`, [b.id])).state).toBe('invited');
    expect((await loginMember(h, b.email, STRONG.first)).statusCode).toBe(401);
  });

  it('replaces a cookie already present in the browser (no session fixation)', async () => {
    const h = await harness();
    const first = await onboard(h);
    const fresh = await pub(h, 'POST', '/auth/activate', { token: first.token, password: STRONG.first });
    const oldCookie = `codr_session=${cookieOf(fresh)}`;
    const second = await onboard(h);
    const res = await pub(h, 'POST', '/auth/activate', { token: second.token, password: STRONG.second }, { headers: { cookie: oldCookie } });
    expect(res.statusCode).toBe(200);
    expect((await sessionStatus(h, oldCookie)).statusCode).toBe(401); // the previous browser session was ended
  });

  it('is protected like every request that changes data: Origin, shape, rate limit', async () => {
    const h = await harness();
    const { token } = await onboard(h);
    const noOrigin = await h.app.inject({ method: 'POST', url: '/auth/activate', headers: { 'content-type': 'application/json' }, payload: { token, password: STRONG.first }, remoteAddress: nextIp() });
    expect(noOrigin.statusCode).toBe(403);
    for (const payload of [{}, { token }, { password: STRONG.first }, { token, password: STRONG.first, role: 'admin' }, { token: 5, password: STRONG.first }]) {
      expect((await pub(h, 'POST', '/auth/activate', payload)).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await pub(h, 'GET', `/auth/invitation?token=${token}`)).statusCode).toBe(200); // none of that spent it
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await pub(h, 'POST', '/auth/activate', { token: 'C'.repeat(43), password: STRONG.first }, { ip })).statusCode);
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('resending the activation link (platform administrator)', () => {
  it('sends a NEW link, kills the old one, and limits resends to one a minute per company', async () => {
    const h = await harness();
    const { id, token: oldToken } = await onboard(h);

    const resend = await asStaff(h, 'POST', `/platform/companies/${id}/resend-invitation`);
    expect(resend.statusCode).toBe(200);
    expect(resend.json().invitation).toMatchObject({ delivered: true });
    expect(JSON.stringify(resend.json())).not.toMatch(/token|#/);
    const newToken = tokenIn(h.mailer.sent.at(-1));
    expect(newToken).not.toBe(oldToken);
    expect((await pub(h, 'GET', `/auth/invitation?token=${oldToken}`)).json().error.code).toBe('invalid_link');
    expect((await pub(h, 'GET', `/auth/invitation?token=${newToken}`)).statusCode).toBe(200);

    const again = await asStaff(h, 'POST', `/platform/companies/${id}/resend-invitation`);
    expect(again.statusCode).toBe(429);
    expect(again.headers['retry-after']).toBe('60');
    const other = await onboard(h);
    expect((await asStaff(h, 'POST', `/platform/companies/${other.id}/resend-invitation`)).statusCode).toBe(200); // another company is not limited
  });

  it('a REFUSED resend does not use up the allowance: only a message that is really sent counts', async () => {
    const h = await harness();
    const { id } = await onboard(h);
    await asStaff(h, 'POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: 'test' });
    expect((await asStaff(h, 'POST', `/platform/companies/${id}/resend-invitation`)).statusCode).toBe(400); // nothing sent: company frozen
    expect((await asStaff(h, 'POST', `/platform/companies/${id}/resend-invitation`)).statusCode).toBe(400);
    await asStaff(h, 'POST', `/platform/companies/${id}/status`, { status: 'active' });
    const before = h.mailer.sent.length;
    expect((await asStaff(h, 'POST', `/platform/companies/${id}/resend-invitation`)).statusCode).toBe(200); // not told to wait
    expect(h.mailer.sent.length).toBe(before + 1);
    expect((await asStaff(h, 'POST', `/platform/companies/${id}/resend-invitation`)).statusCode).toBe(429); // but the send itself is limited
  });

  it('refuses when the Owner already activated, when the company is not active, for an unknown company, and for non-platform people', async () => {
    const h = await harness();
    const done = await onboard(h);
    await pub(h, 'POST', '/auth/activate', { token: done.token, password: STRONG.first });
    expect((await asStaff(h, 'POST', `/platform/companies/${done.id}/resend-invitation`)).json().error.fields).toEqual([{ field: 'owner', code: 'already_active' }]);

    const frozen = await onboard(h);
    await asStaff(h, 'POST', `/platform/companies/${frozen.id}/status`, { status: 'frozen', reason: 'test' });
    expect((await asStaff(h, 'POST', `/platform/companies/${frozen.id}/resend-invitation`)).json().error.fields).toEqual([{ field: 'status', code: 'company_not_active' }]);

    expect((await asStaff(h, 'POST', `/platform/companies/${randomUUID()}/resend-invitation`)).statusCode).toBe(404);
    expect((await asStaff(h, 'POST', '/platform/companies/not-a-uuid/resend-invitation')).statusCode).toBe(404);

    const owner = await pub(h, 'POST', '/auth/login', { email: done.email, password: STRONG.first });
    const ownerToken = cookieOf(owner)!;
    const res = await h.app.inject({ method: 'POST', url: `/platform/companies/${frozen.id}/resend-invitation`, headers: { origin: ORIGIN, cookie: `codr_session=${ownerToken}`, 'x-csrf-token': csrfTokenFor(ownerToken) }, remoteAddress: nextIp() });
    expect(res.statusCode).toBe(403);
    expect((await pub(h, 'POST', `/platform/companies/${frozen.id}/resend-invitation`, {})).statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('«I forgot my password» (members)', () => {
  async function activeOwner(h: H) {
    const o = await onboard(h);
    await pub(h, 'POST', '/auth/activate', { token: o.token, password: STRONG.first });
    h.mailer.sent.length = 0;
    return o;
  }
  const requestReset = (h: H, email: string, ip?: string) => pub(h, 'POST', '/auth/password-reset/request', { email }, ip ? { ip } : {});

  it('answers IDENTICALLY (status, body, headers) for a known and an unknown e-mail', async () => {
    const h = await harness();
    const { email } = await activeOwner(h);
    const known = await requestReset(h, email);
    const unknown = await requestReset(h, `${unique('ghost')}@nowhere.example`);
    expect(known.statusCode).toBe(202);
    expect(unknown.statusCode).toBe(202);
    expect(known.json()).toEqual({ status: 'accepted' });
    expect(unknown.json()).toEqual(known.json());
    const strip = (headers: Record<string, unknown>) => Object.fromEntries(Object.entries(headers).filter(([k]) => !['date', 'x-request-id', 'x-ratelimit-remaining', 'x-ratelimit-reset'].includes(k)));
    expect(strip(unknown.headers)).toEqual(strip(known.headers));
    await h.app.background.settled();
  });

  it('answers BEFORE the work is done, so the time cannot tell whether the address exists', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let slowDown = false; // only the reset e-mail is held back, not the activation e-mail used to set the account up
    const slow = createMemoryMailer();
    const mailer: Mailer & { sent: Mail[] } = { sent: slow.sent, send: async (mail) => { if (slowDown) await gate; await slow.send(mail); } };
    const h = await harness({ mailer });
    const { email } = await activeOwner(h);
    slowDown = true;
    const res = await requestReset(h, email);
    expect(res.statusCode).toBe(202);
    expect(mailer.sent).toHaveLength(0); // the e-mail is still «being sent» while the answer is already out
    release();
    await h.app.background.settled();
    expect(mailer.sent).toHaveLength(1);
  });

  it('e-mails an ACTIVE account a link that lives 60 minutes, and audits the request', async () => {
    const h = await harness();
    const { email, id } = await activeOwner(h);
    await requestReset(h, `  ${email.toUpperCase()} `);
    await h.app.background.settled();

    expect(h.mailer.sent).toHaveLength(1);
    const mail = h.mailer.sent[0]!;
    expect(mail.to).toBe(email);
    expect(mail.text).toContain(`${ORIGIN}/reset-password#token=`);
    expect(mail.text).toContain('60');
    const inv = await row(`select purpose, expires_at, created_at from invitations where company_id = $1 and purpose = 'password_reset'`, [id]);
    expect(Math.round((inv.expires_at.getTime() - inv.created_at.getTime()) / 60_000)).toBe(60);
    expect((await row(`select count(*)::int n from audit_log where company_id = $1 and action = 'auth.password_reset_requested'`, [id])).n).toBe(1);
  });

  it('sends NOTHING for: unknown e-mail, account not yet activated, disabled account, frozen company, a platform administrator\'s address', async () => {
    const h = await harness();
    const waiting = await onboard(h); // invited: has an activation link, not a password to reset
    const disabled = await activeOwner(h);
    await admin.query(`update users set state = 'disabled' where company_id = $1`, [disabled.id]);
    const frozen = await activeOwner(h);
    await asStaff(h, 'POST', `/platform/companies/${frozen.id}/status`, { status: 'frozen', reason: 'test' });
    const platformEmail = (await row(`select email from platform_admins limit 1`)).email as string;
    h.mailer.sent.length = 0;

    for (const email of [`${unique('ghost')}@nowhere.example`, waiting.email, disabled.email, frozen.email, platformEmail]) {
      expect((await requestReset(h, email)).statusCode).toBe(202);
    }
    await h.app.background.settled();
    expect(h.mailer.sent).toHaveLength(0);
  });

  it('allows 3 messages an hour per address (silently), regardless of letter case, without touching other addresses', async () => {
    const h = await harness();
    const a = await activeOwner(h);
    const b = await activeOwner(h);
    for (const variant of [a.email, a.email.toUpperCase(), ` ${a.email} `, a.email, a.email]) expect((await requestReset(h, variant)).statusCode).toBe(202);
    await requestReset(h, b.email);
    await h.app.background.settled();
    expect(h.mailer.sent.filter((m) => m.to === a.email)).toHaveLength(3);
    expect(h.mailer.sent.filter((m) => m.to === b.email)).toHaveLength(1);
  });

  it('is limited to 10 requests a minute per IP address', async () => {
    const h = await harness();
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await requestReset(h, `${unique('x')}@nowhere.example`, ip)).statusCode);
    expect(statuses.slice(0, 10).every((s) => s === 202)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it('a newer link cancels the older one', async () => {
    const h = await harness();
    const { email } = await activeOwner(h);
    await requestReset(h, email);
    await h.app.background.settled();
    const older = tokenIn(h.mailer.sent.at(-1));
    await requestReset(h, email);
    await h.app.background.settled();
    const newer = tokenIn(h.mailer.sent.at(-1));
    expect((await pub(h, 'POST', '/auth/password-reset/confirm', { token: older, password: STRONG.second })).json().error.code).toBe('invalid_link');
    expect((await pub(h, 'POST', '/auth/password-reset/confirm', { token: newer, password: STRONG.second })).statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('choosing a new password from the reset link', () => {
  async function setup(h: H) {
    const o = await onboard(h);
    const activated = await pub(h, 'POST', '/auth/activate', { token: o.token, password: STRONG.first });
    const live = `codr_session=${cookieOf(activated)}`;
    const second = `codr_session=${cookieOf(await loginMember(h, o.email, STRONG.first))}`;
    h.mailer.sent.length = 0;
    await pub(h, 'POST', '/auth/password-reset/request', { email: o.email });
    await h.app.background.settled();
    return { ...o, live, second, resetToken: tokenIn(h.mailer.sent.at(-1)) };
  }
  const confirm = (h: H, token: string, password: string) => pub(h, 'POST', '/auth/password-reset/confirm', { token, password });

  it('refuses a weak password and keeps the link alive', async () => {
    const h = await harness();
    const { resetToken } = await setup(h);
    expect((await confirm(h, resetToken, WEAK)).json().error.fields).toEqual([{ field: 'password', code: 'too_common' }]);
    expect((await confirm(h, resetToken, STRONG.second)).statusCode).toBe(200);
  });

  it('sets the password, ends EVERY session, does NOT sign anyone in, spends the link, and audits it', async () => {
    const h = await harness();
    const { email, live, second, resetToken, id } = await setup(h);
    const res = await confirm(h, resetToken, STRONG.second);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'password_changed' });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await sessionStatus(h, live)).statusCode).toBe(401);
    expect((await sessionStatus(h, second)).statusCode).toBe(401);
    expect((await loginMember(h, email, STRONG.first)).statusCode).toBe(401);
    expect((await loginMember(h, email, STRONG.second)).statusCode).toBe(200);
    expect((await confirm(h, resetToken, STRONG.third)).json().error.code).toBe('invalid_link');
    expect((await row(`select count(*)::int n from audit_log where company_id = $1 and action = 'auth.password_reset'`, [id])).n).toBe(1);
  });

  it('two simultaneous uses: exactly one wins', async () => {
    const h = await harness();
    const { email, resetToken } = await setup(h);
    const results = await Promise.all([confirm(h, resetToken, STRONG.second), confirm(h, resetToken, STRONG.third)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
    const winner = results[0]!.statusCode === 200 ? STRONG.second : STRONG.third;
    expect((await loginMember(h, email, winner)).statusCode).toBe(200);
  });

  it('refuses an expired link, and links of the wrong kind in both directions', async () => {
    const h = await harness();
    const { resetToken, id, email } = await setup(h);
    const waiting = await onboard(h);
    expect((await confirm(h, waiting.token, STRONG.second)).json().error.code).toBe('invalid_link'); // an activation link cannot reset
    expect((await pub(h, 'POST', '/auth/activate', { token: resetToken, password: STRONG.second })).json().error.code).toBe('invalid_link'); // a reset link cannot activate
    await admin.query(`update invitations set created_at = now() - interval '3 hours', expires_at = now() - interval '1 hour' where company_id = $1 and purpose = 'password_reset'`, [id]);
    expect((await confirm(h, resetToken, STRONG.second)).json().error.code).toBe('invalid_link');
    expect((await loginMember(h, email, STRONG.first)).statusCode).toBe(200); // the password never changed
  });

  it('does nothing while the company is frozen', async () => {
    const h = await harness();
    const { resetToken, id } = await setup(h);
    await asStaff(h, 'POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: 'test' });
    const res = await confirm(h, resetToken, STRONG.second);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('company_unavailable');
  });

  it('keeps passwords and links out of the database dump, the audit log and the server log', async () => {
    const lines: string[] = [];
    const logStream = new Writable({ write(chunk: Buffer, _enc, done) { lines.push(chunk.toString()); done(); } });
    const h = await harness({ logStream });
    const { email, resetToken } = await setup(h);
    await confirm(h, resetToken, STRONG.second);
    await h.app.close();

    for (const table of ['invitations', 'audit_log', 'sessions', 'users']) {
      for (const secret of [resetToken, STRONG.first, STRONG.second]) expect((await row(`select count(*)::int n from ${table} t where t::text like $1`, [`%${secret}%`])).n, `${table}`).toBe(0);
    }
    const log = lines.join('');
    for (const secret of [resetToken, STRONG.first, STRONG.second, email]) expect(log).not.toContain(secret);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('password reset for a platform administrator', () => {
  it('works through its own door, e-mails the administrator, ends their sessions, and the member door ignores the address', async () => {
    const h = await harness();
    const email = `${unique('resetme')}@platform.example`;
    await admin.query(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Reset Me', 'active', $2)`, [email, await hashPassword(STRONG.admin)]);
    const signIn = await pub(h, 'POST', '/platform/auth/login', { email, password: STRONG.admin });
    const cookie = `codr_session=${cookieOf(signIn)}`;
    h.mailer.sent.length = 0;

    await pub(h, 'POST', '/auth/password-reset/request', { email }); // the member door: must do nothing
    await h.app.background.settled();
    expect(h.mailer.sent).toHaveLength(0);

    expect((await pub(h, 'POST', '/platform/auth/password-reset/request', { email })).statusCode).toBe(202);
    await h.app.background.settled();
    expect(h.mailer.sent).toHaveLength(1);
    const token = tokenIn(h.mailer.sent[0]);
    expect((await pub(h, 'GET', `/auth/invitation?token=${token}`)).json()).toMatchObject({ purpose: 'password_reset', kind: 'platform_admin', email, company: null });

    expect((await pub(h, 'POST', '/auth/password-reset/confirm', { token, password: STRONG.second })).statusCode).toBe(200);
    expect((await sessionStatus(h, cookie)).statusCode).toBe(401);
    expect((await pub(h, 'POST', '/platform/auth/login', { email, password: STRONG.admin })).statusCode).toBe(401);
    expect((await pub(h, 'POST', '/platform/auth/login', { email, password: STRONG.second })).statusCode).toBe(200);
  });

  it('sends nothing for an unknown administrator address, with the same answer', async () => {
    const h = await harness();
    const res = await pub(h, 'POST', '/platform/auth/password-reset/request', { email: `${unique('ghost')}@platform.example` });
    await h.app.background.settled();
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'accepted' });
    expect(h.mailer.sent).toHaveLength(0);
  });
});
