import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* PR-16: the projects area as a whole. The TWO ways to plan a project (a whole Blueprint, or single modules one by one) work end to end —
   copy, edit the copy, assign, publish, work the board — and the templates and the module catalogue are NEVER changed by any of it. */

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

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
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

const fieldsOf = (res: { json: () => { error: { fields?: unknown } } }) => res.json().error.fields;
type PlanShape = { modules: Array<{ id: string; key: string | null; name: string; tasks: Array<{ id: string; title: string; assignee: { id: string } | null; acceptanceCriteria: string | null }> }>; taskCount: number; version: { number: number } | null };
const planOf = async (w: World, who: Pick<Who, 'cookie' | 'csrf'>, id: string) => (await call(w, who, 'GET', `/projects/${id}/plan`)).json().plan as PlanShape;
const blueprint = async (w: World, who: Pick<Who, 'cookie' | 'csrf'>, key: string) => JSON.stringify((await call(w, who, 'GET', `/blueprints/${key}`)).json().blueprint);
const catalogue = async (w: World, who: Pick<Who, 'cookie' | 'csrf'>) => JSON.stringify((await call(w, who, 'GET', '/modules')).json().modules);

/** Gives every task of the plan acceptance criteria (the templates already have them) and one assignee, then publishes. */
async function finish(w: World, c: Company, projectId: string, assignee: Who) {
  for (const t of (await planOf(w, c.pm1, projectId)).modules.flatMap((m) => m.tasks)) {
    const body: Record<string, unknown> = { assigneeId: assignee.id };
    if (!t.acceptanceCriteria) body.acceptanceCriteria = 'Kabul koşulu';
    expect((await call(w, c.pm1, 'PATCH', `/projects/${projectId}/tasks/${t.id}`, body)).statusCode).toBe(200);
  }
  return call(w, c.pm1, 'POST', `/projects/${projectId}/publish`);
}

