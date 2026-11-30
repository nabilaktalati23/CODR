import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* RELEASES (RV-01a) at the DATABASE level, as the LIMITED application role on a real PostgreSQL (npm run test:db). Whatever a careless API
   might do: a published release can never be changed or deleted, numbering is given by the database without gaps, only the project's own
   manager publishes, only an ACTIVE project has releases, one draft at a time, a published row is complete, and companies are isolated. */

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
const SNAPSHOT = JSON.stringify({ tasks: [{ title: 'Giriş ekranı', approvedAt: '2026-11-08' }], requirements: [], files: ['rapor.pdf'] });

type World = { id: string; pm: string; other: string; owner: string; live: string; second: string; archived: string; draftProject: string };
async function company(letter: string): Promise<World> {
  const id = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'tr') returning id`, [`Rel ${letter} ${randomUUID().slice(0, 6)}`])).rows[0]!.id;
  const person = async (role: string) => (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, 'active', 'x') returning id`, [id, `rel-${randomUUID()}@test.example`, role, role])).rows[0]!.id;
  const pm = await person('pm');
  const other = await person('pm');
  const owner = await person('owner');
  const project = async (key: string, manager = pm) => (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, $2, 'P', $3, $3) returning id`, [id, key, manager])).rows[0]!.id;
  const live = await project(letter.repeat(2) + 'L');
  const second = await project(letter.repeat(2) + 'S');
  const archived = await project(letter.repeat(2) + 'X');
  const draftProject = await project(letter.repeat(2) + 'D');
  await admin.query(`update projects set status = 'active', published_at = now() where id = any($1::uuid[])`, [[live, second, archived]]);
  await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [archived]);
  return { id, pm, other, owner, live, second, archived, draftProject };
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

const draft = (c: PoolClient, w: World, project: string, title = 'İlk sürüm', by = w.pm) =>
  c.query<{ id: string }>(`insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, $3, $4) returning id`, [w.id, project, title, by]);
const publish = (c: PoolClient, id: string, by: string, snapshot = SNAPSHOT) =>
  c.query<{ minor: number }>(`update releases set state = 'published', snapshot = $2::jsonb, published_by_id = $3, published_at = now() where id = $1 returning minor`, [id, snapshot, by]);

describe('a draft', () => {
  it('starts with a title and notes only: no number, no snapshot, nobody published it', async () => {
    await as(tenant(A.id), async (c) => {
      const id = (await draft(c, A, A.live)).rows[0]!.id;
      const row = (await c.query(`select state, minor, snapshot, published_by_id, published_at from releases where id = $1`, [id])).rows[0];
      expect(row).toEqual({ state: 'draft', minor: null, snapshot: null, published_by_id: null, published_at: null });
    });
  });

  it('only one draft per project at a time (another project is free)', async () => {
    await as(tenant(A.id), async (c) => {
      await draft(c, A, A.live);
      expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'ikinci', $3)`, [A.id, A.live, A.pm])).constraint).toBe('releases_one_draft_per_project');
      await draft(c, A, A.second);
    });
  });

  it('a project that is not ACTIVE (draft project, archived) has no releases', async () => {
    await as(tenant(A.id), async (c) => {
      for (const project of [A.draftProject, A.archived]) expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'x', $3)`, [A.id, project, A.pm])).message).toContain('release_closed');
    });
  });

  it('cannot be inserted as published, nor with a blank title, nor with a number or snapshot', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id, state, minor, snapshot, published_by_id, published_at) values ($1, $2, 'x', $3, 'published', 0, '{}'::jsonb, $3, now())`, [A.id, A.live, A.pm])).message).toContain('release_must_start_as_draft');
      expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, '   ', $3)`, [A.id, A.live, A.pm])).constraint).toBe('releases_title');
      expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id, minor) values ($1, $2, 'x', $3, 5)`, [A.id, A.live, A.pm])).constraint).toBe('releases_published_shape');
    });
  });

  it('can be edited and deleted while it is a draft', async () => {
    await as(tenant(A.id), async (c) => {
      const id = (await draft(c, A, A.live)).rows[0]!.id;
      await c.query(`update releases set title = 'Yeni başlık', notes = 'not' where id = $1`, [id]);
      expect((await c.query(`select title from releases where id = $1`, [id])).rows[0]).toEqual({ title: 'Yeni başlık' });
      expect((await c.query(`delete from releases where id = $1`, [id])).rowCount).toBe(1);
    });
  });
});

