import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* The delivery checklist (ST-07) at the DATABASE level, as the LIMITED application role on a real PostgreSQL (npm run test:db): rows change
   only while the project is ACTIVE, a tick always names who and when, a module must belong to the same project, at most 60 per project,
   and every company only sees its own rows — whatever a careless API might do. */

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

type World = { id: string; pm: string; live: string; second: string; archived: string; draft: string; mod: string; otherMod: string };
async function company(letter: string): Promise<World> {
  const id = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'tr') returning id`, [`Co ${letter} ${randomUUID().slice(0, 6)}`])).rows[0]!.id;
  const pm = (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, 'PM', 'pm', 'active', 'x') returning id`, [id, `cl-${randomUUID()}@test.example`])).rows[0]!.id;
  const project = async (key: string) => (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, $2, 'P', $3, $3) returning id`, [id, key, pm])).rows[0]!.id;
  const mod = async (projectId: string) => (await admin.query<{ id: string }>(`insert into project_modules (company_id, project_id, name, position) values ($1, $2, 'M', 0) returning id`, [id, projectId])).rows[0]!.id;
  const live = await project(letter.repeat(2) + 'L');
  const second = await project(letter.repeat(2) + 'S');
  const archived = await project(letter.repeat(2) + 'X');
  const draft = await project(letter.repeat(2) + 'D');
  const m1 = await mod(live);
  const m2 = await mod(archived);
  await admin.query(`update projects set status = 'active', published_at = now() where id = any($1::uuid[])`, [[live, second, archived]]);
  await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [archived]);
  return { id, pm, live, second, archived, draft, mod: m1, otherMod: m2 };
}

let A: World;
let B: World;
beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  A = await company('A');
  B = await company('B');
  for (const w of [A, B]) await admin.query(`insert into delivery_checklist_items (company_id, project_id, kind, title) values ($1, $2, 'test', 'Test raporu')`, [w.id, w.live]);
});
afterAll(async () => {
  await app.end();
  await admin.end();
});

const add = (c: PoolClient, w: World, over: { project?: string; module?: string | null; title?: string } = {}) =>
  c.query(`insert into delivery_checklist_items (company_id, project_id, module_id, kind, title) values ($1, $2, $3, 'document', $4) returning id`, [w.id, over.project ?? w.live, over.module ?? null, over.title ?? 'Devir belgesi']);
const insertSql = `insert into delivery_checklist_items (company_id, project_id, kind, title) values ($1, $2, 'test', 'x')`;

describe('delivery checklist — the rules the database keeps by itself', () => {
  it('adds an item to an active project, for the whole project or for one of its modules', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await add(c, A)).rowCount).toBe(1);
      expect((await add(c, A, { module: A.mod })).rowCount).toBe(1);
    });
  });

  it('refuses a blank title, an unknown kind, and a module of another project or company', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, `insert into delivery_checklist_items (company_id, project_id, kind, title) values ($1, $2, 'test', '   ')`, [A.id, A.live])).constraint).toBe('delivery_checklist_items_title');
      expect((await refused(c, `insert into delivery_checklist_items (company_id, project_id, kind, title) values ($1, $2, 'magic', 'x')`, [A.id, A.live])).code).toBe('22P02');
      expect((await refused(c, `insert into delivery_checklist_items (company_id, project_id, module_id, kind, title) values ($1, $2, $3, 'test', 'x')`, [A.id, A.live, A.otherMod])).code).toBe('23503'); // a module of another project
      expect((await refused(c, `insert into delivery_checklist_items (company_id, project_id, module_id, kind, title) values ($1, $2, $3, 'test', 'x')`, [A.id, A.live, B.mod])).code).toBe('23503'); // a module of another company
    });
  });

  it('a tick always names who and when; an untick clears both; half a tick is refused', async () => {
    await as(tenant(A.id), async (c) => {
      const id = (await add(c, A)).rows[0].id as string;
      expect((await refused(c, `update delivery_checklist_items set done = true where id = $1`, [id])).constraint).toBe('delivery_checklist_items_done_shape');
      expect((await refused(c, `update delivery_checklist_items set done_by_id = $2, done_at = now() where id = $1`, [id, A.pm])).constraint).toBe('delivery_checklist_items_done_shape');
      await c.query(`update delivery_checklist_items set done = true, done_by_id = $2, done_at = now() where id = $1`, [id, A.pm]);
      expect((await refused(c, `update delivery_checklist_items set done = false where id = $1`, [id])).constraint).toBe('delivery_checklist_items_done_shape');
      await c.query(`update delivery_checklist_items set done = false, done_by_id = null, done_at = null where id = $1`, [id]);
    });
  });

  it('nothing changes while the project is archived or a draft — not adding, editing nor removing', async () => {
    const id = (await admin.query<{ id: string }>(`insert into delivery_checklist_items (company_id, project_id, kind, title) values ($1, $2, 'test', 'eski') returning id`, [A.id, A.second])).rows[0]!.id;
    await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [A.second]);
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, insertSql, [A.id, A.second])).message).toContain('checklist_closed');
      expect((await refused(c, `update delivery_checklist_items set title = 'y' where id = $1`, [id])).message).toContain('checklist_closed');
      expect((await refused(c, `delete from delivery_checklist_items where id = $1`, [id])).message).toContain('checklist_closed');
      expect((await refused(c, insertSql, [A.id, A.archived])).message).toContain('checklist_closed');
      expect((await refused(c, insertSql, [A.id, A.draft])).message).toContain('checklist_closed');
    });
  });

  it('an item cannot be moved to another project', async () => {
    const W = await company('E'); // both of its projects are active
    await as(tenant(W.id), async (c) => {
      const id = (await add(c, W)).rows[0].id as string;
      expect((await refused(c, `update delivery_checklist_items set project_id = $2 where id = $1`, [id, W.second])).message).toContain('checklist_item_moved');
    });
  });

  it('holds at most 60 items per project', async () => {
    const W = await company('C');
    await admin.query(`insert into delivery_checklist_items (company_id, project_id, kind, title) select $1, $2, 'other', 'm' || g from generate_series(1, 60) g`, [W.id, W.live]);
    expect(Number((await admin.query(`select count(*) from delivery_checklist_items where project_id = $1`, [W.live])).rows[0].count)).toBe(60);
    await as(tenant(W.id), async (c) => {
      expect((await refused(c, insertSql, [W.id, W.live])).message).toContain('too_many_items');
    });
  });
});

describe('delivery checklist — company isolation', () => {
  it('a company sees only its own rows, and cannot write one for another company', async () => {
    await as(tenant(A.id), async (c) => {
      const rows = (await c.query(`select distinct company_id from delivery_checklist_items`)).rows;
      expect(rows.map((r) => r.company_id)).toEqual([A.id]);
      expect((await refused(c, insertSql, [B.id, B.live])).code).toBe('42501');
      expect((await c.query(`update delivery_checklist_items set title = 'hack' where company_id = $1`, [B.id])).rowCount).toBe(0);
      expect((await c.query(`delete from delivery_checklist_items where company_id = $1`, [B.id])).rowCount).toBe(0);
    });
  });

  it('without a company context (no scope, platform scope) nothing is visible or writable', async () => {
    for (const ctx of [{}, { scope: 'platform' }]) {
      await as(ctx, async (c) => {
        expect((await c.query(`select 1 from delivery_checklist_items`)).rowCount).toBe(0);
        expect((await refused(c, insertSql, [A.id, A.live])).code).toBe('42501');
      });
    }
  });
});
