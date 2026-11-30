import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* PR-10…PR-14 end to end: the catalogue of single modules, the plan editor (modules, tasks, order), dependencies, manual assignment and
   PUBLISHING a plan, as real HTTP on a real PostgreSQL (limited role + row-level security). Only the project's manager or the Owner/Admin
   edit, only while the project is a draft; the database refuses the same things on its own (docs/decisions.md D-24…D-27). */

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

type Plan = { modules: Array<{ id: string; key: string | null; name: string; description: string | null; position: number; tasks: Array<{ id: string; title: string; description: string | null; priority: string; area: string; acceptanceCriteria: string | null; position: number; assignee: { id: string; name: string } | null; dependsOn: string[] }> }>; taskCount: number; version: { number: number; publishedAt: string; publishedBy: { id: string; name: string } } | null };
const getPlan = async (w: World, who: Who, id: string) => (await call(w, who, 'GET', `/projects/${id}/plan`)).json().plan as Plan;
const send = (w: World, who: Pick<Who, 'cookie' | 'csrf'> | null, method: Method, url: string, body?: unknown) => call(w, who, method, url, body);
const planFrom = (res: { json: () => { plan: Plan } }) => res.json().plan;
const countRows = async (table: string, projectId: string) => Number((await row(`select count(*)::int as n from ${table} where project_id = $1`, [projectId])).n);
const auditCount = async (companyId: string, action: string) => Number((await row(`select count(*)::int as n from audit_log where company_id = $1 and action = $2`, [companyId, action])).n);
const taskBody = (over: Record<string, unknown> = {}) => ({ title: 'Giriş ekranı', area: 'fe', ...over });

/** A project of pm1 with dev1 on the team, and one module holding three tasks: A, B, C. */
async function scene(w: World, c: Company) {
  const project = await newProject(w, c.pm1);
  await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: c.dev1.id });
  const added = await send(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'Çekirdek' });
  expect(added.statusCode, added.body).toBe(201);
  const moduleId = planFrom(added).modules[0]!.id;
  for (const title of ['A', 'B', 'C']) expect((await send(w, c.pm1, 'POST', `/projects/${project.id}/modules/${moduleId}/tasks`, taskBody({ title }))).statusCode).toBe(201);
  const plan = await getPlan(w, c.pm1, project.id);
  const [a, b, cc] = plan.modules[0]!.tasks.map((t) => t.id) as [string, string, string];
  return { project, moduleId, a, b, c: cc };
}
/** Makes every task complete (criteria + assignee) so the plan can be published. */
async function complete(w: World, c: Company, projectId: string) {
  const plan = await getPlan(w, c.pm1, projectId);
  for (const t of plan.modules.flatMap((m) => m.tasks)) {
    expect((await send(w, c.pm1, 'PATCH', `/projects/${projectId}/tasks/${t.id}`, { acceptanceCriteria: 'Kabul koşulu', assigneeId: c.dev1.id })).statusCode).toBe(200);
  }
}

describe('the catalogue of single modules (PR-10)', () => {
  it('the Owner/Admin and PMs see every module with its group, its tasks and counts, in the company\'s language', async () => {
    const w = await world();
    const c = await company(w);
    for (const who of [c.owner, c.pm1]) {
      const res = await send(w, who, 'GET', '/modules');
      expect(res.statusCode).toBe(200);
      const list = res.json().modules as Array<{ key: string; group: string; name: string; taskCount: number; tasks: Array<{ title: string; area: string; priority: string }> }>;
      expect(list).toHaveLength(19);
      expect(list[0]).toMatchObject({ key: 'website/design', group: 'Kurumsal web sitesi', name: 'Tasarım ve içerik', taskCount: 3 });
      const auth = list.find((m) => m.key === 'extra/auth')!;
      expect(auth).toMatchObject({ group: 'Ek modüller', name: 'Kimlik doğrulama' });
      expect(auth.tasks[0]).toMatchObject({ area: 'be', priority: 'high' });
    }
    await adminPool.query(`update companies set language = 'en' where id = $1`, [c.id]);
    expect(((await send(w, c.owner, 'GET', '/modules')).json().modules as Array<{ name: string }>)[0]!.name).toBe('Design and content');
  });

  it('a developer, a platform administrator and a signed-out visitor get nothing', async () => {
    const w = await world();
    const c = await company(w);
    expect((await send(w, c.dev1, 'GET', '/modules')).statusCode).toBe(403);
    expect((await send(w, w.staff, 'GET', '/modules')).statusCode).toBe(403);
    expect((await send(w, null, 'GET', '/modules')).statusCode).toBe(401);
  });
});

