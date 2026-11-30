import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* PR-01 end to end: clients, projects and the project team, as real HTTP on a real PostgreSQL (limited role + row-level security).
   The heart of it is the visibility / permission matrix of docs/decisions.md D-17 and D-18:
     Owner/Admin  sees every project of the company and may change any;
     PM           sees the projects they manage or belong to, changes only the ones they manage;
     developer    sees only the projects they belong to, changes none;
   and a project somebody may not see is «not found» (404), never «forbidden». */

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
const nextIp = () => `10.60.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const unique = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;
const tokenIn = (mail: Mail | undefined): string => {
  const match = mail?.text.match(/#token=([A-Za-z0-9_-]{43})/);
  if (!match) throw new Error('no link in the e-mail');
  return match[1]!;
};
const row = async (sql: string, params: unknown[] = []) => (await adminPool.query(sql, params)).rows[0];
const rows = async (sql: string, params: unknown[] = []) => (await adminPool.query(sql, params)).rows;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const keyOf = () => Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');

type App = Awaited<ReturnType<typeof buildApp>>;
type Who = { cookie: string; csrf: string; email: string; id: string; role: 'owner' | 'pm' | 'developer' };
type World = { app: App; mailer: ReturnType<typeof createMemoryMailer>; staff: Pick<Who, 'cookie' | 'csrf' | 'email' | 'id'> };
const apps: App[] = [];

async function world(): Promise<World> {
  const mailer = createMemoryMailer();
  const app = await buildApp(loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: 'silent' }), { db, passwords, mailer });
  apps.push(app);
  const email = `${unique('padmin')}@platform.example`;
  const { rows: made } = await adminPool.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Platform Admin', 'active', $2) returning id`, [email, await hashPassword(PW.admin)]);
  const login = await app.inject({ method: 'POST', url: '/platform/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: PW.admin }, remoteAddress: nextIp() });
  const token = login.cookies.find((c) => c.name === 'codr_session')!.value;
  return { app, mailer, staff: { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), email, id: made[0]!.id } };
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
function call(w: World, who: Pick<Who, 'cookie' | 'csrf'> | null, method: Method, url: string, payload?: unknown, extra: { csrf?: string | null; origin?: string | null } = {}) {
  const headers: Record<string, string> = {};
  if (extra.origin !== null) headers.origin = extra.origin ?? ORIGIN;
  if (who) headers.cookie = who.cookie;
  if (who && extra.csrf !== null) headers['x-csrf-token'] = extra.csrf ?? who.csrf;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  return w.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}), remoteAddress: nextIp() });
}

async function activate(w: World, mail: Mail | undefined, email: string, password: string, role: Who['role']): Promise<Who> {
  const res = await call(w, null, 'POST', '/auth/activate', { token: tokenIn(mail), password });
  expect(res.statusCode).toBe(200);
  const token = res.cookies.find((c) => c.name === 'codr_session')!.value;
  const id = (await row('select id from users where email = $1', [email.toLowerCase()])).id as string;
  return { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), email, id, role };
}

type Company = { id: string; owner: Who; pm1: Who; pm2: Who; dev1: Who; dev2: Who };
/** A company with an Owner/Admin, two PMs and two developers, all activated. */
async function company(w: World, seatCap = 15): Promise<Company> {
  const ownerEmail = `${unique('owner')}@agency.example`;
  const created = await call(w, w.staff, 'POST', '/platform/companies', { name: `Agency ${unique('co')}`, ownerName: 'Ayşe Tan', ownerEmail, seatCap, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'tr' });
  expect(created.statusCode).toBe(201);
  const owner = await activate(w, w.mailer.sent.at(-1), ownerEmail, PW.owner, 'owner');
  const add = async (role: 'pm' | 'developer', name: string) => {
    const email = `${unique(role)}@agency.example`;
    const res = await call(w, owner, 'POST', '/members', { name, email, role });
    expect(res.statusCode).toBe(201);
    return activate(w, w.mailer.sent.at(-1), email, PW.member, role);
  };
  const pm1 = await add('pm', 'Mert Aydın');
  const pm2 = await add('pm', 'Elif Kaya');
  const dev1 = await add('developer', 'Selin Demir');
  const dev2 = await add('developer', 'Can Yıldız');
  return { id: created.json().company.id as string, owner, pm1, pm2, dev1, dev2 };
}

