import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* ST-08 / ST-10 / ST-11 end to end: a project's delivery checklist and its readiness, as real HTTP on a real PostgreSQL (limited role +
   row-level security) — docs/decisions.md D-40. */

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


/** A PUBLISHED project of pm1: dev1 and dev2 are on the team; A (dev1), B (dev1, needs A), C (dev2), D (pm1). */
async function published(w: World, c: Company, areas: Record<string, string> = {}) {
  const project = await newProject(w, c.pm1);
  for (const dev of [c.dev1, c.dev2]) expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: dev.id })).statusCode).toBe(201);
  const moduleId = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'Çekirdek' })).json().plan.modules[0].id as string;
  const ids: Record<string, string> = {};
  for (const [title, who] of [['A', c.dev1], ['B', c.dev1], ['C', c.dev2], ['D', c.pm1]] as const) {
    const plan = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules/${moduleId}/tasks`, { title, area: areas[title] ?? 'be', priority: title === 'A' ? 'high' : 'medium', acceptanceCriteria: `${title} tamam` })).json().plan;
    ids[title] = plan.modules[0].tasks.at(-1).id as string;
    expect((await call(w, c.pm1, 'PATCH', `/projects/${project.id}/tasks/${ids[title]}`, { assigneeId: who.id })).statusCode).toBe(200);
  }
  expect((await call(w, c.pm1, 'PUT', `/projects/${project.id}/tasks/${ids.B}/dependencies`, { dependsOn: [ids.A] })).statusCode).toBe(200);
  expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/publish`)).statusCode).toBe(200);
  return { project, A: ids.A!, B: ids.B!, C: ids.C!, D: ids.D! };
}

