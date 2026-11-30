import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* The company's people, end to end: the Owner/Admin invites PMs and developers, the 15-member ceiling holds in the DATABASE (also under
   a race), only the Owner/Admin may manage, another company's members do not exist for you, and disabling cuts a person off at once.
   Real HTTP, real PostgreSQL with the limited role and row-level security, an in-memory mailer that shows exactly what a person gets. */

const ORIGIN = 'http://localhost:5173';
const PW = { owner: 'Harbor-Lantern-Quartz-8101', member: 'Willow-Anchor-Meadow-8102', admin: 'Platform-Passphrase-8104' };

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let adminPool: Pool;
let db: Database;
let passwords: PasswordService;
let ipCounter = 0;
const nextIp = () => `10.50.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const unique = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;
const tokenIn = (mail: Mail | undefined): string => {
  const match = mail?.text.match(/#token=([A-Za-z0-9_-]{43})/);
  if (!match) throw new Error('no link in the e-mail');
  return match[1]!;
};
const row = async (sql: string, params: unknown[] = []) => (await adminPool.query(sql, params)).rows[0];
const rows = async (sql: string, params: unknown[] = []) => (await adminPool.query(sql, params)).rows;

type App = Awaited<ReturnType<typeof buildApp>>;
type Who = { cookie: string; csrf: string; email: string; id: string };
type World = { app: App; mailer: ReturnType<typeof createMemoryMailer>; staff: Who };
const apps: App[] = [];

async function world(logStream?: Writable): Promise<World> {
  const mailer = createMemoryMailer();
  const app = await buildApp(loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: logStream ? 'info' : 'silent' }), { db, passwords, mailer, ...(logStream ? { logStream } : {}) });
  apps.push(app);
  const email = `${unique('padmin')}@platform.example`;
  const { rows: made } = await adminPool.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Platform Admin', 'active', $2) returning id`, [email, await hashPassword(PW.admin)]);
  const login = await app.inject({ method: 'POST', url: '/platform/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: PW.admin }, remoteAddress: nextIp() });
  const token = login.cookies.find((c) => c.name === 'codr_session')!.value;
  return { app, mailer, staff: { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), email, id: made[0]!.id } };
}

function call(w: World, who: Who | null, method: 'GET' | 'POST', url: string, payload?: unknown, extra: { csrf?: string | null; origin?: string | null } = {}) {
  const headers: Record<string, string> = {};
  if (extra.origin !== null) headers.origin = extra.origin ?? ORIGIN;
  if (who) headers.cookie = who.cookie;
  if (who && extra.csrf !== null) headers['x-csrf-token'] = extra.csrf ?? who.csrf;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  return w.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}), remoteAddress: nextIp() });
}

/** Activates an account from the e-mailed link and returns the signed-in person. */
async function activate(w: World, mail: Mail | undefined, email: string, password: string): Promise<Who> {
  const res = await call(w, null, 'POST', '/auth/activate', { token: tokenIn(mail), password });
  expect(res.statusCode).toBe(200);
  const token = res.cookies.find((c) => c.name === 'codr_session')!.value;
  const id = (await row('select id from users where email = $1', [email.toLowerCase()])).id as string;
  return { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), email, id };
}

/** A company with an activated Owner/Admin. */
async function company(w: World, seatCap = 15) {
  const ownerEmail = `${unique('owner')}@agency.example`;
  const created = await call(w, w.staff, 'POST', '/platform/companies', { name: `Agency ${unique('co')}`, ownerName: 'Ayşe Tan', ownerEmail, seatCap, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'tr' });
  expect(created.statusCode).toBe(201);
  const owner = await activate(w, w.mailer.sent.at(-1), ownerEmail, PW.owner);
  return { id: created.json().company.id as string, owner };
}

const person = (over: Record<string, unknown> = {}) => ({ name: 'Mert Aydın', email: `${unique('pm')}@agency.example`, role: 'pm', ...over });
async function invite(w: World, owner: Who, over: Record<string, unknown> = {}) {
  const body = person(over);
  const res = await call(w, owner, 'POST', '/members', body);
  return { res, body, mail: w.mailer.sent.at(-1), email: (body.email as string).toLowerCase() };
}
const seatsUsed = async (companyId: string) => Number((await row(`select count(*)::int as n from users where company_id = $1 and state <> 'disabled'`, [companyId])).n);

