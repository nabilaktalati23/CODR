import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* The task workflow at the DATABASE level, as the LIMITED application role on a real PostgreSQL (npm run test:db): only five moves exist,
   nothing is «done» without an approver and a time, a send-back needs a reason, nothing moves on a project that is not active, and a task
   cannot start while something it depends on is not done — whatever a careless API might do. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let app: Pool;
async function as<T>(company: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await app.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.scope', 'tenant', true), set_config('app.company_id', $1, true), set_config('app.actor_id', '', true), set_config('app.lookup_email', '', true), set_config('app.lookup_token_hash', '', true)`, [company]);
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

type World = { id: string; pm: string; other: string; live: string; draft: string; archived: string; a: string; b: string; draftTask: string; archivedTask: string };
async function company(letter: string): Promise<World> {
  const id = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'tr') returning id`, [`Co ${letter} ${randomUUID().slice(0, 6)}`])).rows[0]!.id;
  const pm = (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, 'PM', 'pm', 'active', 'x') returning id`, [id, `st-${randomUUID()}@test.example`])).rows[0]!.id;
  const project = async (key: string, status: string) =>
    (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id, status, published_at, archived_at) values ($1, $2, 'P', $3, $3, 'draft', null, null) returning id`, [id, key, pm])).rows[0]!.id + '|' + status;
  const live = (await project(letter.repeat(2) + 'L', 'active')).split('|')[0]!;
  const draft = (await project(letter.repeat(2) + 'D', 'draft')).split('|')[0]!;
  const archived = (await project(letter.repeat(2) + 'X', 'archived')).split('|')[0]!;
  const mod = async (projectId: string) => (await admin.query<{ id: string }>(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'M', 0) returning id`, [id, projectId])).rows[0]!.id;
  const task = async (projectId: string, moduleId: string, n: number) => (await admin.query<{ id: string }>(`insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, $4, 'be', $5) returning id`, [id, projectId, moduleId, `T${n}`, n])).rows[0]!.id;
  const liveModule = await mod(live);
  const a = await task(live, liveModule, 1);
  const b = await task(live, liveModule, 2);
  const draftTask = await task(draft, await mod(draft), 1);
  const archivedTask = await task(archived, await mod(archived), 1);
  await admin.query(`insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [id, live, b, a]); // B needs A (a plan can only be built while it is a draft)
  // publish / archive only now that the plans are built (the plan lock applies to the project's state, not to these test rows)
  await admin.query(`update projects set status = 'active', published_at = now() where id = $1`, [live]);
  await admin.query(`update projects set status = 'active', published_at = now() where id = $1`, [archived]);
  await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [archived]);
  const other = (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, 'Boss', 'owner', 'active', 'x') returning id`, [id, `st-${randomUUID()}@test.example`])).rows[0]!.id;
  return { id, pm, other, live, draft, archived, a, b, draftTask, archivedTask };
}

let A: World;
let B: World;
beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  A = await company('A');
  B = await company('B');
});
afterAll(async () => {
  await app.end();
  await admin.end();
});

const set = (c: PoolClient, id: string, sql: string, params: unknown[] = []) => c.query(`update project_tasks set ${sql} where id = $1`, [id, ...params]);
const tryMove = (c: PoolClient, id: string, to: string, extra = '') => refused(c, `update project_tasks set status = '${to}'${extra} where id = $1`, [id]);

