import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* The task timeline and the attachments at the DATABASE level, as the LIMITED application role on a real PostgreSQL (npm run test:db):
   the timeline is history (nobody edits or deletes it), comments and files only while the project is ACTIVE, a file is checked once more
   (size, name, type), a task holds at most ten, and everything is isolated per company — whatever a careless API might do. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let app: Pool;
type Ctx = { scope?: string; company?: string };
async function as<T>(ctx: Ctx, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await app.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.scope', $1, true), set_config('app.company_id', $2, true), set_config('app.actor_id', '', true), set_config('app.lookup_email', '', true), set_config('app.lookup_token_hash', '', true)`, [ctx.scope ?? '', ctx.company ?? '']);
    return await work(client);
  } finally {
    await client.query('rollback').catch(() => undefined);
    client.release();
  }
}
type PgError = { code?: string; constraint?: string; message: string };
async function refused(c: PoolClient, sql: string, params: unknown[] = []): Promise<PgError> {
  await c.query('savepoint attempt');
  try {
    await c.query(sql, params);
  } catch (error) {
    await c.query('rollback to savepoint attempt');
    return error as PgError;
  }
  throw new Error('the database accepted a statement it must refuse');
}
const tenant = (company: string) => ({ scope: 'tenant', company });
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');

type World = { id: string; pm: string; live: string; archived: string; task: string; otherTask: string; archivedTask: string };
async function company(letter: string): Promise<World> {
  const id = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'tr') returning id`, [`Co ${letter} ${randomUUID().slice(0, 6)}`])).rows[0]!.id;
  const pm = (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, 'PM', 'pm', 'active', 'x') returning id`, [id, `dt-${randomUUID()}@test.example`])).rows[0]!.id;
  const project = async (key: string) => (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, $2, 'P', $3, $3) returning id`, [id, key, pm])).rows[0]!.id;
  const live = await project(letter.repeat(2) + 'L');
  const archived = await project(letter.repeat(2) + 'X');
  const mod = async (projectId: string) => (await admin.query<{ id: string }>(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'M', 0) returning id`, [id, projectId])).rows[0]!.id;
  const task = async (projectId: string, moduleId: string) => (await admin.query<{ id: string }>(`insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'T', 'be', 0) returning id`, [id, projectId, moduleId])).rows[0]!.id;
  const t = await task(live, await mod(live));
  const archivedTask = await task(archived, await mod(archived));
  const otherTask = await task(live, await mod(live)); // a second task of the same project, to prove who belongs to whom
  await admin.query(`update projects set status = 'active', published_at = now() where id = any($1::uuid[])`, [[live, archived]]);
  await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [archived]);
  return { id, pm, live, archived, task: t, otherTask, archivedTask };
}

let A: World;
let B: World;
beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  A = await company('A');
  B = await company('B');
  for (const w of [A, B]) await admin.query(`insert into task_events (company_id, project_id, task_id, kind, actor_id, body) values ($1, $2, $3, 'comment', $4, 'ilk')`, [w.id, w.live, w.task, w.pm]);
  for (const w of [A, B]) {
    const data = Buffer.from('hello');
    await admin.query(`insert into task_attachments (company_id, project_id, task_id, uploaded_by_id, file_name, content_type, size_bytes, sha256, data) values ($1, $2, $3, $4, 'a.txt', 'text/plain', 5, $5, $6)`, [w.id, w.live, w.task, w.pm, sha(data), data]);
  }
});
afterAll(async () => {
  await app.end();
  await admin.end();
});

const comment = (w: World, body: string, taskId = w.task, projectId = w.live, company = w.id) =>
  [`insert into task_events (company_id, project_id, task_id, kind, actor_id, body) values ($1, $2, $3, 'comment', $4, $5)`, [company, projectId, taskId, w.pm, body]] as [string, unknown[]];