describe('modules of a plan (PR-11)', () => {
  it('adds one from the catalogue (with its tasks, provenance and Turkish text) at the end, and a custom empty one by name', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const a = await send(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { catalogueKey: 'extra/auth' });
    expect(a.statusCode).toBe(201);
    const b = await send(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: ' Özel iş ', description: 'Açıklama' });
    const plan = planFrom(b);
    expect(plan.modules.map((m) => [m.name, m.position, m.key])).toEqual([['Kimlik doğrulama', 0, 'extra/auth'], ['Özel iş', 1, null]]);
    expect(plan.modules[0]!.tasks.map((t) => t.title)).toEqual(['Giriş ve oturum yönetimi', 'Parola sıfırlama', 'Giriş ve kayıt ekranları']);
    expect(plan.modules[1]).toMatchObject({ description: 'Açıklama', tasks: [] });
    expect(Number((await row(`select count(*)::int as n from project_tasks where project_id = $1 and source_key like 'extra/auth/%'`, [project.id])).n)).toBe(3);
    expect(await auditCount(c.id, 'plan.module_added')).toBe(2);
    // a catalogue module added LATER goes to the end too (not to the front)
    const third = planFrom(await send(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { catalogueKey: 'extra/deploy' }));
    expect(third.modules.map((m) => [m.name, m.position])).toEqual([['Kimlik doğrulama', 0], ['Özel iş', 1], ['Dağıtım ve izleme', 2]]);
  });

  it('refuses an unknown catalogue key, both or neither, a blank name and unknown keys', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const add = (body: unknown) => send(w, c.pm1, 'POST', `/projects/${project.id}/modules`, body);
    expect(fieldsOf(await add({ catalogueKey: 'nope' }))).toEqual([{ field: 'catalogueKey', code: 'unknown_module' }]);
    expect(fieldsOf(await add({ catalogueKey: '__proto__' }))).toEqual([{ field: 'catalogueKey', code: 'unknown_module' }]);
    expect(fieldsOf(await add({}))).toEqual([{ field: '(body)', code: 'choose_one' }]);
    expect(fieldsOf(await add({ catalogueKey: 'extra/auth', name: 'x' }))).toEqual([{ field: '(body)', code: 'choose_one' }]);
    expect(fieldsOf(await add({ name: '  ' }))).toEqual([{ field: 'name', code: 'required' }]);
    expect((await add({ name: 'A', projectId: randomUUID() })).statusCode).toBe(400);
    expect(await countRows('project_modules', project.id)).toBe(0);
  });

  it('only the manager or the Owner/Admin edits: a member PM / developer 403, somebody who cannot see the project 404', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/members`, { userId: c.pm2.id });
    for (const who of [c.dev1, c.pm2]) {
      expect((await send(w, who, 'POST', `/projects/${s.project.id}/modules`, { name: 'X' })).statusCode, who.role).toBe(403);
      expect((await send(w, who, 'PATCH', `/projects/${s.project.id}/modules/${s.moduleId}`, { name: 'X' })).statusCode, who.role).toBe(403);
      expect((await send(w, who, 'DELETE', `/projects/${s.project.id}/tasks/${s.a}`)).statusCode, who.role).toBe(403);
    }
    expect((await send(w, c.dev2, 'POST', `/projects/${s.project.id}/modules`, { name: 'X' })).statusCode).toBe(404);
    expect((await send(w, c.owner, 'POST', `/projects/${s.project.id}/modules`, { name: 'Sahip ekledi' })).statusCode).toBe(201);
    expect((await getPlan(w, c.pm1, s.project.id)).modules.map((m) => m.name)).toEqual(['Çekirdek', 'Sahip ekledi']);
  });

  it('renames and clears the description; only what changed is audited; an identical patch audits nothing', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const url = `/projects/${s.project.id}/modules/${s.moduleId}`;
    expect(planFrom(await send(w, c.pm1, 'PATCH', url, { name: ' Yeni ad ', description: 'd' })).modules[0]).toMatchObject({ name: 'Yeni ad', description: 'd' });
    expect(planFrom(await send(w, c.pm1, 'PATCH', url, { description: null })).modules[0]!.description).toBeNull();
    const before = await auditCount(c.id, 'plan.module_updated');
    expect((await send(w, c.pm1, 'PATCH', url, { name: 'Yeni ad' })).statusCode).toBe(200);
    expect(await auditCount(c.id, 'plan.module_updated')).toBe(before);
    expect(fieldsOf(await send(w, c.pm1, 'PATCH', url, {}))).toEqual([{ field: '(body)', code: 'nothing_to_change' }]);
  });

  it('moves a module up or down (they swap); at the edge it says so', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const ids: string[] = [];
    for (const name of ['M1', 'M2', 'M3']) ids.push(planFrom(await send(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name })).modules.at(-1)!.id);
    const move = (id: string, direction: string) => send(w, c.pm1, 'POST', `/projects/${project.id}/modules/${id}/move`, { direction });
    expect(planFrom(await move(ids[2]!, 'up')).modules.map((m) => m.name)).toEqual(['M1', 'M3', 'M2']);
    expect(planFrom(await move(ids[0]!, 'down')).modules.map((m) => m.name)).toEqual(['M3', 'M1', 'M2']);
    expect(fieldsOf(await move(ids[2]!, 'up'))).toEqual([{ field: 'direction', code: 'at_edge' }]); // M3 is first now
    expect(fieldsOf(await move(ids[1]!, 'down'))).toEqual([{ field: 'direction', code: 'at_edge' }]); // M2 is last now
    expect((await move(ids[0]!, 'sideways')).statusCode).toBe(400);
    // the order is stored, not left to a tie-break: every module keeps its own position
    expect(Number((await row('select count(distinct position)::int as n from project_modules where project_id = $1', [project.id])).n)).toBe(3);
  });

  it('removes a module with its tasks and every dependency that pointed at them', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const other = planFrom(await send(w, c.pm1, 'POST', `/projects/${s.project.id}/modules`, { name: 'Başka' })).modules[1]!.id;
    const outside = planFrom(await send(w, c.pm1, 'POST', `/projects/${s.project.id}/modules/${other}/tasks`, taskBody({ title: 'Dış' }))).modules[1]!.tasks[0]!.id;
    await send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${outside}/dependencies`, { dependsOn: [s.a, s.b] });
    await send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${s.c}/dependencies`, { dependsOn: [s.a] });
    const res = await send(w, c.pm1, 'DELETE', `/projects/${s.project.id}/modules/${s.moduleId}`);
    expect(res.statusCode).toBe(200);
    const plan = planFrom(res);
    expect(plan.modules.map((m) => m.name)).toEqual(['Başka']);
    expect(plan.modules[0]!.tasks[0]!.dependsOn).toEqual([]);
    expect(await countRows('project_tasks', s.project.id)).toBe(1);
    expect(await countRows('project_task_dependencies', s.project.id)).toBe(0);
    expect((await row(`select details from audit_log where company_id = $1 and action = 'plan.module_removed'`, [c.id])).details).toMatchObject({ tasks: 3 });
  });

  it('a module of ANOTHER project (even of the same company) or a malformed id is «not found»', async () => {
    const w = await world();
    const c = await company(w);
    const one = await scene(w, c);
    const two = await scene(w, c);
    for (const [method, url, body] of [
      ['PATCH', `/projects/${one.project.id}/modules/${two.moduleId}`, { name: 'x' }],
      ['POST', `/projects/${one.project.id}/modules/${two.moduleId}/move`, { direction: 'up' }],
      ['DELETE', `/projects/${one.project.id}/modules/${two.moduleId}`, undefined],
      ['POST', `/projects/${one.project.id}/modules/${two.moduleId}/tasks`, taskBody()],
      ['DELETE', `/projects/${one.project.id}/modules/not-a-uuid`, undefined],
    ] as const) expect((await send(w, c.pm1, method, url, body)).statusCode, `${method} ${url}`).toBe(404);
    expect(await countRows('project_modules', two.project.id)).toBe(1);
  });

  it('a plan holds at most 40 modules', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.owner);
    for (let n = 0; n < 40; n += 1) expect((await send(w, c.owner, 'POST', `/projects/${project.id}/modules`, { name: `M${n}` })).statusCode).toBe(201);
    expect(fieldsOf(await send(w, c.owner, 'POST', `/projects/${project.id}/modules`, { name: 'one more' }))).toEqual([{ field: 'project', code: 'too_many_modules' }]);
  });
});

describe('tasks of a plan (PR-12)', () => {
  it('adds a task (defaults: medium priority, no description / criteria / assignee) at the end of its module', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const plan = planFrom(await send(w, c.pm1, 'POST', `/projects/${s.project.id}/modules/${s.moduleId}/tasks`, { title: '  Yeni görev ', area: 'db', priority: 'high', description: ' d ', acceptanceCriteria: ' ok ' }));
    const tasks = plan.modules[0]!.tasks;
    expect(tasks.map((t) => t.title)).toEqual(['A', 'B', 'C', 'Yeni görev']);
    expect(tasks[3]).toMatchObject({ area: 'db', priority: 'high', description: 'd', acceptanceCriteria: 'ok', assignee: null, dependsOn: [], position: 3 });
    expect(tasks[0]).toMatchObject({ priority: 'medium', description: null, acceptanceCriteria: null });
    expect(plan.taskCount).toBe(4);
  });

  it.each([
    ['no title', { area: 'fe' }, [{ field: 'title', code: 'required' }]],
    ['no area', { title: 'T' }, [{ field: 'area', code: 'required' }]],
    ['a blank title', { title: ' ', area: 'fe' }, [{ field: 'title', code: 'required' }]],
    ['a title over 200', { title: 'x'.repeat(201), area: 'fe' }, [{ field: 'title', code: 'too_long' }]],
  ])('refuses %s', async (_label, body, fields) => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const res = await send(w, c.pm1, 'POST', `/projects/${s.project.id}/modules/${s.moduleId}/tasks`, body);
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual(fields);
  });

  it('refuses an unknown area or priority, an assignee in the create body, and unknown keys', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    for (const body of [{ title: 'T', area: 'qa' }, { title: 'T', area: 'fe', priority: 'urgent' }, { title: 'T', area: 'fe', assigneeId: c.dev1.id }, { title: 'T', area: 'fe', projectId: s.project.id }]) {
      expect((await send(w, c.pm1, 'POST', `/projects/${s.project.id}/modules/${s.moduleId}/tasks`, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it('edits only what is sent, null clears, nothing changed audits nothing', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const url = `/projects/${s.project.id}/tasks/${s.a}`;
    const edited = planFrom(await send(w, c.pm1, 'PATCH', url, { title: ' Yeniden adlandırıldı ', priority: 'high', area: 'ts', description: 'd', acceptanceCriteria: 'k' }));
    expect(edited.modules[0]!.tasks[0]).toMatchObject({ title: 'Yeniden adlandırıldı', priority: 'high', area: 'ts', description: 'd', acceptanceCriteria: 'k' });
    const cleared = planFrom(await send(w, c.pm1, 'PATCH', url, { description: null, acceptanceCriteria: null }));
    expect(cleared.modules[0]!.tasks[0]).toMatchObject({ description: null, acceptanceCriteria: null, title: 'Yeniden adlandırıldı' });
    const before = await auditCount(c.id, 'plan.task_updated');
    expect((await send(w, c.pm1, 'PATCH', url, { priority: 'high' })).statusCode).toBe(200);
    expect(await auditCount(c.id, 'plan.task_updated')).toBe(before);
    for (const body of [{}, { moduleId: randomUUID() }, { position: 1 }, { title: ' ' }]) expect((await send(w, c.pm1, 'PATCH', url, body)).statusCode, JSON.stringify(body)).toBe(400);
  });

  it('moves a task within its module', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const move = (id: string, direction: string) => send(w, c.pm1, 'POST', `/projects/${s.project.id}/tasks/${id}/move`, { direction });
    expect(planFrom(await move(s.c, 'up')).modules[0]!.tasks.map((t) => t.title)).toEqual(['A', 'C', 'B']);
    expect(planFrom(await move(s.a, 'down')).modules[0]!.tasks.map((t) => t.title)).toEqual(['C', 'A', 'B']);
    expect(fieldsOf(await move(s.c, 'up'))).toEqual([{ field: 'direction', code: 'at_edge' }]);
    expect(fieldsOf(await move(s.b, 'down'))).toEqual([{ field: 'direction', code: 'at_edge' }]);
    expect(Number((await row('select count(distinct position)::int as n from project_tasks where module_id = $1', [s.moduleId])).n)).toBe(3);
  });

  it('removes a task and the dependencies that pointed at it or came from it', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${s.b}/dependencies`, { dependsOn: [s.a] });
    await send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${s.c}/dependencies`, { dependsOn: [s.b] });
    const plan = planFrom(await send(w, c.pm1, 'DELETE', `/projects/${s.project.id}/tasks/${s.b}`));
    expect(plan.modules[0]!.tasks.map((t) => t.title)).toEqual(['A', 'C']);
    expect(plan.modules[0]!.tasks[1]!.dependsOn).toEqual([]);
    expect(await countRows('project_task_dependencies', s.project.id)).toBe(0);
  });

  it('a task of another project (same company) or a malformed id is «not found»', async () => {
    const w = await world();
    const c = await company(w);
    const one = await scene(w, c);
    const two = await scene(w, c);
    for (const [method, url, body] of [
      ['PATCH', `/projects/${one.project.id}/tasks/${two.a}`, { title: 'x' }],
      ['POST', `/projects/${one.project.id}/tasks/${two.a}/move`, { direction: 'up' }],
      ['DELETE', `/projects/${one.project.id}/tasks/${two.a}`, undefined],
      ['PUT', `/projects/${one.project.id}/tasks/${two.a}/dependencies`, { dependsOn: [] }],
      ['DELETE', `/projects/${one.project.id}/tasks/nope`, undefined],
    ] as const) expect((await send(w, c.pm1, method, url, body)).statusCode, `${method} ${url}`).toBe(404);
    expect(await countRows('project_tasks', two.project.id)).toBe(3);
  });
});

describe('dependencies (PR-12)', () => {
  it('sets, replaces and clears what a task depends on; the plan shows it', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const url = `/projects/${s.project.id}/tasks/${s.c}/dependencies`;
    expect(planFrom(await send(w, c.pm1, 'PUT', url, { dependsOn: [s.a, s.b] })).modules[0]!.tasks[2]!.dependsOn.sort()).toEqual([s.a, s.b].sort());
    expect(planFrom(await send(w, c.pm1, 'PUT', url, { dependsOn: [s.a] })).modules[0]!.tasks[2]!.dependsOn).toEqual([s.a]);
    expect(planFrom(await send(w, c.pm1, 'PUT', url, { dependsOn: [] })).modules[0]!.tasks[2]!.dependsOn).toEqual([]);
    expect(await auditCount(c.id, 'plan.dependencies_set')).toBe(3);
  });

  it('refuses itself, an unknown task, a task of another project, duplicates and a loop (direct or through others)', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const other = await scene(w, c);
    const dep = (task: string, dependsOn: string[], project = s.project.id) => send(w, c.pm1, 'PUT', `/projects/${project}/tasks/${task}/dependencies`, { dependsOn });
    expect(fieldsOf(await dep(s.a, [s.a]))).toEqual([{ field: 'dependsOn', code: 'self' }]);
    expect(fieldsOf(await dep(s.a, [randomUUID()]))).toEqual([{ field: 'dependsOn', code: 'unknown_task' }]);
    expect(fieldsOf(await dep(s.a, [other.a]))).toEqual([{ field: 'dependsOn', code: 'unknown_task' }]);
    expect(fieldsOf(await dep(s.a, [s.b, s.b]))).toEqual([{ field: 'dependsOn', code: 'duplicate' }]);
    expect((await dep(s.b, [s.a])).statusCode).toBe(200); // B needs A
    expect(fieldsOf(await dep(s.a, [s.b]))).toEqual([{ field: 'dependsOn', code: 'dependency_cycle' }]); // A needs B: loop
    expect((await dep(s.c, [s.b])).statusCode).toBe(200); // C needs B needs A
    expect(fieldsOf(await dep(s.a, [s.c]))).toEqual([{ field: 'dependsOn', code: 'dependency_cycle' }]); // A needs C needs B needs A: loop
    expect((await dep(s.a, [])).statusCode).toBe(200); // clearing is always fine
    expect(await countRows('project_task_dependencies', s.project.id)).toBe(2);
  });

  it('a task may need at most ten others', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const ids: string[] = [];
    for (let n = 0; n < 11; n += 1) ids.push(planFrom(await send(w, c.pm1, 'POST', `/projects/${s.project.id}/modules/${s.moduleId}/tasks`, taskBody({ title: `X${n}` }))).modules[0]!.tasks.at(-1)!.id);
    expect((await send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${s.a}/dependencies`, { dependsOn: ids.slice(0, 10) })).statusCode).toBe(200);
    expect(fieldsOf(await send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${s.a}/dependencies`, { dependsOn: ids }))).toEqual([{ field: 'dependsOn', code: 'too_many' }]);
  });

  it('two people changing dependencies at the same moment can never leave a loop', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const results = await Promise.all([
      send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${s.a}/dependencies`, { dependsOn: [s.b] }),
      send(w, c.owner, 'PUT', `/projects/${s.project.id}/tasks/${s.b}/dependencies`, { dependsOn: [s.a] }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
    expect(await countRows('project_task_dependencies', s.project.id)).toBe(1);
  });
});

