import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* PR-15 + the task engine's first part (TA-03, TA-05) end to end: the board of a project and the moves between states, as real HTTP on a real
   PostgreSQL (limited role + row-level security). The assignee works the task, the manager / Owner approves or sends it back with a reason,
   nothing moves on a project that is not active (docs/decisions.md D-28, D-29). */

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

/** A draft project of pm1 with one module of three tasks (A, B, C) — the plan is still being planned, nothing is published. */
async function scene(w: World, c: Company) {
  const project = await newProject(w, c.pm1);
  const moduleId = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'Taslak' })).json().plan.modules[0].id as string;
  const a = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules/${moduleId}/tasks`, { title: 'A', area: 'fe' })).json().plan.modules[0].tasks[0].id as string;
  return { project, moduleId, a };
}
type Board = { state: string; tasks: Array<{ id: string; title: string; status: string; statusChangedAt: string; returnedReason: string | null; approvedAt: string | null; approvedBy: { id: string; name: string } | null; module: { id: string; name: string }; assignee: { id: string; name: string } | null; dependsOn: Array<{ id: string; title: string; status: string }>; moves: Array<{ to: string; reasonRequired: boolean }> }> };
const getBoard = async (w: World, who: Pick<Who, 'cookie' | 'csrf'>, id: string) => (await call(w, who, 'GET', `/projects/${id}/tasks`)).json().board as Board;
const boardFrom = (res: { json: () => { board: Board } }) => res.json().board;
const go = (w: World, who: Pick<Who, 'cookie' | 'csrf'> | null, projectId: string, taskId: string, body: unknown) => call(w, who, 'POST', `/projects/${projectId}/tasks/${taskId}/status`, body);
const fieldsOf = (res: { json: () => { error: { fields?: unknown } } }) => res.json().error.fields;
const taskOf = (board: Board, title: string) => board.tasks.find((t) => t.title === title)!;
const countAudit = async (companyId: string, action: string) => Number((await row(`select count(*)::int as n from audit_log where company_id = $1 and action = $2`, [companyId, action])).n);

/** A PUBLISHED project of pm1: dev1 and dev2 are on the team; A (dev1), B (dev1, needs A), C (dev2), D (pm1). */
async function published(w: World, c: Company) {
  const project = await newProject(w, c.pm1);
  for (const dev of [c.dev1, c.dev2]) expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: dev.id })).statusCode).toBe(201);
  const moduleId = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'Çekirdek' })).json().plan.modules[0].id as string;
  const ids: Record<string, string> = {};
  for (const [title, who] of [['A', c.dev1], ['B', c.dev1], ['C', c.dev2], ['D', c.pm1]] as const) {
    const plan = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules/${moduleId}/tasks`, { title, area: 'be', acceptanceCriteria: 'ok' })).json().plan;
    const id = plan.modules[0].tasks.at(-1).id as string;
    ids[title] = id;
    expect((await call(w, c.pm1, 'PATCH', `/projects/${project.id}/tasks/${id}`, { assigneeId: who.id })).statusCode).toBe(200);
  }
  expect((await call(w, c.pm1, 'PUT', `/projects/${project.id}/tasks/${ids.B}/dependencies`, { dependsOn: [ids.A] })).statusCode).toBe(200);
  const res = await call(w, c.pm1, 'POST', `/projects/${project.id}/publish`);
  expect(res.statusCode, res.body).toBe(200);
  return { project, A: ids.A!, B: ids.B!, C: ids.C!, D: ids.D! };
}

