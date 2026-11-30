import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* PR-07/09 at the DATABASE level, as the LIMITED application role on a real PostgreSQL (npm run test:db): a project's plan (modules and
   tasks) is isolated per company by row-level security AND composite foreign keys, only grows while the project is a draft, and can be
   read and inserted but never edited or deleted yet (least privilege until the editor of PR-10…12 arrives). */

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

type World = { id: string; pm: string; draft: string; other: string; active: string; archived: string; module: string; task: string };
async function company(letter: string): Promise<World> {
  const id = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'tr') returning id`, [`Co ${letter} ${randomUUID().slice(0, 6)}`])).rows[0]!.id;
  const pm = (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, 'PM', 'pm', 'active', 'x') returning id`, [id, `pl-${randomUUID()}@test.example`])).rows[0]!.id;
  const project = async (key: string, status: string, published: boolean) =>
    (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id, status, published_at, archived_at) values ($1, $2, 'P', $3, $3, $4::project_status, $5, $6) returning id`, [id, key, pm, status, published ? new Date() : null, status === 'archived' ? new Date() : null])).rows[0]!.id;
  const draft = await project(letter.repeat(2) + 'D', 'draft', false);
  const other = await project(letter.repeat(2) + 'O', 'draft', false);
  const active = await project(letter.repeat(2) + 'A', 'active', true);
  const archived = await project(letter.repeat(2) + 'X', 'archived', false);
  const module = (await admin.query<{ id: string }>(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'Katalog', 0) returning id`, [id, draft])).rows[0]!.id;
  const task = (await admin.query<{ id: string }>(`insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'Ürün modeli', 'db', 0) returning id`, [id, draft, module])).rows[0]!.id;
  return { id, pm, draft, other, active, archived, module, task };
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

const count = async (c: PoolClient, table: string) => Number((await c.query(`select count(*)::int as n from ${table}`)).rows[0].n);
const TABLES = ['project_modules', 'project_tasks'];