type Item = { id: string; kind: string; title: string; required: boolean; done: boolean; module: { id: string; name: string } | null; doneBy: { id: string; name: string } | null; doneAt: string | null };
type Reason = { code: string; moduleName?: string; open?: number; total?: number; title?: string; kind?: string };
type View = {
  project: { id: string; key: string; status: string };
  modules: Array<{ id: string; name: string }>;
  items: Item[];
  readiness: { ready: boolean; reasons: Reason[]; tasks: { total: number; done: number }; requirements: { required: number; requiredDone: number } };
  can: { edit: boolean };
};
const view = async (w: World, who: Who | null, projectId: string) => {
  const res = await call(w, who, 'GET', `/projects/${projectId}/delivery`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as View;
};
const itemsUrl = (projectId: string) => `/projects/${projectId}/delivery/items`;
const addItem = (w: World, who: Who, projectId: string, body: unknown, extra: { csrf?: string | null; origin?: string | null } = {}) => call(w, who, 'POST', itemsUrl(projectId), body, extra);
const addOk = async (w: World, who: Who, projectId: string, body: unknown) => {
  const res = await addItem(w, who, projectId, body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as View;
};
const patchItem = (w: World, who: Who, projectId: string, itemId: string, body: unknown) => call(w, who, 'PATCH', `${itemsUrl(projectId)}/${itemId}`, body);
const patchOk = async (w: World, who: Who, projectId: string, itemId: string, body: unknown) => {
  const res = await patchItem(w, who, projectId, itemId, body);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as View).items.find((i) => i.id === itemId)!;
};
const removeItem = (w: World, who: Who, projectId: string, itemId: string) => call(w, who, 'DELETE', `${itemsUrl(projectId)}/${itemId}`);
const approveDirectly = async (taskId: string, by: Who) => {
  for (const status of ['in_progress', 'in_review']) await row('update project_tasks set status = $2 where id = $1', [taskId, status]);
  await row("update project_tasks set status = 'done', approved_at = now(), approved_by_id = $2 where id = $1", [taskId, by.id]);
};
const approveAll = async (s: { A: string; B: string; C: string; D: string }, by: Who) => {
  for (const task of [s.A, s.B, s.C, s.D]) await approveDirectly(task, by);
};
const codes = (v: View) => v.readiness.reasons.map((r) => r.code);
const fields = (res: { json: () => unknown }) => (res.json() as { error: { fields?: Array<{ field: string; code: string }> } }).error.fields;

describe('the delivery checklist (ST-08)', () => {
  it('the manager adds items; the whole team and the Owner read them; the answer says who may edit', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const moduleId = (await view(w, c.pm1, s.project.id)).modules[0]!.id;
    await addOk(w, c.pm1, s.project.id, { kind: 'test', title: '  Test raporu  ' });
    const v = await addOk(w, c.pm1, s.project.id, { kind: 'document', title: 'Devir belgesi', moduleId, required: false });
    expect(v.items.map((i) => [i.kind, i.title, i.required, i.done, i.module?.name ?? null])).toEqual([['test', 'Test raporu', true, false, null], ['document', 'Devir belgesi', false, false, 'Çekirdek']]);
    expect(v.can.edit).toBe(true);
    for (const who of [c.owner, c.dev1, c.dev2]) {
      const seen = await view(w, who, s.project.id);
      expect(seen.items).toHaveLength(2);
      expect(seen.can.edit).toBe(who === c.owner);
    }
  });

  it('a developer cannot change the checklist; a manager outside the project and another company see nothing', async () => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    const s = await published(w, c);
    const item = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!;
    for (const who of [c.dev1, c.dev2]) {
      expect((await addItem(w, who, s.project.id, { kind: 'test', title: 'x' })).statusCode).toBe(403);
      expect((await patchItem(w, who, s.project.id, item.id, { done: true })).statusCode).toBe(403);
      expect((await removeItem(w, who, s.project.id, item.id)).statusCode).toBe(403);
    }
    for (const who of [c.pm2, other.owner, other.pm1]) {
      expect((await call(w, who, 'GET', `/projects/${s.project.id}/delivery`)).statusCode).toBe(404);
      expect((await addItem(w, who, s.project.id, { kind: 'test', title: 'x' })).statusCode).toBe(404);
      expect((await patchItem(w, who, s.project.id, item.id, { done: true })).statusCode).toBe(404);
      expect((await removeItem(w, who, s.project.id, item.id)).statusCode).toBe(404);
    }
    expect((await call(w, null, 'GET', `/projects/${s.project.id}/delivery`)).statusCode).toBe(401);
    const after = await view(w, c.owner, s.project.id);
    expect(after.items).toHaveLength(1);
    expect(after.items[0]!.done).toBe(false);
  });

  it('refuses bad input with codes the screen can translate, and unsafe calls without the CSRF token or from another origin', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const t = await published(w, c); // another project: its module must not be usable here
    const foreign = (await view(w, c.pm1, t.project.id)).modules[0]!.id;
    expect(fields(await addItem(w, c.pm1, s.project.id, { kind: 'test', title: '   ' }))).toEqual([{ field: 'title', code: 'required' }]);
    expect(fields(await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x'.repeat(201) }))).toEqual([{ field: 'title', code: 'too_long' }]);
    expect((await addItem(w, c.pm1, s.project.id, { kind: 'magic', title: 'x' })).statusCode).toBe(400);
    expect((await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x', done: true })).statusCode).toBe(400); // «done» is not a creation field
    expect((await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x', surprise: 1 })).statusCode).toBe(400);
    expect(fields(await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x', moduleId: foreign }))).toEqual([{ field: 'moduleId', code: 'invalid_module' }]);
    expect(fields(await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x', moduleId: 'nope' }))).toEqual([{ field: 'moduleId', code: 'invalid_id' }]);
    const item = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'ok' })).items[0]!;
    expect((await patchItem(w, c.pm1, s.project.id, item.id, {})).statusCode).toBe(400);
    expect((await patchItem(w, c.pm1, s.project.id, randomUUID(), { done: true })).statusCode).toBe(404);
    expect((await patchItem(w, c.pm1, t.project.id, item.id, { done: true })).statusCode).toBe(404); // an item of another project
    expect((await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x' }, { csrf: null })).statusCode).toBe(403);
    expect((await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x' }, { origin: 'http://evil.example' })).statusCode).toBe(403);
    expect((await view(w, c.pm1, s.project.id)).items).toHaveLength(1);
  });

  it('ticking records who and when; unticking clears both; changing WHAT the item asks removes the tick, changing only «required» does not', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const id = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!.id;
    let it = await patchOk(w, c.owner, s.project.id, id, { done: true });
    expect(it).toMatchObject({ done: true, doneBy: { id: c.owner.id } });
    expect(Number.isNaN(Date.parse(it.doneAt!))).toBe(false);
    it = await patchOk(w, c.pm1, s.project.id, id, { required: false });
    expect(it).toMatchObject({ done: true, required: false, doneBy: { id: c.owner.id } }); // still the owner's tick
    it = await patchOk(w, c.pm1, s.project.id, id, { title: 'Başka bir test' });
    expect(it).toMatchObject({ done: false, doneBy: null, doneAt: null, title: 'Başka bir test' });
    it = await patchOk(w, c.pm1, s.project.id, id, { done: true });
    expect(it.doneBy?.id).toBe(c.pm1.id);
    it = await patchOk(w, c.owner, s.project.id, id, { kind: 'file', done: true }); // a new meaning AND a new tick together = a new tick by this person
    expect(it).toMatchObject({ kind: 'file', done: true, doneBy: { id: c.owner.id } });
    it = await patchOk(w, c.pm1, s.project.id, id, { done: false });
    expect(it).toMatchObject({ done: false, doneBy: null, doneAt: null });
    const actions = (await adminPool.query<{ action: string }>(`select action from audit_log where target_id = $1 and action like 'delivery.%' order by at, id`, [s.project.id])).rows.map((r) => r.action);
    expect(actions[0]).toBe('delivery.item_added');
    expect(actions).toEqual(expect.arrayContaining(['delivery.item_ticked', 'delivery.item_unticked', 'delivery.item_changed']));
  });

  it('removes an item; it is gone for everybody', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const v = await addOk(w, c.pm1, s.project.id, { kind: 'other', title: 'Eğitim' });
    const gone = await removeItem(w, c.pm1, s.project.id, v.items[0]!.id);
    expect(gone.statusCode).toBe(200);
    expect((gone.json() as View).items).toEqual([]);
    expect((await removeItem(w, c.pm1, s.project.id, v.items[0]!.id)).statusCode).toBe(404);
  });

  it('is closed for a draft and an archived project (read-only), and opens again with the project', async () => {
    const w = await world();
    const c = await company(w);
    const draft = await newProject(w, c.pm1);
    expect(fields(await addItem(w, c.pm1, draft.id, { kind: 'test', title: 'x' }))).toEqual([{ field: 'project', code: 'checklist_closed' }]);
    expect((await view(w, c.pm1, draft.id)).can.edit).toBe(false);
    const s = await published(w, c);
    const id = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!.id;
    expect((await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`)).statusCode).toBe(200);
    for (const res of [await addItem(w, c.pm1, s.project.id, { kind: 'test', title: 'x' }), await patchItem(w, c.pm1, s.project.id, id, { done: true }), await removeItem(w, c.pm1, s.project.id, id)]) {
      expect(fields(res)).toEqual([{ field: 'project', code: 'checklist_closed' }]);
    }
    const archived = await view(w, c.owner, s.project.id);
    expect(archived).toMatchObject({ can: { edit: false }, project: { status: 'archived' } });
    expect(archived.items).toHaveLength(1); // still readable
    expect((await call(w, c.pm1, 'POST', `/projects/${s.project.id}/reopen`)).statusCode).toBe(200);
    expect((await patchItem(w, c.pm1, s.project.id, id, { done: true })).statusCode).toBe(200);
  });

  it('holds at most 60 items, even when several additions arrive at the same moment', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const cid = (await row('select company_id from projects where id = $1', [s.project.id])).company_id as string;
    await adminPool.query(`insert into delivery_checklist_items (company_id, project_id, kind, title) select $1, $2, 'other', 'm' || g from generate_series(1, 58) g`, [cid, s.project.id]);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => addItem(w, c.pm1, s.project.id, { kind: 'other', title: `race ${i}` })));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(2);
    for (const r of results.filter((x) => x.statusCode !== 201)) expect(fields(r)).toEqual([{ field: 'title', code: 'too_many_items' }]);
    expect(Number((await row('select count(*) from delivery_checklist_items where project_id = $1', [s.project.id])).count)).toBe(60);
  });
});

describe('the readiness gate (ST-10) — requirements, not the task percentage', () => {
  it('a new project is not ready: unfinished tasks per module and no checklist', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const v = await view(w, c.pm1, s.project.id);
    expect(v.readiness.ready).toBe(false);
    expect(v.readiness.tasks).toEqual({ total: 4, done: 0 });
    expect(v.readiness.reasons).toEqual([{ code: 'tasks_open', moduleId: v.modules[0]!.id, moduleName: 'Çekirdek', open: 4, total: 4 }, { code: 'no_checklist' }]);
  });

  it('100 % of the tasks done is NOT ready without a ticked checklist; it becomes ready only when every required item is ticked', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await approveAll(s, c.pm1);
    let v = await view(w, c.pm1, s.project.id);
    expect(v.readiness.tasks).toEqual({ total: 4, done: 4 });
    expect(codes(v)).toEqual(['no_checklist']);
    expect(v.readiness.ready).toBe(false);

    const a = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!;
    const b = (await addOk(w, c.pm1, s.project.id, { kind: 'document', title: 'Devir belgesi' })).items[1]!;
    await addOk(w, c.pm1, s.project.id, { kind: 'file', title: 'Logo dosyaları', required: false });
    v = await view(w, c.pm1, s.project.id);
    expect(v.readiness.reasons.map((r) => [r.code, r.kind, r.title])).toEqual([['item_missing', 'test', 'Test raporu'], ['item_missing', 'document', 'Devir belgesi']]);
    expect(v.readiness.requirements).toEqual({ required: 2, requiredDone: 0 });

    await patchOk(w, c.pm1, s.project.id, a.id, { done: true });
    expect(codes(await view(w, c.pm1, s.project.id))).toEqual(['item_missing']);
    await patchOk(w, c.pm1, s.project.id, b.id, { done: true });
    v = await view(w, c.dev1, s.project.id); // the whole team sees the same answer
    expect(v.readiness).toMatchObject({ ready: true, reasons: [], requirements: { required: 2, requiredDone: 2 } });
  });

  it('a ticked checklist is not enough while a task is unfinished — one waiting for approval counts as unfinished', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const id = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!.id;
    await patchOk(w, c.pm1, s.project.id, id, { done: true });
    for (const task of [s.A, s.B, s.C]) await approveDirectly(task, c.pm1);
    for (const status of ['in_progress', 'in_review']) await row('update project_tasks set status = $2 where id = $1', [s.D, status]);
    expect((await view(w, c.pm1, s.project.id)).readiness.reasons).toEqual([expect.objectContaining({ code: 'tasks_open', moduleName: 'Çekirdek', open: 1, total: 4 })]);
    await row("update project_tasks set status = 'done', approved_at = now(), approved_by_id = $2 where id = $1", [s.D, c.pm1.id]);
    expect((await view(w, c.pm1, s.project.id)).readiness.ready).toBe(true);
  });

  it('a requirement can be tied to a module, and unticking it takes the project back to «not ready»', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await approveAll(s, c.pm1);
    const moduleId = (await view(w, c.pm1, s.project.id)).modules[0]!.id;
    const id = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Ödeme testi', moduleId })).items[0]!.id;
    await patchOk(w, c.pm1, s.project.id, id, { done: true });
    expect((await view(w, c.pm1, s.project.id)).readiness.ready).toBe(true);
    await patchOk(w, c.pm1, s.project.id, id, { done: false });
    const v = await view(w, c.pm1, s.project.id);
    expect(v.readiness.ready).toBe(false);
    expect(v.readiness.reasons).toEqual([{ code: 'item_missing', itemId: id, kind: 'test', title: 'Ödeme testi', moduleId }]);
  });
});

describe('stats and delivery together (ST-11): a change moves only the numbers it should', () => {
  const overview = async (w: World, who: Who) => (await call(w, who, 'GET', '/overview')).json() as { tasks: { total: number; done: number; percent: number | null }; projects: { active: number } };

  it('ticking the checklist never changes the task numbers, and approving tasks never ticks the checklist', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const before = await overview(w, c.owner);
    const id = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!.id;
    await patchOk(w, c.pm1, s.project.id, id, { done: true });
    expect(await overview(w, c.owner)).toEqual(before);
    await removeItem(w, c.pm1, s.project.id, id);
    expect(await overview(w, c.owner)).toEqual(before);

    const again = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!.id;
    await approveDirectly(s.A, c.pm1);
    expect((await overview(w, c.owner)).tasks).toMatchObject({ total: 4, done: 1, percent: 25 });
    const v = await view(w, c.pm1, s.project.id);
    expect(v.items.find((i) => i.id === again)!.done).toBe(false); // untouched by the approval
    expect(v.readiness.tasks).toEqual({ total: 4, done: 1 });
  });

  it('the numbers of one project do not leak into another, in the same company or another company', async () => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    const s1 = await published(w, c);
    const s2 = await published(w, c);
    const s3 = await published(w, other);
    await approveAll(s1, c.pm1);
    const first = (await addOk(w, c.pm1, s1.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!;
    await patchOk(w, c.pm1, s1.project.id, first.id, { done: true });
    expect((await view(w, c.pm1, s1.project.id)).readiness.ready).toBe(true);
    const second = await view(w, c.pm1, s2.project.id);
    expect(second.items).toEqual([]);
    expect(second.readiness).toMatchObject({ ready: false, tasks: { total: 4, done: 0 } });
    expect((await view(w, other.pm1, s3.project.id)).readiness).toMatchObject({ ready: false, requirements: { required: 0, requiredDone: 0 } });
  });

  it('removing the only required item takes a ready project back to «no checklist»', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await approveAll(s, c.pm1);
    const id = (await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' })).items[0]!.id;
    await patchOk(w, c.pm1, s.project.id, id, { done: true });
    expect((await view(w, c.pm1, s.project.id)).readiness.ready).toBe(true);
    await removeItem(w, c.pm1, s.project.id, id);
    expect(codes(await view(w, c.pm1, s.project.id))).toEqual(['no_checklist']);
  });
});
