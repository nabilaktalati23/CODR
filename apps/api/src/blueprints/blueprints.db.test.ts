import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* PR-07…09 end to end: the Blueprint catalogue and its COPY into a project's plan, as real HTTP on a real PostgreSQL (limited role + row-level
   security). The catalogue is for the Owner/Admin and PMs; the plan of a project is for whoever may SEE that project; applying a Blueprint is
   for the project's manager or the Owner/Admin, only on a DRAFT project with an EMPTY plan (docs/decisions.md D-21…D-23). */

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

const planOf = async (w: World, who: Who, id: string) => (await call(w, who, 'GET', `/projects/${id}/plan`)).json().plan as { modules: Array<{ id: string; key: string | null; name: string; position: number; tasks: Array<{ id: string; title: string; area: string; priority: string; acceptanceCriteria: string | null; position: number }> }>; taskCount: number };
const apply = (w: World, who: Who, id: string, blueprintKey: string) => call(w, who, 'POST', `/projects/${id}/blueprint`, { blueprintKey });
const countRows = async (table: string, projectId: string) => Number((await row(`select count(*)::int as n from ${table} where project_id = $1`, [projectId])).n);

describe('the catalogue (PR-07)', () => {
  it('the Owner/Admin and a PM see the three templates with their modules and counts, in the company\'s language', async () => {
    const w = await world();
    const c = await company(w);
    for (const who of [c.owner, c.pm1]) {
      const res = await call(w, who, 'GET', '/blueprints');
      expect(res.statusCode).toBe(200);
      const list = res.json().blueprints as Array<{ key: string; name: string; moduleCount: number; taskCount: number; modules: Array<{ key: string; name: string; taskCount: number }> }>;
      expect(list.map((b) => b.key)).toEqual(['website', 'ecommerce', 'dashboard']);
      expect(list[1]).toMatchObject({ name: 'E-ticaret sitesi', moduleCount: 5, taskCount: 15 });
      expect(list[1]!.modules[0]).toEqual({ key: 'catalog', name: 'Ürün kataloğu', taskCount: 3 });
    }
  });

  it('a template\'s detail has every module with its tasks, area, priority and acceptance criteria — for the preview', async () => {
    const w = await world();
    const c = await company(w);
    const res = await call(w, c.pm1, 'GET', '/blueprints/dashboard');
    expect(res.statusCode).toBe(200);
    const bp = res.json().blueprint;
    expect(bp).toMatchObject({ key: 'dashboard', moduleCount: 4, taskCount: 12 });
    expect(bp.modules[0].tasks[0]).toMatchObject({ key: 'login', title: 'Kullanıcı girişi', area: 'be', priority: 'high' });
    expect(bp.modules[0].tasks[0].acceptanceCriteria).toEqual(expect.any(String));
  });

  it('an unknown template is «not found»', async () => {
    const w = await world();
    const c = await company(w);
    for (const key of ['nope', '__proto__', 'constructor', 'WEBSITE']) expect((await call(w, c.owner, 'GET', `/blueprints/${key}`)).statusCode, key).toBe(404);
  });

  it('English and Arabic companies get the English text (Arabic until the copy is reviewed)', async () => {
    const w = await world();
    for (const language of ['en', 'ar']) {
      const c = await company(w);
      await adminPool.query('update companies set language = $2::language where id = $1', [c.id, language]);
      const list = (await call(w, c.owner, 'GET', '/blueprints')).json().blueprints as Array<{ name: string }>;
      expect(list[0]!.name, language).toBe('Company website');
    }
  });

  it('a developer, a platform administrator and a signed-out visitor get no catalogue', async () => {
    const w = await world();
    const c = await company(w);
    for (const url of ['/blueprints', '/blueprints/website']) {
      expect((await call(w, c.dev1, 'GET', url)).statusCode, `developer ${url}`).toBe(403);
      expect((await call(w, w.staff, 'GET', url)).statusCode, `platform ${url}`).toBe(403);
      expect((await call(w, null, 'GET', url)).statusCode, `anonymous ${url}`).toBe(401);
    }
  });
});

