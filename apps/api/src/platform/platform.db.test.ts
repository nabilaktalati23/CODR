import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createDatabase, type Database } from '../db/database.js';

/* The platform administrator API, end to end: real HTTP into the real app, real PostgreSQL, limited role + row-level security. */

const ORIGIN = 'http://localhost:5173';
const PW = { admin: 'Platform-Passphrase-5021', owner: 'Company-Owner-Passphrase-5022' };

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let db: Database;
let passwords: PasswordService;
let app: Awaited<ReturnType<typeof buildApp>>;
let mailer: ReturnType<typeof createMemoryMailer>;
let session: { cookie: string; csrf: string; adminId: string };
let ownerSession: { cookie: string; csrf: string };
let ipCounter = 0;
const nextIp = () => `10.30.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const unique = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;

async function loginPlatform(): Promise<{ cookie: string; csrf: string; adminId: string }> {
  const email = `${unique('padmin')}@platform.example`;
  const { rows } = await admin.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Platform Admin', 'active', $2) returning id`, [email, await hashPassword(PW.admin)]);
  const res = await app.inject({ method: 'POST', url: '/platform/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: PW.admin }, remoteAddress: nextIp() });
  const token = res.cookies.find((c) => c.name === 'codr_session')!.value;
  return { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), adminId: rows[0]!.id };
}

type Who = { cookie: string; csrf: string } | null;
function call(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, who: Who = session, extra: Record<string, string> = {}) {
  return app.inject({
    method,
    url,
    headers: { origin: ORIGIN, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}), ...(payload !== undefined ? { 'content-type': 'application/json' } : {}), ...extra },
    ...(payload !== undefined ? { payload: payload as object } : {}),
    remoteAddress: nextIp(),
  });
}

const newCompany = (over: Record<string, unknown> = {}) => ({
  name: `Agency ${unique('co')}`,
  ownerName: 'Ayşe Tan',
  ownerEmail: `${unique('owner')}@agency.example`,
  seatCap: 10,
  subscriptionStart: '2026-11-01',
  subscriptionEnd: '2027-11-01',
  language: 'tr',
  ...over,
});
const count = async (sql: string, params: unknown[] = []) => (await admin.query<{ n: number }>(`select count(*)::int as n from (${sql}) t`, params)).rows[0]!.n;
const companiesCount = () => count('select 1 from companies');

async function memberOf(companyId: string, role: string, state = 'active'): Promise<{ id: string; email: string }> {
  const email = `${unique(role)}@staff.example`;
  const { rows } = await admin.query<{ id: string }>(
    `insert into users (company_id, email, name, role, state, password_hash) values ($1,$2,$3,$4::user_role,$5::account_state,$6) returning id`,
    [companyId, email, `${role} person`, role, state, state === 'active' ? await hashPassword(PW.owner) : null],
  );
  return { id: rows[0]!.id, email };
}

beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  db = createDatabase(must('TEST_DATABASE_URL'));
  passwords = await createPasswordService();
  mailer = createMemoryMailer();
  app = await buildApp(loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: 'silent' }), { db, passwords, mailer });
  session = await loginPlatform();
  // a company Owner with a live session, to prove that no company role can use the platform API
  const created = (await call('POST', '/platform/companies', newCompany())).json().company as { id: string };
  const email = `${unique('realowner')}@agency.example`;
  await admin.query(`update users set email = $1, state = 'active', password_hash = $2 where company_id = $3 and role = 'owner'`, [email, await hashPassword(PW.owner), created.id]);
  const res = await app.inject({ method: 'POST', url: '/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: PW.owner }, remoteAddress: nextIp() });
  const token = res.cookies.find((c) => c.name === 'codr_session')!.value;
  ownerSession = { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token) };
});

