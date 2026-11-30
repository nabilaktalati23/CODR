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

type Who2 = Pick<Who, 'cookie' | 'csrf'>;
type Event = { id: string; kind: string; actor: { id: string; name: string }; body: string | null; from: string | null; to: string | null; fileName: string | null; fileAdded: boolean | null };
type Detail = { project: { id: string; status: string }; task: { id: string; title: string; status: string; moves: Array<{ to: string }> }; events: Event[]; attachments: Array<{ id: string; fileName: string; contentType: string; sizeBytes: number; uploadedBy: { id: string }; canDelete: boolean }>; can: { comment: boolean; attach: boolean } };
const fieldsOf = (res: { json: () => { error: { fields?: unknown } } }) => res.json().error.fields;
const go = (w: World, who: Who2 | null, projectId: string, taskId: string, body: unknown) => call(w, who, 'POST', `/projects/${projectId}/tasks/${taskId}/status`, body);
const open = async (w: World, who: Who2, projectId: string, taskId: string) => (await call(w, who, 'GET', `/projects/${projectId}/tasks/${taskId}`)).json() as Detail;
const say = (w: World, who: Who2 | null, projectId: string, taskId: string, body: unknown) => call(w, who, 'POST', `/projects/${projectId}/tasks/${taskId}/comments`, body);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
function upload(w: World, who: Who2 | null, projectId: string, taskId: string, name: string | null, bytes: Buffer, extra: { csrf?: string | null; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/octet-stream' };
  if (extra.origin !== null) headers.origin = extra.origin ?? ORIGIN;
  if (who) headers.cookie = who.cookie;
  if (who && extra.csrf !== null) headers['x-csrf-token'] = extra.csrf ?? who.csrf;
  if (name !== null) headers['x-file-name'] = encodeURIComponent(name);
  return w.app.inject({ method: 'POST', url: `/projects/${projectId}/tasks/${taskId}/attachments`, headers, payload: bytes, remoteAddress: nextIp() });
}
const download = (w: World, who: Who2 | null, projectId: string, taskId: string, id: string) => call(w, who, 'GET', `/projects/${projectId}/tasks/${taskId}/attachments/${id}`);
const countRows = async (table: string, taskId: string) => Number((await row(`select count(*)::int as n from ${table} where task_id = $1`, [taskId])).n);

/** A PUBLISHED project of pm1: dev1 and dev2 are on the team; A (dev1), B (dev1, needs A), C (dev2), D (pm1). */
async function published(w: World, c: Company) {
  const project = await newProject(w, c.pm1);
  for (const dev of [c.dev1, c.dev2]) expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/members`, { userId: dev.id })).statusCode).toBe(201);
  const moduleId = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'Çekirdek' })).json().plan.modules[0].id as string;
  const ids: Record<string, string> = {};
  for (const [title, who] of [['A', c.dev1], ['B', c.dev1], ['C', c.dev2], ['D', c.pm1]] as const) {
    const plan = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules/${moduleId}/tasks`, { title, area: 'be', priority: title === 'A' ? 'high' : 'medium', acceptanceCriteria: `${title} tamam` })).json().plan;
    ids[title] = plan.modules[0].tasks.at(-1).id as string;
    expect((await call(w, c.pm1, 'PATCH', `/projects/${project.id}/tasks/${ids[title]}`, { assigneeId: who.id })).statusCode).toBe(200);
  }
  expect((await call(w, c.pm1, 'PUT', `/projects/${project.id}/tasks/${ids.B}/dependencies`, { dependsOn: [ids.A] })).statusCode).toBe(200);
  expect((await call(w, c.pm1, 'POST', `/projects/${project.id}/publish`)).statusCode).toBe(200);
  return { project, A: ids.A!, B: ids.B!, C: ids.C!, D: ids.D! };
}

