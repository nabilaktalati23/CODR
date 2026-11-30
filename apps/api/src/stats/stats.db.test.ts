import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* TA-06 … TA-11 end to end: a task in full, its timeline and comments, its files (the policy is checked on the CONTENT), «Görevlerim» and the
   manager's review queue, as real HTTP on a real PostgreSQL (limited role + row-level security) — docs/decisions.md D-32…D-36. */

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

type Overview = {
  projects: { active: number; overdue: number };
  tasks: { total: number; todo: number; inProgress: number; inReview: number; done: number; percent: number | null };
  areas: Array<{ area: string; total: number; done: number; percent: number | null }>;
  review: { waiting: number; oldestSince: string | null };
  overdue: Array<{ id: string; key: string; dueDate: string; openTasks: number }>;
  mine: { open: number; inReview: number; returned: number };
  week: { approved: number; approvedBefore: number };
  health: Array<{ id: string; key: string; name: string; client: string | null; done: number; total: number; percent: number | null; dueDate: string | null; overdue: boolean }>;
  activity: Array<{ id: string; kind: string; at: string; actor: { id: string; name: string }; task: { id: string; title: string }; project: { id: string; key: string }; from: string | null; to: string | null; fileAdded: boolean | null }>;
};
const overview = async (w: World, who: Who | null) => {
  const res = await call(w, who, 'GET', '/overview');
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Overview;
};
const move = async (w: World, who: Who, s: { project: { id: string } }, taskId: string, body: unknown) => expect((await call(w, who, 'POST', `/projects/${s.project.id}/tasks/${taskId}/status`, body)).statusCode).toBe(200);
const areaOf = (o: Overview, area: string) => o.areas.find((a) => a.area === area)!;
const approveDirectly = async (taskId: string, by: Who) => {
  for (const status of ['in_progress', 'in_review']) await row('update project_tasks set status = $2 where id = $1', [taskId, status]);
  await row("update project_tasks set status = 'done', approved_at = now(), approved_by_id = $2 where id = $1", [taskId, by.id]);
};