describe('the board of a project (PR-15, TA-03)', () => {
  it('a project whose plan is not published has no board yet', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'M' });
    expect(await getBoard(w, c.pm1, project.id)).toEqual({ state: 'not_published', tasks: [] });
  });

  it('a published project: every task in plan order with status, module, assignee and what it waits for', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const board = await getBoard(w, c.owner, s.project.id);
    expect(board.state).toBe('open');
    expect(board.tasks.map((t) => [t.title, t.status])).toEqual([['A', 'todo'], ['B', 'todo'], ['C', 'todo'], ['D', 'todo']]);
    expect(taskOf(board, 'A')).toMatchObject({ module: { name: 'Çekirdek' }, assignee: { id: c.dev1.id, name: 'Selin Demir' }, dependsOn: [], returnedReason: null, approvedAt: null, approvedBy: null });
    expect(taskOf(board, 'B').dependsOn).toEqual([{ id: s.A, title: 'A', status: 'todo' }]);
  });

  it('everybody who sees the project sees all its tasks; somebody who cannot see it gets «not found»; a platform administrator 403', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    for (const who of [c.owner, c.pm1, c.dev1, c.dev2]) expect((await getBoard(w, who, s.project.id)).tasks, who.role).toHaveLength(4);
    expect((await call(w, c.pm2, 'GET', `/projects/${s.project.id}/tasks`)).statusCode).toBe(404);
    expect((await call(w, w.staff, 'GET', `/projects/${s.project.id}/tasks`)).statusCode).toBe(403);
    expect((await call(w, null, 'GET', `/projects/${s.project.id}/tasks`)).statusCode).toBe(401);
    expect((await call(w, c.owner, 'GET', '/projects/not-a-uuid/tasks')).statusCode).toBe(404);
  });

  it('what each person may do is sent with each task: the assignee starts his own, the manager and the Owner start any, a bystander nothing', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const moves = async (who: Who, title: string) => taskOf(await getBoard(w, who, s.project.id), title).moves.map((m) => m.to);
    expect(await moves(c.dev1, 'A')).toEqual(['in_progress']);
    expect(await moves(c.dev2, 'A')).toEqual([]); // a team member, but not this task's assignee
    expect(await moves(c.pm1, 'A')).toEqual(['in_progress']);
    expect(await moves(c.owner, 'A')).toEqual(['in_progress']);
    expect(await moves(c.dev1, 'B')).toEqual([]); // waits for A
    expect(await moves(c.pm1, 'B')).toEqual([]);
  });

  it('another company\'s project is never found', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    const theirs = await published(w, b);
    expect((await call(w, a.owner, 'GET', `/projects/${theirs.project.id}/tasks`)).statusCode).toBe(404);
    expect((await go(w, a.owner, theirs.project.id, theirs.A, { to: 'in_progress' })).statusCode).toBe(404);
    expect(taskOf(await getBoard(w, b.owner, theirs.project.id), 'A').status).toBe('todo');
  });
});