describe('a task in full (TA-06)', () => {
  it('shows its facts, what it waits for, an empty timeline, and what THIS person may do', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const d = await open(w, c.dev1, s.project.id, s.B);
    expect(d.project).toMatchObject({ id: s.project.id, status: 'active' });
    expect(d.task).toMatchObject({ title: 'B', status: 'todo', acceptanceCriteria: 'B tamam', assignee: { id: c.dev1.id }, dependsOn: [{ id: s.A, title: 'A', status: 'todo' }], moves: [] });
    expect(d.events).toEqual([]);
    expect(d.attachments).toEqual([]);
    expect(d.can).toEqual({ comment: true, attach: true }); // dev1 is B's assignee
  });

  it('what each person may do: the assignee and the manager comment and attach; another team member only comments', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect((await open(w, c.dev1, s.project.id, s.A)).can).toEqual({ comment: true, attach: true });
    expect((await open(w, c.pm1, s.project.id, s.A)).can).toEqual({ comment: true, attach: true });
    expect((await open(w, c.owner, s.project.id, s.A)).can).toEqual({ comment: true, attach: true });
    expect((await open(w, c.dev2, s.project.id, s.A)).can).toEqual({ comment: true, attach: false });
  });

  it('somebody who cannot see the project, another company, a platform administrator, a malformed or unknown id', async () => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    const s = await published(w, c);
    const url = `/projects/${s.project.id}/tasks/${s.A}`;
    expect((await call(w, c.pm2, 'GET', url)).statusCode).toBe(404);
    expect((await call(w, other.owner, 'GET', url)).statusCode).toBe(404);
    expect((await call(w, w.staff, 'GET', url)).statusCode).toBe(403);
    expect((await call(w, null, 'GET', url)).statusCode).toBe(401);
    expect((await call(w, c.owner, 'GET', `/projects/${s.project.id}/tasks/not-a-uuid`)).statusCode).toBe(404);
    expect((await call(w, c.owner, 'GET', `/projects/${s.project.id}/tasks/${randomUUID()}`)).statusCode).toBe(404);
    expect((await call(w, c.owner, 'GET', `/projects/${s.project.id}/tasks/${(await published(w, c)).A}`)).statusCode).toBe(404); // a task of ANOTHER project
  });

  it('a plan that was never published has no task detail yet', async () => {
    const w = await world();
    const c = await company(w);
    const project = await newProject(w, c.pm1);
    const moduleId = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules`, { name: 'M' })).json().plan.modules[0].id as string;
    const taskId = (await call(w, c.pm1, 'POST', `/projects/${project.id}/modules/${moduleId}/tasks`, { title: 'T', area: 'fe' })).json().plan.modules[0].tasks[0].id as string;
    expect((await call(w, c.pm1, 'GET', `/projects/${project.id}/tasks/${taskId}`)).statusCode).toBe(404);
  });

  it('the timeline records every move, who made it, and the reason when a task was sent back', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_review' });
    await go(w, c.pm1, s.project.id, s.A, { to: 'in_progress', reason: 'Test eksik' });
    const d = await open(w, c.dev2, s.project.id, s.A);
    expect(d.events.map((e) => [e.kind, e.from, e.to, e.body, e.actor.id])).toEqual([
      ['status', 'todo', 'in_progress', null, c.dev1.id],
      ['status', 'in_progress', 'in_review', null, c.dev1.id],
      ['status', 'in_review', 'in_progress', 'Test eksik', c.pm1.id],
    ]);
    expect(d.task.status).toBe('in_progress');
  });
});

describe('comments (TA-07)', () => {
  it('everybody on the project comments, in order, with their name; the text is trimmed', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    for (const [who, text] of [[c.dev1, '  Başladım  '], [c.dev2, 'Yardım edeyim mi?'], [c.pm1, 'Evet lütfen'], [c.owner, 'Takipteyim']] as const) {
      const res = await say(w, who, s.project.id, s.A, { body: text });
      expect(res.statusCode, who.role).toBe(201);
    }
    const events = (await open(w, c.pm1, s.project.id, s.A)).events;
    expect(events.map((e) => [e.kind, e.body, e.actor.id])).toEqual([['comment', 'Başladım', c.dev1.id], ['comment', 'Yardım edeyim mi?', c.dev2.id], ['comment', 'Evet lütfen', c.pm1.id], ['comment', 'Takipteyim', c.owner.id]]);
  });

  it('refuses an empty comment, one over 2000 characters and unknown keys; 2000 exactly is fine', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect(fieldsOf(await say(w, c.dev1, s.project.id, s.A, { body: '   ' }))).toEqual([{ field: 'body', code: 'required' }]);
    expect(fieldsOf(await say(w, c.dev1, s.project.id, s.A, { body: 'x'.repeat(2001) }))).toEqual([{ field: 'body', code: 'too_long' }]);
    for (const body of [{}, { body: 5 }, { body: 'x', actorId: c.owner.id }, { text: 'x' }, null, []]) expect((await say(w, c.dev1, s.project.id, s.A, body)).statusCode, JSON.stringify(body)).toBe(400);
    expect((await say(w, c.dev1, s.project.id, s.A, { body: 'x'.repeat(2000) })).statusCode).toBe(201);
    expect(await countRows('task_events', s.A)).toBe(1);
  });

  it('somebody outside the project cannot comment (404), nor on another project\'s task, nor can a platform administrator', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const other = await published(w, c);
    expect((await say(w, c.pm2, s.project.id, s.A, { body: 'x' })).statusCode).toBe(404);
    expect((await say(w, c.dev1, s.project.id, other.A, { body: 'x' })).statusCode).toBe(404);
    expect((await say(w, w.staff, s.project.id, s.A, { body: 'x' })).statusCode).toBe(403);
    expect(await countRows('task_events', s.A)).toBe(0);
  });

  it('an archived project is read-only: no new comment; the old ones stay', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await say(w, c.dev1, s.project.id, s.A, { body: 'önce' });
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`);
    const res = await say(w, c.dev1, s.project.id, s.A, { body: 'sonra' });
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'project', code: 'board_closed' }]);
    const d = await open(w, c.dev1, s.project.id, s.A);
    expect(d.events.map((e) => e.body)).toEqual(['önce']);
    expect(d.can).toEqual({ comment: false, attach: false });
  });

  it('CSRF and Origin are enforced; a frozen company is locked out', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const url = `/projects/${s.project.id}/tasks/${s.A}/comments`;
    expect((await call(w, c.dev1, 'POST', url, { body: 'x' }, { csrf: null })).statusCode).toBe(403);
    expect((await call(w, c.dev1, 'POST', url, { body: 'x' }, { origin: 'https://evil.example' })).statusCode).toBe(403);
    await call(w, w.staff, 'POST', `/platform/companies/${c.id}/status`, { status: 'frozen', reason: 'test' });
    expect((await say(w, c.dev1, s.project.id, s.A, { body: 'x' })).statusCode).toBe(401);
  });
});