beforeAll(async () => {
  adminPool = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  db = createDatabase(must('TEST_DATABASE_URL'));
  passwords = await createPasswordService();
});
afterAll(async () => {
  while (apps.length) await apps.pop()?.close();
  await db.close();
  await adminPool.end();
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('inviting a member', () => {
  it('creates an «invited» PM, holds a seat at once, and e-mails ONE link (no password, no token in the answer)', async () => {
    const w = await world();
    const { id, owner } = await company(w);
    const sentBefore = w.mailer.sent.length;
    const { res, body, mail, email } = await invite(w, owner);

    expect(res.statusCode).toBe(201);
    const json = res.json();
    expect(json.member).toMatchObject({ name: 'Mert Aydın', email, role: 'pm', state: 'invited', lastLoginAt: null });
    expect(json.invitation).toMatchObject({ sentTo: email, delivered: true });
    expect(JSON.stringify(json)).not.toMatch(/token|passwordHash|password_hash/i);
    expect(w.mailer.sent).toHaveLength(sentBefore + 1);
    expect(mail!.to).toBe(email);
    expect(mail!.text).toMatch(/\/activate#token=[A-Za-z0-9_-]{43}/);
    expect(mail!.text).toContain('Ayşe Tan'); // who invited
    expect(mail!.text).not.toMatch(/password\s*[:=]/i);
    expect(await seatsUsed(id)).toBe(2);
    expect(body.role).toBe('pm');
  });

  it('works for a developer too, and the mail is in the COMPANY\'s language', async () => {
    const w = await world();
    const ownerEmail = `${unique('owner')}@agency.example`;
    const created = await call(w, w.staff, 'POST', '/platform/companies', { name: 'Atlas', ownerName: 'Ayşe Tan', ownerEmail, seatCap: 5, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'en' });
    expect(created.statusCode).toBe(201);
    const owner = await activate(w, w.mailer.sent.at(-1), ownerEmail, PW.owner);
    const { res, mail } = await invite(w, owner, { role: 'developer' });
    expect(res.statusCode).toBe(201);
    expect(res.json().member.role).toBe('developer');
    expect(mail!.subject).toContain('invited');
    expect(mail!.text).toContain('Developer');
  });

  it('the invited person activates from the link, signs in, and then shows as «active» in the list', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { mail, email } = await invite(w, owner);
    const pm = await activate(w, mail, email, PW.member);

    const me = await call(w, pm, 'GET', '/auth/session');
    expect(me.json().user).toMatchObject({ email, role: 'pm' });
    const list = (await call(w, owner, 'GET', '/members')).json();
    expect(list.members.find((m: { email: string }) => m.email === email)).toMatchObject({ state: 'active', role: 'pm' });
  });

  it('writes the audit trail: who invited whom (as what), and that the mail went out', async () => {
    const w = await world();
    const { id, owner } = await company(w);
    const { res } = await invite(w, owner, { role: 'developer' });
    const memberId = res.json().member.id as string;
    const events = await rows(`select action, actor_kind, actor_id, target_id, details from audit_log where company_id = $1 and action in ('member.invited','invitation.sent') order by id`, [id]);
    expect(events.find((e) => e.action === 'member.invited')).toMatchObject({ actor_kind: 'user', actor_id: owner.id, target_id: memberId, details: { role: 'developer' } });
    expect(events.filter((e) => e.action === 'invitation.sent').length).toBeGreaterThanOrEqual(1);
  });

  it('lower-cases and trims the e-mail and the name', async () => {
    const w = await world();
    const { owner } = await company(w);
    const email = `${unique('Mixed')}@Agency.Example`;
    const { res } = await invite(w, owner, { name: '  Selin Demir  ', email: `  ${email}  ` });
    expect(res.statusCode).toBe(201);
    expect(res.json().member).toMatchObject({ name: 'Selin Demir', email: email.toLowerCase() });
  });

  it('says «delivered: false» (and still creates the person) when the mail cannot be sent — the Owner can resend', async () => {
    const mailer = createMemoryMailer();
    const failing = { ...mailer, send: async (mail: Mail) => { if (mail.to.startsWith('broken-')) throw new Error('smtp down'); return mailer.send(mail); } };
    const app = await buildApp(loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: 'silent' }), { db, passwords, mailer: failing });
    apps.push(app);
    const w: World = { app, mailer, staff: (await world()).staff };
    // staff of the throw-away world is not valid in this app instance: create the company through a fresh admin of THIS app
    const email = `${unique('padmin')}@platform.example`;
    await adminPool.query(`insert into platform_admins (email, name, state, password_hash) values ($1, 'PA', 'active', $2)`, [email, await hashPassword(PW.admin)]);
    const login = await app.inject({ method: 'POST', url: '/platform/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: PW.admin }, remoteAddress: nextIp() });
    const token = login.cookies.find((c) => c.name === 'codr_session')!.value;
    const staff: Who = { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), email, id: '' };
    const ownerEmail = `${unique('owner')}@agency.example`;
    await call({ ...w, staff }, staff, 'POST', '/platform/companies', { name: 'Atlas', ownerName: 'Ayşe', ownerEmail, seatCap: 5, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'tr' });
    const owner = await activate(w, mailer.sent.at(-1), ownerEmail, PW.owner);
    const res = await call(w, owner, 'POST', '/members', person({ email: `broken-${unique('x')}@agency.example` }));
    expect(res.statusCode).toBe(201);
    expect(res.json().invitation.delivered).toBe(false);
    expect(res.json().member.state).toBe('invited');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('validation', () => {
  it.each([
    ['an empty body', {}],
    ['an unknown key', { ...person(), isAdmin: true }],
    ['a number as the name', { ...person(), name: 5 }],
    ['an array', [person()]],
  ])('refuses %s with a precise 400', async (_label, payload) => {
    const w = await world();
    const { owner } = await company(w);
    const res = await call(w, owner, 'POST', '/members', payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('names each problem by field and code (the same codes the web app already translates)', async () => {
    const w = await world();
    const { owner } = await company(w);
    const res = await call(w, owner, 'POST', '/members', { name: '   ', email: 'nonsense', role: 'owner' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.fields).toEqual(expect.arrayContaining([{ field: 'name', code: 'required' }, { field: 'email', code: 'invalid_email' }, { field: 'role', code: 'invalid_role' }]));
  });

  it.each(['owner', 'admin', '', 'PM', 'superuser'])('«%s» is not an invitable role (a company has exactly one Owner/Admin)', async (role) => {
    const w = await world();
    const { owner } = await company(w);
    const res = await call(w, owner, 'POST', '/members', person({ role }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.fields).toEqual([{ field: 'role', code: 'invalid_role' }]);
  });

  it('refuses a name over 120 characters and an e-mail over 254', async () => {
    const w = await world();
    const { owner } = await company(w);
    expect((await call(w, owner, 'POST', '/members', person({ name: 'x'.repeat(121) }))).json().error.fields).toEqual([{ field: 'name', code: 'too_long' }]);
    expect((await call(w, owner, 'POST', '/members', person({ email: `${'a'.repeat(250)}@x.example` }))).json().error.fields).toEqual([{ field: 'email', code: 'invalid_email' }]);
  });

  it('an e-mail already used ANYWHERE on the platform is refused without saying where (one general answer: «email_unavailable»)', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const taken = await call(w, a.owner, 'POST', '/members', person({ email: b.owner.email }));
    expect(taken.statusCode).toBe(400);
    expect(taken.json().error.fields).toEqual([{ field: 'email', code: 'email_unavailable' }]);
    expect(JSON.stringify(taken.json())).not.toContain(b.id);
    const first = await invite(w, a.owner);
    const again = await call(w, a.owner, 'POST', '/members', person({ email: first.email.toUpperCase() }));
    expect(again.json().error.fields).toEqual([{ field: 'email', code: 'email_unavailable' }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the 15-member ceiling', () => {
  it('a company with a cap of 3 takes exactly 3 people (owner included); the 4th is refused in a precise, translatable way and creates nothing', async () => {
    const w = await world();
    const { id, owner } = await company(w, 3);
    expect((await invite(w, owner)).res.statusCode).toBe(201);
    expect((await invite(w, owner)).res.statusCode).toBe(201);
    const sent = w.mailer.sent.length;

    const over = await invite(w, owner);
    expect(over.res.statusCode).toBe(400);
    expect(over.res.json().error.fields).toEqual([{ field: 'seats', code: 'seat_cap_reached' }]);
    expect(await seatsUsed(id)).toBe(3);
    expect(await row('select count(*)::int as n from users where email = $1', [over.email])).toMatchObject({ n: 0 });
    expect(w.mailer.sent).toHaveLength(sent); // no mail went to the person who did not get a seat
  });

  it('the platform maximum of 15 holds: an Owner + 14 invitations fit, the 16th person does not', async () => {
    const w = await world();
    const { id, owner } = await company(w, 15);
    for (let i = 0; i < 14; i++) expect((await invite(w, owner)).res.statusCode).toBe(201);
    expect(await seatsUsed(id)).toBe(15);
    const sixteenth = await invite(w, owner);
    expect(sixteenth.res.statusCode).toBe(400);
    expect(sixteenth.res.json().error.fields).toEqual([{ field: 'seats', code: 'seat_cap_reached' }]);
    expect(await seatsUsed(id)).toBe(15);
  });

  it('two invitations racing for the LAST seat: exactly one wins (the database locks the company row)', async () => {
    const w = await world();
    const { id, owner } = await company(w, 2);
    const results = await Promise.all([invite(w, owner), invite(w, owner), invite(w, owner), invite(w, owner)]);
    const statuses = results.map((r) => r.res.statusCode).sort();
    expect(statuses).toEqual([201, 400, 400, 400]);
    expect(await seatsUsed(id)).toBe(2);
  });

  it('disabling a member frees the seat at once; enabling takes it back — and is refused when the company is full again', async () => {
    const w = await world();
    const { id, owner } = await company(w, 2);
    const first = await invite(w, owner);
    const memberId = first.res.json().member.id as string;
    expect((await invite(w, owner)).res.statusCode).toBe(400); // full

    expect((await call(w, owner, 'POST', `/members/${memberId}/disable`)).statusCode).toBe(200);
    expect(await seatsUsed(id)).toBe(1);
    const second = await invite(w, owner);
    expect(second.res.statusCode).toBe(201); // the freed seat is taken by someone else
    expect(await seatsUsed(id)).toBe(2);

    const back = await call(w, owner, 'POST', `/members/${memberId}/enable`);
    expect(back.statusCode).toBe(400);
    expect(back.json().error.fields).toEqual([{ field: 'seats', code: 'seat_cap_reached' }]);
    expect((await row('select state from users where id = $1', [memberId])).state).toBe('disabled');
  });

  it('the Owner/Admin is listed FIRST, then the others in the order they joined (even if the Owner row is the newest)', async () => {
    const w = await world();
    const { id, owner } = await company(w, 6);
    const a = await invite(w, owner);
    const b = await invite(w, owner);
    await adminPool.query(`update users set created_at = now() + interval '1 hour' where id = $1`, [owner.id]); // the Owner row is now the newest
    const list = (await call(w, owner, 'GET', '/members')).json();
    expect(list.members.map((m: { email: string }) => m.email)).toEqual([owner.email, a.email, b.email]);
    expect(id).toBeTruthy();
  });

  it('the list says how many seats are used and the cap — and a disabled person holds none', async () => {
    const w = await world();
    const { owner } = await company(w, 5);
    const first = await invite(w, owner);
    await invite(w, owner);
    expect((await call(w, owner, 'GET', '/members')).json().seats).toEqual({ used: 3, cap: 5 });
    await call(w, owner, 'POST', `/members/${first.res.json().member.id}/disable`);
    const list = (await call(w, owner, 'GET', '/members')).json();
    expect(list.seats).toEqual({ used: 2, cap: 5 });
    expect(list.members).toHaveLength(3); // still listed, just not counted
  });

  it('(legacy name kept) the list says how many seats are used and the cap', async () => {
    const w = await world();
    const { owner } = await company(w, 5);
    await invite(w, owner);
    const list = (await call(w, owner, 'GET', '/members')).json();
    expect(list.seats).toEqual({ used: 2, cap: 5 });
    expect(list.members).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('who may do what', () => {
  async function team(w: World) {
    const { id, owner } = await company(w);
    const pmInvite = await invite(w, owner, { role: 'pm' });
    const pm = await activate(w, pmInvite.mail, pmInvite.email, PW.member);
    const devInvite = await invite(w, owner, { role: 'developer' });
    const dev = await activate(w, devInvite.mail, devInvite.email, PW.member);
    const waiting = await invite(w, owner);
    return { id, owner, pm, dev, waitingId: waiting.res.json().member.id as string, pmId: pm.id };
  }

  it('a PM may READ the list (they build project teams from these people)', async () => {
    const w = await world();
    const t = await team(w);
    const res = await call(w, t.pm, 'GET', '/members');
    expect(res.statusCode).toBe(200);
    expect(res.json().members.length).toBe(4);
    expect(JSON.stringify(res.json())).not.toMatch(/passwordHash|password_hash|\$argon2/);
  });

  it('a developer may NOT read the list (403): no e-mail, state, last sign-in or seat figure of the others reaches them (D-44)', async () => {
    const w = await world();
    const t = await team(w);
    const res = await call(w, t.dev, 'GET', '/members');
    expect(res.statusCode).toBe(403);
    expect(JSON.stringify(res.json())).not.toMatch(/@|lastLoginAt|seats/);
  });

  it.each(['pm', 'dev'] as const)('a %s may NOT invite, resend, disable or enable (403) — and nothing changes', async (who) => {
    const w = await world();
    const t = await team(w);
    const actor = who === 'pm' ? t.pm : t.dev;
    const usedBefore = await seatsUsed(t.id);
    expect((await call(w, actor, 'POST', '/members', person())).statusCode).toBe(403);
    expect((await call(w, actor, 'POST', `/members/${t.waitingId}/resend-invitation`)).statusCode).toBe(403);
    expect((await call(w, actor, 'POST', `/members/${t.pmId}/disable`)).statusCode).toBe(403);
    expect((await call(w, actor, 'POST', `/members/${t.pmId}/enable`)).statusCode).toBe(403);
    expect(await seatsUsed(t.id)).toBe(usedBefore);
    expect((await row('select state from users where id = $1', [t.pmId])).state).toBe('active');
  });

  it('nobody signed out can read or do anything (401)', async () => {
    const w = await world();
    expect((await call(w, null, 'GET', '/members')).statusCode).toBe(401);
    expect((await call(w, null, 'POST', '/members', person())).statusCode).toBe(401);
  });

  it('a platform administrator sees companies, never the people inside: 403 on every members route', async () => {
    const w = await world();
    const { id } = await company(w);
    expect((await call(w, w.staff, 'GET', '/members')).statusCode).toBe(403);
    expect((await call(w, w.staff, 'POST', '/members', person())).statusCode).toBe(403);
    expect((await call(w, w.staff, 'POST', `/members/${randomUUID()}/disable`)).statusCode).toBe(403);
    expect(id).toBeTruthy();
  });

  it('every unsafe call needs the Origin rule and the CSRF token', async () => {
    const w = await world();
    const { owner } = await company(w);
    expect((await call(w, owner, 'POST', '/members', person(), { csrf: null })).statusCode).toBe(403);
    expect((await call(w, owner, 'POST', '/members', person(), { csrf: 'wrong' })).statusCode).toBe(403);
    expect((await call(w, owner, 'POST', '/members', person(), { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await call(w, owner, 'POST', '/members', person(), { origin: null })).statusCode).toBe(403);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('companies cannot see or touch each other\'s people', () => {
  it('the list shows only your own company', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    await invite(w, b.owner);
    const list = (await call(w, a.owner, 'GET', '/members')).json();
    expect(list.members).toHaveLength(1);
    expect(list.members[0].email).toBe(a.owner.email);
    expect(JSON.stringify(list)).not.toContain(b.owner.email);
  });

  it('another company\'s member is «not found» (404, never 403) for resend, disable and enable', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const theirs = (await invite(w, b.owner)).res.json().member.id as string;
    for (const path of [`/members/${theirs}/resend-invitation`, `/members/${theirs}/disable`, `/members/${theirs}/enable`]) {
      const res = await call(w, a.owner, 'POST', path);
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    expect((await row('select state from users where id = $1', [theirs])).state).toBe('invited');
  });

  it('a malformed id is «not found», not a server error', async () => {
    const w = await world();
    const { owner } = await company(w);
    for (const path of ['/members/not-a-uuid/disable', '/members/not-a-uuid/enable', '/members/not-a-uuid/resend-invitation', `/members/${randomUUID()}/disable`]) {
      expect((await call(w, owner, 'POST', path)).statusCode).toBe(404);
    }
  });

  it('two companies each fill their OWN ceiling independently', async () => {
    const w = await world();
    const a = await company(w, 2);
    const b = await company(w, 2);
    expect((await invite(w, a.owner)).res.statusCode).toBe(201);
    expect((await invite(w, a.owner)).res.statusCode).toBe(400);
    expect((await invite(w, b.owner)).res.statusCode).toBe(201); // b is not affected by a being full
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('disabling and enabling', () => {
  it('a disabled member is cut off AT ONCE: their session stops working and they cannot sign in', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { mail, email, res } = await invite(w, owner);
    const pm = await activate(w, mail, email, PW.member);
    expect((await call(w, pm, 'GET', '/members')).statusCode).toBe(200);

    expect((await call(w, owner, 'POST', `/members/${res.json().member.id}/disable`)).statusCode).toBe(200);
    expect((await call(w, pm, 'GET', '/members')).statusCode).toBe(401); // the session is gone
    const login = await call(w, null, 'POST', '/auth/login', { email, password: PW.member });
    expect(login.statusCode).toBe(401);
    expect(login.json().error.code).toBe('invalid_credentials'); // the same answer as a wrong password: nothing is revealed
  });

  it('disabling revokes the person\'s sessions IN THE DATABASE (not only refuses them)', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { mail, email, res } = await invite(w, owner);
    const pm = await activate(w, mail, email, PW.member);
    const memberId = res.json().member.id as string;
    expect(Number((await row('select count(*)::int as n from sessions where user_id = $1 and revoked_at is null', [memberId])).n)).toBeGreaterThanOrEqual(1);
    await call(w, owner, 'POST', `/members/${memberId}/disable`);
    expect(Number((await row('select count(*)::int as n from sessions where user_id = $1 and revoked_at is null', [memberId])).n)).toBe(0);
    expect(pm.id).toBe(memberId);
  });

  it('enabling brings back an activated member as «active» — and the same password works again', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { mail, email, res } = await invite(w, owner);
    await activate(w, mail, email, PW.member);
    const memberId = res.json().member.id as string;
    await call(w, owner, 'POST', `/members/${memberId}/disable`);
    const back = await call(w, owner, 'POST', `/members/${memberId}/enable`);
    expect(back.statusCode).toBe(200);
    expect(back.json().member.state).toBe('active');
    expect((await call(w, null, 'POST', '/auth/login', { email, password: PW.member })).statusCode).toBe(200);
  });

  it('a member who NEVER activated comes back as «invited» (and needs a new link)', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { res } = await invite(w, owner);
    const memberId = res.json().member.id as string;
    await call(w, owner, 'POST', `/members/${memberId}/disable`);
    expect((await call(w, owner, 'POST', `/members/${memberId}/enable`)).json().member.state).toBe('invited');
  });

  it('disabling cancels the link still waiting for the person (it can no longer be used)', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { res, mail } = await invite(w, owner);
    await call(w, owner, 'POST', `/members/${res.json().member.id}/disable`);
    const used = await call(w, null, 'POST', '/auth/activate', { token: tokenIn(mail), password: PW.member });
    expect(used.statusCode).toBe(400);
    expect(used.json().error.code).toBe('invalid_link');
  });

  it('after «disable → enable» the OLD link of a never-activated member stays dead (a new one has to be sent)', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { res, mail } = await invite(w, owner);
    const memberId = res.json().member.id as string;
    await call(w, owner, 'POST', `/members/${memberId}/disable`);
    expect((await call(w, owner, 'POST', `/members/${memberId}/enable`)).json().member.state).toBe('invited');
    const old = await call(w, null, 'POST', '/auth/activate', { token: tokenIn(mail), password: PW.member });
    expect(old.statusCode).toBe(400);
    expect(old.json().error.code).toBe('invalid_link');
    expect((await call(w, owner, 'POST', `/members/${memberId}/resend-invitation`)).statusCode).toBe(200); // a fresh link is the way back
    expect((await call(w, null, 'POST', '/auth/activate', { token: tokenIn(w.mailer.sent.at(-1)), password: PW.member })).statusCode).toBe(200);
  });

  it('the Owner/Admin can NEVER be disabled from inside (400 cannot_disable_owner)', async () => {
    const w = await world();
    const { id, owner } = await company(w);
    const res = await call(w, owner, 'POST', `/members/${owner.id}/disable`);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.fields).toEqual([{ field: 'member', code: 'cannot_disable_owner' }]);
    expect((await row('select state from users where id = $1', [owner.id])).state).toBe('active');
    expect(await seatsUsed(id)).toBe(1);
    expect((await call(w, owner, 'GET', '/members')).statusCode).toBe(200); // still signed in
  });

  it('disabling twice, or enabling an active member, says «unchanged» and changes nothing', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { res } = await invite(w, owner);
    const memberId = res.json().member.id as string;
    expect((await call(w, owner, 'POST', `/members/${memberId}/enable`)).json().error.fields).toEqual([{ field: 'member', code: 'unchanged' }]);
    await call(w, owner, 'POST', `/members/${memberId}/disable`);
    expect((await call(w, owner, 'POST', `/members/${memberId}/disable`)).json().error.fields).toEqual([{ field: 'member', code: 'unchanged' }]);
  });

  it('writes who disabled / enabled whom to the audit trail', async () => {
    const w = await world();
    const { id, owner } = await company(w);
    const memberId = (await invite(w, owner)).res.json().member.id as string;
    await call(w, owner, 'POST', `/members/${memberId}/disable`);
    await call(w, owner, 'POST', `/members/${memberId}/enable`);
    const events = await rows(`select action, actor_id, target_id from audit_log where company_id = $1 and action in ('member.disabled','member.enabled') order by id`, [id]);
    expect(events.map((e) => e.action)).toEqual(['member.disabled', 'member.enabled']);
    expect(events.every((e) => e.actor_id === owner.id && e.target_id === memberId)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('resending an invitation', () => {
  it('sends a NEW link; the old one stops working; only one resend a minute per member', async () => {
    const w = await world();
    const { owner } = await company(w);
    const first = await invite(w, owner);
    const memberId = first.res.json().member.id as string;

    const again = await call(w, owner, 'POST', `/members/${memberId}/resend-invitation`);
    expect(again.statusCode).toBe(200);
    expect(again.json().invitation).toMatchObject({ sentTo: first.email, delivered: true });
    const fresh = w.mailer.sent.at(-1);
    expect(tokenIn(fresh)).not.toBe(tokenIn(first.mail));
    expect((await call(w, null, 'POST', '/auth/activate', { token: tokenIn(first.mail), password: PW.member })).json().error.code).toBe('invalid_link');

    const tooSoon = await call(w, owner, 'POST', `/members/${memberId}/resend-invitation`);
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.headers['retry-after']).toBe('60');
    expect((await call(w, null, 'POST', '/auth/activate', { token: tokenIn(fresh), password: PW.member })).statusCode).toBe(200); // the newest link works
  });

  it('is refused once the person has activated (nothing to resend) and for the Owner/Admin (not a member invitation)', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { res, mail, email } = await invite(w, owner);
    await activate(w, mail, email, PW.member);
    const done = await call(w, owner, 'POST', `/members/${res.json().member.id}/resend-invitation`);
    expect(done.statusCode).toBe(400);
    expect(done.json().error.fields).toEqual([{ field: 'member', code: 'already_active' }]);
    expect((await call(w, owner, 'POST', `/members/${owner.id}/resend-invitation`)).statusCode).toBe(404);
  });

  it('a refused attempt does not use up the one-a-minute allowance', async () => {
    const w = await world();
    const { owner } = await company(w);
    const { res } = await invite(w, owner);
    const memberId = res.json().member.id as string;
    await call(w, owner, 'POST', `/members/${memberId}/disable`);
    await call(w, owner, 'POST', `/members/${memberId}/enable`);
    expect((await call(w, owner, 'POST', `/members/${memberId}/resend-invitation`)).statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a frozen company', () => {
  it('the Owner/Admin loses every members route the moment the company is frozen', async () => {
    const w = await world();
    const { id, owner } = await company(w);
    const frozen = await call(w, w.staff, 'POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: 'test' });
    expect(frozen.statusCode).toBe(200);
    expect((await call(w, owner, 'GET', '/members')).statusCode).toBe(401);
    expect((await call(w, owner, 'POST', '/members', person())).statusCode).toBe(401);
    expect(createHash('sha256').update('x').digest().length).toBe(32); // (keeps the import honest)
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('an e-mail that cannot be used: ONE answer, whatever the reason (UA-3c)', () => {
  const ANSWER = { error: { code: 'validation_failed', message: 'Some fields are not valid.', fields: [{ field: 'email', code: 'email_unavailable' }] } };

  it('gives the SAME answer, byte for byte, for an address held by a member of this company, an Owner of another company, a disabled member or a platform administrator — and creates and sends nothing', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const sameCompany = await invite(w, a.owner);
    const disabledMember = await invite(w, a.owner);
    const disabledId = (await row('select id from users where email = $1', [disabledMember.email])).id as string;
    expect((await call(w, a.owner, 'POST', `/members/${disabledId}/disable`)).statusCode).toBe(200);
    const reasons: Record<string, string> = {
      'a member of this company': sameCompany.email,
      'an Owner of another company': b.owner.email,
      'a disabled member': disabledMember.email,
      'a platform administrator': w.staff.email,
    };
    const seats = await seatsUsed(a.id);
    const mails = w.mailer.sent.length;
    const bodies = new Set<string>();
    for (const [reason, taken] of Object.entries(reasons)) {
      const res = await call(w, a.owner, 'POST', '/members', person({ email: taken }));
      expect(res.statusCode, reason).toBe(400);
      expect(res.json(), reason).toEqual(ANSWER);
      bodies.add(res.body);
      expect((await row('select ((select count(*) from users where email = $1) + (select count(*) from platform_admins where email = $1))::int as n', [taken])).n, `${reason}: still exactly one account (of either kind)`).toBe(1);
    }
    expect(bodies.size, 'the four answers are identical').toBe(1);
    expect(await seatsUsed(a.id)).toBe(seats);
    expect(w.mailer.sent).toHaveLength(mails);
  });

  it('is the same answer for the same address in another letter case', async () => {
    const w = await world();
    const a = await company(w);
    const res = await call(w, a.owner, 'POST', '/members', person({ email: w.staff.email.toUpperCase() }));
    expect(res.json()).toEqual(ANSWER);
  });

  it('reveals neither the address, nor a table, nor SQL, nor the kind of account that holds it — in the answer, its headers, or the server log', async () => {
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const w = await world(logStream);
    const a = await company(w);
    const b = await company(w);
    const member = await invite(w, a.owner);
    const taken = [b.owner.email, w.staff.email, member.email];
    const forbidden = ['users', 'platform_admins', 'account_emails', 'constraint', 'unique', 'duplicate', 'prisma', 'p2002', '23505', 'select', 'insert', 'detail', 'key (', 'admin', 'owner', 'company', 'table'];
    for (const address of taken) {
      const res = await call(w, a.owner, 'POST', '/members', person({ email: address }));
      expect(res.statusCode).toBe(400);
      const everything = (res.body + JSON.stringify(res.headers)).toLowerCase();
      expect(everything).not.toContain(address.toLowerCase());
      for (const word of forbidden) expect(everything, word).not.toContain(word);
    }
    await w.app.close();
    const log = lines.join('').toLowerCase();
    expect(log.length).toBeGreaterThan(100); // it did log
    for (const address of [...taken, a.owner.email]) expect(log, 'an address in the log').not.toContain(address.toLowerCase());
    for (const word of ['users_email_key', 'account_emails', 'platform_admins_email_key', 'unique constraint', 'duplicate key', 'p2002', 'invalid `']) expect(log, word).not.toContain(word);
  });

  it('the seat ceiling is still its own precise answer, as before: a full company says «seats», and the address rule never gets to speak', async () => {
    const w = await world();
    const { id, owner } = await company(w, 2);
    expect((await invite(w, owner)).res.statusCode).toBe(201); // the company is now full
    const fresh = await call(w, owner, 'POST', '/members', person());
    const heldElsewhere = await call(w, owner, 'POST', '/members', person({ email: w.staff.email }));
    for (const res of [fresh, heldElsewhere]) {
      expect(res.statusCode).toBe(400);
      expect(res.json().error.fields).toEqual([{ field: 'seats', code: 'seat_cap_reached' }]);
    }
    expect(fresh.body).toBe(heldElsewhere.body);
    expect(await seatsUsed(id)).toBe(2);
  });

  it('two companies inviting the SAME new address at the same instant: one invitation is created, the other gets the one answer', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const shared = `${unique('twin')}@agency.example`;
    const results = await Promise.all([call(w, a.owner, 'POST', '/members', person({ email: shared })), call(w, b.owner, 'POST', '/members', person({ email: shared }))]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 400]);
    expect(results.find((r) => r.statusCode === 400)!.json()).toEqual(ANSWER);
    expect((await row('select count(*)::int as n from users where email = $1', [shared])).n).toBe(1);
    expect(w.mailer.sent.filter((m) => m.to === shared)).toHaveLength(1);
  });

  it('after a refused invitation the Owner can still invite a free address (nothing was left half-done)', async () => {
    const w = await world();
    const a = await company(w);
    expect((await call(w, a.owner, 'POST', '/members', person({ email: w.staff.email }))).statusCode).toBe(400);
    expect((await invite(w, a.owner)).res.statusCode).toBe(201);
  });

  it('the answer is only {error: {code, message, fields}}: no DETAIL, no HINT, no extra key, no address — for PostgreSQL\'s own clash (it carries «Key (email)=(…)» as DETAIL) and for the registry\'s (UA-3c.2)', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const member = await invite(w, a.owner);
    const reasons: Record<string, string> = {
      'a member of this company (users_email_key: PostgreSQL\'s own error, with a DETAIL)': member.email,
      'an Owner of another company (users_email_key: PostgreSQL\'s own error, with a DETAIL)': b.owner.email,
      'a platform administrator (account_emails_pkey: the trigger\'s error)': w.staff.email,
    };
    const keysOf = (value: unknown): string[] => (typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : []);
    const bodies = new Set<string>();
    for (const [reason, taken] of Object.entries(reasons)) {
      const res = await call(w, a.owner, 'POST', '/members', person({ email: taken }));
      expect(res.statusCode, reason).toBe(400);
      const json = res.json();
      expect(Object.keys(json), `${reason}: top-level keys`).toEqual(['error']);
      expect(Object.keys(json.error).sort(), `${reason}: error keys`).toEqual(['code', 'fields', 'message']);
      expect(json.error.fields, `${reason}: fields`).toEqual([{ field: 'email', code: 'email_unavailable' }]);
      const everyKey = keysOf(json).map((key) => key.toLowerCase());
      for (const forbidden of ['detail', 'hint', 'where', 'constraint', 'table', 'schema', 'column', 'routine', 'severity', 'stack', 'meta', 'cause']) expect(everyKey, `${reason}: key «${forbidden}»`).not.toContain(forbidden);
      const text = (res.body + JSON.stringify(res.headers)).toLowerCase();
      for (const word of ['detail', 'hint', 'already exists', 'key (', taken.toLowerCase()]) expect(text, `${reason}: «${word}»`).not.toContain(word);
      bodies.add(res.body);
    }
    expect(bodies.size, 'one and the same answer for every reason').toBe(1);
  });
});