const projectBody = (over: Record<string, unknown> = {}) => ({ key: keyOf(), name: `Project ${unique('p')}`, ...over });
async function newProject(w: World, who: Who, over: Record<string, unknown> = {}) {
  const res = await call(w, who, 'POST', '/projects', projectBody(over));
  expect(res.statusCode, res.body).toBe(201);
  return res.json().project as { id: string; key: string; team: { manager: { id: string }; members: Array<{ id: string }> }; canManage: boolean; status: string };
}
const idsOf = (res: { json: () => { projects: Array<{ id: string }> } }) => res.json().projects.map((p) => p.id).sort();
const sorted = (...ids: string[]) => [...ids].sort();
const fieldsOf = (res: { json: () => { error: { fields?: unknown } } }) => res.json().error.fields;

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
describe('clients (the agency\'s customers — internal records, never accounts)', () => {
  it('the Owner/Admin and a PM create and list them; the list is alphabetical with a project count', async () => {
    const w = await world();
    const c = await company(w);
    const made = await call(w, c.owner, 'POST', '/clients', { name: 'Zeta Lojistik', contactName: 'Ali Veli', contactEmail: ' Ali@ZETA.example ', note: 'Önemli müşteri' });
    expect(made.statusCode).toBe(201);
    expect(made.json().client).toMatchObject({ name: 'Zeta Lojistik', contactName: 'Ali Veli', contactEmail: 'ali@zeta.example', note: 'Önemli müşteri', projectCount: 0 });
    expect((await call(w, c.pm1, 'POST', '/clients', { name: 'Alfa Moda' })).statusCode).toBe(201);
    await newProject(w, c.pm1, { clientId: made.json().client.id });

    for (const who of [c.owner, c.pm2]) {
      const list = (await call(w, who, 'GET', '/clients')).json().clients;
      expect(list.map((x: { name: string }) => x.name)).toEqual(['Alfa Moda', 'Zeta Lojistik']);
      expect(list.find((x: { name: string }) => x.name === 'Zeta Lojistik').projectCount).toBe(1);
    }
  });

  it('a developer may neither read nor change client records (403)', async () => {
    const w = await world();
    const c = await company(w);
    const made = await call(w, c.owner, 'POST', '/clients', { name: 'Gizli Müşteri' });
    const clientId = made.json().client.id as string;
    expect((await call(w, c.dev1, 'GET', '/clients')).statusCode).toBe(403);
    expect((await call(w, c.dev1, 'POST', '/clients', { name: 'X' })).statusCode).toBe(403);
    expect((await call(w, c.dev1, 'PATCH', `/clients/${clientId}`, { name: 'Y' })).statusCode).toBe(403);
    expect((await row('select name from clients where id = $1', [clientId])).name).toBe('Gizli Müşteri');
  });

  it('edits a client (only what is sent), clears an optional field with null, and audits who changed what', async () => {
    const w = await world();
    const c = await company(w);
    const made = (await call(w, c.owner, 'POST', '/clients', { name: 'Atlas', contactName: 'Eski', note: 'Not' })).json().client;
    const res = await call(w, c.pm1, 'PATCH', `/clients/${made.id}`, { contactName: 'Yeni', note: null });
    expect(res.statusCode).toBe(200);
    expect(res.json().client).toMatchObject({ name: 'Atlas', contactName: 'Yeni', note: null });
    const audit = await row(`select actor_id, details from audit_log where company_id = $1 and action = 'client.updated'`, [c.id]);
    expect(audit.actor_id).toBe(c.pm1.id);
    expect(audit.details.changed.sort()).toEqual(['contactName', 'note']);
  });

  it('refuses a duplicate name in the same company in any letter case — but another company may use it', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    await call(w, a.owner, 'POST', '/clients', { name: 'Ortak Ad' });
    const dup = await call(w, a.pm1, 'POST', '/clients', { name: 'ORTAK AD' });
    expect(dup.statusCode).toBe(400);
    expect(fieldsOf(dup)).toEqual([{ field: 'name', code: 'name_taken' }]);
    expect((await call(w, b.owner, 'POST', '/clients', { name: 'Ortak Ad' })).statusCode).toBe(201);
  });

  it.each([
    ['an empty body', {}, [{ field: 'name', code: 'required' }]],
    ['a blank name', { name: '   ' }, [{ field: 'name', code: 'required' }]],
    ['a name over 120', { name: 'x'.repeat(121) }, [{ field: 'name', code: 'too_long' }]],
    ['a bad e-mail', { name: 'A', contactEmail: 'nonsense' }, [{ field: 'contactEmail', code: 'invalid_email' }]],
    ['a note over 1000', { name: 'A', note: 'x'.repeat(1001) }, [{ field: 'note', code: 'too_long' }]],
    ['a contact name over 120', { name: 'A', contactName: 'x'.repeat(121) }, [{ field: 'contactName', code: 'too_long' }]],
  ])('refuses %s with a precise 400', async (_label, body, fields) => {
    const w = await world();
    const c = await company(w);
    const res = await call(w, c.owner, 'POST', '/clients', body);
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual(fields);
  });

  it('refuses unknown keys, an empty PATCH, and the wrong shape', async () => {
    const w = await world();
    const c = await company(w);
    const id = (await call(w, c.owner, 'POST', '/clients', { name: 'A1' })).json().client.id as string;
    expect((await call(w, c.owner, 'POST', '/clients', { name: 'B1', companyId: randomUUID() })).statusCode).toBe(400); // a company id from the client is never accepted
    expect((await call(w, c.owner, 'PATCH', `/clients/${id}`, {})).statusCode).toBe(400);
    expect((await call(w, c.owner, 'PATCH', `/clients/${id}`, { id: randomUUID() })).statusCode).toBe(400);
    expect((await call(w, c.owner, 'POST', '/clients', [{ name: 'C1' }])).statusCode).toBe(400);
  });

  it('the list shows only your own company, and another company\'s client is «not found» to edit', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const theirs = (await call(w, b.owner, 'POST', '/clients', { name: 'Başkasının' })).json().client.id as string;
    await call(w, a.owner, 'POST', '/clients', { name: 'Benim' });
    expect((await call(w, a.owner, 'GET', '/clients')).json().clients.map((x: { name: string }) => x.name)).toEqual(['Benim']);
    const res = await call(w, a.owner, 'PATCH', `/clients/${theirs}`, { name: 'Ele geçirildi' });
    expect(res.statusCode).toBe(404);
    expect((await row('select name from clients where id = $1', [theirs])).name).toBe('Başkasının');
    expect((await call(w, a.owner, 'PATCH', '/clients/not-a-uuid', { name: 'X' })).statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('creating a project (D-18: who may, who becomes the manager)', () => {
  it('the Owner/Admin creates a draft project and, by default, manages it themselves', async () => {
    const w = await world();
    const c = await company(w);
    const client = (await call(w, c.owner, 'POST', '/clients', { name: 'Atlas Mağaza' })).json().client;
    const res = await call(w, c.owner, 'POST', '/projects', { key: 'atl', name: '  Atlas E-Ticaret ', description: ' Mağaza ', clientId: client.id, dueDate: '2027-03-15' });
    expect(res.statusCode).toBe(201);
    expect(res.json().project).toMatchObject({
      key: 'ATL', // accepted in either case, stored in capitals
      name: 'Atlas E-Ticaret',
      description: 'Mağaza',
      status: 'draft',
      client: { id: client.id, name: 'Atlas Mağaza' },
      manager: { id: c.owner.id, name: 'Ayşe Tan' },
      teamSize: 1,
      dueDate: '2027-03-15',
      publishedAt: null,
      archivedAt: null,
      canManage: true,
      createdBy: { id: c.owner.id },
    });
    expect(res.json().project.team).toMatchObject({ manager: { id: c.owner.id, role: 'owner' }, members: [] });
  });

  it('the Owner/Admin may hand a new project to a PM', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner, { managerId: c.pm1.id });
    expect(project.team.manager.id).toBe(c.pm1.id);
    expect((await row('select created_by_id from projects where id = $1', [project.id])).created_by_id).toBe(c.owner.id);
    // …and that PM now sees and manages it
    const seen = await call(w, c.pm1, 'GET', `/projects/${project.id}`);
    expect(seen.json().project.canManage).toBe(true);
  });

  it('a PM creates a project and becomes its manager; naming themselves is fine, naming someone else is forbidden', async () => {
    const w = await world();
    const c = await company(w);
    const mine = await newProject(w, c.pm1);
    expect(mine.team.manager.id).toBe(c.pm1.id);
    expect((await newProject(w, c.pm1, { managerId: c.pm1.id })).team.manager.id).toBe(c.pm1.id);
    const other = await call(w, c.pm1, 'POST', '/projects', projectBody({ managerId: c.pm2.id }));
    expect(other.statusCode).toBe(403);
    expect((await call(w, c.pm1, 'POST', '/projects', projectBody({ managerId: c.owner.id }))).statusCode).toBe(403);
  });

  it('a developer cannot create projects (403) and nothing is created', async () => {
    const w = await world();
    const c = await company(w);
    const body = projectBody();
    expect((await call(w, c.dev1, 'POST', '/projects', body)).statusCode).toBe(403);
    expect(Number((await row('select count(*)::int as n from projects where key = $1', [body.key])).n)).toBe(0);
  });

  it.each(['developer', 'disabled-pm', 'nobody', 'other-company'])('the manager must be a PM or the Owner/Admin that can still sign in: %s is refused', async (kind) => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    let managerId: string;
    if (kind === 'developer') managerId = c.dev1.id;
    else if (kind === 'nobody') managerId = randomUUID();
    else if (kind === 'other-company') managerId = other.pm1.id;
    else {
      await call(w, c.owner, 'POST', `/members/${c.pm2.id}/disable`);
      managerId = c.pm2.id;
    }
    const res = await call(w, c.owner, 'POST', '/projects', projectBody({ managerId }));
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'managerId', code: 'invalid_manager' }]);
  });

  it('the key: any case is accepted and stored in capitals; it must be 2–6 letters; it is unique per company', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    expect((await newProject(w, a.owner, { key: 'shop' })).key).toBe('SHOP');
    for (const key of ['A', 'ABCDEFG', 'A1B', 'A-B', 'ÇAB', '', '  ']) {
      const res = await call(w, a.owner, 'POST', '/projects', projectBody({ key }));
      expect(res.statusCode, key).toBe(400);
      expect(fieldsOf(res), key).toEqual([{ field: 'key', code: key.trim() === '' ? 'required' : 'invalid_key' }]);
    }
    const dup = await call(w, a.pm1, 'POST', '/projects', projectBody({ key: 'Shop' }));
    expect(dup.statusCode).toBe(400);
    expect(fieldsOf(dup)).toEqual([{ field: 'key', code: 'key_taken' }]);
    expect((await newProject(w, b.owner, { key: 'SHOP' })).key).toBe('SHOP'); // another company may use the same key
  });

  it('two people creating the same key at the same moment: exactly one wins', async () => {
    const w = await world();
    const c = await company(w);
    const key = keyOf();
    const results = await Promise.all([c.owner, c.pm1, c.pm2, c.owner].map((who) => call(w, who, 'POST', '/projects', projectBody({ key }))));
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 400, 400, 400]);
    expect(Number((await row('select count(*)::int as n from projects where company_id = $1 and key = $2', [c.id, key])).n)).toBe(1);
  });

  it('a client of ANOTHER company is not accepted (unknown_client)', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const theirs = (await call(w, b.owner, 'POST', '/clients', { name: 'Ele geçmez' })).json().client.id as string;
    const res = await call(w, a.owner, 'POST', '/projects', projectBody({ clientId: theirs }));
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'clientId', code: 'unknown_client' }]);
  });

  it.each([
    ['an empty body', {}, 400],
    ['a blank name', { key: 'ABC', name: '  ' }, 400],
    ['a name over 120', { key: 'ABC', name: 'x'.repeat(121) }, 400],
    ['a description over 2000', { key: 'ABC', name: 'N', description: 'x'.repeat(2001) }, 400],
    ['a malformed client id', { key: 'ABC', name: 'N', clientId: 'nope' }, 400],
    ['an impossible date', { key: 'ABC', name: 'N', dueDate: '2027-02-31' }, 400],
    ['an unknown key in the body (status)', { key: 'ABC', name: 'N', status: 'active' }, 400],
    ['an unknown key in the body (companyId)', { key: 'ABC', name: 'N', companyId: randomUUID() }, 400],
    ['the wrong shape', [], 400],
  ])('refuses %s', async (_label, body, status) => {
    const w = await world();
    const c = await company(w);
    const res = await call(w, c.owner, 'POST', '/projects', body);
    expect(res.statusCode).toBe(status);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('writes who created it to the audit trail', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const audit = await row(`select actor_kind, actor_id, target_id, details from audit_log where company_id = $1 and action = 'project.created'`, [c.id]);
    expect(audit).toMatchObject({ actor_kind: 'user', actor_id: c.pm1.id, target_id: project.id });
    expect(audit.details.key).toBe(project.key);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('who sees which project (D-17)', () => {
  /* P1 managed by pm1, member dev1.   P2 managed by pm2, members pm1 and dev2.   P3 managed by the Owner, members dev1 and dev2.   P4 managed by pm2 (nobody else). */
  async function scene() {
    const w = await world();
    const c = await company(w);
    const p1 = await newProject(w, c.pm1);
    const p2 = await newProject(w, c.pm2);
    const p3 = await newProject(w, c.owner);
    const p4 = await newProject(w, c.pm2);
    for (const [project, who, by] of [[p1, c.dev1, c.pm1], [p2, c.pm1, c.pm2], [p2, c.dev2, c.pm2], [p3, c.dev1, c.owner], [p3, c.dev2, c.owner]] as const) {
      expect((await call(w, by, 'POST', `/projects/${project.id}/members`, { userId: who.id })).statusCode).toBe(201);
    }
    return { w, c, p1, p2, p3, p4 };
  }

  it('the Owner/Admin sees every project of the company', async () => {
    const { w, c, p1, p2, p3, p4 } = await scene();
    expect(idsOf(await call(w, c.owner, 'GET', '/projects'))).toEqual(sorted(p1.id, p2.id, p3.id, p4.id));
  });

  it('a PM sees the projects they manage or belong to — and nothing else', async () => {
    const { w, c, p1, p2, p3, p4 } = await scene();
    expect(idsOf(await call(w, c.pm1, 'GET', '/projects'))).toEqual(sorted(p1.id, p2.id)); // manages p1, member of p2
    expect(idsOf(await call(w, c.pm2, 'GET', '/projects'))).toEqual(sorted(p2.id, p4.id));
    expect(p3.id).toBeTruthy();
  });

  it('a developer sees only the projects they are a member of', async () => {
    const { w, c, p1, p2, p3 } = await scene();
    expect(idsOf(await call(w, c.dev1, 'GET', '/projects'))).toEqual(sorted(p1.id, p3.id));
    expect(idsOf(await call(w, c.dev2, 'GET', '/projects'))).toEqual(sorted(p2.id, p3.id));
  });

  it('a project you may not see is «not found» (404) — never «forbidden» — for reading AND for every change', async () => {
    const { w, c, p1, p3, p4 } = await scene();
    for (const [who, project] of [[c.pm1, p3], [c.pm1, p4], [c.dev1, p4], [c.dev2, p1], [c.pm2, p1]] as const) {
      const id = project.id;
      for (const [method, url, body] of [
        ['GET', `/projects/${id}`, undefined],
        ['PATCH', `/projects/${id}`, { name: 'Hacked' }],
        ['POST', `/projects/${id}/archive`, undefined],
        ['POST', `/projects/${id}/members`, { userId: who.id }],
        ['DELETE', `/projects/${id}/members/${who.id}`, undefined],
      ] as const) {
        const res = await call(w, who, method, url, body);
        expect(res.statusCode, `${who.role} ${method} ${url}`).toBe(404);
        expect(res.json().error.code).toBe('not_found');
      }
    }
    expect((await row('select name from projects where id = $1', [p4.id])).name).not.toBe('Hacked');
  });

  it('a visible project says whether THIS person may change it (canManage): the Owner and the manager yes, a member no', async () => {
    const { w, c, p1, p2 } = await scene();
    const can = async (who: Who, id: string) => (await call(w, who, 'GET', `/projects/${id}`)).json().project.canManage;
    expect(await can(c.owner, p1.id)).toBe(true);
    expect(await can(c.pm1, p1.id)).toBe(true); // manager
    expect(await can(c.dev1, p1.id)).toBe(false); // member
    expect(await can(c.pm1, p2.id)).toBe(false); // a PM who is only a member
    expect(await can(c.pm2, p2.id)).toBe(true);
  });

  it('the team is part of the detail: manager and members with their roles; teamSize counts the manager', async () => {
    const { w, c, p2 } = await scene();
    const detail = (await call(w, c.dev2, 'GET', `/projects/${p2.id}`)).json().project;
    expect(detail.team.manager).toMatchObject({ id: c.pm2.id, role: 'pm' });
    expect(detail.team.members.map((m: { id: string }) => m.id).sort()).toEqual(sorted(c.pm1.id, c.dev2.id));
    expect(detail.teamSize).toBe(3);
  });

  it('a project of ANOTHER company is not found for anybody, the Owner/Admin included', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const theirs = await newProject(w, b.owner);
    expect((await call(w, a.owner, 'GET', `/projects/${theirs.id}`)).statusCode).toBe(404);
    expect((await call(w, a.owner, 'PATCH', `/projects/${theirs.id}`, { name: 'Mine now' })).statusCode).toBe(404);
    expect((await call(w, a.owner, 'POST', `/projects/${theirs.id}/archive`)).statusCode).toBe(404);
    expect(idsOf(await call(w, a.owner, 'GET', '/projects?status=all'))).toEqual([]);
    expect((await row('select name from projects where id = $1', [theirs.id])).name).not.toBe('Mine now');
  });

  it('malformed ids are «not found», not a server error', async () => {
    const w = await world();
    const c = await company(w);
    for (const [method, url, body] of [['GET', '/projects/nope', undefined], ['PATCH', '/projects/nope', { name: 'x' }], ['POST', '/projects/nope/archive', undefined], ['POST', '/projects/nope/reopen', undefined], ['POST', '/projects/nope/members', { userId: randomUUID() }], ['DELETE', `/projects/nope/members/${randomUUID()}`, undefined], [ 'GET', `/projects/${randomUUID()}`, undefined]] as const) {
      expect((await call(w, c.owner, method, url, body)).statusCode, `${method} ${url}`).toBe(404);
    }
  });

  it('the status filter: «open» (default) = draft + active; «archived»; «all»; anything else is a 400', async () => {
    const w = await world();
    const c = await company(w);
    const open = await newProject(w, c.owner);
    const old = await newProject(w, c.owner);
    await call(w, c.owner, 'POST', `/projects/${old.id}/archive`);
    expect(idsOf(await call(w, c.owner, 'GET', '/projects'))).toEqual([open.id]);
    expect(idsOf(await call(w, c.owner, 'GET', '/projects?status=open'))).toEqual([open.id]);
    expect(idsOf(await call(w, c.owner, 'GET', '/projects?status=archived'))).toEqual([old.id]);
    expect(idsOf(await call(w, c.owner, 'GET', '/projects?status=all'))).toEqual(sorted(open.id, old.id));
    expect(idsOf(await call(w, c.owner, 'GET', '/projects?status=draft'))).toEqual([open.id]);
    expect(idsOf(await call(w, c.owner, 'GET', '/projects?status=active'))).toEqual([]);
    const bad = await call(w, c.owner, 'GET', '/projects?status=deleted');
    expect(bad.statusCode).toBe(400);
    expect(fieldsOf(bad)).toEqual([{ field: 'status', code: 'invalid_value' }]);
  });

  it('a disabled person loses their projects with their session (nothing to see, nobody to ask)', async () => {
    const { w, c, p1 } = await scene();
    await call(w, c.owner, 'POST', `/members/${c.dev1.id}/disable`);
    expect((await call(w, c.dev1, 'GET', '/projects')).statusCode).toBe(401);
    expect((await call(w, c.dev1, 'GET', `/projects/${p1.id}`)).statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('changing a project (D-18: the Owner/Admin or its manager)', () => {
  it('the manager edits the details; only what changed is audited; an identical PATCH changes and audits nothing', async () => {
    const w = await world();
    const c = await company(w);
    const client = (await call(w, c.owner, 'POST', '/clients', { name: 'Müşteri' })).json().client;
    const project = await newProject(w, c.pm1, { name: 'Eski ad' });
    const res = await call(w, c.pm1, 'PATCH', `/projects/${project.id}`, { name: ' Yeni ad ', description: 'Açıklama', clientId: client.id, dueDate: '2027-06-01' });
    expect(res.statusCode).toBe(200);
    expect(res.json().project).toMatchObject({ name: 'Yeni ad', description: 'Açıklama', client: { id: client.id }, dueDate: '2027-06-01', key: project.key });
    const before = Number((await row(`select count(*)::int as n from audit_log where company_id = $1 and action = 'project.updated'`, [c.id])).n);
    expect(before).toBe(1);
    expect((await call(w, c.pm1, 'PATCH', `/projects/${project.id}`, { name: 'Yeni ad' })).statusCode).toBe(200);
    expect(Number((await row(`select count(*)::int as n from audit_log where company_id = $1 and action = 'project.updated'`, [c.id])).n)).toBe(1);
    const audit = await row(`select actor_id, details from audit_log where company_id = $1 and action = 'project.updated'`, [c.id]);
    expect(audit.actor_id).toBe(c.pm1.id);
    expect(audit.details.changed.sort()).toEqual(['clientId', 'description', 'dueDate', 'name']);
  });

  it('optional fields can be cleared with null', async () => {
    const w = await world();
    const c = await company(w);
    const client = (await call(w, c.owner, 'POST', '/clients', { name: 'Müşteri' })).json().client;
    const project = await newProject(w, c.owner, { description: 'x', clientId: client.id, dueDate: '2027-01-01' });
    const res = await call(w, c.owner, 'PATCH', `/projects/${project.id}`, { description: null, clientId: null, dueDate: null });
    expect(res.json().project).toMatchObject({ description: null, client: null, dueDate: null });
  });

  it('the Owner/Admin may change any project', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    expect((await call(w, c.owner, 'PATCH', `/projects/${project.id}`, { name: 'Sahip değiştirdi' })).statusCode).toBe(200);
  });

  it('a person who SEES a project but does not manage it gets 403 (a developer member, a PM who is only a member) — and nothing changes', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1, { name: 'Sabit' });
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.pm2.id });
    for (const who of [c.dev1, c.pm2]) {
      expect((await call(w, who, 'PATCH', `/projects/${project.id}`, { name: 'Değişti' })).statusCode, who.role).toBe(403);
      expect((await call(w, who, 'POST', `/projects/${project.id}/archive`)).statusCode, who.role).toBe(403);
      expect((await call(w, who, 'POST', `/projects/${project.id}/members`, { userId: c.dev2.id })).statusCode, who.role).toBe(403);
      expect((await call(w, who, 'DELETE', `/projects/${project.id}/members/${c.dev1.id}`)).statusCode, who.role).toBe(403);
    }
    const now = await row('select name, status from projects where id = $1', [project.id]);
    expect(now).toMatchObject({ name: 'Sabit', status: 'draft' });
    expect(Number((await row('select count(*)::int as n from project_members where project_id = $1', [project.id])).n)).toBe(2);
  });

  it('refuses an empty PATCH, unknown keys (the key and the company can never be sent) and bad values', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    const patch = (body: unknown) => call(w, c.owner, 'PATCH', `/projects/${project.id}`, body);
    expect(fieldsOf(await patch({}))).toEqual([{ field: '(body)', code: 'nothing_to_change' }]);
    expect((await patch({ key: 'NEW' })).statusCode).toBe(400);
    expect((await patch({ companyId: randomUUID() })).statusCode).toBe(400);
    expect((await patch({ status: 'active' })).statusCode).toBe(400);
    expect(fieldsOf(await patch({ name: ' ' }))).toEqual([{ field: 'name', code: 'required' }]);
    expect(fieldsOf(await patch({ dueDate: 'tomorrow' }))).toEqual([{ field: 'dueDate', code: 'invalid_date' }]);
    expect(fieldsOf(await patch({ clientId: randomUUID() }))).toEqual([{ field: 'clientId', code: 'unknown_client' }]);
    expect((await row('select key from projects where id = $1', [project.id])).key).toBe(project.key);
  });

  it('only the Owner/Admin hands a project to another manager; the new manager leaves the team; the old manager loses the project', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.pm2.id });

    expect((await call(w, c.pm1, 'PATCH', `/projects/${project.id}`, { managerId: c.pm2.id })).statusCode).toBe(403); // the manager cannot give it away
    const res = await call(w, c.owner, 'PATCH', `/projects/${project.id}`, { managerId: c.pm2.id });
    expect(res.statusCode).toBe(200);
    expect(res.json().project.team.manager.id).toBe(c.pm2.id);
    expect(res.json().project.team.members).toEqual([]); // pm2 was a member; now the manager, so no longer listed twice

    expect((await call(w, c.pm1, 'GET', `/projects/${project.id}`)).statusCode).toBe(404); // pm1 neither manages nor belongs to it any more
    expect((await call(w, c.pm2, 'PATCH', `/projects/${project.id}`, { name: 'Yeni yönetici' })).statusCode).toBe(200);
    const audit = await row(`select details from audit_log where company_id = $1 and action = 'project.manager_changed'`, [c.id]);
    expect(audit.details).toEqual({ from: c.pm1.id, to: c.pm2.id });
  });

  it.each(['developer', 'disabled pm', 'nobody'])('the new manager must be a PM or the Owner/Admin who can sign in: %s is refused', async (kind) => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    let managerId = c.dev1.id;
    if (kind === 'nobody') managerId = randomUUID();
    if (kind === 'disabled pm') {
      await call(w, c.owner, 'POST', `/members/${c.pm2.id}/disable`);
      managerId = c.pm2.id;
    }
    const res = await call(w, c.owner, 'PATCH', `/projects/${project.id}`, { managerId });
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'managerId', code: 'invalid_manager' }]);
    expect((await row('select manager_id from projects where id = $1', [project.id])).manager_id).toBe(c.owner.id);
  });

  it('an archived project cannot be edited (400 «archived»), but it can be reopened', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    await call(w, c.owner, 'POST', `/projects/${project.id}/archive`);
    const res = await call(w, c.owner, 'PATCH', `/projects/${project.id}`, { name: 'Geç kaldın' });
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'project', code: 'archived' }]);
    expect((await call(w, c.owner, 'POST', `/projects/${project.id}/reopen`)).statusCode).toBe(200);
    expect((await call(w, c.owner, 'PATCH', `/projects/${project.id}`, { name: 'Şimdi olur' })).statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the project team', () => {
  it('the manager adds and removes people; a person added sees the project, a person removed stops seeing it', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    expect((await call(w, c.dev1, 'GET', `/projects/${project.id}`)).statusCode).toBe(404);

    const added = await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    expect(added.statusCode).toBe(201);
    expect(added.json().project.team.members).toEqual([expect.objectContaining({ id: c.dev1.id, role: 'developer', name: 'Selin Demir' })]);
    expect(added.json().project.teamSize).toBe(2);
    const seen = await call(w, c.dev1, 'GET', `/projects/${project.id}`);
    expect(seen.statusCode).toBe(200);
    expect(seen.json().project.canManage).toBe(false);

    const removed = await call(w, c.pm1, 'DELETE', `/projects/${project.id}/members/${c.dev1.id}`);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().project.team.members).toEqual([]);
    expect((await call(w, c.dev1, 'GET', `/projects/${project.id}`)).statusCode).toBe(404);
  });

  it('the Owner/Admin may add anybody (a PM, a developer, themselves); each addition is audited', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    for (const who of [c.pm2, c.dev1, c.owner]) expect((await call(w, c.owner, 'POST', `/projects/${project.id}/members`, { userId: who.id })).statusCode).toBe(201);
    const events = await rows(`select actor_id, details from audit_log where company_id = $1 and action = 'project.member_added' order by id`, [c.id]);
    expect(events.map((e) => e.details.userId)).toEqual([c.pm2.id, c.dev1.id, c.owner.id]);
    expect(events.every((e) => e.actor_id === c.owner.id)).toBe(true);
  });

  it.each([
    ['the manager', (c: Company) => c.pm1.id, 'is_manager'],
    ['somebody already in the team', (c: Company) => c.dev1.id, 'already_member'],
    ['a disabled person', (c: Company) => c.dev2.id, 'member_disabled'],
    ['a person of another company', () => 'OTHER', 'unknown_user'],
    ['a person that does not exist', () => randomUUID(), 'unknown_user'],
  ])('refuses to add %s (%s)', async (_label, pick, code) => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    await call(w, c.owner, 'POST', `/members/${c.dev2.id}/disable`);
    const userId = pick(c) === 'OTHER' ? other.dev1.id : pick(c);
    const res = await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId });
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'userId', code }]);
    expect(Number((await row('select count(*)::int as n from project_members where project_id = $1', [project.id])).n)).toBe(1);
  });

  it('refuses a malformed user id, unknown keys, and an extra field', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    expect(fieldsOf(await call(w, c.owner, 'POST', `/projects/${project.id}/members`, { userId: 'nope' }))).toEqual([{ field: 'userId', code: 'invalid_id' }]);
    expect((await call(w, c.owner, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id, role: 'manager' })).statusCode).toBe(400);
    expect((await call(w, c.owner, 'POST', `/projects/${project.id}/members`, {})).statusCode).toBe(400);
  });

  it('removing somebody who is not in the team, or the manager, is «not found»', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    expect((await call(w, c.pm1, 'DELETE', `/projects/${project.id}/members/${c.dev1.id}`)).statusCode).toBe(404);
    expect((await call(w, c.pm1, 'DELETE', `/projects/${project.id}/members/${c.pm1.id}`)).statusCode).toBe(404);
    expect((await call(w, c.pm1, 'DELETE', `/projects/${project.id}/members/not-a-uuid`)).statusCode).toBe(404);
  });

  it('nobody can be added to or removed from an ARCHIVED project', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    await call(w, c.owner, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    await call(w, c.owner, 'POST', `/projects/${project.id}/archive`);
    const add = await call(w, c.owner, 'POST', `/projects/${project.id}/members`, { userId: c.dev2.id });
    expect(add.statusCode).toBe(400);
    expect(fieldsOf(add)).toEqual([{ field: 'project', code: 'archived' }]);
    expect((await call(w, c.owner, 'DELETE', `/projects/${project.id}/members/${c.dev1.id}`)).statusCode).toBe(400);
  });

  it('two people adding the same person at the same moment: one 201, the rest «already_member»', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const results = await Promise.all([c.pm1, c.owner, c.pm1, c.owner].map((who) => call(w, who, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id })));
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 400, 400, 400]);
    expect(Number((await row('select count(*)::int as n from project_members where project_id = $1', [project.id])).n)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('archiving and reopening (D-20: nothing is deleted)', () => {
  it('the manager archives; the project leaves the default list, keeps its team, and is audited', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    const res = await call(w, c.pm1, 'POST', `/projects/${project.id}/archive`);
    expect(res.statusCode).toBe(200);
    expect(res.json().project).toMatchObject({ status: 'archived', teamSize: 2 });
    expect(res.json().project.archivedAt).toEqual(expect.any(String));
    expect(idsOf(await call(w, c.pm1, 'GET', '/projects'))).toEqual([]);
    expect(idsOf(await call(w, c.dev1, 'GET', '/projects?status=archived'))).toEqual([project.id]); // the team still sees the archive
    expect((await row(`select count(*)::int as n from audit_log where company_id = $1 and action = 'project.archived' and actor_id = $2`, [c.id, c.pm1.id])).n).toBe(1);
  });

  it('reopening brings back «draft» for a project whose plan was never published, «active» for one that was', async () => {
    const w = await world();
    const c = await company(w);
    const never = await newProject(w, c.owner);
    const published = await newProject(w, c.owner);
    await adminPool.query(`update projects set status = 'active', published_at = now() where id = $1`, [published.id]); // PR-14 will do this through the API
    for (const project of [never, published]) await call(w, c.owner, 'POST', `/projects/${project.id}/archive`);
    expect((await call(w, c.owner, 'POST', `/projects/${never.id}/reopen`)).json().project).toMatchObject({ status: 'draft', archivedAt: null });
    expect((await call(w, c.owner, 'POST', `/projects/${published.id}/reopen`)).json().project).toMatchObject({ status: 'active', archivedAt: null });
  });

  it('archiving twice, or reopening a project that is not archived, says «unchanged»', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    expect(fieldsOf(await call(w, c.owner, 'POST', `/projects/${project.id}/reopen`))).toEqual([{ field: 'project', code: 'unchanged' }]);
    await call(w, c.owner, 'POST', `/projects/${project.id}/archive`);
    expect(fieldsOf(await call(w, c.owner, 'POST', `/projects/${project.id}/archive`))).toEqual([{ field: 'project', code: 'unchanged' }]);
  });

  it('a developer (even a member) and another PM cannot archive or reopen', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    expect((await call(w, c.dev1, 'POST', `/projects/${project.id}/archive`)).statusCode).toBe(403);
    expect((await call(w, c.pm2, 'POST', `/projects/${project.id}/archive`)).statusCode).toBe(404); // does not even see it
    await call(w, c.pm1, 'POST', `/projects/${project.id}/archive`);
    expect((await call(w, c.dev1, 'POST', `/projects/${project.id}/reopen`)).statusCode).toBe(403);
  });

  it('there is no way to delete a project or a client through the API', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    const client = (await call(w, c.owner, 'POST', '/clients', { name: 'Silinmez' })).json().client;
    expect((await call(w, c.owner, 'DELETE', `/projects/${project.id}`)).statusCode).toBe(404);
    expect((await call(w, c.owner, 'DELETE', `/clients/${client.id}`)).statusCode).toBe(404);
    expect(Number((await row('select count(*)::int as n from projects where id = $1', [project.id])).n)).toBe(1);
    expect(Number((await row('select count(*)::int as n from clients where id = $1', [client.id])).n)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('around the rules', () => {
  it('nobody signed out can read or do anything (401)', async () => {
    const w = await world();
    for (const [method, url, body] of [['GET', '/projects', undefined], ['POST', '/projects', projectBody()], ['GET', '/clients', undefined], ['POST', '/clients', { name: 'x' }]] as const) {
      expect((await call(w, null, method, url, body)).statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('a platform administrator sees companies, never what is inside: 403 on every clients / projects route', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    for (const [method, url, body] of [
      ['GET', '/projects', undefined],
      ['GET', `/projects/${project.id}`, undefined],
      ['POST', '/projects', projectBody()],
      ['PATCH', `/projects/${project.id}`, { name: 'x' }],
      ['POST', `/projects/${project.id}/archive`, undefined],
      ['POST', `/projects/${project.id}/members`, { userId: c.dev1.id }],
      ['GET', '/clients', undefined],
      ['POST', '/clients', { name: 'x' }],
    ] as const) {
      expect((await call(w, w.staff, method, url, body)).statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it('every unsafe call needs the Origin rule and the CSRF token', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    for (const [method, url, body] of [['POST', '/projects', projectBody()], ['PATCH', `/projects/${project.id}`, { name: 'x' }], ['POST', `/projects/${project.id}/archive`, undefined], ['POST', '/clients', { name: 'x' }], ['DELETE', `/projects/${project.id}/members/${c.dev1.id}`, undefined]] as const) {
      expect((await call(w, c.owner, method, url, body, { csrf: null })).statusCode, `${method} ${url} no csrf`).toBe(403);
      expect((await call(w, c.owner, method, url, body, { origin: 'https://evil.example' })).statusCode, `${method} ${url} bad origin`).toBe(403);
    }
    expect((await row('select name from projects where id = $1', [project.id])).name).not.toBe('x');
  });

  it('a frozen company loses every route at once', async () => {
    const w = await world();
    const c = await company(w);
    await call(w, w.staff, 'POST', `/platform/companies/${c.id}/status`, { status: 'frozen', reason: 'test' });
    expect((await call(w, c.owner, 'GET', '/projects')).statusCode).toBe(401);
    expect((await call(w, c.owner, 'POST', '/projects', projectBody())).statusCode).toBe(401);
  });

  it('the API never accepts or returns a company id on these routes (the company always comes from the session)', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    expect(JSON.stringify((await call(w, c.owner, 'GET', `/projects/${project.id}`)).json())).not.toContain(c.id);
    expect((await call(w, c.owner, 'GET', '/projects')).body).not.toContain(c.id);
    expect((await call(w, c.owner, 'GET', '/clients')).body).not.toContain(c.id);
  });
});