const file = (w: World, name: string, data: Buffer, over: { type?: string; size?: number; hash?: string; task?: string; project?: string } = {}) =>
  [
    `insert into task_attachments (company_id, project_id, task_id, uploaded_by_id, file_name, content_type, size_bytes, sha256, data) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [w.id, over.project ?? w.live, over.task ?? w.task, w.pm, name, over.type ?? 'text/plain', over.size ?? data.length, over.hash ?? sha(data), data],
  ] as [string, unknown[]];
const count = async (c: PoolClient, table: string) => Number((await c.query(`select count(*)::int as n from ${table}`)).rows[0].n);

describe('isolation', () => {
  it.each(['task_events', 'task_attachments'])('«%s»: a member of A sees only A\'s rows; every other scope sees nothing', async (table) => {
    await as(tenant(A.id), async (c) => {
      const rows = (await c.query(`select company_id from ${table}`)).rows;
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.company_id === A.id)).toBe(true);
    });
    for (const scope of [undefined, 'nonsense', 'platform', 'auth', 'maintenance']) await as({ ...(scope ? { scope } : {}), company: A.id }, async (c) => expect(await count(c, table)).toBe(0));
  });

  it('a forged company id is refused on INSERT; a task of another company or another project cannot be named', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, ...comment(B, 'x', B.task, B.live, B.id))).code).toBe('42501');
      expect((await refused(c, ...file(B, 'x.txt', Buffer.from('x')))).code).toBe('42501');
      // a task of B under A's company id: the composite key (company, project, task) has no such row
      const err = await refused(c, `insert into task_events (company_id, project_id, task_id, kind, actor_id, body) values ($1, $2, $3, 'comment', $4, 'x')`, [A.id, A.live, B.task, A.pm]);
      expect(['23503', '23514']).toContain(err.code);
      // a task of A under the WRONG project of A
      const wrong = await refused(c, `insert into task_events (company_id, project_id, task_id, kind, actor_id, body) values ($1, $2, $3, 'comment', $4, 'x')`, [A.id, A.archived, A.task, A.pm]);
      expect(['23503', '23514']).toContain(wrong.code);
    });
  });
});

describe('the timeline is history', () => {
  it('the application role can read and add, never edit or delete', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await c.query(...comment(A, 'yeni yorum'))).rowCount).toBe(1);
      expect((await refused(c, `update task_events set body = 'değişti'`)).code).toBe('42501');
      expect((await refused(c, `delete from task_events`)).code).toBe('42501');
    });
  });

  it('not even the administrator role may edit or delete one (trigger)', async () => {
    for (const sql of [`update task_events set body = 'x' where task_id = $1`, `delete from task_events where task_id = $1`]) {
      const err = (await admin.query(sql, [A.task]).catch((e: PgError) => e)) as PgError;
      expect(err.message, sql).toContain('task_event_immutable');
    }
  });

  it('a comment is 1–2000 characters of real text; a status event needs both ends; a file event needs name and direction', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, ...comment(A, '   '))).constraint).toBe('task_events_comment_body');
      expect((await refused(c, ...comment(A, 'x'.repeat(2001)))).code).toBe('22001');
      expect((await c.query(...comment(A, 'x'.repeat(2000)))).rowCount).toBe(1);
      expect((await refused(c, `insert into task_events (company_id, project_id, task_id, kind, actor_id) values ($1, $2, $3, 'status', $4)`, [A.id, A.live, A.task, A.pm])).constraint).toBe('task_events_status_shape');
      expect((await refused(c, `insert into task_events (company_id, project_id, task_id, kind, actor_id, file_name) values ($1, $2, $3, 'attachment', $4, 'a.txt')`, [A.id, A.live, A.task, A.pm])).constraint).toBe('task_events_file_shape');
      expect((await c.query(`insert into task_events (company_id, project_id, task_id, kind, actor_id, file_name, file_added) values ($1, $2, $3, 'attachment', $4, 'a.txt', true)`, [A.id, A.live, A.task, A.pm])).rowCount).toBe(1);
    });
  });

  it('the author must be a person of the same company', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, `insert into task_events (company_id, project_id, task_id, kind, actor_id, body) values ($1, $2, $3, 'comment', $4, 'x')`, [A.id, A.live, A.task, B.pm])).code).toBe('23503');
    });
  });
});

describe('comments and files only while the project is ACTIVE', () => {
  it('on an archived project a comment, a file and the removal of a file are refused (board_closed)', async () => {
    const data = Buffer.from('x');
    await admin.query(`update projects set status = 'active', archived_at = null where id = $1`, [A.archived]);
    await admin.query(...file(A, 'old.txt', data, { task: A.archivedTask, project: A.archived }));
    await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [A.archived]);
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, ...comment(A, 'geç', A.archivedTask, A.archived))).message).toContain('board_closed');
      expect((await refused(c, ...file(A, 'new.txt', data, { task: A.archivedTask, project: A.archived }))).message).toContain('board_closed');
      expect((await refused(c, `delete from task_attachments where task_id = $1`, [A.archivedTask])).message).toContain('board_closed');
    });
  });

  it('on an active project all three work', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await c.query(...comment(A, 'tamam'))).rowCount).toBe(1);
      const data = Buffer.from('merhaba');
      expect((await c.query(...file(A, 'notlar.txt', data))).rowCount).toBe(1);
      expect((await c.query(`delete from task_attachments where file_name = 'notlar.txt'`)).rowCount).toBe(1);
    });
  });
});

describe('a file is checked once more', () => {
  it.each([
    ['a name with a slash', (w: World) => file(w, 'a/b.txt', Buffer.from('x')), 'task_attachments_name'],
    ['a name with a backslash', (w: World) => file(w, 'a\\b.txt', Buffer.from('x')), 'task_attachments_name'],
    ['a name with a control character', (w: World) => file(w, 'a\nb.txt', Buffer.from('x')), 'task_attachments_name'],
    ['a blank name', (w: World) => file(w, '   ', Buffer.from('x')), 'task_attachments_name'],
    ['a page type', (w: World) => file(w, 'a.html', Buffer.from('<b>'), { type: 'text/html' }), 'task_attachments_type'],
    ['an image of a vector kind', (w: World) => file(w, 'a.svg', Buffer.from('<svg/>'), { type: 'image/svg+xml' }), 'task_attachments_type'],
    ['a size that does not match the bytes', (w: World) => file(w, 'a.txt', Buffer.from('abc'), { size: 4 }), 'task_attachments_size'],
    ['an empty file', (w: World) => file(w, 'a.txt', Buffer.alloc(0)), 'task_attachments_size'],
    ['a bad fingerprint', (w: World) => file(w, 'a.txt', Buffer.from('abc'), { hash: 'XYZ' }), 'task_attachments_sha256'],
  ])('refuses %s', async (_label, make, constraint) => {
    await as(tenant(A.id), async (c) => {
      const err = await refused(c, ...make(A));
      expect(err.code).toBe('23514');
      expect(err.constraint).toBe(constraint);
    });
  });

  it('refuses a file over 5 MB, accepts exactly 5 MB', async () => {
    await as(tenant(A.id), async (c) => {
      const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0x61);
      expect((await refused(c, ...file(A, 'big.txt', big))).constraint).toBe('task_attachments_size');
      const exact = Buffer.alloc(5 * 1024 * 1024, 0x61);
      expect((await c.query(...file(A, 'exact.txt', exact))).rowCount).toBe(1);
    });
  });

  it('a task holds at most ten files; removing one frees the place', async () => {
    await as(tenant(A.id), async (c) => {
      const have = Number((await c.query(`select count(*)::int as n from task_attachments where task_id = $1`, [A.otherTask])).rows[0].n);
      for (let n = have; n < 10; n += 1) await c.query(...file(A, `f${n}.txt`, Buffer.from(`f${n}`), { task: A.otherTask }));
      expect((await refused(c, ...file(A, 'eleven.txt', Buffer.from('11'), { task: A.otherTask }))).message).toContain('too_many_attachments');
      expect((await c.query(`delete from task_attachments where task_id = $1 and file_name = 'f0.txt'`, [A.otherTask])).rowCount).toBe(1);
      expect((await c.query(...file(A, 'eleven.txt', Buffer.from('11'), { task: A.otherTask }))).rowCount).toBe(1);
    });
  });

  it('a file can be added and removed but never edited', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, `update task_attachments set data = 'x'::bytea, size_bytes = 1`)).code).toBe('42501');
    });
  });

  it('the person who uploaded it must be of the same company', async () => {
    await as(tenant(A.id), async (c) => {
      const data = Buffer.from('x');
      const err = await refused(c, `insert into task_attachments (company_id, project_id, task_id, uploaded_by_id, file_name, content_type, size_bytes, sha256, data) values ($1, $2, $3, $4, 'x.txt', 'text/plain', 1, $5, $6)`, [A.id, A.live, A.task, B.pm, sha(data), data]);
      expect(err.code).toBe('23503');
    });
  });
});