describe('moving tasks (TA-05, D-28)', () => {
  it('the whole life of a task: start → submit → sent back with a reason → submit again → approved', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const step = async (who: Who, body: unknown) => {
      const res = await go(w, who, s.project.id, s.A, body);
      expect(res.statusCode, `${who.role} ${JSON.stringify(body)}: ${res.body}`).toBe(200);
      return taskOf(boardFrom(res), 'A');
    };
    expect((await step(c.dev1, { to: 'in_progress' })).status).toBe('in_progress');
    expect((await step(c.dev1, { to: 'in_review' })).status).toBe('in_review');
    const back = await step(c.pm1, { to: 'in_progress', reason: '  Test eksik  ' });
    expect(back).toMatchObject({ status: 'in_progress', returnedReason: 'Test eksik' });
    expect(back.moves.map((m) => m.to).sort()).toEqual(['todo']); // the PM may only put it back; submitting is the assignee's
    expect(taskOf(await getBoard(w, c.dev1, s.project.id), 'A').moves.map((m) => m.to).sort()).toEqual(['in_review', 'todo']);
    expect(await step(c.dev1, { to: 'in_review' })).toMatchObject({ status: 'in_review', returnedReason: null });
    const done = await step(c.pm1, { to: 'done' });
    expect(done).toMatchObject({ status: 'done', returnedReason: null, approvedBy: { id: c.pm1.id, name: 'Mert Aydın' }, moves: [] });
    expect(done.approvedAt).toEqual(expect.any(String));
    const events = await row(`select count(*)::int as n from audit_log where company_id = $1 and action = 'task.status_changed'`, [c.id]);
    expect(Number(events.n)).toBe(5);
    const sentBack = await row(`select details from audit_log where company_id = $1 and action = 'task.status_changed' and details->>'reason' is not null`, [c.id]);
    expect(sentBack.details).toEqual({ taskId: s.A, from: 'in_review', to: 'in_progress', reason: 'Test eksik' });
  });

  it('a developer can never approve or send back, and the manager does not submit somebody else\'s work', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    expect((await go(w, c.pm1, s.project.id, s.A, { to: 'in_review' })).statusCode).toBe(403); // only the assignee submits
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_review' });
    for (const body of [{ to: 'done' }, { to: 'in_progress', reason: 'x' }]) {
      expect((await go(w, c.dev1, s.project.id, s.A, body)).statusCode, JSON.stringify(body)).toBe(403);
      expect((await go(w, c.dev2, s.project.id, s.A, body)).statusCode, JSON.stringify(body)).toBe(403);
    }
    expect(taskOf(await getBoard(w, c.pm1, s.project.id), 'A').status).toBe('in_review');
    expect((await go(w, c.owner, s.project.id, s.A, { to: 'done' })).statusCode).toBe(200); // the Owner may approve any task
  });

  it('nobody approves their own work (D-37): a PM assigned to a task cannot approve it, the Owner can, and the board does not offer it', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect((await go(w, c.pm1, s.project.id, s.D, { to: 'in_progress' })).statusCode).toBe(200);
    expect((await go(w, c.pm1, s.project.id, s.D, { to: 'in_review' })).statusCode).toBe(200);
    expect(taskOf(await getBoard(w, c.pm1, s.project.id), 'D').moves.map((m) => m.to)).toEqual(['in_progress']);
    expect((await go(w, c.pm1, s.project.id, s.D, { to: 'done' })).statusCode).toBe(403);
    expect(taskOf(await getBoard(w, c.pm1, s.project.id), 'D').status).toBe('in_review');
    expect(taskOf(await getBoard(w, c.owner, s.project.id), 'D').moves.map((m) => m.to).sort()).toEqual(['done', 'in_progress']);
    expect((await go(w, c.owner, s.project.id, s.D, { to: 'done' })).statusCode).toBe(200);
  });

  it('a team member who is not the assignee, and somebody who cannot see the project, cannot move a task (403 / 404)', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect((await go(w, c.dev2, s.project.id, s.A, { to: 'in_progress' })).statusCode).toBe(403);
    expect((await go(w, c.dev1, s.project.id, s.C, { to: 'in_progress' })).statusCode).toBe(403); // C is dev2's
    expect((await go(w, c.pm2, s.project.id, s.A, { to: 'in_progress' })).statusCode).toBe(404);
    expect(taskOf(await getBoard(w, c.pm1, s.project.id), 'A').status).toBe('todo');
  });

  it('refuses every move outside the five pairs (invalid_transition), and a move to where the task already is', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    for (const to of ['done', 'in_review', 'todo']) {
      const res = await go(w, c.pm1, s.project.id, s.A, { to });
      expect(res.statusCode, to).toBe(400);
      expect(fieldsOf(res)).toEqual([{ field: 'to', code: 'invalid_transition' }]);
    }
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    expect(fieldsOf(await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' }))).toEqual([{ field: 'to', code: 'invalid_transition' }]);
    expect(fieldsOf(await go(w, c.pm1, s.project.id, s.A, { to: 'done' }))).toEqual([{ field: 'to', code: 'invalid_transition' }]); // not even the manager skips the review
  });

  it('sending back needs a reason; a reason on any other move is refused; the reason is capped', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_review' });
    expect(fieldsOf(await go(w, c.pm1, s.project.id, s.A, { to: 'in_progress' }))).toEqual([{ field: 'reason', code: 'required' }]);
    expect(fieldsOf(await go(w, c.pm1, s.project.id, s.A, { to: 'in_progress', reason: '   ' }))).toEqual([{ field: 'reason', code: 'required' }]);
    expect(fieldsOf(await go(w, c.pm1, s.project.id, s.A, { to: 'in_progress', reason: 'x'.repeat(501) }))).toEqual([{ field: 'reason', code: 'too_long' }]);
    expect(fieldsOf(await go(w, c.pm1, s.project.id, s.A, { to: 'done', reason: 'not here' }))).toEqual([{ field: 'reason', code: 'not_allowed' }]);
    expect(taskOf(await getBoard(w, c.pm1, s.project.id), 'A').status).toBe('in_review');
  });

  it('a task cannot start before what it depends on is done; «in review» is not «done»; once A is approved B can start', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const blocked = await go(w, c.dev1, s.project.id, s.B, { to: 'in_progress' });
    expect(blocked.statusCode).toBe(400);
    expect(fieldsOf(blocked)).toEqual([{ field: 'to', code: 'dependency_not_done' }]);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_review' });
    expect(fieldsOf(await go(w, c.dev1, s.project.id, s.B, { to: 'in_progress' }))).toEqual([{ field: 'to', code: 'dependency_not_done' }]);
    await go(w, c.pm1, s.project.id, s.A, { to: 'done' });
    const board = boardFrom(await go(w, c.dev1, s.project.id, s.B, { to: 'in_progress' }));
    expect(taskOf(board, 'B').status).toBe('in_progress');
    expect(taskOf(board, 'B').dependsOn).toEqual([{ id: s.A, title: 'A', status: 'done' }]);
  });

  it('unknown targets, unknown keys and a malformed task id', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    for (const body of [{}, { to: 'archived' }, { to: 'done', approvedBy: c.pm1.id }, { status: 'done' }, null, []]) expect((await go(w, c.pm1, s.project.id, s.A, body)).statusCode, JSON.stringify(body)).toBe(400);
    expect((await go(w, c.pm1, s.project.id, 'nope', { to: 'in_progress' })).statusCode).toBe(404);
    expect((await go(w, c.pm1, s.project.id, randomUUID(), { to: 'in_progress' })).statusCode).toBe(404);
  });

  it('a task of ANOTHER project of the same company is not found through this one', async () => {
    const w = await world();
    const c = await company(w);
    const one = await published(w, c);
    const two = await published(w, c);
    expect((await go(w, c.pm1, one.project.id, two.A, { to: 'in_progress' })).statusCode).toBe(404);
    expect(taskOf(await getBoard(w, c.pm1, two.project.id), 'A').status).toBe('todo');
  });

  it('two people making the same move at the same moment: exactly one wins', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const results = await Promise.all([c.dev1, c.pm1, c.owner, c.dev1].map((who) => go(w, who, s.project.id, s.A, { to: 'in_progress' })));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400, 400, 400]);
    for (const r of results.filter((x) => x.statusCode === 400)) expect(fieldsOf(r)).toEqual([{ field: 'to', code: 'invalid_transition' }]);
    expect(await countAudit(c.id, 'task.status_changed')).toBe(1);
  });

  it('a manager and the assignee racing: «put back» and «submit» are serialised, never both applied', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    const [back, submit] = await Promise.all([go(w, c.pm1, s.project.id, s.A, { to: 'todo' }), go(w, c.dev1, s.project.id, s.A, { to: 'in_review' })]);
    expect([back.statusCode, submit.statusCode].sort()).toEqual([200, 400]);
    const status = taskOf(await getBoard(w, c.pm1, s.project.id), 'A').status;
    expect(status).toBe(back.statusCode === 200 ? 'todo' : 'in_review');
  });
});