describe('publishing', () => {
  it('numbers the releases v1.0, v1.1, v1.2 … by itself, without gaps, per project', async () => {
    await as(tenant(A.id), async (c) => {
      const minors: number[] = [];
      for (let i = 0; i < 3; i++) {
        const id = (await draft(c, A, A.second, `Sürüm ${i}`)).rows[0]!.id;
        minors.push((await publish(c, id, A.pm)).rows[0]!.minor);
      }
      expect(minors).toEqual([0, 1, 2]);
      const first = (await draft(c, A, A.live)).rows[0]!.id;
      expect((await publish(c, first, A.pm)).rows[0]!.minor).toBe(0); // another project starts again at v1.0
    });
  });

  it('ignores a number the application tries to choose', async () => {
    await as(tenant(A.id), async (c) => {
      const id = (await draft(c, A, A.second)).rows[0]!.id;
      const row = (await c.query<{ minor: number }>(`update releases set state = 'published', minor = 77, snapshot = $2::jsonb, published_by_id = $3, published_at = now() where id = $1 returning minor`, [id, SNAPSHOT, A.pm])).rows[0]!;
      expect(row.minor).toBe(0);
    });
  });

  it('only the project\'s own manager publishes: another PM and the Owner are refused', async () => {
    await as(tenant(A.id), async (c) => {
      const id = (await draft(c, A, A.second)).rows[0]!.id;
      for (const who of [A.other, A.owner]) expect((await refused(c, `update releases set state = 'published', snapshot = $2::jsonb, published_by_id = $3, published_at = now() where id = $1`, [id, SNAPSHOT, who])).message).toContain('not_project_manager');
      await publish(c, id, A.pm);
    });
  });

  it('a published row is complete: no snapshot, or a snapshot that is not an object, is refused', async () => {
    await as(tenant(A.id), async (c) => {
      const id = (await draft(c, A, A.second)).rows[0]!.id;
      expect((await refused(c, `update releases set state = 'published', published_by_id = $2, published_at = now() where id = $1`, [id, A.pm])).constraint).toBe('releases_published_shape');
      expect((await refused(c, `update releases set state = 'published', snapshot = '[1]'::jsonb, published_by_id = $2, published_at = now() where id = $1`, [id, A.pm])).constraint).toBe('releases_snapshot_object');
      expect((await refused(c, `update releases set state = 'published', snapshot = $3::jsonb, published_by_id = $2 where id = $1`, [id, A.pm, SNAPSHOT])).constraint).toBe('releases_published_shape'); // no «when»
    });
  });

  it('cannot publish into a project that was archived meanwhile', async () => {
    const w = await company('Z');
    const rowId = (await admin.query<{ id: string }>(`insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'x', $3) returning id`, [w.id, w.live, w.pm])).rows[0]!.id;
    await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [w.live]);
    await as(tenant(w.id), async (c) => {
      expect((await refused(c, `update releases set state = 'published', snapshot = $2::jsonb, published_by_id = $3, published_at = now() where id = $1`, [rowId, SNAPSHOT, w.pm])).message).toContain('release_closed');
    });
  });
});

describe('a published release is frozen', () => {
  async function published(c: PoolClient): Promise<string> {
    const id = (await draft(c, A, A.second)).rows[0]!.id;
    await publish(c, id, A.pm);
    return id;
  }

  it('no UPDATE of any column and no DELETE is accepted', async () => {
    await as(tenant(A.id), async (c) => {
      const id = await published(c);
      for (const sql of [`update releases set title = 'başka' where id = $1`, `update releases set notes = 'x' where id = $1`, `update releases set snapshot = '{}'::jsonb where id = $1`, `update releases set minor = 9 where id = $1`, `update releases set state = 'draft', minor = null, snapshot = null, published_by_id = null, published_at = null where id = $1`, `update releases set published_at = now() where id = $1`, `delete from releases where id = $1`]) {
        expect((await refused(c, sql, [id])).message, sql).toContain('release_immutable');
      }
      expect((await c.query(`select title, minor from releases where id = $1`, [id])).rows[0]).toEqual({ title: 'İlk sürüm', minor: 0 });
    });
  });

  it('a new draft after a publication gets the NEXT number, the published one stays as it was', async () => {
    await as(tenant(A.id), async (c) => {
      const first = await published(c);
      const next = (await draft(c, A, A.second, 'İkinci')).rows[0]!.id;
      expect((await publish(c, next, A.pm)).rows[0]!.minor).toBe(1);
      expect((await c.query(`select minor, title from releases where id = $1`, [first])).rows[0]).toEqual({ minor: 0, title: 'İlk sürüm' });
    });
  });
});

describe('companies stay apart', () => {
  it('company B sees none of A\'s releases and cannot write into A\'s project; no tenant context sees nothing', async () => {
    const seeded = (await admin.query<{ id: string }>(`insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'sadece A', $3) returning id`, [A.id, A.second, A.pm])).rows[0]!.id;
    await as(tenant(B.id), async (c) => {
      expect((await c.query(`select id from releases where id = $1`, [seeded])).rowCount).toBe(0);
      expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'x', $3)`, [A.id, A.second, A.pm])).code).toBe('42501');
      expect((await c.query(`update releases set title = 'ele geçirildi' where id = $1`, [seeded])).rowCount).toBe(0);
      expect((await c.query(`delete from releases where id = $1`, [seeded])).rowCount).toBe(0);
    });
    await as({}, async (c) => {
      expect((await c.query(`select id from releases`)).rowCount).toBe(0);
    });
    await admin.query(`delete from releases where id = $1`, [seeded]);
  });

  it('a release cannot name a creator or publisher of another company, or a project of another company (composite keys)', async () => {
    await as(tenant(A.id), async (c) => {
      expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'x', $3)`, [A.id, A.second, B.pm])).code).toBe('23503');
      expect((await refused(c, `insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'x', $3)`, [A.id, B.live, A.pm])).message).toContain('release_closed'); // the rule finds no such project in company A
    });
  });
});