describe('the overview numbers (ST-01, ST-02)', () => {
  it('counts the tasks of the active projects: nothing finished yet; an area without tasks has no percentage (not 0 %)', async () => {
    const w = await world();
    const c = await company(w);
    await published(w, c);
    const o = await overview(w, c.owner);
    expect(o.projects).toEqual({ active: 1, overdue: 0 });
    expect(o.tasks).toEqual({ total: 4, todo: 4, inProgress: 0, inReview: 0, done: 0, percent: 0 });
    expect(o.areas.map((a) => a.area)).toEqual(['fe', 'be', 'db', 'ts']);
    expect(areaOf(o, 'be')).toEqual({ area: 'be', total: 4, done: 0, percent: 0 });
    expect(areaOf(o, 'fe')).toEqual({ area: 'fe', total: 0, done: 0, percent: null });
    expect(o.review).toEqual({ waiting: 0, oldestSince: null });
    expect(o.overdue).toEqual([]);
  });

  it('only an APPROVED task counts as done: submitted work is in review, never finished', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await move(w, c.dev1, s, s.A, { to: 'in_progress' });
    await move(w, c.dev1, s, s.A, { to: 'in_review' });
    let o = await overview(w, c.owner);
    expect(o.tasks).toMatchObject({ todo: 3, inProgress: 0, inReview: 1, done: 0, percent: 0 });
    expect(o.review.waiting).toBe(1);
    expect(o.review.oldestSince).toEqual(expect.any(String));
    await move(w, c.pm1, s, s.A, { to: 'done' });
    o = await overview(w, c.owner);
    expect(o.tasks).toMatchObject({ todo: 3, inReview: 0, done: 1, percent: 25 });
    expect(areaOf(o, 'be')).toEqual({ area: 'be', total: 4, done: 1, percent: 25 });
    expect(o.review).toEqual({ waiting: 0, oldestSince: null });
  });

  it('counts every area on its own, and the percentage is rounded', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c, { D: 'fe', C: 'db' });
    const o = await overview(w, c.owner);
    expect([areaOf(o, 'fe').total, areaOf(o, 'be').total, areaOf(o, 'db').total, areaOf(o, 'ts').total]).toEqual([1, 2, 1, 0]);
    expect(areaOf(o, 'ts').percent).toBeNull();
    await approveDirectly(s.C, c.pm1);
    expect((await overview(w, c.owner)).tasks.percent).toBe(25);
    await approveDirectly(s.D, c.pm1);
    const after = await overview(w, c.owner);
    expect(after.tasks.percent).toBe(50);
    expect(areaOf(after, 'fe')).toEqual({ area: 'fe', total: 1, done: 1, percent: 100 });
  });

  it('shows each person only what they may see (D-17): the Owner everything, the manager and the team their project, a stranger nothing', async () => {
    const w = await world();
    const c = await company(w);
    await published(w, c);
    expect((await overview(w, c.owner)).tasks.total).toBe(4);
    expect((await overview(w, c.pm1)).tasks.total).toBe(4);
    expect((await overview(w, c.dev1)).tasks.total).toBe(4);
    const stranger = await overview(w, c.pm2);
    expect(stranger.tasks).toEqual({ total: 0, todo: 0, inProgress: 0, inReview: 0, done: 0, percent: null });
    expect(stranger.projects).toEqual({ active: 0, overdue: 0 });
  });

  it('mine counts only the unfinished tasks given to this person, and those sent back', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect((await overview(w, c.dev1)).mine).toEqual({ open: 2, inReview: 0, returned: 0 });
    expect((await overview(w, c.dev2)).mine).toEqual({ open: 1, inReview: 0, returned: 0 });
    expect((await overview(w, c.owner)).mine).toEqual({ open: 0, inReview: 0, returned: 0 });
    await move(w, c.dev1, s, s.A, { to: 'in_progress' });
    await move(w, c.dev1, s, s.A, { to: 'in_review' });
    expect((await overview(w, c.dev1)).mine).toEqual({ open: 2, inReview: 1, returned: 0 });
    await move(w, c.pm1, s, s.A, { to: 'in_progress', reason: 'Eksik' });
    expect((await overview(w, c.dev1)).mine).toEqual({ open: 2, inReview: 0, returned: 1 });
    await move(w, c.dev1, s, s.A, { to: 'in_review' });
    await move(w, c.pm1, s, s.A, { to: 'done' });
    expect((await overview(w, c.dev1)).mine).toEqual({ open: 1, inReview: 0, returned: 0 });
  });

  it('draft and archived projects are not counted; reopening brings them back', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await newProject(w, c.pm1);
    expect((await overview(w, c.owner)).projects.active).toBe(1);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`);
    expect(await overview(w, c.owner)).toMatchObject({ projects: { active: 0 }, tasks: { total: 0, percent: null } });
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/reopen`);
    expect((await overview(w, c.owner)).tasks.total).toBe(4);
  });

  it('a project is overdue only when its due date has passed AND tasks are unfinished; today is not late', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await row(`update projects set due_date = '2999-01-01' where id = $1`, [s.project.id]);
    expect((await overview(w, c.owner)).overdue).toEqual([]);
    await row(`update projects set due_date = (now() at time zone 'utc')::date where id = $1`, [s.project.id]);
    expect((await overview(w, c.owner)).projects.overdue).toBe(0);
    await row(`update projects set due_date = '2000-01-01' where id = $1`, [s.project.id]);
    const o = await overview(w, c.owner);
    expect(o.projects.overdue).toBe(1);
    expect(o.overdue).toEqual([{ id: s.project.id, key: expect.any(String), name: expect.any(String), dueDate: '2000-01-01', openTasks: 4 }]);
    expect((await overview(w, c.pm2)).overdue).toEqual([]);
    for (const id of [s.A, s.B, s.C, s.D]) await approveDirectly(id, c.pm1);
    expect(await overview(w, c.owner)).toMatchObject({ projects: { active: 1, overdue: 0 }, overdue: [] });
  });

  it('never mixes companies, and needs a signed-in member', async () => {
    const w = await world();
    const a = await company(w);
    const b = await company(w);
    await published(w, a);
    expect((await overview(w, b.owner)).tasks.total).toBe(0);
    expect((await call(w, null, 'GET', '/overview')).statusCode).toBe(401);
  });
});

