import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* PR-01 at the DATABASE level, as the LIMITED application role on a real PostgreSQL (npm run test:db): clients, projects and project
   members are isolated per company by row-level security AND by composite foreign keys, and the rules that must never depend on a
   careful API (project key, who may manage, who may be a member, no deletes) are kept by constraints, triggers and grants. */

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
    await client.query(`select set_config('app.scope', $1, true), set_config('app.company_id', $2, true), set_config('app.actor_id', $3, true), set_config('app.lookup_email', '', true), set_config('app.lookup_token_hash', '', true)`, [ctx.scope ?? '', ctx.company ?? '', ctx.actor ?? '']);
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
const mail = () => `p-${randomUUID()}@test.example`;

type World = { id: string; owner: string; pm: string; dev: string; gone: string; client: string; project: string; key: string };
async function user(companyId: string, role: string, state = 'active'): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, $5::account_state, $6) returning id`, [companyId, mail(), `${role} ${state}`, role, state, state === 'active' ? '$argon2id$not-real' : null]);
  return rows[0]!.id;
}
async function company(letter: string): Promise<World> {
  const { rows } = await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'tr') returning id`, [`Co ${letter} ${randomUUID().slice(0, 6)}`]);
  const id = rows[0]!.id;
  const owner = await user(id, 'owner');
  const pm = await user(id, 'pm');
  const dev = await user(id, 'developer');
  const gone = await user(id, 'developer', 'disabled');
  const client = (await admin.query<{ id: string }>(`insert into clients (company_id, name) values ($1, $2) returning id`, [id, `Client ${randomUUID().slice(0, 6)}`])).rows[0]!.id;
  const key = letter.repeat(3);
  const project = (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, client_id, manager_id, created_by_id) values ($1, $2, 'Shop', $3, $4, $4) returning id`, [id, key, client, pm])).rows[0]!.id;
  await admin.query(`insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [id, project, dev]);
  return { id, owner, pm, dev, gone, client, project, key };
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

describe('isolation: each company sees only its own clients, projects and project members', () => {
  it.each(['clients', 'projects', 'project_members'])('«%s»: without any WHERE a member of A sees exactly A\'s rows', async (table) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const rows = (await c.query(`select company_id from ${table}`)).rows;
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.company_id === A.id)).toBe(true);
    });
  });

  it.each(['clients', 'projects', 'project_members'])('«%s»: no scope, an unknown scope, the platform scope, the sign-in lookup and maintenance see NOTHING', async (table) => {
    for (const scope of [undefined, 'nonsense', 'platform', 'auth', 'maintenance']) {
      await as({ ...(scope ? { scope } : {}), actor: randomUUID(), company: A.id }, async (c) => expect(await count(c, table)).toBe(0));
    }
  });

  it('asking for the other company\'s row by its id returns nothing', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await c.query('select 1 from projects where id = $1', [B.project])).rowCount).toBe(0);
      expect((await c.query('select 1 from clients where id = $1', [B.client])).rowCount).toBe(0);
      expect((await c.query('select 1 from project_members where project_id = $1', [B.project])).rowCount).toBe(0);
    });
  });

  it('a forged company id is refused on INSERT (row-level security)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into clients (company_id, name) values ($1, 'Sneaky')`, [B.id])).code).toBe('42501');
      expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'ZZZ', 'Sneaky', $2, $2)`, [B.id, B.pm])).code).toBe('42501');
      expect((await refused(c, `insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [B.id, B.project, B.owner])).code).toBe('42501');
    });
  });

  it('an UPDATE or DELETE without conditions touches only the caller\'s company', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await c.query(`update projects set description = 'x'`)).rowCount).toBe(1);
      expect((await c.query(`update clients set note = 'x'`)).rowCount).toBe(1);
      expect((await c.query(`delete from project_members`)).rowCount).toBe(1); // A's only membership; B's stays
    });
    await as({ scope: 'tenant', company: B.id }, async (c) => expect(await count(c, 'project_members')).toBe(1));
  });

  it('a row of A can never point at B: composite (company_id, id) foreign keys refuse a crafted id', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      const noClient = await refused(c, `insert into projects (company_id, key, name, client_id, manager_id, created_by_id) values ($1, 'QQQ', 'x', $2, $3, $3)`, [A.id, B.client, A.pm]);
      expect(noClient.code).toBe('23503');
      // a trigger answers first for these two (the person is not in A at all), the foreign key is the second wall
      const noManager = await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'QQQ', 'x', $2, $2)`, [A.id, B.pm]);
      expect(['23503', '23514']).toContain(noManager.code);
      const noMember = await refused(c, `insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, A.project, B.owner]);
      expect(['23503', '23514']).toContain(noMember.code);
      const noProject = await refused(c, `insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, B.project, A.owner]);
      expect(noProject.code).toBe('23503');
    });
  });

  it('…and the foreign keys alone hold even if the triggers were switched off (defence in depth)', async () => {
    const c = await admin.connect();
    try {
      await c.query('begin');
      await c.query('alter table projects disable trigger user');
      await c.query('alter table project_members disable trigger user');
      await c.query('savepoint one');
      expect((await c.query(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'QQQ', 'x', $2, $2)`, [A.id, B.pm]).catch((e: PgError) => e) as PgError).code).toBe('23503');
      await c.query('rollback to savepoint one');
      expect((await c.query(`insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, A.project, B.owner]).catch((e: PgError) => e) as PgError).code).toBe('23503');
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('the same project key may exist in two companies (keys are unique PER company)', async () => {
    const { rows } = await admin.query(`select key from projects where company_id in ($1, $2)`, [A.id, B.id]);
    expect(rows.map((r) => r.key).sort()).toEqual(['AAA', 'BBB']);
    await as({ scope: 'tenant', company: B.id }, async (c) => {
      await c.query(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'AAA', 'Same key, other company', $2, $2)`, [B.id, B.pm]);
    });
  });
});