describe('the board closes with the project (D-29)', () => {
  it('an archived project shows its tasks but nothing moves; reopening opens the board again with every task where it was', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`);
    const closed = await getBoard(w, c.dev1, s.project.id);
    expect(closed.state).toBe('closed');
    expect(closed.tasks.every((t) => t.moves.length === 0)).toBe(true);
    expect(taskOf(closed, 'A').status).toBe('in_progress');
    const res = await go(w, c.dev1, s.project.id, s.A, { to: 'in_review' });
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'project', code: 'board_closed' }]);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/reopen`);
    const open = await getBoard(w, c.dev1, s.project.id);
    expect(open.state).toBe('open');
    expect(taskOf(open, 'A').moves.map((m) => m.to).sort()).toEqual(['in_review', 'todo']);
    expect((await go(w, c.dev1, s.project.id, s.A, { to: 'in_review' })).statusCode).toBe(200);
  });

  it('a draft project cannot have its tasks moved even by straight request', async () => {
    const w = await world();
    const c = await company(w);
    const s = await scene(w, c);
    const res = await go(w, c.pm1, s.project.id, s.a, { to: 'in_progress' });
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'project', code: 'board_closed' }]);
    expect(await row('select status from project_tasks where id = $1', [s.a])).toMatchObject({ status: 'todo' });
  });

  it('CSRF and Origin are enforced, and a frozen company is locked out', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const url = `/projects/${s.project.id}/tasks/${s.A}/status`;
    expect((await call(w, c.dev1, 'POST', url, { to: 'in_progress' }, { csrf: null })).statusCode).toBe(403);
    expect((await call(w, c.dev1, 'POST', url, { to: 'in_progress' }, { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect(taskOf(await getBoard(w, c.pm1, s.project.id), 'A').status).toBe('todo');
    await call(w, w.staff, 'POST', `/platform/companies/${c.id}/status`, { status: 'frozen', reason: 'test' });
    expect((await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' })).statusCode).toBe(401);
  });
});

describe('a published plan stays locked while the board works', () => {
  it('moving tasks never unlocks editing: the plan calls still answer plan_locked', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    const res = await call(w, c.pm1, 'PATCH', `/projects/${s.project.id}/tasks/${s.A}`, { title: 'geç' });
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'project', code: 'plan_locked' }]);
  });
});