describe('project health and recent activity (the dashboards)', () => {
  it('gives every active project its own done ÷ total, the least finished first; an empty project has no percentage', async () => {
    const w = await world();
    const c = await company(w);
    const s1 = await published(w, c);
    const s2 = await published(w, c);
    await approveDirectly(s1.A, c.pm1);
    await approveDirectly(s1.B, c.pm1);
    await approveDirectly(s1.C, c.pm1);
    const o = await overview(w, c.owner);
    expect(o.health.map((h) => [h.id, h.done, h.total, h.percent])).toEqual([[s2.project.id, 0, 4, 0], [s1.project.id, 3, 4, 75]]);
    expect(o.health[0]).toMatchObject({ key: expect.any(String), name: expect.any(String), client: null, dueDate: null, overdue: false });
    await row(`update projects set due_date = '2000-01-01' where id = $1`, [s2.project.id]);
    expect((await overview(w, c.owner)).health[0]).toMatchObject({ dueDate: '2000-01-01', overdue: true });
  });

  it('health shows only the projects this person sees; a stranger has none', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect((await overview(w, c.dev1)).health.map((h) => h.id)).toEqual([s.project.id]);
    expect((await overview(w, c.pm2)).health).toEqual([]);
  });

  it('lists the latest moves, comments and files, newest first, with who and which task; never another project\'s', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const other = await published(w, c);
    await move(w, c.dev1, s, s.A, { to: 'in_progress' });
    expect((await call(w, c.dev1, 'POST', `/projects/${s.project.id}/tasks/${s.A}/comments`, { body: 'Başladım' })).statusCode).toBe(201);
    await move(w, c.dev1, s, s.A, { to: 'in_review' });
    await move(w, c.dev2, other, other.C, { to: 'in_progress' });
    const mine = await overview(w, c.dev1);
    expect(mine.activity.map((a) => [a.kind, a.to, a.task.id])).toEqual([['status', 'in_progress', other.C], ['status', 'in_review', s.A], ['comment', null, s.A], ['status', 'in_progress', s.A]]);
    expect(mine.activity[1]).toMatchObject({ actor: { id: c.dev1.id }, project: { id: s.project.id }, from: 'in_progress' });
    const owner = await overview(w, c.owner);
    expect(owner.activity).toHaveLength(4);
    expect(owner.activity[0]).toMatchObject({ project: { id: other.project.id }, task: { id: other.C } });
    expect((await overview(w, c.pm2)).activity).toEqual([]);
  });

  it('keeps only the eight latest happenings', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await move(w, c.dev1, s, s.A, { to: 'in_progress' });
    for (let i = 0; i < 9; i++) expect((await call(w, c.dev1, 'POST', `/projects/${s.project.id}/tasks/${s.A}/comments`, { body: `yorum ${i}` })).statusCode).toBe(201);
    expect((await overview(w, c.owner)).activity).toHaveLength(8);
  });

  it('counts approvals of the last 7 days against the 7 days before, only inside the scope the person sees', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const other = await published(w, c);
    expect((await overview(w, c.owner)).week).toEqual({ approved: 0, approvedBefore: 0 });
    await approveDirectly(s.A, c.pm1);
    await approveDirectly(s.B, c.pm1);
    await approveDirectly(s.C, c.pm1);
    await approveDirectly(other.A, c.pm1);
    await row("update project_tasks set approved_at = now() - interval '9 days' where id = $1", [s.B]); // the week before
    await row("update project_tasks set approved_at = now() - interval '20 days' where id = $1", [s.C]); // older: counted in neither
    expect((await overview(w, c.owner)).week).toEqual({ approved: 2, approvedBefore: 1 });
    expect((await overview(w, c.pm1)).week).toEqual({ approved: 2, approvedBefore: 1 });
    expect((await overview(w, c.pm2)).week).toEqual({ approved: 0, approvedBefore: 0 }); // not on either project
    expect((await overview(w, c.dev1)).week).toEqual({ approved: 2, approvedBefore: 1 }); // on both teams
  });

  describe('GET /overview/approvals (the period filter)', () => {
    type Approvals = { period: string; total: number; buckets: Array<{ at: string; approved: number }> };
    const approvals = async (w: World, who: Who | null, query = '') => call(w, who, 'GET', `/overview/approvals${query}`);
    const ok = async (w: World, who: Who | null, query = '') => {
      const res = await approvals(w, who, query);
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as Approvals;
    };

    it('counts real approvals per hour (day), per day (week) and per day (month); older approvals fall outside each window', async () => {
      const w = await world();
      const c = await company(w);
      const s = await published(w, c);
      const other = await published(w, c);
      for (const id of [s.A, s.B, s.C]) await approveDirectly(id, c.pm1);
      await approveDirectly(other.A, c.pm1);
      await row("update project_tasks set approved_at = now() - interval '150 minutes' where id = $1", [s.A]); // 2–3 h ago
      await row("update project_tasks set approved_at = now() - interval '3 days' where id = $1", [s.B]);
      await row("update project_tasks set approved_at = now() - interval '20 days' where id = $1", [s.C]);

      const day = await ok(w, c.owner, '?period=day');
      expect(day.period).toBe('day');
      expect(day.buckets).toHaveLength(24);
      expect(day.total).toBe(2); // other.A (now) and s.A (2.5 h ago)
      expect(day.buckets[23]!.approved).toBe(1);
      expect(day.buckets[21]!.approved).toBe(1); // bucket k = 2 covers 2–3 h ago
      expect(day.buckets.reduce((n, b) => n + b.approved, 0)).toBe(day.total);

      const week = await ok(w, c.owner); // week is the default
      expect(week.period).toBe('week');
      expect(week.buckets).toHaveLength(7);
      expect(week.total).toBe(3);
      expect(week.buckets[6]!.approved).toBe(2);
      expect(week.buckets[3]!.approved).toBe(1); // 3 days ago

      const month = await ok(w, c.owner, '?period=month');
      expect(month.buckets).toHaveLength(30);
      expect(month.total).toBe(4); // the 20-day-old approval is inside a month
      expect(month.buckets[9]!.approved).toBe(1);
      expect(month.buckets.map((b) => b.at)).toEqual([...month.buckets.map((b) => b.at)].sort()); // oldest first
    });

    it('is scoped like the overview: a PM without the projects sees zeros, a developer sees their projects', async () => {
      const w = await world();
      const c = await company(w);
      const s = await published(w, c);
      await approveDirectly(s.A, c.pm1);
      expect((await ok(w, c.pm1, '?period=week')).total).toBe(1);
      expect((await ok(w, c.pm2, '?period=week')).total).toBe(0);
      expect((await ok(w, c.dev1, '?period=week')).total).toBe(1);
    });

    it('rejects an unknown period and an anonymous caller', async () => {
      const w = await world();
      const c = await company(w);
      const bad = await approvals(w, c.owner, '?period=year');
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.fields).toEqual([{ field: 'period', code: 'invalid_enum_value' }]);
      expect((await approvals(w, null, '?period=week')).statusCode).toBe(401);
    });
  });
});