describe('least privilege: nothing is ever deleted or rewritten behind the API\'s back', () => {
  it('the application role cannot DELETE a project or a client (archive only, D-20)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `delete from projects where id = $1`, [A.project])).code).toBe('42501');
      expect((await refused(c, `delete from clients where id = $1`, [A.client])).code).toBe('42501');
    });
  });

  it('membership rows can be added and removed but never edited', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `update project_members set user_id = $1 where project_id = $2`, [A.owner, A.project])).code).toBe('42501');
    });
  });

  it('removing a project (by an administrator, never by the app) removes its member rows with it', async () => {
    const extra = (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'TMP', 't', $2, $2) returning id`, [A.id, A.pm])).rows[0]!.id;
    await admin.query(`insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, extra, A.dev]);
    await admin.query(`delete from projects where id = $1`, [extra]);
    expect(Number((await admin.query(`select count(*)::int as n from project_members where project_id = $1`, [extra])).rows[0].n)).toBe(0);
  });

  it('a person who manages or belongs to a project cannot be erased from under it (restrict)', async () => {
    const error = await admin.query(`delete from users where id = $1`, [A.pm]).catch((e: PgError) => e);
    expect((error as PgError).code).toBe('23503');
  });
});

describe('project rules kept by the database', () => {
  const insert = (c: PoolClient, over: { key?: string; name?: string; manager?: string; status?: string; archivedAt?: string | null; publishedAt?: string | null } = {}) =>
    c.query(
      `insert into projects (company_id, key, name, manager_id, created_by_id, status, archived_at, published_at) values ($1, $2, $3, $4, $4, $5::project_status, $6, $7)`,
      [A.id, over.key ?? 'NEW', over.name ?? 'New project', over.manager ?? A.pm, over.status ?? 'draft', over.archivedAt ?? null, over.publishedAt ?? null],
    );

  it.each(['a', 'AB1', 'A', '', 'ab', 'A-B', 'ÇAB'])('refuses the project key «%s» (2–6 capital letters A–Z only)', async (key) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, $2, 'x', $3, $3)`, [A.id, key, A.pm])).constraint).toBe('projects_key_format'));
  });

  it('refuses a 7-letter key (too long for the column itself)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'ABCDEFG', 'x', $2, $2)`, [A.id, A.pm])).code).toBe('22001'));
  });

  it.each(['AB', 'ABC', 'ABCDEF'])('accepts the project key «%s»', async (key) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => void (await insert(c, { key })));
  });

  it('a key is unique within a company (case cannot dodge it: lower-case is not a valid key at all)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, $2, 'dup', $3, $3)`, [A.id, A.key, A.pm])).code).toBe('23505');
    });
  });

  it('a key and a company can never be changed afterwards', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `update projects set key = 'NEWKEY' where id = $1`, [A.project])).message).toContain('project_key_immutable');
      expect((await refused(c, `update projects set company_id = $1 where id = $2`, [B.id, A.project])).message).toMatch(/company_change_forbidden|row-level security/);
      expect((await refused(c, `update clients set company_id = $1 where id = $2`, [B.id, A.client])).message).toMatch(/company_change_forbidden|row-level security/);
    });
  });

  it('the manager must be a PM or the Owner/Admin — never a developer, never a disabled person', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'DEV', 'x', $2, $2)`, [A.id, A.dev])).message).toContain('manager_not_pm');
      expect((await refused(c, `update projects set manager_id = $1 where id = $2`, [A.dev, A.project])).message).toContain('manager_not_pm');
      const disabledPm = await user(A.id, 'pm', 'disabled');
      expect((await refused(c, `update projects set manager_id = $1 where id = $2`, [disabledPm, A.project])).message).toContain('manager_disabled');
      await insert(c, { key: 'OWN', manager: A.owner }); // the Owner/Admin may manage
    });
  });

  it('the manager cannot also be a member: neither added as one nor promoted from the team without leaving it first', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, A.project, A.pm])).message).toContain('member_is_manager');
      const other = await user(A.id, 'pm');
      await c.query(`insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, A.project, other]);
      expect((await refused(c, `update projects set manager_id = $1 where id = $2`, [other, A.project])).message).toContain('manager_is_member');
      await c.query(`delete from project_members where project_id = $1 and user_id = $2`, [A.project, other]);
      await c.query(`update projects set manager_id = $1 where id = $2`, [other, A.project]); // fine once they left the team
    });
  });

  it('a disabled person cannot be added to a project, and nobody is a member twice', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, A.project, A.gone])).message).toContain('member_disabled');
      expect((await refused(c, `insert into project_members (company_id, project_id, user_id) values ($1, $2, $3)`, [A.id, A.project, A.dev])).code).toBe('23505');
    });
  });

  it('the life cycle columns agree: archived ⇔ archived_at set; active ⇒ published', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id, status) values ($1, 'ARC', 'x', $2, $2, 'archived')`, [A.id, A.pm])).constraint).toBe('projects_archived_at');
      expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id, archived_at) values ($1, 'ARD', 'x', $2, $2, now())`, [A.id, A.pm])).constraint).toBe('projects_archived_at');
      expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id, status) values ($1, 'ACT', 'x', $2, $2, 'active')`, [A.id, A.pm])).constraint).toBe('projects_active_is_published');
      await insert(c, { key: 'OKA', status: 'active', publishedAt: new Date().toISOString() });
      await insert(c, { key: 'OKB', status: 'archived', archivedAt: new Date().toISOString() });
    });
  });

  it.each(['', '   '])('refuses a blank project name «%s»', async (name) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'NAM', $2, $3, $3)`, [A.id, name, A.pm])).constraint).toBe('projects_name_length'));
  });

  it('refuses a project name over 120 characters (the column itself)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => expect((await refused(c, `insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'NAM', $2, $3, $3)`, [A.id, 'x'.repeat(121), A.pm])).code).toBe('22001'));
  });
});