describe('giving a task to somebody (PR-13)', () => {
  it('the manager and a member can be given a task by hand; the plan names them; null takes it back', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const url = `/projects/${s.project.id}/tasks/${s.a}`;
    expect(planFrom(await send(w, c.pm1, 'PATCH', url, { assigneeId: c.dev1.id })).modules[0]!.tasks[0]!.assignee).toEqual({ id: c.dev1.id, name: 'Selin Demir' });
    expect(planFrom(await send(w, c.pm1, 'PATCH', url, { assigneeId: c.pm1.id })).modules[0]!.tasks[0]!.assignee).toEqual({ id: c.pm1.id, name: 'Mert Aydın' });
    expect(planFrom(await send(w, c.pm1, 'PATCH', url, { assigneeId: null })).modules[0]!.tasks[0]!.assignee).toBeNull();
    expect((await row(`select details from audit_log where company_id = $1 and action = 'plan.task_updated' order by id desc limit 1`, [c.id])).details.changed).toEqual(['assigneeId']);
  });

  it('refuses somebody who is not on the project team, a disabled member, a person of another company and an unknown person', async () => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    const s = await scene(w, c);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/members`, { userId: c.dev2.id });
    await call(w, c.owner, 'POST', `/members/${c.dev2.id}/disable`);
    const assign = (assigneeId: string) => send(w, c.pm1, 'PATCH', `/projects/${s.project.id}/tasks/${s.a}`, { assigneeId });
    expect(fieldsOf(await assign(c.pm2.id))).toEqual([{ field: 'assigneeId', code: 'assignee_not_on_team' }]);
    expect(fieldsOf(await assign(c.owner.id))).toEqual([{ field: 'assigneeId', code: 'assignee_not_on_team' }]);
    expect(fieldsOf(await assign(c.dev2.id))).toEqual([{ field: 'assigneeId', code: 'assignee_disabled' }]);
    expect(fieldsOf(await assign(other.pm1.id))).toEqual([{ field: 'assigneeId', code: 'unknown_user' }]);
    expect(fieldsOf(await assign(randomUUID()))).toEqual([{ field: 'assigneeId', code: 'unknown_user' }]);
    expect(fieldsOf(await assign('nope'))).toEqual([{ field: 'assigneeId', code: 'invalid_id' }]);
    expect((await getPlan(w, c.pm1, s.project.id)).modules[0]!.tasks[0]!.assignee).toBeNull();
  });

  it('taking a member off a DRAFT project takes their tasks back (audited); a member without tasks leaves quietly', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await send(w, c.pm1, 'PATCH', `/projects/${s.project.id}/tasks/${s.a}`, { assigneeId: c.dev1.id });
    await send(w, c.pm1, 'PATCH', `/projects/${s.project.id}/tasks/${s.b}`, { assigneeId: c.dev1.id });
    const res = await call(w, c.pm1, 'DELETE', `/projects/${s.project.id}/members/${c.dev1.id}`);
    expect(res.statusCode).toBe(200);
    expect((await getPlan(w, c.pm1, s.project.id)).modules[0]!.tasks.map((t) => t.assignee)).toEqual([null, null, null]);
    expect((await row(`select details from audit_log where company_id = $1 and action = 'project.member_removed'`, [c.id])).details).toEqual({ userId: c.dev1.id, unassignedTasks: 2 });
  });

  it('handing the project to another manager takes the old manager\'s tasks back while it is a draft', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await send(w, c.pm1, 'PATCH', `/projects/${s.project.id}/tasks/${s.a}`, { assigneeId: c.pm1.id });
    expect((await call(w, c.owner, 'PATCH', `/projects/${s.project.id}`, { managerId: c.pm2.id })).statusCode).toBe(200);
    expect((await getPlan(w, c.owner, s.project.id)).modules[0]!.tasks[0]!.assignee).toBeNull();
  });

  it('after publication a member who holds tasks cannot be removed (member_has_tasks) and the manager cannot be replaced (manager_has_tasks)', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await complete(w, c, s.project.id); // every task: criteria, and given to dev1
    await send(w, c.pm1, 'PATCH', `/projects/${s.project.id}/tasks/${s.a}`, { assigneeId: c.pm1.id }); // …except A, which the manager keeps
    expect((await send(w, c.pm1, 'POST', `/projects/${s.project.id}/publish`)).statusCode).toBe(200);
    expect(fieldsOf(await call(w, c.pm1, 'DELETE', `/projects/${s.project.id}/members/${c.dev1.id}`))).toEqual([{ field: 'userId', code: 'member_has_tasks' }]);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/members`, { userId: c.dev2.id });
    expect((await call(w, c.pm1, 'DELETE', `/projects/${s.project.id}/members/${c.dev2.id}`)).statusCode).toBe(200); // no tasks: leaves
    expect(fieldsOf(await call(w, c.owner, 'PATCH', `/projects/${s.project.id}`, { managerId: c.pm2.id }))).toEqual([{ field: 'managerId', code: 'manager_has_tasks' }]);
    expect((await getPlan(w, c.pm1, s.project.id)).modules[0]!.tasks.filter((t) => t.assignee?.id === c.dev1.id)).toHaveLength(2);
  });
});