describe('applying a Blueprint (PR-09)', () => {
  it('the manager copies a whole template: modules and tasks, in order, in Turkish, with their provenance, and it is audited', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const res = await apply(w, c.pm1, project.id, 'ecommerce');
    expect(res.statusCode, res.body).toBe(201);
    const plan = res.json().plan as Awaited<ReturnType<typeof planOf>>;
    expect(plan.taskCount).toBe(15);
    expect(plan.modules.map((m) => m.name)).toEqual(['Ürün kataloğu', 'Sepet ve ödeme', 'Sipariş yönetimi', 'Müşteri hesapları', 'Test ve yayın']);
    expect(plan.modules.map((m) => m.position)).toEqual([0, 1, 2, 3, 4]);
    expect(plan.modules[0]!.key).toBe('ecommerce/catalog');
    expect(plan.modules[0]!.tasks).toEqual([
      expect.objectContaining({ title: 'Ürün veri modeli', area: 'db', priority: 'high', position: 0 }),
      expect.objectContaining({ title: 'Kategori ve filtreleme', area: 'be', priority: 'medium', position: 1 }),
      expect.objectContaining({ title: 'Ürün liste ve detay sayfaları', area: 'fe', priority: 'high', position: 2 }),
    ]);
    expect(plan.modules[0]!.tasks[0]!.acceptanceCriteria).toContain('geçiş betiği');
    expect(res.body).not.toContain(c.id);

    expect(await countRows('project_modules', project.id)).toBe(5);
    expect(await countRows('project_tasks', project.id)).toBe(15);
    const stored = await row(`select count(*)::int as n from project_tasks where project_id = $1 and company_id = $2 and source_key like 'ecommerce/%'`, [project.id, c.id]);
    expect(Number(stored.n)).toBe(15);
    const audit = await row(`select actor_id, details from audit_log where company_id = $1 and action = 'project.blueprint_applied'`, [c.id]);
    expect(audit.actor_id).toBe(c.pm1.id);
    expect(audit.details).toEqual({ blueprint: 'ecommerce', modules: 5, tasks: 15 });
  });

  it('the Owner/Admin may apply one to any project of the company', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    expect((await apply(w, c.owner, project.id, 'website')).statusCode).toBe(201);
    expect((await planOf(w, c.pm1, project.id)).taskCount).toBe(12);
  });

  it('a PM who is only a member, a developer member, and anybody who cannot see the project: 403 / 403 / 404 — nothing is copied', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.pm2.id });
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    expect((await apply(w, c.pm2, project.id, 'website')).statusCode).toBe(403);
    expect((await apply(w, c.dev1, project.id, 'website')).statusCode).toBe(403);
    expect((await apply(w, c.dev2, project.id, 'website')).statusCode).toBe(404);
    expect(await countRows('project_modules', project.id)).toBe(0);
  });

  it('a project of ANOTHER company is not found for everybody, the Owner/Admin included', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const theirs = await newProject(w, b.owner);
    expect((await apply(w, a.owner, theirs.id, 'website')).statusCode).toBe(404);
    expect((await call(w, a.owner, 'GET', `/projects/${theirs.id}/plan`)).statusCode).toBe(404);
    expect(await countRows('project_modules', theirs.id)).toBe(0);
  });

  it('refuses an unknown template, a malformed body and a malformed project id', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    expect(fieldsOf(await apply(w, c.owner, project.id, 'nope'))).toEqual([{ field: 'blueprintKey', code: 'unknown_blueprint' }]);
    expect((await apply(w, c.owner, project.id, '__proto__')).statusCode).toBe(400);
    for (const body of [{}, { blueprintKey: 5 }, { blueprintKey: '' }, { blueprintKey: 'x'.repeat(41) }, { blueprintKey: 'website', moduleKeys: ['a'] }, [], null]) {
      const res = await call(w, c.owner, 'POST', `/projects/${project.id}/blueprint`, body as never);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await apply(w, c.owner, 'not-a-uuid', 'website')).statusCode).toBe(404);
    expect(await countRows('project_modules', project.id)).toBe(0);
  });

  it('a plan that already has modules is never overwritten or doubled (plan_not_empty), whichever template is chosen', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    await apply(w, c.owner, project.id, 'website');
    for (const key of ['website', 'ecommerce']) {
      const res = await apply(w, c.owner, project.id, key);
      expect(res.statusCode).toBe(400);
      expect(fieldsOf(res)).toEqual([{ field: 'project', code: 'plan_not_empty' }]);
    }
    expect(await countRows('project_modules', project.id)).toBe(4);
    expect(await countRows('project_tasks', project.id)).toBe(12);
  });

  it('an archived project refuses it (archived); after reopening it works; a PUBLISHED project refuses it (plan_locked)', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    await call(w, c.owner, 'POST', `/projects/${project.id}/archive`);
    expect(fieldsOf(await apply(w, c.owner, project.id, 'website'))).toEqual([{ field: 'project', code: 'archived' }]);
    await call(w, c.owner, 'POST', `/projects/${project.id}/reopen`);
    expect((await apply(w, c.owner, project.id, 'website')).statusCode).toBe(201);

    const live = await newProject(w, c.owner);
    await adminPool.query(`update projects set status = 'active', published_at = now() where id = $1`, [live.id]); // PR-14 will do this through the API
    expect(fieldsOf(await apply(w, c.owner, live.id, 'website'))).toEqual([{ field: 'project', code: 'plan_locked' }]);
    expect(await countRows('project_modules', live.id)).toBe(0);
  });

  it('four people applying DIFFERENT templates at the same moment: exactly one wins and the plan is that template only', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const picks: Array<[Who, string]> = [[c.pm1, 'website'], [c.owner, 'ecommerce'], [c.pm1, 'dashboard'], [c.owner, 'website']];
    const results = await Promise.all(picks.map(([who, key]) => apply(w, who, project.id, key)));
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 400, 400, 400]);
    const winner = results.findIndex((r) => r.statusCode === 201);
    const expected = { website: [4, 12], ecommerce: [5, 15], dashboard: [4, 12] }[picks[winner]![1] as 'website'];
    expect([await countRows('project_modules', project.id), await countRows('project_tasks', project.id)]).toEqual(expected);
    for (const r of results.filter((x) => x.statusCode === 400)) expect(fieldsOf(r)).toEqual([{ field: 'project', code: 'plan_not_empty' }]);
  });

  it('a copy is independent: changing one project\'s rows changes neither another project nor the template', async () => {
    const w = await world();
    const c = await company(w);
    const one = await newProject(w, c.owner);
    const two = await newProject(w, c.owner);
    await apply(w, c.owner, one.id, 'ecommerce');
    await apply(w, c.owner, two.id, 'ecommerce');
    const a = await planOf(w, c.owner, one.id);
    const b = await planOf(w, c.owner, two.id);
    expect(a.modules.map((m) => m.id).some((id) => b.modules.map((m) => m.id).includes(id))).toBe(false);
    await adminPool.query(`update project_tasks set title = 'CHANGED' where id = $1`, [a.modules[0]!.tasks[0]!.id]);
    expect((await planOf(w, c.owner, two.id)).modules[0]!.tasks[0]!.title).toBe('Ürün veri modeli');
    const bp = (await call(w, c.owner, 'GET', '/blueprints/ecommerce')).json().blueprint;
    expect(bp.modules[0].tasks[0].title).toBe('Ürün veri modeli');
  });

  it('an English company gets the English text copied', async () => {
    const w = await world();
    const c = await company(w);
    await adminPool.query(`update companies set language = 'en' where id = $1`, [c.id]);
    const project = await newProject(w, c.owner);
    const plan = (await apply(w, c.owner, project.id, 'website')).json().plan as Awaited<ReturnType<typeof planOf>>;
    expect(plan.modules[0]!.name).toBe('Design and content');
    expect(plan.modules[0]!.tasks[0]!.title).toBe('Page structure and wireframes');
  });

  it('every unsafe call needs the Origin rule and the CSRF token; a frozen company is locked out; a platform administrator gets 403', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    const body = { blueprintKey: 'website' };
    expect((await call(w, c.owner, 'POST', `/projects/${project.id}/blueprint`, body, { csrf: null })).statusCode).toBe(403);
    expect((await call(w, c.owner, 'POST', `/projects/${project.id}/blueprint`, body, { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await call(w, w.staff, 'POST', `/projects/${project.id}/blueprint`, body)).statusCode).toBe(403);
    expect(await countRows('project_modules', project.id)).toBe(0);
    await call(w, w.staff, 'POST', `/platform/companies/${c.id}/status`, { status: 'frozen', reason: 'test' });
    expect((await apply(w, c.owner, project.id, 'website')).statusCode).toBe(401);
  });
});

describe('reading a project\'s plan', () => {
  it('is empty for a new project, and visible to exactly the people who may see the project', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    expect(await planOf(w, c.pm1, project.id)).toEqual({ modules: [], taskCount: 0, version: null });
    await apply(w, c.pm1, project.id, 'website');
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    for (const who of [c.owner, c.pm1, c.dev1]) expect((await planOf(w, who, project.id)).taskCount, who.role).toBe(12);
    for (const who of [c.pm2, c.dev2]) expect((await call(w, who, 'GET', `/projects/${project.id}/plan`)).statusCode, who.role).toBe(404);
    expect((await call(w, w.staff, 'GET', `/projects/${project.id}/plan`)).statusCode).toBe(403);
    expect((await call(w, null, 'GET', `/projects/${project.id}/plan`)).statusCode).toBe(401);
    expect((await call(w, c.owner, 'GET', '/projects/not-a-uuid/plan')).statusCode).toBe(404);
  });
});