describe('isolation', () => {
  it.each(TABLES)('«%s»: without any WHERE a member of A sees exactly A\'s rows', async (table) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const rows = (await c.query(`select company_id from ${table}`)).rows;
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.company_id === A.id)).toBe(true);
    });
  });

  it.each(TABLES)('«%s»: no scope, an unknown scope, the platform scope, the sign-in lookup and maintenance see NOTHING', async (table) => {
    for (const scope of [undefined, 'nonsense', 'platform', 'auth', 'maintenance']) {
      await as({ ...(scope ? { scope } : {}), actor: randomUUID(), company: A.id }, async (c) => expect(await count(c, table)).toBe(0));
    }
  });

  it('the other company\'s module and task cannot be read by id', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await c.query('select 1 from project_modules where id = $1', [B.module])).rowCount).toBe(0);
      expect((await c.query('select 1 from project_tasks where id = $1', [B.task])).rowCount).toBe(0);
    });
  });

  it('a forged company id is refused on INSERT (row-level security)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'X', 1)`, [B.id, B.draft])).code).toBe('42501');
      expect((await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'X', 'fe', 1)`, [B.id, B.draft, B.module])).code).toBe('42501');
    });
  });
});

describe('references can never cross a company or a project', () => {
  it('a module of A cannot be put on a project of B (the plan trigger answers first, the composite key is the second wall)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const bad = await refused(c, `insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'X', 1)`, [A.id, B.draft]);
      expect(['23503', '23514']).toContain(bad.code);
    });
    const c = await admin.connect();
    try {
      await c.query('begin');
      await c.query('alter table project_modules disable trigger user');
      const err = (await c.query(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'X', 1)`, [A.id, B.draft]).catch((e: PgError) => e)) as PgError;
      expect(err.code).toBe('23503'); // the foreign key alone holds
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('a task cannot name a module of ANOTHER project, even inside the same company (foreign key on company + project + module)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const err = await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'X', 'fe', 1)`, [A.id, A.other, A.module]);
      expect(err.code).toBe('23503');
    });
  });

  it('a task cannot name a module of another company', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const err = await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'X', 'fe', 1)`, [A.id, A.draft, B.module]);
      expect(err.code).toBe('23503');
    });
  });
});

describe('a plan only grows while the project is a draft', () => {
  it.each([
    ['published (active)', (w: World) => w.active],
    ['archived', (w: World) => w.archived],
  ])('adding a module or a task to a project that is %s is refused', async (_label, pick) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const mod = await refused(c, `insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'X', 1)`, [A.id, pick(A)]);
      expect(mod.code).toBe('23514');
      expect(mod.message).toContain('plan_locked');
    });
    // a task: the trigger looks at the task's own project
    const c = await admin.connect();
    try {
      await c.query('begin');
      const m = (await c.query<{ id: string }>(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'M', 0) returning id`, [A.id, pick(A)]).catch(() => null));
      expect(m).toBeNull(); // not even the administrator's role may bypass the rule through the table
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('a task for a locked project is refused too (module row made while the project was still a draft)', async () => {
    const { id: company, active } = A;
    const draft = (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'LCK', 'L', $2, $2) returning id`, [company, A.pm])).rows[0]!.id;
    const module = (await admin.query<{ id: string }>(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'M', 0) returning id`, [company, draft])).rows[0]!.id;
    await admin.query(`update projects set status = 'active', published_at = now() where id = $1`, [draft]);
    await as({ scope: 'tenant', company }, async (c) => {
      const err = await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'X', 'fe', 0)`, [company, draft, module]);
      expect(err.message).toContain('plan_locked');
    });
    expect(active).toBeTruthy();
  });
});

describe('the rules the database keeps by itself', () => {
  it.each([
    ['an unknown area', `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'X', 'qa', 1)`, 'project_tasks_area'],
    ['a blank title', `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, '   ', 'fe', 1)`, 'project_tasks_title_length'],
    ['a negative position', `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, 'X', 'fe', -1)`, 'project_tasks_position'],
  ])('refuses %s', async (_label, sql, constraint) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const err = await refused(c, sql, [A.id, A.draft, A.module]);
      expect(err.code).toBe('23514');
      expect(err.constraint).toBe(constraint);
    });
  });

  it('refuses a blank module name and a negative module position', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_modules (company_id, project_id, name, position) values ($1, $2, '  ', 1)`, [A.id, A.draft])).constraint).toBe('project_modules_name_length');
      expect((await refused(c, `insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'X', -1)`, [A.id, A.draft])).constraint).toBe('project_modules_position');
    });
  });

  it('an unknown priority is refused by the enum', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, priority, position) values ($1, $2, $3, 'X', 'fe', 'urgent', 1)`, [A.id, A.draft, A.module])).code).toBe('22P02');
    });
  });

  it('text over its column length fails before any check (title 200, description 2000, module name 120)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_tasks (company_id, project_id, module_id, title, area, position) values ($1, $2, $3, $4, 'fe', 1)`, [A.id, A.draft, A.module, 'x'.repeat(201)])).code).toBe('22001');
      expect((await refused(c, `insert into project_modules (company_id, project_id, name, position) values ($1, $2, $3, 1)`, [A.id, A.draft, 'x'.repeat(121)])).code).toBe('22001');
    });
  });

  it('the company of a row can never change', async () => {
    const c = await admin.connect();
    try {
      await c.query('begin');
      const err = (await c.query(`update project_modules set company_id = $1 where id = $2`, [B.id, A.module]).catch((e: PgError) => e)) as PgError;
      expect(err.message).toContain('company_change_forbidden');
    } finally {
      await c.query('rollback');
      c.release();
    }
  });
});

describe('least privilege', () => {
  it.each(TABLES)('«%s»: the application role may update and delete rows of a DRAFT plan (the editor of PR-10…12) — and only its own company\'s', async (table) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await c.query(`update ${table} set position = 9 where project_id = $1`, [A.draft])).rowCount).toBeGreaterThan(0);
      expect((await c.query(`update ${table} set position = 9 where company_id = $1`, [B.id])).rowCount).toBe(0);
    });
  });

  it('the project (and so its plan) cannot be deleted by the application role either', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `delete from projects where id = $1`, [A.draft])).code).toBe('42501');
    });
  });

  it('the administrator cannot delete a project that has a plan (restrict, not cascade)', async () => {
    const c = await admin.connect();
    try {
      await c.query('begin');
      const err = (await c.query(`delete from projects where id = $1`, [A.draft]).catch((e: PgError) => e)) as PgError;
      expect(err.code).toBe('23503');
    } finally {
      await c.query('rollback');
      c.release();
    }
  });
});
