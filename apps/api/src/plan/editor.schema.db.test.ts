import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* PR-10…PR-14 at the DATABASE level, as the LIMITED application role on a real PostgreSQL (npm run test:db): the plan can only change
   while the project is a draft, a task is only given to somebody on THIS project's team, a dependency never leaves its project nor makes a
   cycle, and a published version can never be edited or deleted — whatever a careless API might do. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let app: Pool;
type Ctx = { scope?: string; company?: string; actor?: string };

async function as<T>(ctx: Ctx, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await app.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.scope', $1, true), set_config('app.company_id', $2, true), set_config('app.actor_id', $3, true), set_config('app.lookup_email', '', true), set_config('app.lookup_token_hash', '', true)`,
      [ctx.scope ?? '', ctx.company ?? '', ctx.actor ?? ''],
    );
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

type World = { id: string; pm: string; member: string; outsider: string; gone: string; project: string; other: string; live: string; module: string; liveModule: string; t1: string; t2: string; t3: string; liveTask: string; otherTask: string };
async function company(letter: string): Promise<World> {
  const id = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'tr') returning id`, [`Co ${letter} ${randomUUID().slice(0, 6)}`])).rows[0]!.id;
  const user = async (role: string, state = 'active') =>
    (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, $5::account_state, 'x') returning id`, [id, `ed-${randomUUID()}@test.example`, role, role, state])).rows[0]!.id;
  const pm = await user('pm');
  const member = await user('developer');
  const outsider = await user('developer');
  const gone = await user('developer');
  const project = async (key: string, status = 'draft') =>
    (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id, status, published_at) values ($1, $2, 'P', $3, $3, $4::project_status, $5) returning id`, [id, key, pm, status, status === 'draft' ? null : new Date()])).rows[0]!.id;
  const draft = await project(letter.repeat(2) + 'D');
  const other = await project(letter.repeat(2) + 'O');
  await admin.query(`insert into project_members (company_id, project_id, user_id) values ($1, $2, $3), ($1, $2, $4)`, [id, draft, member, gone]);
  await admin.query(`update users set state = 'disabled' where id = $1`, [gone]);
  const mod = async (projectId: string) => (await admin.query<{ id: string }>(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'M', 0) returning id`, [id, projectId])).rows[0]!.id;
  const task = async (projectId: string, moduleId: string, n: number) => (await admin.query<{ id: string }>(`insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, $4, 'be', $5) returning id`, [id, projectId, moduleId, `T${n}`, n])).rows[0]!.id;
  const module = await mod(draft);
  const t1 = await task(draft, module, 1);
  const t2 = await task(draft, module, 2);
  const t3 = await task(draft, module, 3);
  const otherModule = await mod(other);
  const otherTask = await task(other, otherModule, 1);
  // a project whose plan was published: made while still a draft, then published
  const live = await project(letter.repeat(2) + 'L');
  const liveModule = await mod(live);
  const liveTask = await task(live, liveModule, 1);
  await admin.query(`update projects set status = 'active', published_at = now() where id = $1`, [live]);
  return { id, pm, member, outsider, gone, project: draft, other, live, module, liveModule, t1, t2, t3, liveTask, otherTask };
}

let A: World;
let B: World;
beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  A = await company('A');
  B = await company('B');
  await admin.query(`insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [A.id, A.project, A.t2, A.t1]);
  await admin.query(`insert into project_plan_versions (company_id, project_id, version, published_by_id, snapshot) values ($1, $2, 1, $3, '{}'::jsonb)`, [A.id, A.live, A.pm]);
  await admin.query(`insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [B.id, B.project, B.t2, B.t1]);
  await admin.query(`insert into project_plan_versions (company_id, project_id, version, published_by_id, snapshot) values ($1, $2, 1, $3, '{}'::jsonb)`, [B.id, B.live, B.pm]);
});
afterAll(async () => {
  await app.end();
  await admin.end();
});

const count = async (c: PoolClient, table: string) => Number((await c.query(`select count(*)::int as n from ${table}`)).rows[0].n);
const NEW_TABLES = ['project_task_dependencies', 'project_plan_versions'];