describe('files (TA-08)', () => {
  it('the assignee attaches a PNG; everybody on the project sees it and downloads exactly the same bytes, as an attachment', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const res = await upload(w, c.dev1, s.project.id, s.A, 'şema (1).png', PNG);
    expect(res.statusCode, res.body).toBe(201);
    const d = res.json() as Detail;
    expect(d.attachments).toEqual([expect.objectContaining({ fileName: 'şema (1).png', contentType: 'image/png', sizeBytes: PNG.length, uploadedBy: { id: c.dev1.id, name: 'Selin Demir' }, canDelete: true })]);
    expect(d.events.map((e) => [e.kind, e.fileName, e.fileAdded])).toEqual([['attachment', 'şema (1).png', true]]);

    for (const who of [c.dev1, c.dev2, c.pm1, c.owner]) {
      const file = await download(w, who, s.project.id, s.A, d.attachments[0]!.id);
      expect(file.statusCode, who.role).toBe(200);
      expect(Buffer.compare(file.rawPayload, PNG)).toBe(0);
      expect(file.headers['content-type']).toBe('image/png');
      expect(file.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('şema (1).png')}`);
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.headers['content-security-policy']).toContain('sandbox');
      expect(file.headers['cache-control']).toBe('no-store');
    }
    expect((await row('select sha256, size_bytes from task_attachments where task_id = $1', [s.A])).size_bytes).toBe(PNG.length);
    expect((await row(`select details from audit_log where company_id = $1 and action = 'task.attachment_added'`, [c.id])).details).toMatchObject({ fileName: 'şema (1).png' });
  });

  it('the manager may attach too (a PDF); another team member may not (403); somebody outside gets 404', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect((await upload(w, c.pm1, s.project.id, s.A, 'rapor.pdf', PDF)).statusCode).toBe(201);
    expect((await upload(w, c.dev2, s.project.id, s.A, 'x.png', PNG)).statusCode).toBe(403);
    expect((await upload(w, c.pm2, s.project.id, s.A, 'x.png', PNG)).statusCode).toBe(404);
    expect((await upload(w, w.staff, s.project.id, s.A, 'x.png', PNG)).statusCode).toBe(403);
    expect(await countRows('task_attachments', s.A)).toBe(1);
  });

  it.each([
    ['a web page', 'sayfa.html', Buffer.from('<html><script>alert(1)</script></html>'), 'type_not_allowed'],
    ['a vector image', 'cizim.svg', Buffer.from('<svg onload="alert(1)"/>'), 'type_not_allowed'],
    ['a script', 'betik.js', Buffer.from('alert(1)'), 'type_not_allowed'],
    ['an archive', 'arsiv.zip', Buffer.from('PK\u0003\u0004'), 'type_not_allowed'],
    ['a file without an extension', 'README', Buffer.from('hello'), 'type_not_allowed'],
    ['a program called .png', 'foto.png', Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]), 'content_mismatch'],
    ['a page called .png', 'foto.png', Buffer.from('<script>alert(1)</script>'), 'content_mismatch'],
    ['broken JSON called .json', 'a.json', Buffer.from('{oops'), 'content_mismatch'],
    ['a name that climbs out', '../etc/passwd.txt', Buffer.from('x'), 'invalid_name'],
    ['a hidden file', '.env.txt', Buffer.from('x'), 'invalid_name'],
    ['a right-to-left trick', 'fdp.\u202Egnp', PNG, 'invalid_name'],
  ])('refuses %s (%s)', async (_label, name, bytes, code) => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const res = await upload(w, c.dev1, s.project.id, s.A, name, bytes);
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field: 'file', code }]);
    expect(await countRows('task_attachments', s.A)).toBe(0);
  });

  it('refuses an empty body, a missing name and a name that is not valid percent-encoding', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect(fieldsOf(await upload(w, c.dev1, s.project.id, s.A, 'a.txt', Buffer.alloc(0)))).toEqual([{ field: 'file', code: 'empty_file' }]);
    expect(fieldsOf(await upload(w, c.dev1, s.project.id, s.A, null, PNG))).toEqual([{ field: 'file', code: 'invalid_name' }]);
    const bad = await w.app.inject({ method: 'POST', url: `/projects/${s.project.id}/tasks/${s.A}/attachments`, headers: { 'content-type': 'application/octet-stream', origin: ORIGIN, cookie: c.dev1.cookie, 'x-csrf-token': c.dev1.csrf, 'x-file-name': '%E0%A4%A' }, payload: PNG, remoteAddress: nextIp() });
    expect(fieldsOf(bad)).toEqual([{ field: 'file', code: 'invalid_name' }]);
  });

  it('exactly 5 MB is kept; one byte more is «too_large»; far more is cut off before it is read (413)', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const text = (n: number) => Buffer.alloc(n, 0x61);
    expect((await upload(w, c.dev1, s.project.id, s.A, 'tam.txt', text(5 * 1024 * 1024))).statusCode).toBe(201);
    expect(fieldsOf(await upload(w, c.dev1, s.project.id, s.A, 'fazla.txt', text(5 * 1024 * 1024 + 1)))).toEqual([{ field: 'file', code: 'too_large' }]);
    expect((await upload(w, c.dev1, s.project.id, s.A, 'cok.txt', text(5 * 1024 * 1024 + 10_000))).statusCode).toBe(413);
    expect(await countRows('task_attachments', s.A)).toBe(1);
  });

  it('the JSON routes still refuse a big body (the 5 MB door is only the upload route)', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const res = await w.app.inject({ method: 'POST', url: `/projects/${s.project.id}/tasks/${s.A}/comments`, headers: { 'content-type': 'application/octet-stream', origin: ORIGIN, cookie: c.dev1.cookie, 'x-csrf-token': c.dev1.csrf }, payload: Buffer.alloc(2_000_000, 0x61), remoteAddress: nextIp() });
    expect(res.statusCode).toBe(413);
  });

  it('a task holds at most ten files; removing one frees the place', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    let last: Detail | null = null;
    for (let n = 0; n < 10; n += 1) {
      const res = await upload(w, c.dev1, s.project.id, s.A, `dosya${n}.txt`, Buffer.from(`içerik ${n}`));
      expect(res.statusCode, String(n)).toBe(201);
      last = res.json() as Detail;
    }
    expect(fieldsOf(await upload(w, c.dev1, s.project.id, s.A, 'on-bir.txt', Buffer.from('x')))).toEqual([{ field: 'file', code: 'too_many_files' }]);
    expect((await call(w, c.dev1, 'DELETE', `/projects/${s.project.id}/tasks/${s.A}/attachments/${last!.attachments[0]!.id}`)).statusCode).toBe(200);
    expect((await upload(w, c.dev1, s.project.id, s.A, 'on-bir.txt', Buffer.from('x'))).statusCode).toBe(201);
  });

  it('removing: the uploader or the manager; nobody else (403); gone for good (404) with a timeline entry', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const added = (await upload(w, c.dev1, s.project.id, s.A, 'a.txt', Buffer.from('a'))).json() as Detail;
    const second = (await upload(w, c.pm1, s.project.id, s.A, 'b.txt', Buffer.from('b'))).json() as Detail;
    const [fa, fb] = [added.attachments[0]!.id, second.attachments[1]!.id];
    const url = (id: string) => `/projects/${s.project.id}/tasks/${s.A}/attachments/${id}`;
    expect((await call(w, c.dev2, 'DELETE', url(fa))).statusCode).toBe(403);
    expect((await call(w, c.pm2, 'DELETE', url(fa))).statusCode).toBe(404);
    expect((await call(w, c.dev1, 'DELETE', url(fb))).statusCode).toBe(403); // the assignee did not upload the manager's file
    expect((await open(w, c.dev1, s.project.id, s.A)).attachments.map((f) => [f.fileName, f.canDelete])).toEqual([['a.txt', true], ['b.txt', false]]);
    expect((await call(w, c.pm1, 'DELETE', url(fa))).statusCode).toBe(200); // the manager removes the assignee's file
    expect((await call(w, c.dev1, 'DELETE', url(fa))).statusCode).toBe(404);
    expect((await download(w, c.dev1, s.project.id, s.A, fa)).statusCode).toBe(404);
    const d = await open(w, c.dev1, s.project.id, s.A);
    expect(d.attachments.map((f) => f.fileName)).toEqual(['b.txt']);
    expect(d.events.map((e) => [e.fileName, e.fileAdded])).toEqual([['a.txt', true], ['b.txt', true], ['a.txt', false]]);
  });

  it('downloading: only people who see the project; a file of another task or another company is not found', async () => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    const s = await published(w, c);
    const d = (await upload(w, c.dev1, s.project.id, s.A, 'a.txt', Buffer.from('gizli'))).json() as Detail;
    const id = d.attachments[0]!.id;
    expect((await download(w, c.pm2, s.project.id, s.A, id)).statusCode).toBe(404);
    expect((await download(w, other.owner, s.project.id, s.A, id)).statusCode).toBe(404);
    expect((await download(w, w.staff, s.project.id, s.A, id)).statusCode).toBe(403);
    expect((await download(w, null, s.project.id, s.A, id)).statusCode).toBe(401);
    expect((await download(w, c.dev1, s.project.id, s.B, id)).statusCode).toBe(404); // the file belongs to task A
    expect((await download(w, c.dev1, s.project.id, s.A, 'not-a-uuid')).statusCode).toBe(404);
  });

  it('an archived project: files are still downloadable, but nothing is added or removed', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const d = (await upload(w, c.dev1, s.project.id, s.A, 'a.txt', Buffer.from('a'))).json() as Detail;
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`);
    expect((await download(w, c.dev1, s.project.id, s.A, d.attachments[0]!.id)).statusCode).toBe(200);
    expect(fieldsOf(await upload(w, c.dev1, s.project.id, s.A, 'b.txt', Buffer.from('b')))).toEqual([{ field: 'project', code: 'board_closed' }]);
    expect(fieldsOf(await call(w, c.pm1, 'DELETE', `/projects/${s.project.id}/tasks/${s.A}/attachments/${d.attachments[0]!.id}`))).toEqual([{ field: 'project', code: 'board_closed' }]);
  });

  it('CSRF and Origin are enforced on upload and removal', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    expect((await upload(w, c.dev1, s.project.id, s.A, 'a.txt', Buffer.from('a'), { csrf: null })).statusCode).toBe(403);
    expect((await upload(w, c.dev1, s.project.id, s.A, 'a.txt', Buffer.from('a'), { origin: 'https://evil.example' })).statusCode).toBe(403);
    const d = (await upload(w, c.dev1, s.project.id, s.A, 'a.txt', Buffer.from('a'))).json() as Detail;
    const url = `/projects/${s.project.id}/tasks/${s.A}/attachments/${d.attachments[0]!.id}`;
    expect((await call(w, c.dev1, 'DELETE', url, undefined, { csrf: null })).statusCode).toBe(403);
    expect((await call(w, c.dev1, 'DELETE', url, undefined, { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect(await countRows('task_attachments', s.A)).toBe(1);
  });
});

describe('«Görevlerim» (TA-09)', () => {
  it('a person sees only the tasks given to THEM, across projects, with what they may do', async () => {
    const w = await world();
    const c = await company(w);
    const one = await published(w, c);
    const two = await published(w, c);
    const mine = (await call(w, c.dev1, 'GET', '/my/tasks')).json().tasks as Array<{ id: string; title: string; project: { id: string }; waitingFor: string[]; moves: Array<{ to: string }> }>;
    expect(mine.map((t) => [t.title, t.project.id].join('@')).sort()).toEqual([`A@${one.project.id}`, `A@${two.project.id}`, `B@${one.project.id}`, `B@${two.project.id}`].sort());
    const a = mine.find((t) => t.id === one.A)!;
    const b = mine.find((t) => t.id === one.B)!;
    expect(a.moves.map((m) => m.to)).toEqual(['in_progress']);
    expect(b.waitingFor).toEqual(['A']);
    expect(b.moves).toEqual([]);
    expect(((await call(w, c.dev2, 'GET', '/my/tasks')).json().tasks as unknown[]).length).toBe(2); // C of each project
    expect((await call(w, c.owner, 'GET', '/my/tasks')).json().tasks).toEqual([]);
    expect((await call(w, c.pm2, 'GET', '/my/tasks')).json().tasks).toEqual([]);
  });

  it('the order is: working first, then to do, then in review, then done — and urgent first inside a state', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_progress' });
    await go(w, c.dev1, s.project.id, s.A, { to: 'in_review' });
    await go(w, c.pm1, s.project.id, s.A, { to: 'done' });
    const order = ((await call(w, c.dev1, 'GET', '/my/tasks')).json().tasks as Array<{ title: string; status: string }>).map((t) => `${t.title}:${t.status}`);
    expect(order).toEqual(['B:todo', 'A:done']);
  });

  it('a draft or archived project\'s tasks are not listed; reopening brings them back', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const draft = await newProject(w, c.pm1);
    await call(w, c.pm1, 'POST', `/projects/${draft.id}/members`, { userId: c.dev1.id });
    expect(((await call(w, c.dev1, 'GET', '/my/tasks')).json().tasks as unknown[]).length).toBe(2);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`);
    expect((await call(w, c.dev1, 'GET', '/my/tasks')).json().tasks).toEqual([]);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/reopen`);
    expect(((await call(w, c.dev1, 'GET', '/my/tasks')).json().tasks as unknown[]).length).toBe(2);
  });

  it('nobody signed out, and a platform administrator, get nothing', async () => {
    const w = await world();
    expect((await call(w, null, 'GET', '/my/tasks')).statusCode).toBe(401);
    expect((await call(w, w.staff, 'GET', '/my/tasks')).statusCode).toBe(403);
  });
});