describe('client rules kept by the database', () => {
  it.each(['', '   '])('refuses a blank client name «%s»', async (name) => {
    await as({ scope: 'tenant', company: A.id }, async (c) => expect((await refused(c, `insert into clients (company_id, name) values ($1, $2)`, [A.id, name])).constraint).toBe('clients_name_length'));
  });

  it('refuses a client name over 120 characters (the column itself)', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => expect((await refused(c, `insert into clients (company_id, name) values ($1, $2)`, [A.id, 'x'.repeat(121)])).code).toBe('22001'));
  });

  it('the same customer name cannot be entered twice in one company (any letter case) but may exist in another company', async () => {
    const name = `Same ${randomUUID().slice(0, 6)}`;
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      await c.query(`insert into clients (company_id, name) values ($1, $2)`, [A.id, name]);
      expect((await refused(c, `insert into clients (company_id, name) values ($1, $2)`, [A.id, name.toUpperCase()])).code).toBe('23505');
    });
    await as({ scope: 'tenant', company: B.id }, async (c) => void (await c.query(`insert into clients (company_id, name) values ($1, $2)`, [B.id, name])));
  });

  it('a contact e-mail is stored in lower case', async () => {
    await as({ scope: 'tenant', company: A.id }, async (c) => {
      expect((await refused(c, `insert into clients (company_id, name, contact_email) values ($1, 'Mail', 'Mixed@Case.com')`, [A.id])).constraint).toBe('clients_email_lowercase');
      await c.query(`insert into clients (company_id, name, contact_email) values ($1, 'Mail ok', 'ok@case.com')`, [A.id]);
    });
  });
});