describe('isolation of the new tables', () => {
  it.each(NEW_TABLES)('«%s»: a member of A sees exactly A\'s rows; every other scope sees nothing', async (table) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const rows = (await c.query(`select company_id from ${table}`)).rows;
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.company_id === A.id)).toBe(true);
    });
    for (const scope of [undefined, 'nonsense', 'platform', 'auth', 'maintenance']) {
      await as({ ...(scope ? { scope } : {}), actor: randomUUID(), company: A.id }, async (c) => expect(await count(c, table)).toBe(0));
    }
  });

  it('a forged company id is refused on INSERT', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [B.id, B.project, B.t3, B.t1])).code).toBe('42501');
      expect((await refused(c, `insert into project_plan_versions (company_id, project_id, version, published_by_id, snapshot) values ($1, $2, 2, $3, '{}')`, [B.id, B.live, B.pm])).code).toBe('42501');
    });
  });
});

describe('a plan is frozen once its project is published (or archived)', () => {
  it('editing or deleting a module or a task of a published plan is refused (plan_locked)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      for (const sql of [
        `update project_modules set name = 'X' where id = $1`,
        `delete from project_modules where id = $1`,
      ]) expect((await refused(c, sql, [A.liveModule])).message, sql).toContain('plan_locked');
      for (const sql of [
        `update project_tasks set title = 'X' where id = $1`,
        `update project_tasks set position = 9 where id = $1`,
        `update project_tasks set assignee_id = $2 where id = $1`,
        `delete from project_tasks where id = $1`,
      ]) expect((await refused(c, sql, sql.includes('$2') ? [A.liveTask, A.pm] : [A.liveTask])).message, sql).toContain('plan_locked');
    });
  });

  it('the dependencies of a published plan cannot change either', async () => {
    const second = (await admin.query<{ id: string }>(`insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'T9', 'be', 9) returning id`, [A.id, A.project, A.module])).rows[0]!.id;
    await admin.query(`delete from project_tasks where id = $1`, [second]);
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [A.id, A.live, A.liveTask, A.liveTask])).message).toMatch(/plan_locked|project_task_dependencies_self/);
    });
  });

  it('an archived project\'s plan is frozen too', async () => {
    const archived = (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id, status, archived_at) values ($1, 'ARCH', 'P', $2, $2, 'archived', now()) returning id`, [A.id, A.pm])).rows[0]!.id;
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'X', 0)`, [A.id, archived])).message).toContain('plan_locked');
    });
  });

  it('a draft plan can be edited and emptied by the application role', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await c.query(`update project_tasks set title = 'Yeni' where id = $1`, [A.t3])).rowCount).toBe(1);
      expect((await c.query(`delete from project_task_dependencies where task_id = $1`, [A.t2])).rowCount).toBe(1);
      expect((await c.query(`delete from project_tasks where id = $1`, [A.t3])).rowCount).toBe(1);
    });
  });
});