afterAll(async () => {
  await app.close();
  await db.close();
  await admin.end();
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('who may use the platform API', () => {
  const ROUTES: Array<['GET' | 'POST' | 'PATCH', string, unknown?]> = [
    ['GET', '/platform/overview'],
    ['GET', '/platform/companies'],
    ['GET', `/platform/companies/${randomUUID()}`],
    ['POST', '/platform/companies', {}],
    ['PATCH', `/platform/companies/${randomUUID()}`, { name: 'x' }],
    ['POST', `/platform/companies/${randomUUID()}/status`, { status: 'frozen', reason: 'x' }],
    ['GET', '/platform/audit'],
  ];

  it.each(ROUTES)('%s %s needs a session (401)', async (method, url, payload) => {
    expect((await call(method, url, payload, null)).statusCode).toBe(401);
  });

  it.each(ROUTES)('%s %s is forbidden to a company Owner (403)', async (method, url, payload) => {
    const res = await call(method, url, payload, ownerSession);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('forbidden');
  });

  it('refuses changes without the CSRF token or from another origin', async () => {
    const body = newCompany();
    const before = await companiesCount();
    expect((await call('POST', '/platform/companies', body, { cookie: session.cookie, csrf: 'wrong' })).json().error.code).toBe('bad_csrf_token');
    expect((await call('POST', '/platform/companies', body, session, { origin: 'http://evil.example' })).json().error.code).toBe('bad_origin');
    expect(await companiesCount()).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('create a company with its first Owner/Admin', () => {
  it('creates both, returns the list shape, and writes the audit entry in the same transaction', async () => {
    const body = newCompany({ ownerEmail: `  ${unique('Mixed')}@Agency.EXAMPLE ` });
    const res = await call('POST', '/platform/companies', body);
    expect(res.statusCode).toBe(201);
    const company = res.json().company;
    expect(company).toMatchObject({ name: body.name, status: 'active', subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', seatCap: 10, seatsUsed: 1, language: 'tr', statusReason: null });
    expect(company.owner).toEqual({ name: 'Ayşe Tan', email: (body.ownerEmail as string).trim().toLowerCase(), state: 'invited' });
    expect(company.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.stringify(res.json())).not.toMatch(/hash|password|token/i);

    const owners = await admin.query(`select role, state, password_hash from users where company_id = $1`, [company.id]);
    expect(owners.rows).toEqual([{ role: 'owner', state: 'invited', password_hash: null }]); // no password exists until the person activates
    const audit = await admin.query(`select actor_kind, actor_id, company_id, details from audit_log where action = 'company.created' and company_id = $1`, [company.id]);
    expect(audit.rows).toEqual([{ actor_kind: 'platform_admin', actor_id: session.adminId, company_id: company.id, details: { seatCap: 10, language: 'tr' } }]);
  });

  it.each([1, 7, 15])('accepts a seat cap of %i', async (seatCap) => {
    expect((await call('POST', '/platform/companies', newCompany({ seatCap }))).statusCode).toBe(201);
  });

  it('refuses invalid input with the SAME field codes the web app already translates, and creates nothing', async () => {
    const before = await companiesCount();
    const codes = async (over: Record<string, unknown>) => {
      const res = await call('POST', '/platform/companies', newCompany(over));
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
      return (res.json().error.fields as Array<{ field: string; code: string }>).map((f) => `${f.field}:${f.code}`);
    };
    for (const cap of [0, -1, 16, 100, 2.5]) expect(await codes({ seatCap: cap }), String(cap)).toEqual(['seatCap:seat_cap_range']);
    expect(await codes({ name: '   ' })).toEqual(['name:required']);
    expect(await codes({ ownerName: '' })).toEqual(['ownerName:required']);
    expect(await codes({ name: 'N'.repeat(121) })).toEqual(['name:too_long']);
    expect(await codes({ ownerEmail: '' })).toEqual(['ownerEmail:required']);
    for (const bad of ['ali', 'ali@', 'ali@x', '@x.example', 'a li@x.example']) expect(await codes({ ownerEmail: bad }), bad).toEqual(['ownerEmail:invalid_email']);
    expect(await codes({ subscriptionStart: '2026-13-01' })).toEqual(['subscriptionStart:invalid_date']);
    expect(await codes({ subscriptionEnd: '2027-02-30' })).toEqual(['subscriptionEnd:invalid_date']);
    expect(await codes({ subscriptionEnd: '06.11.2027' })).toEqual(['subscriptionEnd:invalid_date']);
    expect(await codes({ subscriptionStart: '2027-11-01', subscriptionEnd: '2027-11-01' })).toEqual(['subscriptionEnd:date_order']);
    expect(await codes({ subscriptionStart: '2028-01-01' })).toEqual(['subscriptionEnd:date_order']);
    expect(await codes({ name: '', seatCap: 99, subscriptionEnd: '2020-01-01' })).toEqual(['name:required', 'seatCap:seat_cap_range', 'subscriptionEnd:date_order']);
    expect(await companiesCount()).toBe(before);
  });

  it('refuses a wrong SHAPE: wrong types, unknown language, and fields a client must never set', async () => {
    const before = await companiesCount();
    for (const over of [{ seatCap: '5' }, { seatCap: null }, { name: 5 }, { language: 'de' }, { status: 'frozen' }, { id: randomUUID() }, { seatsUsed: 0 }, { owner: { role: 'owner' } }]) {
      const res = await call('POST', '/platform/companies', newCompany(over));
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
    for (const payload of [[], 'text', null]) expect((await call('POST', '/platform/companies', payload as unknown)).statusCode).toBeGreaterThanOrEqual(400);
    expect(await companiesCount()).toBe(before);
  });

  it('refuses an Owner e-mail that already belongs to someone, in any letter case — and creates no company', async () => {
    const first = newCompany();
    expect((await call('POST', '/platform/companies', first)).statusCode).toBe(201);
    const before = await companiesCount();
    const again = await call('POST', '/platform/companies', newCompany({ ownerEmail: (first.ownerEmail as string).toUpperCase() }));
    expect(again.statusCode).toBe(400);
    expect(again.json().error.fields).toEqual([{ field: 'ownerEmail', code: 'email_unavailable' }]);
    expect(await companiesCount()).toBe(before); // the company was rolled back with the failed owner
  });

  it('two simultaneous requests with the same Owner e-mail: exactly one wins', async () => {
    const body = newCompany();
    const results = await Promise.all([call('POST', '/platform/companies', body), call('POST', '/platform/companies', { ...body, name: 'Twin' })]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 400]);
    expect(await count('select 1 from users where email = $1', [body.ownerEmail])).toBe(1);
  });

  it('keeps Turkish and Arabic names intact', async () => {
    const res = await call('POST', '/platform/companies', newCompany({ name: 'Şişli Yazılım · شركة النيل', ownerName: 'نور حداد', language: 'ar' }));
    expect(res.json().company).toMatchObject({ name: 'Şişli Yazılım · شركة النيل', owner: { name: 'نور حداد' }, language: 'ar' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('list, details and overview', () => {
  it('lists companies newest first with the REAL seat usage, and exposes only the Owner, never the staff', async () => {
    const created = (await call('POST', '/platform/companies', newCompany({ seatCap: 5 }))).json().company;
    const pm = await memberOf(created.id, 'pm');
    const dev = await memberOf(created.id, 'developer', 'invited');
    await memberOf(created.id, 'developer', 'disabled'); // frees its seat: not counted

    const list = (await call('GET', '/platform/companies')).json();
    expect(list.companies[0].id).toBe(created.id); // newest first
    const mine = list.companies.find((c: { id: string }) => c.id === created.id);
    expect(mine.seatsUsed).toBe(3); // owner + pm + invited developer
    expect(mine.seatCap).toBe(5);
    const text = JSON.stringify(list);
    for (const staff of [pm.email, dev.email]) expect(text).not.toContain(staff);
  });

  it('shows one company, 404 for an unknown or malformed id', async () => {
    const created = (await call('POST', '/platform/companies', newCompany())).json().company;
    expect((await call('GET', `/platform/companies/${created.id}`)).json().company).toEqual(created);
    for (const id of [randomUUID(), 'not-a-uuid', '1', "' or 1=1 --"]) {
      const res = await call('GET', `/platform/companies/${encodeURIComponent(id)}`);
      expect(res.statusCode, id).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
  });

  it('the overview agrees with the database: counts by status, seats, owners not activated, subscriptions ending soon', async () => {
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const start = new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10);
    const ending = (await call('POST', '/platform/companies', newCompany({ name: 'Ends soon', subscriptionStart: start, subscriptionEnd: soon }))).json().company;
    const frozenOne = (await call('POST', '/platform/companies', newCompany({ name: 'Frozen but ends soon', subscriptionStart: start, subscriptionEnd: soon }))).json().company;
    await call('POST', `/platform/companies/${frozenOne.id}/status`, { status: 'frozen', reason: 'test' });

    const o = (await call('GET', '/platform/overview')).json();
    const sql = (await admin.query(`select count(*)::int total, count(*) filter (where status='active')::int active, count(*) filter (where status='frozen')::int frozen, count(*) filter (where status='expired')::int expired, coalesce(sum(seat_cap),0)::int capacity from companies`)).rows[0];
    const used = (await admin.query(`select count(*)::int n from users where state <> 'disabled'`)).rows[0].n;
    const invited = (await admin.query(`select count(*)::int n from users where role = 'owner' and state = 'invited'`)).rows[0].n;
    expect(o.companies).toEqual({ total: sql.total, active: sql.active, frozen: sql.frozen, expired: sql.expired });
    expect(o.seats).toEqual({ used, capacity: sql.capacity });
    expect(o.ownersNotActivated).toBe(invited);
    const soonIds = o.endingSoon.map((c: { id: string }) => c.id);
    expect(soonIds).toContain(ending.id);
    expect(soonIds).not.toContain(frozenOne.id); // only ACTIVE subscriptions are «ending soon»
    expect(o.endingSoon.find((c: { id: string }) => c.id === ending.id).daysLeft).toBeGreaterThanOrEqual(9);
    expect(o.endingSoon.length).toBeLessThanOrEqual(10);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('edit a company', () => {
  async function fresh(over: Record<string, unknown> = {}) {
    return (await call('POST', '/platform/companies', newCompany(over))).json().company as { id: string; name: string };
  }

  it('changes the given fields only, and audits exactly what changed (no values)', async () => {
    const c = await fresh({ seatCap: 5 });
    const res = await call('PATCH', `/platform/companies/${c.id}`, { name: 'Renamed Co', seatCap: 8, language: 'en' });
    expect(res.statusCode).toBe(200);
    expect(res.json().company).toMatchObject({ id: c.id, name: 'Renamed Co', seatCap: 8, language: 'en', subscriptionEnd: '2027-11-01', status: 'active' });
    const audit = await admin.query(`select details from audit_log where company_id = $1 and action = 'company.updated'`, [c.id]);
    expect(audit.rows).toEqual([{ details: { changed: ['name', 'seatCap', 'language'] } }]);
  });

  it('writes no audit entry when nothing really changed', async () => {
    const c = await fresh({ seatCap: 6 });
    await call('PATCH', `/platform/companies/${c.id}`, { seatCap: 6, name: c.name });
    expect(await count(`select 1 from audit_log where company_id = $1 and action = 'company.updated'`, [c.id])).toBe(0);
  });

  it('checks the dates against the stored ones (move only the end, or only the start)', async () => {
    const c = await fresh();
    const bad = await call('PATCH', `/platform/companies/${c.id}`, { subscriptionEnd: '2026-10-01' }); // before the stored start 2026-11-01
    expect(bad.json().error.fields).toEqual([{ field: 'subscriptionEnd', code: 'date_order' }]);
    expect((await call('PATCH', `/platform/companies/${c.id}`, { subscriptionStart: '2028-01-01' })).json().error.fields).toEqual([{ field: 'subscriptionEnd', code: 'date_order' }]);
    expect((await call('PATCH', `/platform/companies/${c.id}`, { subscriptionEnd: '2028-06-30' })).statusCode).toBe(200);
  });

  it('refuses a cap below the members it already has (the database trigger, translated), and above 15', async () => {
    const c = await fresh({ seatCap: 5 });
    await memberOf(c.id, 'pm');
    await memberOf(c.id, 'developer');
    const low = await call('PATCH', `/platform/companies/${c.id}`, { seatCap: 2 });
    expect(low.statusCode).toBe(400);
    expect(low.json().error.fields).toEqual([{ field: 'seatCap', code: 'seat_cap_below_members' }]);
    expect((await call('PATCH', `/platform/companies/${c.id}`, { seatCap: 16 })).json().error.fields).toEqual([{ field: 'seatCap', code: 'seat_cap_range' }]);
    expect((await call('PATCH', `/platform/companies/${c.id}`, { seatCap: 3 })).statusCode).toBe(200); // exactly the 3 members
  });

  it('cannot set the status, the id or anything else through PATCH, and an empty patch is refused', async () => {
    const c = await fresh();
    for (const payload of [{ status: 'frozen' }, { id: randomUUID() }, { owner: {} }, { seatsUsed: 0 }, { ownerEmail: 'x@y.example' }, {}]) {
      const res = await call('PATCH', `/platform/companies/${c.id}`, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await call('GET', `/platform/companies/${c.id}`)).json().company.status).toBe('active');
  });

  it('404 for an unknown company', async () => {
    expect((await call('PATCH', `/platform/companies/${randomUUID()}`, { name: 'x' })).statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('freeze, expire and re-activate', () => {
  async function companyWithSignedInOwner() {
    const created = (await call('POST', '/platform/companies', newCompany())).json().company as { id: string };
    const email = `${unique('frozen-owner')}@agency.example`;
    await admin.query(`update users set email = $1, state = 'active', password_hash = $2 where company_id = $3 and role = 'owner'`, [email, await hashPassword(PW.owner), created.id]);
    const login = () => app.inject({ method: 'POST', url: '/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: PW.owner }, remoteAddress: nextIp() });
    const res = await login();
    const token = res.cookies.find((c) => c.name === 'codr_session')!.value;
    return { id: created.id, token, login, email };
  }
  const me = (token: string) => app.inject({ method: 'GET', url: '/auth/session', headers: { cookie: `codr_session=${token}` } });

  it('FREEZING ends every session at once, blocks login (after the right password), and records who, why and when', async () => {
    const { id, token, login } = await companyWithSignedInOwner();
    const bystander = ownerSession.cookie.split('=')[1]!;
    expect((await me(token)).statusCode).toBe(200);

    const res = await call('POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: '  Subscription not renewed  ' });
    expect(res.statusCode).toBe(200);
    expect(res.json().company).toMatchObject({ status: 'frozen', statusReason: 'Subscription not renewed' });
    expect(Date.now() - new Date(res.json().company.statusChangedAt).getTime()).toBeLessThan(10_000);

    expect((await me(token)).statusCode).toBe(401); // the live session died immediately
    const blocked = await login();
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('company_unavailable');
    expect((await me(bystander)).statusCode).toBe(200); // another company is untouched

    const audit = await admin.query(`select actor_id, details from audit_log where company_id = $1 and action = 'company.status_changed'`, [id]);
    expect(audit.rows).toEqual([{ actor_id: session.adminId, details: { from: 'active', to: 'frozen', reason: 'Subscription not renewed' } }]);
  });

  it('RE-ACTIVATING lets people sign in again, but the old sessions stay dead', async () => {
    const { id, token, login } = await companyWithSignedInOwner();
    await call('POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: 'test' });
    const res = await call('POST', `/platform/companies/${id}/status`, { status: 'active' });
    expect(res.json().company).toMatchObject({ status: 'active', statusReason: null });
    expect((await me(token)).statusCode).toBe(401);
    expect((await login()).statusCode).toBe(200);
  });

  it('marking a company EXPIRED behaves like freezing', async () => {
    const { id, token } = await companyWithSignedInOwner();
    expect((await call('POST', `/platform/companies/${id}/status`, { status: 'expired', reason: 'Ended on 2026-11-01' })).json().company.status).toBe('expired');
    expect((await me(token)).statusCode).toBe(401);
  });

  it('needs a reason to freeze or expire (not to re-activate), within 500 characters', async () => {
    const { id } = await companyWithSignedInOwner();
    for (const payload of [{ status: 'frozen' }, { status: 'frozen', reason: '   ' }, { status: 'expired', reason: '' }]) {
      const res = await call('POST', `/platform/companies/${id}/status`, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().error.fields).toEqual([{ field: 'reason', code: 'required' }]);
    }
    expect((await call('POST', `/platform/companies/${id}/status`, { status: 'frozen', reason: 'x'.repeat(501) })).json().error.fields).toEqual([{ field: 'reason', code: 'too_long' }]);
    expect((await call('GET', `/platform/companies/${id}`)).json().company.status).toBe('active');
  });

  it('refuses a status that is not one of the three, a same-status change, and extra fields', async () => {
    const { id } = await companyWithSignedInOwner();
    for (const payload of [{ status: 'paused', reason: 'x' }, { status: 'active' }, { reason: 'x' }, { status: 'frozen', reason: 'x', seatCap: 1 }]) {
      expect((await call('POST', `/platform/companies/${id}/status`, payload)).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await call('POST', `/platform/companies/${randomUUID()}/status`, { status: 'frozen', reason: 'x' })).statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('audit log API', () => {
  it('lists newest first, filters by company and action, and pages', async () => {
    const c = (await call('POST', '/platform/companies', newCompany())).json().company as { id: string };
    await call('PATCH', `/platform/companies/${c.id}`, { name: 'Audit target' });
    await call('POST', `/platform/companies/${c.id}/status`, { status: 'frozen', reason: 'because' });

    const all = (await call('GET', `/platform/audit?companyId=${c.id}`)).json();
    expect(all.items.map((i: { action: string }) => i.action)).toEqual(['company.status_changed', 'company.updated', 'invitation.sent', 'company.created']);
    expect(all.items[0]).toMatchObject({ actorKind: 'platform_admin', actorId: session.adminId, companyId: c.id, targetKind: 'company', targetId: c.id });
    expect(typeof all.items[0].id).toBe('string');

    const only = (await call('GET', `/platform/audit?companyId=${c.id}&action=company.updated`)).json();
    expect(only.items).toHaveLength(1);

    const page1 = (await call('GET', `/platform/audit?companyId=${c.id}&limit=2`)).json();
    expect(page1.items).toHaveLength(2);
    expect(page1.nextBefore).toBe(page1.items[1].id);
    const page2 = (await call('GET', `/platform/audit?companyId=${c.id}&limit=2&before=${page1.nextBefore}`)).json();
    expect(page2.items.map((i: { action: string }) => i.action)).toEqual(['invitation.sent', 'company.created']);
    expect(page2.nextBefore).toBeNull();
  });

  it('answers an empty list (not an error) for an unknown or malformed company, and rejects bad paging', async () => {
    expect((await call('GET', `/platform/audit?companyId=${randomUUID()}`)).json().items).toEqual([]);
    expect((await call('GET', '/platform/audit?companyId=not-a-uuid')).json().items).toEqual([]);
    for (const q of ['limit=0', 'limit=101', 'limit=x', 'before=abc', 'before=-1']) expect((await call('GET', `/platform/audit?${q}`)).statusCode, q).toBe(400);
  });

  it('never lists what happens INSIDE a company (clients, projects, plans, tasks, delivery, releases): the platform sees companies, not their work — not even when asked by action', async () => {
    const c = (await call('POST', '/platform/companies', newCompany())).json().company as { id: string };
    for (const action of ['task.status_changed', 'project.created', 'plan.task_added', 'release.published', 'delivery.item_ticked', 'client.created']) {
      await admin.query(`insert into audit_log (actor_kind, company_id, action, target_kind, details) values ('user', $1, $2, 'project', '{"taskId":"x"}')`, [c.id, action]);
    }
    expect(await count('select 1 from audit_log where company_id = $1', [c.id])).toBe(8); // they ARE in the log …
    const all = (await call('GET', `/platform/audit?companyId=${c.id}&limit=100`)).json();
    expect(all.items.map((i: { action: string }) => i.action).sort()).toEqual(['company.created', 'invitation.sent']); // … and still invisible to the platform
    const everything = JSON.stringify((await call('GET', '/platform/audit?limit=100')).json());
    expect(everything).not.toMatch(/task.status_changed|project.created|plan.task_added|release.published|delivery.item_ticked|client.created/);
    for (const action of ['task.status_changed', 'release.published', 'client.created']) expect((await call('GET', `/platform/audit?companyId=${c.id}&action=${action}`)).json().items).toEqual([]);
  });

  it('never contains a password, token or e-mail address', async () => {
    const owner = `${unique('secretcheck')}@agency.example`;
    await call('POST', '/platform/companies', newCompany({ ownerEmail: owner }));
    const text = JSON.stringify((await call('GET', '/platform/audit?limit=100')).json());
    for (const forbidden of [owner, PW.admin, PW.owner, 'argon2', session.cookie.split('=')[1]!]) expect(text).not.toContain(forbidden);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('seat counts function (what the list relies on)', () => {
  it('returns COUNTS only, equal to the real numbers, to the platform scope', async () => {
    const c = (await call('POST', '/platform/companies', newCompany())).json().company as { id: string };
    await memberOf(c.id, 'pm');
    const rows = await db.run({ scope: 'platform', adminId: session.adminId }, (tx) => tx.$queryRaw<Array<{ company_id: string; used: number }>>`select company_id, used from platform_seat_counts()`);
    expect(rows.find((r) => r.company_id === c.id)?.used).toBe(2);
    expect(Object.keys(rows[0]!).sort()).toEqual(['company_id', 'used']);
  });

  it('refuses every other scope, and no scope at all', async () => {
    const attempt = (context: Parameters<Database['run']>[0]) => db.run(context, (tx) => tx.$queryRaw`select * from platform_seat_counts()`);
    await expect(attempt({ scope: 'tenant', companyId: randomUUID() })).rejects.toThrow(/platform_scope_required/);
    await expect(attempt({ scope: 'maintenance' })).rejects.toThrow(/platform_scope_required/);
    await expect(attempt({ scope: 'auth', email: 'a@b.example' })).rejects.toThrow(/platform_scope_required/);
    const bare = createDatabaseNoContext();
    await expect(bare()).rejects.toThrow(/platform_scope_required|permission/i);
  });
});

function createDatabaseNoContext() {
  return async () => {
    const pool = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 1 });
    try {
      await pool.query('select * from platform_seat_counts()');
    } finally {
      await pool.end();
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('an Owner e-mail that cannot be used: ONE answer, whatever the reason (UA-3c)', () => {
  const ANSWER = { error: { code: 'validation_failed', message: 'Some fields are not valid.', fields: [{ field: 'ownerEmail', code: 'email_unavailable' }] } };
  const users = () => count('select 1 from users');

  async function aPlatformAdmin(): Promise<string> {
    const email = `${unique('other-padmin')}@platform.example`;
    await admin.query(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Another Admin', 'active', $2)`, [email, await hashPassword(PW.admin)]);
    return email;
  }

  it('gives the SAME answer, byte for byte, for an address held by a platform administrator, a member of any company, a disabled member or another Owner — and creates and sends nothing', async () => {
    const first = newCompany();
    const created = (await call('POST', '/platform/companies', first)).json().company as { id: string };
    const anotherOwner = first.ownerEmail as string;
    const member = await memberOf(created.id, 'developer', 'invited');
    const disabled = await memberOf(created.id, 'developer', 'disabled');
    const reasons: Record<string, string> = { 'a platform administrator': await aPlatformAdmin(), 'a member of a company': member.email, 'a disabled member': disabled.email, 'another Owner': anotherOwner };

    const companiesBefore = await companiesCount();
    const usersBefore = await users();
    const mailsBefore = mailer.sent.length;
    const bodies = new Set<string>();
    for (const [reason, taken] of Object.entries(reasons)) {
      for (const spelling of [taken, taken.toUpperCase()]) {
        const res = await call('POST', '/platform/companies', newCompany({ ownerEmail: spelling }));
        expect(res.statusCode, reason).toBe(400);
        expect(res.json(), reason).toEqual(ANSWER);
        bodies.add(res.body);
      }
    }
    expect(bodies.size, 'all the answers are identical').toBe(1);
    expect(await companiesCount()).toBe(companiesBefore); // the company was rolled back with the failed Owner
    expect(await users()).toBe(usersBefore);
    expect(mailer.sent).toHaveLength(mailsBefore); // no activation link went anywhere
  });

  it('reveals neither the address, nor a table, nor SQL, nor the kind of account that holds it — in the answer, its headers, or the server log', async () => {
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const logged = await buildApp(loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: 'info' }), { db, passwords, mailer, logStream });
    try {
      const first = newCompany();
      const created = (await call('POST', '/platform/companies', first)).json().company as { id: string };
      const taken = [await aPlatformAdmin(), (await memberOf(created.id, 'pm')).email, first.ownerEmail as string];
      const forbidden = ['users', 'platform_admins', 'account_emails', 'constraint', 'unique', 'duplicate', 'prisma', 'p2002', '23505', 'select', 'insert', 'detail', 'key (', 'table'];
      for (const address of taken) {
        const res = await logged.inject({
          method: 'POST',
          url: '/platform/companies',
          headers: { origin: ORIGIN, cookie: session.cookie, 'x-csrf-token': session.csrf, 'content-type': 'application/json' },
          payload: newCompany({ ownerEmail: address }),
          remoteAddress: nextIp(),
        });
        expect(res.statusCode).toBe(400);
        const everything = (res.body + JSON.stringify(res.headers)).toLowerCase();
        expect(everything).not.toContain(address.toLowerCase());
        for (const word of forbidden) expect(everything, word).not.toContain(word);
      }
    } finally {
      await logged.close();
    }
    const log = lines.join('').toLowerCase();
    expect(log.length).toBeGreaterThan(100);
    for (const word of ['users_email_key', 'account_emails', 'platform_admins_email_key', 'unique constraint', 'duplicate key', 'p2002', 'invalid `']) expect(log, word).not.toContain(word);
    expect(log).not.toMatch(/[a-z0-9._+-]+@(agency|staff|platform)\.example/); // no address of this test in the log
  });

  it('other rules keep their own precise answers, unchanged: the cap, the dates, the format', async () => {
    const tooSmall = await call('POST', '/platform/companies', newCompany({ seatCap: 0 }));
    expect(tooSmall.json().error.fields).toEqual([{ field: 'seatCap', code: 'seat_cap_range' }]);
    const badMail = await call('POST', '/platform/companies', newCompany({ ownerEmail: 'not-an-address' }));
    expect(badMail.json().error.fields).toEqual([{ field: 'ownerEmail', code: 'invalid_email' }]);
    const dates = await call('POST', '/platform/companies', newCompany({ subscriptionStart: '2027-11-01', subscriptionEnd: '2026-11-01' }));
    expect(dates.json().error.fields[0]).toMatchObject({ code: 'date_order' });
  });

  it('after a refused company, the same Owner address can still be used by a company that succeeds with a different address (nothing was left half-done)', async () => {
    const taken = await aPlatformAdmin();
    expect((await call('POST', '/platform/companies', newCompany({ ownerEmail: taken }))).statusCode).toBe(400);
    expect((await call('POST', '/platform/companies', newCompany())).statusCode).toBe(201);
  });

  it('a refused Owner leaves no company, no Owner, no invitation, no audit entry, no registry row and no e-mail — for every reason (UA-3c.2)', async () => {
    const first = newCompany();
    const created = (await call('POST', '/platform/companies', first)).json().company as { id: string };
    const reasons: Record<string, string> = {
      'a platform administrator (the registry account_emails)': await aPlatformAdmin(),
      'a member of a company (users_email_key)': (await memberOf(created.id, 'pm')).email,
      'a disabled member (users_email_key)': (await memberOf(created.id, 'developer', 'disabled')).email,
      'another Owner (users_email_key)': first.ownerEmail as string,
    };
    const snapshot = async () => {
      await app.background.settled(); // nothing may still be running after an earlier request while we count
      return {
        companies: await companiesCount(),
        users: await users(),
        invitations: await count('select 1 from invitations'),
        audit: await count('select 1 from audit_log'),
        registry: await count('select 1 from account_emails'),
        mails: mailer.sent.length,
      };
    };
    const before = await snapshot();
    for (const [reason, taken] of Object.entries(reasons)) {
      for (const spelling of [taken, taken.toUpperCase()]) {
        const res = await call('POST', '/platform/companies', newCompany({ ownerEmail: spelling }));
        expect(res.json(), `${reason}: the answer`).toEqual(ANSWER);
      }
      expect(await snapshot(), `${reason}: nothing was left behind`).toEqual(before);
    }
  });

  it('the answer is only {error: {code, message, fields}}: no DETAIL, no HINT, no extra key, no address — for PostgreSQL\'s own clash (it carries «Key (email)=(…)» as DETAIL) and for the registry\'s (UA-3c.2)', async () => {
    const first = newCompany();
    const created = (await call('POST', '/platform/companies', first)).json().company as { id: string };
    const reasons: Record<string, string> = {
      'another Owner (users_email_key: PostgreSQL\'s own error, with a DETAIL)': first.ownerEmail as string,
      'a member of a company (users_email_key: PostgreSQL\'s own error, with a DETAIL)': (await memberOf(created.id, 'pm')).email,
      'a platform administrator (account_emails_pkey: the trigger\'s error)': await aPlatformAdmin(),
    };
    const keysOf = (value: unknown): string[] => (typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : []);
    const bodies = new Set<string>();
    for (const [reason, taken] of Object.entries(reasons)) {
      const res = await call('POST', '/platform/companies', newCompany({ ownerEmail: taken }));
      expect(res.statusCode, reason).toBe(400);
      const json = res.json();
      expect(Object.keys(json), `${reason}: top-level keys`).toEqual(['error']);
      expect(Object.keys(json.error).sort(), `${reason}: error keys`).toEqual(['code', 'fields', 'message']);
      expect(json.error.fields, `${reason}: fields`).toEqual([{ field: 'ownerEmail', code: 'email_unavailable' }]);
      const everyKey = keysOf(json).map((key) => key.toLowerCase());
      for (const forbidden of ['detail', 'hint', 'where', 'constraint', 'table', 'schema', 'column', 'routine', 'severity', 'stack', 'meta', 'cause']) expect(everyKey, `${reason}: key «${forbidden}»`).not.toContain(forbidden);
      const text = (res.body + JSON.stringify(res.headers)).toLowerCase();
      for (const word of ['detail', 'hint', 'already exists', 'key (', taken.toLowerCase()]) expect(text, `${reason}: «${word}»`).not.toContain(word);
      bodies.add(res.body);
    }
    expect(bodies.size, 'one and the same answer for every reason').toBe(1);
  });
});