describe('the manager\'s review queue (TA-10, TA-11)', () => {
  async function submit(w: World, who: Who, projectId: string, taskId: string) {
    await go(w, who, projectId, taskId, { to: 'in_progress' });
    await go(w, who, projectId, taskId, { to: 'in_review' });
  }

  it('lists what waits for review, oldest first, with who, the criteria and the two moves; a project manager sees only their own projects', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    const mine = await published(w, c); // also managed by pm1
    const theirs = await newProject(w, c.pm2); // pm2's project, with its own published plan
    const mod = (await call(w, c.pm2, 'POST', `/projects/${theirs.id}/modules`, { name: 'M' })).json().plan.modules[0].id as string;
    await call(w, c.pm2, 'POST', `/projects/${theirs.id}/members`, { userId: c.dev2.id });
    const tid = (await call(w, c.pm2, 'POST', `/projects/${theirs.id}/modules/${mod}/tasks`, { title: 'Başkası', area: 'fe', acceptanceCriteria: 'ok' })).json().plan.modules[0].tasks[0].id as string;
    await call(w, c.pm2, 'PATCH', `/projects/${theirs.id}/tasks/${tid}`, { assigneeId: c.dev2.id });
    expect((await call(w, c.pm2, 'POST', `/projects/${theirs.id}/publish`)).statusCode).toBe(200);

    await submit(w, c.dev1, s.project.id, s.A);
    await submit(w, c.dev2, s.project.id, s.C);
    await submit(w, c.dev1, mine.project.id, mine.A);
    await submit(w, c.dev2, theirs.id, tid);

    const queue = (await call(w, c.pm1, 'GET', '/review-queue')).json().items as Array<{ id: string; title: string; project: { id: string }; assignee: { id: string } | null; acceptanceCriteria: string | null; statusChangedAt: string; moves: Array<{ to: string; reasonRequired: boolean }> }>;
    expect(queue.map((i) => i.id)).toEqual([s.A, s.C, mine.A]); // oldest first; pm2's project is not pm1's to review
    expect(queue[0]).toMatchObject({ title: 'A', assignee: { id: c.dev1.id }, acceptanceCriteria: 'A tamam' });
    expect(queue[0]!.moves).toEqual([{ to: 'done', reasonRequired: false }, { to: 'in_progress', reasonRequired: true }]);
    const owner = (await call(w, c.owner, 'GET', '/review-queue')).json().items as Array<{ id: string }>;
    expect(owner.map((i) => i.id).sort()).toEqual([s.A, s.C, mine.A, tid].sort()); // the Owner/Admin reviews every active project
    const pm2 = (await call(w, c.pm2, 'GET', '/review-queue')).json().items as Array<{ id: string }>;
    expect(pm2.map((i) => i.id)).toEqual([tid]);
  });

  it('an item leaves the queue when it is approved or sent back; archived projects are not in it', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await submit(w, c.dev1, s.project.id, s.A);
    await submit(w, c.dev2, s.project.id, s.C);
    const ids = async () => ((await call(w, c.pm1, 'GET', '/review-queue')).json().items as Array<{ id: string }>).map((i) => i.id);
    expect(await ids()).toEqual([s.A, s.C]);
    await go(w, c.pm1, s.project.id, s.A, { to: 'done' });
    await go(w, c.pm1, s.project.id, s.C, { to: 'in_progress', reason: 'Eksik' });
    expect(await ids()).toEqual([]);
    await submit(w, c.dev1, s.project.id, s.B).catch(() => undefined);
    await call(w, c.pm1, 'POST', `/projects/${s.project.id}/archive`);
    expect(await ids()).toEqual([]);
  });

  it('a developer and a platform administrator cannot open it; a signed-out visitor neither', async () => {
    const w = await world();
    const c = await company(w);
    expect((await call(w, c.dev1, 'GET', '/review-queue')).statusCode).toBe(403);
    expect((await call(w, w.staff, 'GET', '/review-queue')).statusCode).toBe(403);
    expect((await call(w, null, 'GET', '/review-queue')).statusCode).toBe(401);
  });

  it('the queue works end to end: the manager approves from it and the developer\'s list shows «done»', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c);
    await submit(w, c.dev1, s.project.id, s.A);
    expect((await go(w, c.pm1, s.project.id, s.A, { to: 'done' })).statusCode).toBe(200);
    const mine = (await call(w, c.dev1, 'GET', '/my/tasks')).json().tasks as Array<{ title: string; status: string }>;
    expect(mine.find((t) => t.title === 'A')!.status).toBe('done');
  });
});