describe('the two ways to plan a project, end to end (PR-16)', () => {
  it('MODE 1 — a whole Blueprint: copy → edit the copy → assign → publish → work the board → approve', async () => {
    const w = await world();
    const c = await company(w);
    const before = await blueprint(w, c.pm1, 'website');
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/blueprint`, { blueprintKey: 'website' })).statusCode).toBe(201);

    // the copy is the project's own: change it freely
    const copy = await planOf(w, c.pm1, project.id);
    expect(copy.taskCount).toBe(12);
    const first = copy.modules[0]!.tasks[0]!;
    expect((await call(w, c.pm1, 'PATCH', `/projects/${project.id}/tasks/${first.id}`, { title: 'Başlığı değiştirdim' })).statusCode).toBe(200);
    expect((await call(w, c.pm1, 'DELETE', `/projects/${project.id}/modules/${copy.modules[3]!.id}`)).statusCode).toBe(200);
    expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { catalogueKey: 'extra/auth' })).statusCode).toBe(201);

    // …and the template never notices
    expect(await blueprint(w, c.pm1, 'website')).toBe(before);

    const published = await finish(w, c, project.id, c.dev1);
    expect(published.statusCode, published.body).toBe(200);
    expect(published.json().plan.version.number).toBe(1);
    expect(published.json().plan.taskCount).toBe(12);

    const board = (await call(w, c.dev1, 'GET', `/projects/${project.id}/tasks`)).json().board;
    expect(board.state).toBe('open');
    const mine = board.tasks.find((t: { title: string }) => t.title === 'Başlığı değiştirdim');
    expect(mine.moves).toEqual([{ to: 'in_progress', reasonRequired: false }]);
    for (const [who, to] of [[c.dev1, 'in_progress'], [c.dev1, 'in_review'], [c.pm1, 'done']] as const) expect((await call(w, who, 'POST', `/projects/${project.id}/tasks/${mine.id}/status`, { to })).statusCode, to).toBe(200);
    expect(await blueprint(w, c.pm1, 'website')).toBe(before); // still untouched after the whole life of the project
  });

  it('MODE 2 — single modules one by one: add → add → custom module and task → assign → publish → work the board', async () => {
    const w = await world();
    const c = await company(w);
    const before = await catalogue(w, c.pm1);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
    for (const key of ['extra/auth', 'ecommerce/catalog']) expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { catalogueKey: key })).statusCode).toBe(201);
    const custom = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'Özel iş' })).json().plan.modules.at(-1).id as string;
    expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/modules/${custom}/tasks`, { title: 'Elle yazılmış', area: 'fe', priority: 'high' })).statusCode).toBe(201);

    const plan = await planOf(w, c.pm1, project.id);
    expect(plan.modules.map((m) => m.name)).toEqual(['Kimlik doğrulama', 'Ürün kataloğu', 'Özel iş']);
    expect(plan.modules.map((m) => m.key)).toEqual(['extra/auth', 'ecommerce/catalog', null]);
    expect(await catalogue(w, c.pm1)).toBe(before);

    // an unfinished plan cannot be published: the custom task has no criteria and nobody is assigned yet
    expect(fieldsOf(await call(w, c.pm1, 'POST', `/projects/${project.id}/publish`))).toEqual([{ field: 'plan', code: 'incomplete' }]);
    const res = await finish(w, c, project.id, c.dev1);
    expect(res.statusCode, res.body).toBe(200);
    const board = (await call(w, c.pm1, 'GET', `/projects/${project.id}/tasks`)).json().board;
    expect(board.tasks).toHaveLength(7);
    expect(board.tasks.every((t: { status: string; assignee: { id: string } }) => t.status === 'todo' && t.assignee.id === c.dev1.id)).toBe(true);
    expect(await catalogue(w, c.pm1)).toBe(before);
  });

  it('the two modes can be mixed: a Blueprint first, then single modules on top of it', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/blueprint`, { blueprintKey: 'dashboard' });
    expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { catalogueKey: 'extra/notifications' })).statusCode).toBe(201);
    const plan = await planOf(w, c.pm1, project.id);
    expect(plan.modules).toHaveLength(5);
    expect(plan.taskCount).toBe(15);
    // a Blueprint is only ever applied to an EMPTY plan, so it cannot be stacked on top of a modules-first plan either
    const other = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${other.id}/modules`, { catalogueKey: 'extra/auth' });
    expect(fieldsOf(await call(w, c.pm1, 'POST', `/projects/${other.id}/blueprint`, { blueprintKey: 'website' }))).toEqual([{ field: 'project', code: 'plan_not_empty' }]);
  });

  it('every template and every catalogue module can be copied, published and worked — and none of them is ever changed', async () => {
    const w = await world();
    const c = await company(w);
    const templates = JSON.stringify(((await call(w, c.pm1, 'GET', '/blueprints')).json().blueprints as Array<{ key: string }>).map((b) => b.key));
    expect(templates).toBe(JSON.stringify(['website', 'ecommerce', 'dashboard']));
    const snapshots = await Promise.all(['website', 'ecommerce', 'dashboard'].map((k) => blueprint(w, c.pm1, k)));
    const modules = await catalogue(w, c.pm1);
    for (const key of ['website', 'ecommerce', 'dashboard']) {
      const project = await newProject(w, c.pm1);
      expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/blueprint`, { blueprintKey: key })).statusCode, key).toBe(201);
      const res = await finish(w, c, project.id, c.pm1);
      expect(res.statusCode, `${key}: ${res.body}`).toBe(200);
    }
    const everyModule = (await call(w, c.pm1, 'GET', '/modules')).json().modules as Array<{ key: string; taskCount: number }>;
    const project = await newProject(w, c.owner);
    for (const m of everyModule) expect((await call(w, c.owner, 'POST', `/projects/${project.id}/modules`, { catalogueKey: m.key })).statusCode, m.key).toBe(201);
    expect((await planOf(w, c.owner, project.id)).taskCount).toBe(everyModule.reduce((n, m) => n + m.taskCount, 0));
    expect(await Promise.all(['website', 'ecommerce', 'dashboard'].map((k) => blueprint(w, c.pm1, k)))).toEqual(snapshots);
    expect(await catalogue(w, c.pm1)).toBe(modules);
  });

  it('the same template copied into two projects gives two independent plans', async () => {
    const w = await world();
    const c = await company(w);
    const one = await newProject(w, c.pm1);
    const two = await newProject(w, c.pm1);
    for (const p of [one, two]) await call(w, c.pm1, 'POST', `/projects/${p.id}/blueprint`, { blueprintKey: 'ecommerce' });
    const a = await planOf(w, c.pm1, one.id);
    const b = await planOf(w, c.pm1, two.id);
    expect(a.modules.map((m) => m.id).some((id) => b.modules.map((m) => m.id).includes(id))).toBe(false);
    await call(w, c.pm1, 'DELETE', `/projects/${one.id}/modules/${a.modules[0]!.id}`);
    expect((await planOf(w, c.pm1, one.id)).modules).toHaveLength(4);
    expect((await planOf(w, c.pm1, two.id)).modules).toHaveLength(5);
  });
});