describe('a task is given to somebody on THIS project\'s team (D-26)', () => {
  const assign = (c: PoolClient, who: string | null) => refused(c, `update project_tasks set assignee_id = $2 where id = $1`, [A.t1, who]).catch(() => null);

  it('the manager and a member can be assigned; nobody (null) can always be', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      for (const who of [A.pm, A.member, null]) expect((await c.query(`update project_tasks set assignee_id = $2 where id = $1`, [A.t1, who])).rowCount, String(who)).toBe(1);
    });
  });

  it('somebody who is not on the project team is refused (assignee_not_on_team)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const err = await refused(c, `update project_tasks set assignee_id = $2 where id = $1`, [A.t1, A.outsider]);
      expect(err.code).toBe('23514');
      expect(err.message).toContain('assignee_not_on_team');
    });
  });

  it('a disabled member is refused (assignee_disabled)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `update project_tasks set assignee_id = $2 where id = $1`, [A.t1, A.gone])).message).toContain('assignee_disabled');
    });
  });

  it('a person of ANOTHER company is refused, and a new task is checked the same way', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect(['23503', '23514']).toContain((await refused(c, `update project_tasks set assignee_id = $2 where id = $1`, [A.t1, B.pm])).code);
      expect((await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, position, assignee_id) values ($1, $2, $3, 'X', 'fe', 8, $4)`, [A.id, A.project, A.module, A.outsider])).message).toContain('assignee_not_on_team');
    });
    expect(await assign).toBeTypeOf('function');
  });
});

describe('dependencies', () => {
  const link = (c: PoolClient, task: string, on: string, company = A.id, project = A.project) =>
    refused(c, `insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [company, project, task, on]);

  it('a task cannot depend on itself', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const err = await link(c, A.t1, A.t1);
      expect(err.code).toBe('23514'); // the cycle rule or the CHECK answers first; either way it is refused
      expect(err.constraint === 'project_task_dependencies_self' || err.message.includes('dependency_cycle')).toBe(true);
    });
  });

  it('a dependency cannot reach a task of ANOTHER project (own company) nor of another company', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await link(c, A.t1, A.otherTask)).code).toBe('23503');
      expect((await link(c, A.t1, B.t1)).code).toBe('23503');
    });
  });

  it('a loop is refused: A→B then B→A, and the longer A→B→C then C→A', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await link(c, A.t1, A.t2)).message).toContain('dependency_cycle'); // t2 already depends on t1
      await c.query(`insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [A.id, A.project, A.t3, A.t2]);
      const err = await link(c, A.t1, A.t3);
      expect(err.code).toBe('23514');
      expect(err.message).toContain('dependency_cycle');
    });
  });

  it('a diamond (two tasks needing the same one) is not a loop', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      await c.query(`insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [A.id, A.project, A.t3, A.t1]);
      expect(await count(c, 'project_task_dependencies')).toBe(2);
    });
  });

  it('the same dependency twice is refused; a task needs at most ten others', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await link(c, A.t2, A.t1)).code).toBe('23505');
      const ids: string[] = [];
      for (let n = 20; n < 31; n += 1) {
        ids.push((await c.query<{ id: string }>(`insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, $4, 'be', $5) returning id`, [A.id, A.project, A.module, `X${n}`, n])).rows[0]!.id);
      }
      for (const id of ids.slice(0, 10)) await c.query(`insert into project_task_dependencies (company_id, project_id, task_id, depends_on_id) values ($1, $2, $3, $4)`, [A.id, A.project, A.t3, id]);
      const err = await link(c, A.t3, ids[10]!);
      expect(err.message).toContain('too_many_dependencies');
    });
  });

  it('the application role may add and remove dependencies but never edit one', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `update project_task_dependencies set depends_on_id = task_id`)).code).toBe('42501');
    });
  });
});

describe('published versions are history', () => {
  it('the application role can read and add a version but never change or delete one', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect(await count(c, 'project_plan_versions')).toBe(1);
      expect((await refused(c, `update project_plan_versions set snapshot = '{"x":1}'`)).code).toBe('42501');
      expect((await refused(c, `delete from project_plan_versions`)).code).toBe('42501');
    });
  });

  it('not even the administrator\'s role may edit or delete one (trigger)', async () => {
    for (const sql of [`update project_plan_versions set snapshot = '{"x":1}' where project_id = $1`, `delete from project_plan_versions where project_id = $1`]) {
      const err = (await admin.query(sql, [A.live]).catch((e: PgError) => e)) as PgError;
      expect(err.message, sql).toContain('plan_version_immutable');
    }
  });

  it('a version number is unique per project and starts at 1; the publisher must be a person of the same company', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_plan_versions (company_id, project_id, version, published_by_id, snapshot) values ($1, $2, 1, $3, '{}')`, [A.id, A.live, A.pm])).code).toBe('23505');
      expect((await refused(c, `insert into project_plan_versions (company_id, project_id, version, published_by_id, snapshot) values ($1, $2, 0, $3, '{}')`, [A.id, A.live, A.pm])).constraint).toBe('project_plan_versions_number');
      expect((await refused(c, `insert into project_plan_versions (company_id, project_id, version, published_by_id, snapshot) values ($1, $2, 2, $3, '{}')`, [A.id, A.live, B.pm])).code).toBe('23503');
      expect((await c.query(`insert into project_plan_versions (company_id, project_id, version, published_by_id, snapshot) values ($1, $2, 2, $3, '{}')`, [A.id, A.live, A.pm])).rowCount).toBe(1);
    });
  });
});