describe('publishing a plan (PR-14)', () => {
  it('the check lists everything that is missing, in plan order, and is ready when nothing is', async () => {
    const w = await world();
    const c = await company(w);
    const empty = await newProject(w, c.pm1);
    expect((await send(w, c.pm1, 'GET', `/projects/${empty.id}/publish-check`)).json().check).toEqual({ ready: false, problems: [{ code: 'no_modules' }], modules: 0, tasks: 0 });

    const s = await scene(w, c);
    const extra = planFrom(await send(w, c.pm1, 'POST', `/projects/${s.project.id}/modules`, { name: 'Boş' })).modules[1]!.id;
    const check = (await send(w, c.pm1, 'GET', `/projects/${s.project.id}/publish-check`)).json().check as { ready: boolean; problems: Array<{ code: string; moduleId?: string; taskId?: string }> };
    expect(check.ready).toBe(false);
    expect(check.problems.map((p) => p.code)).toEqual(['task_no_criteria', 'task_no_assignee', 'task_no_criteria', 'task_no_assignee', 'task_no_criteria', 'task_no_assignee', 'empty_module']);
    expect(check.problems.at(-1)).toEqual({ code: 'empty_module', moduleId: extra });
    await send(w, c.pm1, 'DELETE', `/projects/${s.project.id}/modules/${extra}`);
    await complete(w, c, s.project.id);
    expect((await send(w, c.pm1, 'GET', `/projects/${s.project.id}/publish-check`)).json().check).toEqual({ ready: true, problems: [], modules: 1, tasks: 3 });
  });

  it('only the manager or the Owner/Admin may ask; anybody else who sees the project 403; hidden 404', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    expect((await send(w, c.dev1, 'GET', `/projects/${s.project.id}/publish-check`)).statusCode).toBe(403);
    expect((await send(w, c.dev1, 'POST', `/projects/${s.project.id}/publish`)).statusCode).toBe(403);
    expect((await send(w, c.dev2, 'GET', `/projects/${s.project.id}/publish-check`)).statusCode).toBe(404);
    expect((await send(w, c.dev2, 'POST', `/projects/${s.project.id}/publish`)).statusCode).toBe(404);
    expect((await send(w, w.staff, 'POST', `/projects/${s.project.id}/publish`)).statusCode).toBe(403);
    expect((await send(w, null, 'POST', `/projects/${s.project.id}/publish`)).statusCode).toBe(401);
    expect((await send(w, c.owner, 'GET', '/projects/not-a-uuid/publish-check')).statusCode).toBe(404);
  });

  it('an incomplete plan is refused (plan / incomplete): the project stays a draft and no version exists', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const res = await send(w, c.pm1, 'POST', `/projects/${s.project.id}/publish`);
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'plan', code: 'incomplete' }]);
    expect(await row('select status, published_at from projects where id = $1', [s.project.id])).toMatchObject({ status: 'draft', published_at: null });
    expect(await countRows('project_plan_versions', s.project.id)).toBe(0);
  });

  it('publishing makes the project active, saves numbered version 1 with the plan as it was, and audits it', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await complete(w, c, s.project.id);
    await send(w, c.pm1, 'PUT', `/projects/${s.project.id}/tasks/${s.b}/dependencies`, { dependsOn: [s.a] });
    const res = await send(w, c.pm1, 'POST', `/projects/${s.project.id}/publish`);
    expect(res.statusCode, res.body).toBe(200);
    const plan = planFrom(res);
    expect(plan.version).toMatchObject({ number: 1, publishedBy: { id: c.pm1.id, name: 'Mert Aydın' } });
    expect(await row('select status from projects where id = $1', [s.project.id])).toMatchObject({ status: 'active' });
    const detail = (await call(w, c.pm1, 'GET', `/projects/${s.project.id}`)).json().project;
    expect(detail).toMatchObject({ status: 'active' });
    expect(detail.publishedAt).toEqual(expect.any(String));
    const version = await row('select version, published_by_id, snapshot from project_plan_versions where project_id = $1', [s.project.id]);
    expect(version).toMatchObject({ version: 1, published_by_id: c.pm1.id });
    expect(version.snapshot.modules[0].tasks.map((t: { title: string }) => t.title)).toEqual(['A', 'B', 'C']);
    expect(version.snapshot.modules[0].tasks[1].dependsOn).toEqual([s.a]);
    expect(version.snapshot.modules[0].tasks[0].assigneeId).toBe(c.dev1.id);
    expect((await row(`select details, actor_id from audit_log where company_id = $1 and action = 'project.published'`, [c.id]))).toMatchObject({ actor_id: c.pm1.id, details: { version: 1, modules: 1, tasks: 3 } });
    expect((await getPlan(w, c.dev1, s.project.id)).version?.number).toBe(1); // everybody on the project sees the version
  });

  it('afterwards the plan is LOCKED: every editing call is refused (plan_locked), a second publish and a Blueprint too', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await complete(w, c, s.project.id);
    await send(w, c.pm1, 'POST', `/projects/${s.project.id}/publish`);
    const refusedCalls: Array<[Method, string, unknown]> = [
      ['POST', `/projects/${s.project.id}/modules`, { name: 'Geç' }],
      ['PATCH', `/projects/${s.project.id}/modules/${s.moduleId}`, { name: 'x' }],
      ['POST', `/projects/${s.project.id}/modules/${s.moduleId}/move`, { direction: 'down' }],
      ['DELETE', `/projects/${s.project.id}/modules/${s.moduleId}`, undefined],
      ['POST', `/projects/${s.project.id}/modules/${s.moduleId}/tasks`, taskBody()],
      ['PATCH', `/projects/${s.project.id}/tasks/${s.a}`, { title: 'x' }],
      ['POST', `/projects/${s.project.id}/tasks/${s.a}/move`, { direction: 'down' }],
      ['DELETE', `/projects/${s.project.id}/tasks/${s.a}`, undefined],
      ['PUT', `/projects/${s.project.id}/tasks/${s.a}/dependencies`, { dependsOn: [s.b] }],
      ['POST', `/projects/${s.project.id}/publish`, undefined],
      ['POST', `/projects/${s.project.id}/blueprint`, { blueprintKey: 'website' }],
    ];
    for (const [method, url, body] of refusedCalls) {
      const res = await send(w, c.owner, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(400);
      expect(fieldsOf(res), `${method} ${url}`).toEqual([{ field: 'project', code: 'plan_locked' }]);
    }
    expect(await countRows('project_plan_versions', s.project.id)).toBe(1);
    expect(await countRows('project_tasks', s.project.id)).toBe(3);
  });

  it('an archived draft cannot be published (archived); after reopening it can', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await complete(w, c, s.project.id);
    await call(w, c.owner, 'POST', `/projects/${s.project.id}/archive`);
    expect(fieldsOf(await send(w, c.owner, 'POST', `/projects/${s.project.id}/publish`))).toEqual([{ field: 'project', code: 'archived' }]);
    await call(w, c.owner, 'POST', `/projects/${s.project.id}/reopen`);
    expect((await send(w, c.owner, 'POST', `/projects/${s.project.id}/publish`)).statusCode).toBe(200);
  });

  it('archiving a published project and reopening it brings it back as active with its version intact', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await complete(w, c, s.project.id);
    await send(w, c.pm1, 'POST', `/projects/${s.project.id}/publish`);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`);
    expect((await call(w, c.pm1, 'POST', `/projects/${s.project.id}/reopen`)).json().project.status).toBe('active');
    expect((await getPlan(w, c.pm1, s.project.id)).version?.number).toBe(1);
  });

  it('three people publishing at the same moment: exactly one wins, exactly one version exists', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    await complete(w, c, s.project.id);
    const results = await Promise.all([c.pm1, c.owner, c.pm1].map((who) => send(w, who, 'POST', `/projects/${s.project.id}/publish`)));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400, 400]);
    expect(await countRows('project_plan_versions', s.project.id)).toBe(1);
    expect(await auditCount(c.id, 'project.published')).toBe(1);
  });

  it('a project of ANOTHER company is never found, and CSRF / Origin / a frozen company are enforced', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const theirs = await scene(w, b);
    expect((await send(w, a.owner, 'POST', `/projects/${theirs.project.id}/modules`, { name: 'x' })).statusCode).toBe(404);
    expect((await send(w, a.owner, 'PATCH', `/projects/${theirs.project.id}/tasks/${theirs.a}`, { title: 'x' })).statusCode).toBe(404);
    expect((await send(w, a.owner, 'POST', `/projects/${theirs.project.id}/publish`)).statusCode).toBe(404);
    const s = await scene(w, a);
    const url = `/projects/${s.project.id}/modules`;
    expect((await call(w, a.pm1, 'POST', url, { name: 'x' }, { csrf: null })).statusCode).toBe(403);
    expect((await call(w, a.pm1, 'POST', url, { name: 'x' }, { origin: 'https://evil.example' })).statusCode).toBe(403);
    await call(w, w.staff, 'POST', `/platform/companies/${a.id}/status`, { status: 'frozen', reason: 'test' });
    expect((await send(w, a.pm1, 'POST', url, { name: 'x' })).statusCode).toBe(401);
  });
});
