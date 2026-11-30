import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';

/* RV-01b / RV-04 end to end: creating, previewing and publishing a release as real HTTP on a real PostgreSQL (limited role + row-level
   security) — docs/decisions.md D-42. */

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
const approveDirectly = async (taskId: string, by: Who) => {
  for (const status of ['in_progress', 'in_review']) await row('update project_tasks set status = $2 where id = $1', [taskId, status]);
  await row("update project_tasks set status = 'done', approved_at = now(), approved_by_id = $2 where id = $1", [taskId, by.id]);
};
const approveAll = async (s: { A: string; B: string; C: string; D: string }, by: Who) => {
  for (const task of [s.A, s.B, s.C, s.D]) await approveDirectly(task, by);
};
const fields = (res: { json: () => unknown }) => (res.json() as { error: { fields?: Array<{ field: string; code: string }> } }).error.fields;
const readyProject = async (w: World, c: Company) => {
  const s = await published(w, c);
  await approveAll(s, c.pm1);
  for (const [kind, title] of [['test', 'Test raporu'], ['document', 'Devir belgesi']] as const) {
    const v = await addOk(w, c.pm1, s.project.id, { kind, title });
    await patchOk(w, c.pm1, s.project.id, v.items.at(-1)!.id, { done: true });
  }
  return s;
};
const url = (projectId: string, releaseId = '') => `/projects/${projectId}/releases${releaseId ? `/${releaseId}` : ''}`;
type Detail = {
  release: { id: string; state: string; label: string | null; title: string; notes: string | null; publishedBy: { id: string } | null };
  snapshot: { project: { key: string }; modules: Array<{ name: string; tasks: Array<{ title: string }> }>; requirements: Array<{ title: string; done: boolean }>; files: Array<{ name: string }> };
  draft: { readiness: { ready: boolean }; files: Array<{ id: string; name: string }> } | null;
  can: { create: boolean; edit: boolean; publish: boolean; review: boolean };
};
const draft = async (w: World, who: Who, projectId: string, body: unknown = { title: 'İlk teslim', notes: 'Notlar' }) => {
  const res = await call(w, who, 'POST', url(projectId), body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as Detail;
};
const publishIt = (w: World, who: Who, projectId: string, releaseId: string, body: unknown = {}) => call(w, who, 'POST', `${url(projectId, releaseId)}/publish`, body);
const attach = async (taskId: string, projectId: string, companyId: string, by: Who, fileName: string) =>
  row(`insert into task_attachments (company_id, project_id, task_id, uploaded_by_id, file_name, content_type, size_bytes, sha256, data) values ($1, $2, $3, $4, $5, 'application/pdf', 4, repeat('a', 64), 'abcd'::bytea) returning id`, [companyId, projectId, taskId, by.id, fileName]).then((r) => r.id as string);

describe('releases (RV-01b, RV-04)', () => {
  it('the manager prepares a draft, the whole team reads it, nobody else writes it', async () => {
    const w = await world();
    const c = await company(w);
    const s = await readyProject(w, c);
    const d = await draft(w, c.pm1, s.project.id, { title: '  İlk teslim  ', notes: '  ' });
    expect(d.release).toMatchObject({ state: 'draft', label: null, title: 'İlk teslim', notes: null });
    expect(d.draft!.readiness.ready).toBe(true);
    expect(d.can).toEqual({ create: false, edit: true, publish: true, review: true });
    expect((await call(w, c.owner, 'GET', url(s.project.id))).json().can).toEqual({ create: false, edit: true, publish: false, review: true }); // RC-2: `review` is its own permission: the Owner has it without `publish`
    for (const who of [c.dev1, c.dev2]) {
      const list = await call(w, who, 'GET', url(s.project.id));
      expect(list.statusCode).toBe(200);
      expect(list.json().can).toEqual({ create: false, edit: false, publish: false, review: false });
    }
    expect((await call(w, c.dev1, 'POST', url(s.project.id), { title: 'x' })).statusCode).toBe(403);
    expect((await call(w, c.pm2, 'POST', url(s.project.id), { title: 'x' })).statusCode).toBe(404); // not on the team: the project is not visible
    expect((await call(w, null, 'GET', url(s.project.id))).statusCode).toBe(401);
    expect((await call(w, c.pm1, 'POST', url(s.project.id), { title: 'x' }, { csrf: null })).statusCode).toBe(403);
    expect((await call(w, c.pm1, 'POST', url(s.project.id), { title: 'x' }, { origin: 'https://evil.example' })).statusCode).toBe(403);
  });

  it('validates the body, allows one draft at a time, and a draft can be edited or discarded', async () => {
    const w = await world();
    const c = await company(w);
    const s = await readyProject(w, c);
    for (const body of [{}, { title: '   ' }, { title: 'x'.repeat(201) }, { title: 'a', notes: 'n'.repeat(4001) }, { title: 'a', extra: 1 }, { title: 5 }]) {
      const res = await call(w, c.pm1, 'POST', url(s.project.id), body);
      expect(res.statusCode, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    const d = await draft(w, c.pm1, s.project.id);
    const second = await call(w, c.pm1, 'POST', url(s.project.id), { title: 'ikinci' });
    expect(second.statusCode).toBe(400);
    expect(fields(second)).toEqual([{ field: 'release', code: 'draft_exists' }]);
    const edited = await call(w, c.pm1, 'PATCH', url(s.project.id, d.release.id), { title: 'Yeni ad', notes: null });
    expect(edited.json().release).toMatchObject({ title: 'Yeni ad', notes: null });
    expect((await call(w, c.pm1, 'PATCH', url(s.project.id, d.release.id), {})).statusCode).toBe(400);
    expect((await call(w, c.dev1, 'PATCH', url(s.project.id, d.release.id), { title: 'x' })).statusCode).toBe(403);
    const gone = await call(w, c.pm1, 'DELETE', url(s.project.id, d.release.id));
    expect(gone.statusCode).toBe(200);
    expect(gone.json().releases).toEqual([]);
    expect(gone.json().can.create).toBe(true);
    expect((await call(w, c.pm1, 'GET', url(s.project.id, d.release.id))).statusCode).toBe(404);
    expect((await call(w, c.pm1, 'GET', url(s.project.id, 'not-a-uuid'))).statusCode).toBe(404);
  });

  it('publishing: the project must be ready right now, only its own manager may do it, and nothing is written when it is refused', async () => {
    const w = await world();
    const c = await company(w);
    const s = await published(w, c); // not ready: tasks open, no checklist
    const d = await draft(w, c.pm1, s.project.id);
    expect(d.draft!.readiness.ready).toBe(false);
    const refused = await publishIt(w, c.pm1, s.project.id, d.release.id);
    expect(refused.statusCode).toBe(400);
    expect(fields(refused)).toEqual([{ field: 'project', code: 'not_ready' }]);
    expect(await row('select state, minor from releases where id = $1', [d.release.id])).toEqual({ state: 'draft', minor: null });
    await approveAll(s, c.pm1);
    const v = await addOk(w, c.pm1, s.project.id, { kind: 'test', title: 'Test raporu' });
    await patchOk(w, c.pm1, s.project.id, v.items[0]!.id, { done: true });
    // ready now — but the Owner and a developer are refused (D-42 (3))
    expect((await publishIt(w, c.owner, s.project.id, d.release.id)).statusCode).toBe(403);
    expect((await publishIt(w, c.dev1, s.project.id, d.release.id)).statusCode).toBe(403);
    expect((await publishIt(w, c.pm1, s.project.id, d.release.id, { fileIds: ['nope'] })).statusCode).toBe(400);
    expect((await publishIt(w, c.pm1, s.project.id, d.release.id, { fileIds: [randomUUID()] })).statusCode).toBe(400);
    expect((await row('select state from releases where id = $1', [d.release.id])).state).toBe('draft');
    expect((await publishIt(w, c.pm1, s.project.id, d.release.id)).statusCode).toBe(200);
  });

  it('numbering is automatic and gapless, and a published release can never be changed or removed', async () => {
    const w = await world();
    const c = await company(w);
    const s = await readyProject(w, c);
    const first = await draft(w, c.pm1, s.project.id);
    const out = await publishIt(w, c.pm1, s.project.id, first.release.id);
    expect(out.statusCode, out.body).toBe(200);
    const a = out.json() as Detail;
    expect(a.release).toMatchObject({ state: 'published', label: 'v1.0', publishedBy: { id: c.pm1.id } });
    expect(a.draft).toBeNull();
    expect(a.can).toEqual({ create: false, edit: false, publish: false, review: true }); // published: nothing to change any more, but the manager still manages the review links
    expect((await publishIt(w, c.pm1, s.project.id, first.release.id)).statusCode).toBe(400); // twice
    expect((await call(w, c.pm1, 'PATCH', url(s.project.id, first.release.id), { title: 'x' })).statusCode).toBe(400);
    expect((await call(w, c.pm1, 'DELETE', url(s.project.id, first.release.id))).statusCode).toBe(400);
    const second = await draft(w, c.pm1, s.project.id, { title: 'İkinci' });
    const b = (await publishIt(w, c.pm1, s.project.id, second.release.id)).json() as Detail;
    expect(b.release.label).toBe('v1.1');
    const list = (await call(w, c.dev2, 'GET', url(s.project.id))).json() as { releases: Array<{ label: string | null }> };
    expect(list.releases.map((r) => r.label)).toEqual(['v1.1', 'v1.0']);
    // the database holds even against a hand-written statement
    await expect(adminPool.query('update releases set title = $2 where id = $1', [first.release.id, 'x'])).rejects.toThrow(/release_immutable/);
    await expect(adminPool.query('delete from releases where id = $1', [first.release.id])).rejects.toThrow(/release_immutable/);
  });

  it('the snapshot keeps titles, dates, requirements and chosen file NAMES only — and stays fixed when the project moves on', async () => {
    const w = await world();
    const c = await company(w);
    const s = await readyProject(w, c);
    const keep = await attach(s.A, s.project.id, c.id, c.pm1, 'teslim-raporu.pdf');
    await attach(s.B, s.project.id, c.id, c.pm1, 'ic-notlar.pdf');
    const d = await draft(w, c.pm1, s.project.id);
    expect(d.draft!.files.map((f) => f.name).sort()).toEqual(['ic-notlar.pdf', 'teslim-raporu.pdf']);
    expect(d.snapshot.files).toEqual([]); // nothing is included unless it is chosen (RV-03)
    const res = await publishIt(w, c.pm1, s.project.id, d.release.id, { fileIds: [keep] });
    expect(res.statusCode, res.body).toBe(200);
    const snap = (res.json() as Detail).snapshot;
    expect(snap.files).toEqual([{ task: 'A', name: 'teslim-raporu.pdf', contentType: 'application/pdf', sizeBytes: 4 }]);
    expect(snap.modules[0]!.tasks.map((t) => t.title)).toEqual(['A', 'B', 'C', 'D']);
    expect(snap.requirements.map((r) => [r.title, r.done])).toEqual([['Test raporu', true], ['Devir belgesi', true]]);
    const stored = JSON.stringify((await row('select snapshot from releases where id = $1', [d.release.id])).snapshot);
    expect(stored).not.toContain('abcd'); // file content never enters the snapshot
    expect(stored).not.toContain('ic-notlar');

    // the project moves on: a requirement is unticked, a file is added, the project is renamed. The published release does not move (D-42 (5)).
    const items = (await view(w, c.pm1, s.project.id)).items;
    await patchOk(w, c.pm1, s.project.id, items[0]!.id, { done: false });
    await attach(s.C, s.project.id, c.id, c.pm1, 'sonradan.pdf');
    await row("update projects set name = 'Başka ad' where id = $1", [s.project.id]);
    const again = (await call(w, c.dev1, 'GET', url(s.project.id, d.release.id))).json() as Detail;
    expect(again.snapshot).toEqual(snap);
    expect(again.snapshot.requirements.map((r) => r.done)).toEqual([true, true]);
    // …and the project is no longer ready, so the next release has to wait
    const next = await draft(w, c.pm1, s.project.id, { title: 'Sonraki' });
    expect(next.draft!.readiness.ready).toBe(false);
    expect(next.snapshot.requirements.map((r) => r.done)).toEqual([false, true]); // the next release sees the live state
    expect((await publishIt(w, c.pm1, s.project.id, next.release.id)).statusCode).toBe(400);
  });

  it('a file of another project cannot be put in a release', async () => {
    const w = await world();
    const c = await company(w);
    const s = await readyProject(w, c);
    const other = await readyProject(w, c);
    const foreign = await attach(other.A, other.project.id, c.id, c.pm1, 'baska.pdf');
    const d = await draft(w, c.pm1, s.project.id);
    const res = await publishIt(w, c.pm1, s.project.id, d.release.id, { fileIds: [foreign] });
    expect(res.statusCode).toBe(400);
    expect(fields(res)).toEqual([{ field: 'fileIds', code: 'invalid_file' }]);
    expect((await row('select state from releases where id = $1', [d.release.id])).state).toBe('draft');
  });

  it('companies are isolated, and an archived project takes no release', async () => {
    const w = await world();
    const c = await company(w);
    const other = await company(w);
    const s = await readyProject(w, c);
    const d = await draft(w, c.pm1, s.project.id);
    for (const who of [other.owner, other.pm1]) {
      expect((await call(w, who, 'GET', url(s.project.id))).statusCode).toBe(404);
      expect((await call(w, who, 'GET', url(s.project.id, d.release.id))).statusCode).toBe(404);
      expect((await publishIt(w, who, s.project.id, d.release.id)).statusCode).toBe(404);
    }
    await row("update projects set status = 'archived', archived_at = now() where id = $1", [s.project.id]);
    const res = await publishIt(w, c.pm1, s.project.id, d.release.id);
    expect(res.statusCode).toBe(400);
    expect(fields(res)).toEqual([{ field: 'project', code: 'release_closed' }]);
    expect((await call(w, c.pm1, 'POST', url(s.project.id), { title: 'x' })).statusCode).toBe(400);
  });
});