describe('only five moves exist', () => {
  it('walks the whole life of a task: start → submit → send back → submit → approve', async () => {
    await as(A.id, async (c) => {
      expect((await set(c, A.a, `status = 'in_progress'`)).rowCount).toBe(1);
      expect((await set(c, A.a, `status = 'in_review'`)).rowCount).toBe(1);
      expect((await set(c, A.a, `status = 'in_progress', returned_reason = 'Test eksik'`)).rowCount).toBe(1);
      expect((await set(c, A.a, `status = 'in_review', returned_reason = null`)).rowCount).toBe(1);
      expect((await set(c, A.a, `status = 'done', approved_at = now(), approved_by_id = $2`, [A.pm])).rowCount).toBe(1);
      expect((await c.query(`select status from project_tasks where id = $1`, [A.a])).rows[0].status).toBe('done');
    });
  });

  it.each([
    ['todo', 'done'],
    ['todo', 'in_review'],
  ])('refuses %s → %s', async (_from, to) => {
    await as(A.id, async (c) => {
      const err = await tryMove(c, A.a, to, to === 'done' ? `, approved_at = now(), approved_by_id = '${A.pm}'` : '');
      expect(err.code).toBe('23514');
      expect(err.message).toContain('invalid_transition');
    });
  });

  it('refuses leaving «done», and moving a task that is «in_review» back to «todo» or straight out', async () => {
    await as(A.id, async (c) => {
      await set(c, A.a, `status = 'in_progress'`);
      await set(c, A.a, `status = 'in_review'`);
      expect((await tryMove(c, A.a, 'todo')).message).toContain('invalid_transition');
      await set(c, A.a, `status = 'done', approved_at = now(), approved_by_id = $2`, [A.pm]);
      for (const to of ['todo', 'in_progress', 'in_review']) expect((await tryMove(c, A.a, to, `, approved_at = null, approved_by_id = null`)).message, to).toContain('invalid_transition');
    });
  });

  it('a send-back needs a reason, and a blank one is not a reason', async () => {
    await as(A.id, async (c) => {
      await set(c, A.a, `status = 'in_progress'`);
      await set(c, A.a, `status = 'in_review'`);
      expect((await tryMove(c, A.a, 'in_progress')).message).toContain('reason_required');
      expect((await tryMove(c, A.a, 'in_progress', `, returned_reason = '   '`)).constraint).toBe('project_tasks_returned_reason');
    });
  });

  it('nothing is «done» without an approver AND a time; nothing has an approver without being «done»', async () => {
    await as(A.id, async (c) => {
      await set(c, A.a, `status = 'in_progress'`);
      await set(c, A.a, `status = 'in_review'`);
      expect((await tryMove(c, A.a, 'done')).constraint).toBe('project_tasks_done_is_approved');
      expect((await refused(c, `update project_tasks set approved_at = now() where id = $1`, [A.a])).constraint).toBe('project_tasks_approval_pair');
      expect((await refused(c, `update project_tasks set approved_at = now(), approved_by_id = $2 where id = $1`, [A.a, A.pm])).constraint).toBe('project_tasks_done_is_approved');
    });
  });

  it('the approver must be a person of the same company', async () => {
    await as(A.id, async (c) => {
      await set(c, A.a, `status = 'in_progress'`);
      await set(c, A.a, `status = 'in_review'`);
      expect((await tryMove(c, A.a, 'done', `, approved_at = now(), approved_by_id = '${B.pm}'`)).code).toBe('23503');
    });
  });

  it('a new task is born «todo» and never approved', async () => {
    await as(A.id, async (c) => {
      const mod = (await c.query(`select module_id from project_tasks where id = $1`, [A.a])).rows[0].module_id;
      // the plan lock refuses an insert into a published plan first; the born-todo rule is proven where inserting is allowed: a draft project
      const err = await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, position, status) values ($1, $2, $3, 'X', 'fe', 9, 'done')`, [A.id, A.draft, (await c.query(`select module_id from project_tasks where id = $1`, [A.draftTask])).rows[0].module_id]);
      expect(err.message).toMatch(/invalid_transition|project_tasks_done_is_approved/);
      expect(mod).toBeTruthy();
    });
  });
});

describe('the board is open only on an active project', () => {
  it.each([
    ['a draft project', (w: World) => w.draftTask],
    ['an archived project', (w: World) => w.archivedTask],
  ])('nothing moves on %s', async (_label, pick) => {
    await as(A.id, async (c) => expect((await tryMove(c, pick(A), 'in_progress')).message).toContain('board_closed'));
  });
});

describe('dependencies hold a task back', () => {
  it('a task cannot start while what it needs is not done; once it is, it can', async () => {
    await as(A.id, async (c) => {
      expect((await tryMove(c, A.b, 'in_progress')).message).toContain('dependency_not_done');
      await set(c, A.a, `status = 'in_progress'`);
      await set(c, A.a, `status = 'in_review'`);
      expect((await tryMove(c, A.b, 'in_progress')).message).toContain('dependency_not_done'); // «in review» is not «done»
      await set(c, A.a, `status = 'done', approved_at = now(), approved_by_id = $2`, [A.pm]);
      expect((await set(c, A.b, `status = 'in_progress'`)).rowCount).toBe(1);
    });
  });
});

describe('isolation', () => {
  it('a member of A cannot change a task of B', async () => {
    await as(A.id, async (c) => {
      expect((await set(c, B.a, `title = 'x'`)).rowCount).toBe(0);
      expect((await c.query(`update project_tasks set status = 'in_progress' where id = $1`, [B.a])).rowCount).toBe(0);
    });
  });
});
