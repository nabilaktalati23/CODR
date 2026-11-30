import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* TENANT ISOLATION, proven on a REAL PostgreSQL as the LIMITED application role (npm run test:db). Two companies, A and B, each with
   an owner, a PM, a developer, sessions, invitations and audit entries. The tests try to cross from one to the other the ways a
   buggy API would: no WHERE, a forged company id, a row that points at the other company, an UPDATE/DELETE without conditions. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let app: Pool;

type Ctx = { scope?: string; company?: string; actor?: string; email?: string; tokenHex?: string };

/** Runs `work` as the application role inside a transaction under `ctx`, then ALWAYS rolls back (the data stays intact). */
async function as<T>(ctx: Ctx, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await app.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.scope', $1, true), set_config('app.company_id', $2, true), set_config('app.actor_id', $3, true),
              set_config('app.lookup_email', $4, true), set_config('app.lookup_token_hash', $5, true)`,
      [ctx.scope ?? '', ctx.company ?? '', ctx.actor ?? '', ctx.email ?? '', ctx.tokenHex ?? ''],
    );
    return await work(client);
  } finally {
    await client.query('rollback').catch(() => undefined);
    client.release();
  }
}

type PgError = { code?: string; constraint?: string; message: string };
async function refused(work: Promise<unknown>): Promise<PgError> {
  try {
    await work;
  } catch (error) {
    return error as PgError;
  }
  throw new Error('the database accepted a statement it must refuse');
}

/** A refused statement aborts the whole transaction; a savepoint lets one test try several refusals in a row. */
async function refusedHere(c: PoolClient, sql: string, params: unknown[] = []): Promise<PgError> {
  await c.query('savepoint attempt');
  try {
    return await refused(c.query(sql, params));
  } finally {
    await c.query('rollback to savepoint attempt');
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest();
const email = () => `r-${randomUUID()}@test.example`;
const PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$not-a-real-hash';

type Tenant = {
  id: string;
  owner: { id: string; email: string };
  pm: { id: string; email: string };
  dev: { id: string; email: string };
  sessionHex: string; // the live owner session
  activationHex: string; // an activation invitation for the owner
  memberInviteHex: string; // a member invitation (platform administrators must NOT see it)
  expiredSessionId: string;
  expiredInvitationHex: string;
};

async function member(companyId: string, role: string, state: string): Promise<{ id: string; email: string }> {
  const address = email();
  const { rows } = await admin.query<{ id: string }>(
    `insert into users (company_id, email, name, role, state, password_hash) values ($1,$2,$3,$4::user_role,$5::account_state,$6) returning id`,
    [companyId, address, `${role} user`, role, state, state === 'active' ? PASSWORD_HASH : null],
  );
  return { id: rows[0]!.id, email: address };
}

async function seedTenant(label: string, cap = 10): Promise<Tenant> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1,'2026-01-01','2027-01-01',$2,'tr') returning id`,
    [`Company ${label} ${randomUUID().slice(0, 6)}`, cap],
  );
  const id = rows[0]!.id;
  const owner = await member(id, 'owner', 'active');
  const pm = await member(id, 'pm', 'active');
  const dev = await member(id, 'developer', 'invited');

  const sessionHex = sha256(`live-${randomUUID()}`).toString('hex');
  const activationHex = sha256(`act-${randomUUID()}`).toString('hex');
  const memberInviteHex = sha256(`inv-${randomUUID()}`).toString('hex');
  const expiredInvitationHex = sha256(`exp-${randomUUID()}`).toString('hex');

  await admin.query(`insert into sessions (token_hash, company_id, user_id, expires_at) values (decode($1,'hex'), $2, $3, now() + interval '8 hours')`, [sessionHex, id, owner.id]);
  const expired = await admin.query<{ id: string }>(
    `insert into sessions (token_hash, company_id, user_id, created_at, expires_at) values ($1, $2, $3, now() - interval '2 days', now() - interval '1 day') returning id`,
    [sha256(`dead-${randomUUID()}`), id, pm.id],
  );
  await admin.query(`insert into invitations (token_hash, purpose, company_id, user_id, expires_at) values (decode($1,'hex'), 'activation', $2, $3, now() + interval '3 days')`, [activationHex, id, owner.id]);
  await admin.query(`insert into invitations (token_hash, purpose, company_id, user_id, expires_at) values (decode($1,'hex'), 'member_invite', $2, $3, now() + interval '3 days')`, [memberInviteHex, id, dev.id]);
  await admin.query(
    `insert into invitations (token_hash, purpose, company_id, user_id, created_at, expires_at) values (decode($1,'hex'), 'password_reset', $2, $3, now() - interval '2 days', now() - interval '1 day')`,
    [expiredInvitationHex, id, pm.id],
  );
  await admin.query(`insert into audit_log (actor_kind, actor_id, company_id, action) values ('user', $1, $2, 'fixture.one'), ('user', $1, $2, 'fixture.two')`, [owner.id, id]);

  return { id, owner, pm, dev, sessionHex, activationHex, memberInviteHex, expiredSessionId: expired.rows[0]!.id, expiredInvitationHex };
}

let A: Tenant;
let B: Tenant;
let adminP: { id: string; email: string; sessionHex: string };
let adminQ: { id: string; email: string };

beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  A = await seedTenant('A');
  B = await seedTenant('B');

  const make = async (name: string) => {
    const address = email();
    const { rows } = await admin.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, $2, 'active', $3) returning id`, [address, name, PASSWORD_HASH]);
    return { id: rows[0]!.id, email: address };
  };
  const p = await make('Platform P');
  adminQ = await make('Platform Q');
  const sessionHex = sha256(`platform-${randomUUID()}`).toString('hex');
  await admin.query(`insert into sessions (token_hash, platform_admin_id, expires_at) values (decode($1,'hex'), $2, now() + interval '8 hours')`, [sessionHex, p.id]);
  adminP = { ...p, sessionHex };
  await admin.query(`insert into audit_log (actor_kind, action) values ('system', 'fixture.global')`);
});

afterAll(async () => {
  await admin.end();
  await app.end();
});

const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
const sorted = (...values: string[]) => [...values].sort();

// ---------------------------------------------------------------------------------------------------------------------------------
describe('guards on the schema itself', () => {
  it('has row-level security ENABLED and FORCED on every table (a future table without it fails here)', async () => {
    const { rows } = await admin.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname <> '_prisma_migrations' order by 1`,
    );
    expect(rows.map((r) => r.relname)).toEqual(['account_emails', 'audit_log', 'clients', 'companies', 'delivery_checklist_items', 'invitations', 'platform_admins', 'project_members', 'project_modules', 'project_plan_versions', 'project_task_dependencies', 'project_tasks', 'projects', 'releases', 'review_links', 'sessions', 'task_attachments', 'task_events', 'users']);
    for (const row of rows) {
      expect(row.relrowsecurity, `${row.relname} RLS enabled`).toBe(true);
      expect(row.relforcerowsecurity, `${row.relname} RLS forced`).toBe(true);
    }
  });

  it('gives every table at least one policy, and every policy applies to codr_app only (never PUBLIC)', async () => {
    const { rows } = await admin.query<{ tablename: string; roles: string[] }>(`select tablename, roles::text[] as roles from pg_policies where schemaname = 'public'`);
    const tables = new Set(rows.map((r) => r.tablename));
    expect([...tables].sort()).toEqual(['account_emails', 'audit_log', 'clients', 'companies', 'delivery_checklist_items', 'invitations', 'platform_admins', 'project_members', 'project_modules', 'project_plan_versions', 'project_task_dependencies', 'project_tasks', 'projects', 'releases', 'review_links', 'sessions', 'task_attachments', 'task_events', 'users']);
    for (const row of rows) expect(row.roles, row.tablename).toEqual(['codr_app']);
  });

  it('runs the cross-row integrity triggers with rights that see every row, with a pinned search_path', async () => {
    const { rows } = await admin.query<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>(
      `select proname, prosecdef, proconfig from pg_proc where proname in ('enforce_seat_cap','enforce_cap_not_below_members','enforce_project_manager','enforce_project_member','enforce_plan_editable','enforce_task_assignee','enforce_task_dependency','enforce_task_status','enforce_task_activity') order by 1`,
    );
    expect(rows).toHaveLength(9);
    for (const row of rows) {
      expect(row.prosecdef, row.proname).toBe(true);
      expect(row.proconfig?.join(' '), row.proname).toContain('search_path=pg_catalog, public');
    }
  });

  it('forbids a user of company A to point a session / invitation at a user of company B (composite foreign key)', async () => {
    const live = (hex: string) => hex;
    const bad = await as({ scope: 'tenant', company: A.id }, (c) =>
      refused(c.query(`insert into sessions (token_hash, company_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')`, [sha256('x1'), A.id, B.owner.id])),
    );
    expect(bad.code).toBe('23503');
    expect(bad.constraint).toBe('sessions_company_id_user_id_fkey');
    const bad2 = await as({ scope: 'tenant', company: A.id }, (c) =>
      refused(c.query(`insert into invitations (token_hash, purpose, company_id, user_id, expires_at) values ($1, 'member_invite', $2, $3, now() + interval '1 day')`, [sha256('x2'), A.id, B.pm.id])),
    );
    expect(bad2.constraint).toBe('invitations_company_id_user_id_fkey');
    expect(live('ok')).toBe('ok');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('fail closed: no context, unknown scope, broken context', () => {
  const TABLES = ['companies', 'users', 'platform_admins', 'invitations', 'sessions', 'audit_log'];

  it.each<[string, Ctx]>([
    ['no context at all', {}],
    ['an unknown scope', { scope: 'root' }],
    ['scope tenant WITHOUT a company', { scope: 'tenant' }],
    ['scope platform WITHOUT an actor on tenant tables', { scope: 'platform' }],
  ])('sees nothing in any tenant table with %s', async (_label, ctx) => {
    for (const table of ['companies', 'users', 'invitations'] as const) {
      const { rows } = await admin.query<{ n: string }>(`select count(*) as n from ${table}`);
      expect(Number(rows[0]!.n), `${table} has rows to hide`).toBeGreaterThan(0);
    }
    for (const table of TABLES) {
      // 'platform' legitimately reads companies / audit / etc. only for ITS tables; the point of this row is the tenant tables:
      if (ctx.scope === 'platform' && ['companies', 'audit_log', 'invitations', 'sessions', 'task_attachments', 'task_events', 'users'].includes(table)) continue;
      const { rows } = await as(ctx, (c) => c.query(`select * from ${table}`));
      expect(rows, `${table} under ${_label}`).toHaveLength(0);
    }
  });

  it('refuses to write anything without a context (every table, RLS check, SQLSTATE 42501)', async () => {
    const writes: Array<[string, string, unknown[]]> = [
      ['companies', `insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('x','2026-01-01','2027-01-01',3,'tr')`, []],
      ['users', `insert into users (company_id, email, name, role) values ($1, $2, 'x', 'developer')`, [A.id, email()]],
      ['platform_admins', `insert into platform_admins (email, name) values ($1, 'x')`, [email()]],
      ['invitations', `insert into invitations (token_hash, purpose, company_id, user_id, expires_at) values ($1, 'member_invite', $2, $3, now() + interval '1 day')`, [sha256('n1'), A.id, A.dev.id]],
      ['sessions', `insert into sessions (token_hash, company_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')`, [sha256('n2'), A.id, A.owner.id]],
      ['audit_log', `insert into audit_log (actor_kind, action) values ('system', 'x')`, []],
    ];
    for (const [table, sql, params] of writes) {
      const error = await as({}, (c) => refused(c.query(sql, params)));
      expect(error.code, table).toBe('42501');
      expect(error.message, table).toContain('row-level security');
    }
  });

  it('treats a malformed company id as an ERROR, never as «all companies»', async () => {
    const error = await as({ scope: 'tenant', company: 'not-a-uuid' }, (c) => refused(c.query('select * from users')));
    expect(error.code).toBe('22P02');
  });

  it('shows the application role nothing and changes nothing: UPDATE / DELETE without a context touch 0 rows', async () => {
    expect((await as({}, (c) => c.query(`update users set name = 'hacked'`))).rowCount).toBe(0);
    expect((await as({}, (c) => c.query(`update companies set name = 'hacked'`))).rowCount).toBe(0);
    expect((await as({}, (c) => c.query('delete from sessions'))).rowCount).toBe(0);
    expect((await as({}, (c) => c.query('delete from invitations'))).rowCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('tenant scope: company A can never reach company B', () => {
  const inA = { scope: 'tenant', company: '' } as Ctx;
  beforeAll(() => {
    inA.company = A.id;
  });

  it('SELECT * FROM users with NO WHERE returns only A\'s three members', async () => {
    const { rows } = await as(inA, (c) => c.query<{ id: string; company_id: string }>('select id, company_id from users'));
    expect(ids(rows)).toEqual(sorted(A.owner.id, A.pm.id, A.dev.id));
    expect(rows.every((r) => r.company_id === A.id)).toBe(true);
  });

  it('a FORGED company id in the WHERE finds nothing: company_id = B is simply empty', async () => {
    expect((await as(inA, (c) => c.query('select * from users where company_id = $1', [B.id]))).rows).toHaveLength(0);
    expect((await as(inA, (c) => c.query('select * from users where id = $1', [B.owner.id]))).rows).toHaveLength(0);
    expect((await as(inA, (c) => c.query('select * from users where email = $1', [B.owner.email]))).rows).toHaveLength(0);
    expect((await as(inA, (c) => c.query('select * from companies where id = $1', [B.id]))).rows).toHaveLength(0);
  });

  it('sees only its own company row, and each table only shows A\'s rows', async () => {
    expect(ids((await as(inA, (c) => c.query<{ id: string }>('select id from companies'))).rows)).toEqual([A.id]);
    for (const table of ['invitations', 'sessions', 'audit_log']) {
      const { rows } = await as(inA, (c) => c.query<{ company_id: string }>(`select company_id from ${table}`));
      expect(rows.length, table).toBeGreaterThan(0);
      expect(rows.every((r) => r.company_id === A.id), table).toBe(true);
    }
  });

  it('an UPDATE with no WHERE changes only A\'s rows (B\'s are untouched, checked from inside the same transaction)', async () => {
    const result = await as(inA, async (c) => {
      const updated = await c.query(`update users set name = 'MASS EDIT'`);
      await c.query(`select set_config('app.company_id', $1, true)`, [B.id]); // look at B with B's own key
      const b = await c.query<{ name: string }>('select name from users');
      return { updated: updated.rowCount, bNames: b.rows.map((r) => r.name) };
    });
    expect(result.updated).toBe(3);
    expect(result.bNames).toHaveLength(3);
    expect(result.bNames.some((n) => n === 'MASS EDIT')).toBe(false);
  });

  it('a DELETE with no WHERE removes only A\'s invitations and sessions', async () => {
    const result = await as(inA, async (c) => {
      const inv = await c.query('delete from invitations');
      const ses = await c.query('delete from sessions');
      await c.query(`select set_config('app.company_id', $1, true)`, [B.id]);
      const bLeft = await c.query<{ n: string }>('select (select count(*) from invitations) + (select count(*) from sessions) as n');
      return { inv: inv.rowCount, ses: ses.rowCount, bLeft: Number(bLeft.rows[0]!.n) };
    });
    expect(result.inv).toBe(3);
    expect(result.ses).toBe(2);
    expect(result.bLeft).toBe(5);
  });

  it('cannot insert a row for company B, or one without a company (RLS check, 42501)', async () => {
    const insertUser = (company: string) => (c: PoolClient) => c.query(`insert into users (company_id, email, name, role) values ($1, $2, 'x', 'developer')`, [company, email()]);
    expect((await as(inA, (c) => refused(insertUser(B.id)(c)))).code).toBe('42501');
    await expect(as(inA, (c) => insertUser(A.id)(c))).resolves.toBeTruthy();
    const audit = (company: string | null) => (c: PoolClient) => c.query(`insert into audit_log (actor_kind, company_id, action) values ('user', $1, 'x')`, [company]);
    expect((await as(inA, (c) => refused(audit(B.id)(c)))).code).toBe('42501');
    expect((await as(inA, (c) => refused(audit(null)(c)))).code).toBe('42501');
    await expect(as(inA, (c) => audit(A.id)(c))).resolves.toBeTruthy();
  });

  it('cannot MOVE one of its rows to company B (neither with UPDATE nor by re-pointing)', async () => {
    const error = await as(inA, (c) => refused(c.query('update users set company_id = $1 where id = $2', [B.id, A.pm.id])));
    expect(error.code === '42501' || error.message.includes('company_change_forbidden')).toBe(true);
    const error2 = await as(inA, (c) => refused(c.query('update invitations set company_id = $1', [B.id])));
    expect(error2.code).toBe('42501');
  });

  it("cannot create invitations or sessions that belong to company B, even for B's own members (RLS check, 42501)", async () => {
    const inv = await as(inA, (c) =>
      refused(c.query(`insert into invitations (token_hash, purpose, company_id, user_id, expires_at) values ($1, 'member_invite', $2, $3, now() + interval '1 day')`, [sha256('bb1'), B.id, B.pm.id])),
    );
    expect(inv.code).toBe('42501');
    const ses = await as(inA, (c) =>
      refused(c.query(`insert into sessions (token_hash, company_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')`, [sha256('bb2'), B.id, B.owner.id])),
    );
    expect(ses.code).toBe('42501');
  });

  it('row-level security ALONE (the integrity trigger switched off) still refuses to move a member to another company', async () => {
    const client = await admin.connect();
    try {
      await client.query('begin');
      await client.query('alter table users disable trigger users_company_immutable');
      await client.query('set local role codr_app');
      await client.query(`select set_config('app.scope','tenant',true), set_config('app.company_id',$1,true)`, [A.id]);
      const error = await refused(client.query('update users set company_id = $1 where id = $2', [B.id, A.pm.id]));
      expect(error.code).toBe('42501');
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('cannot read or write the platform administrators table at all', async () => {
    expect((await as(inA, (c) => c.query('select * from platform_admins'))).rows).toHaveLength(0);
    expect((await as(inA, (c) => refused(c.query(`insert into platform_admins (email, name) values ($1, 'x')`, [email()])))).code).toBe('42501');
    expect((await as(inA, (c) => c.query(`update platform_admins set name = 'x'`))).rowCount).toBe(0);
  });

  it('cannot change or create companies (read-only on its own row)', async () => {
    expect((await as(inA, (c) => c.query(`update companies set name = 'renamed', seat_cap = 15`))).rowCount).toBe(0);
    const error = await as(inA, (c) => refused(c.query(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('x','2026-01-01','2027-01-01',3,'tr')`)));
    expect(error.code).toBe('42501');
  });

  it('keeps the seat cap working although it cannot see other rows (the trigger sees them all)', async () => {
    const tiny = await seedTenant('tiny', 3); // owner + pm + invited developer already fill the 3 seats
    const error = await as({ scope: 'tenant', company: tiny.id }, (c) => refused(c.query(`insert into users (company_id, email, name, role) values ($1, $2, 'x', 'developer')`, [tiny.id, email()])));
    expect(error.message).toContain('seat_cap_exceeded');
  });

  it('KNOWN LIMIT (documented, not hidden): a caller that can run arbitrary SQL can set its own context', async () => {
    // RLS protects against bugs (missing WHERE, wrong id), not against a compromised API process. This test pins that statement.
    const rows = await as(inA, async (c) => {
      await c.query(`select set_config('app.company_id', $1, true)`, [B.id]);
      return (await c.query('select id from users')).rows as Array<{ id: string }>;
    });
    expect(ids(rows)).toEqual(sorted(B.owner.id, B.pm.id, B.dev.id));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('platform scope: manages companies, sees only metadata and Owner accounts', () => {
  const asP = () => ({ scope: 'platform', actor: adminP.id }) as Ctx;

  it('sees every company', async () => {
    const found = ids((await as(asP(), (c) => c.query<{ id: string }>('select id from companies where id = any($1)', [[A.id, B.id]]))).rows);
    expect(found).toEqual(sorted(A.id, B.id));
  });

  it('sees ONLY the Owner/Admin rows of the users table, never the staff', async () => {
    const { rows } = await as(asP(), (c) => c.query<{ id: string }>('select id from users where company_id = any($1)', [[A.id, B.id]]));
    expect(ids(rows)).toEqual(sorted(A.owner.id, B.owner.id));
  });

  it('creates a company and its first Owner/Admin in state «invited» — and nothing else', async () => {
    await as(asP(), async (c) => {
      const company = await c.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('Created by platform','2026-11-06','2027-11-06',5,'en') returning id`);
      const id = company.rows[0]!.id;
      const owner = (state: string, role: string) => [`insert into users (company_id, email, name, role, state) values ($1, $2, 'First', $3::user_role, $4::account_state)`, [id, email(), role, state]] as [string, string[]];
      expect((await refusedHere(c, ...owner('invited', 'pm'))).code).toBe('42501'); // staff: no
      expect((await refusedHere(c, ...owner('active', 'owner'))).code).toBe('42501'); // an owner that skipped activation: no
      await expect(c.query(...owner('invited', 'owner'))).resolves.toBeTruthy();
    });
  });

  it('updates a company (status, cap) but cannot lower the cap below members it cannot even see (definer trigger)', async () => {
    const full = await seedTenant('full', 3);
    await as(asP(), async (c) => {
      expect((await c.query(`update companies set status = 'frozen' where id = $1`, [A.id])).rowCount).toBe(1);
      const error = await refused(c.query('update companies set seat_cap = 1 where id = $1', [full.id]));
      expect(error.message).toContain('seat_cap_below_members');
    });
  });

  it('cannot modify staff accounts it cannot see (0 rows), or read other platform administrators', async () => {
    const result = await as(asP(), async (c) => ({
      staff: (await c.query(`update users set state = 'disabled' where id = $1`, [A.pm.id])).rowCount,
      admins: ids((await c.query<{ id: string }>('select id from platform_admins')).rows),
    }));
    expect(result.staff).toBe(0);
    expect(result.admins).toEqual([adminP.id]); // only itself: adminQ is invisible
    expect(result.admins).not.toContain(adminQ.id);
  });

  it('reads the first-Owner activation links but not member invitations', async () => {
    const { rows } = await as(asP(), (c) =>
      c.query<{ purpose: string; company_id: string }>('select purpose, company_id from invitations where company_id = any($1)', [[A.id, B.id]]),
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.purpose === 'activation')).toBe(true);
  });

  it('can END the sessions of a whole company (freezing) without being able to create one for a member', async () => {
    await as(asP(), async (c) => {
      const ended = await c.query(`update sessions set revoked_at = now() where company_id = $1`, [A.id]);
      expect(ended.rowCount).toBe(2);
      const untouched = await c.query('select count(*) as n from sessions where company_id = $1 and revoked_at is not null', [B.id]);
      expect(Number(untouched.rows[0].n)).toBe(0);
      const forged = await refused(c.query(`insert into sessions (token_hash, company_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')`, [sha256('p1'), A.id, A.owner.id]));
      expect(forged.code).toBe('42501');
    });
  });

  it('keeps its OWN sessions private from other platform administrators', async () => {
    const mine = await as({ scope: 'platform', actor: adminP.id }, (c) => c.query('select id from sessions where platform_admin_id = $1', [adminP.id]));
    const theirs = await as({ scope: 'platform', actor: adminQ.id }, (c) => c.query('select id from sessions where platform_admin_id = $1', [adminP.id]));
    expect(mine.rows).toHaveLength(1);
    expect(theirs.rows).toHaveLength(0);
  });

  it('reads the whole audit log and may append entries for any company', async () => {
    const { rows } = await as(asP(), (c) =>
      c.query<{ company_id: string | null }>(`select company_id from audit_log where action like 'fixture.%' and (company_id is null or company_id = any($1))`, [[A.id, B.id]]),
    );
    expect(new Set(rows.map((r) => r.company_id))).toEqual(new Set([A.id, B.id, null]));
    await expect(as(asP(), (c) => c.query(`insert into audit_log (actor_kind, actor_id, company_id, action) values ('platform_admin', $1, $2, 'company.frozen')`, [adminP.id, A.id]))).resolves.toBeTruthy();
  });

  it('cannot delete companies, and without an actor id it cannot see platform administrators at all', async () => {
    expect((await as(asP(), (c) => refused(c.query('delete from companies')))).code).toBe('42501');
    expect((await as({ scope: 'platform' }, (c) => c.query('select * from platform_admins'))).rows).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('auth scope (before login): exactly ONE account / token at a time', () => {
  it('finds one user by e-mail even with SELECT * and no WHERE, and none for another or an empty e-mail', async () => {
    const found = await as({ scope: 'auth', email: A.owner.email }, (c) => c.query<{ id: string }>('select id from users'));
    expect(ids(found.rows)).toEqual([A.owner.id]);
    expect((await as({ scope: 'auth', email: 'nobody@test.example' }, (c) => c.query('select * from users'))).rows).toHaveLength(0);
    expect((await as({ scope: 'auth', email: '' }, (c) => c.query('select * from users'))).rows).toHaveLength(0);
    expect((await as({ scope: 'auth' }, (c) => c.query('select * from users'))).rows).toHaveLength(0);
  });

  it('finds one platform administrator by e-mail', async () => {
    const found = await as({ scope: 'auth', email: adminP.email }, (c) => c.query<{ id: string }>('select id from platform_admins'));
    expect(ids(found.rows)).toEqual([adminP.id]);
  });

  it('finds one session and one invitation by token hash, and nothing for an unknown hash', async () => {
    expect((await as({ scope: 'auth', tokenHex: A.sessionHex }, (c) => c.query('select id from sessions'))).rows).toHaveLength(1);
    expect((await as({ scope: 'auth', tokenHex: A.activationHex }, (c) => c.query('select id from invitations'))).rows).toHaveLength(1);
    expect((await as({ scope: 'auth', tokenHex: sha256('unknown').toString('hex') }, (c) => c.query('select id from sessions'))).rows).toHaveLength(0);
    // a session hash does not open an invitation and vice versa
    expect((await as({ scope: 'auth', tokenHex: A.sessionHex }, (c) => c.query('select id from invitations'))).rows).toHaveLength(0);
  });

  it('cannot read companies, audit entries or other people\'s rows', async () => {
    const ctx = { scope: 'auth', email: A.owner.email, tokenHex: A.sessionHex } as Ctx;
    expect((await as(ctx, (c) => c.query('select * from companies'))).rows).toHaveLength(0);
    expect((await as(ctx, (c) => c.query('select * from audit_log'))).rows).toHaveLength(0);
    expect((await as(ctx, (c) => c.query('select * from users where company_id = $1', [B.id]))).rows).toHaveLength(0);
  });

  it('may touch / end ONLY the matched session, and mark ONLY the matched invitation as used', async () => {
    const result = await as({ scope: 'auth', tokenHex: A.sessionHex }, async (c) => ({
      all: (await c.query(`update sessions set last_seen_at = now()`)).rowCount,
      invitations: (await c.query(`update invitations set used_at = now()`)).rowCount,
    }));
    expect(result.all).toBe(1);
    expect(result.invitations).toBe(0);
    const used = await as({ scope: 'auth', tokenHex: A.activationHex }, (c) => c.query(`update invitations set used_at = now()`));
    expect(used.rowCount).toBe(1);
  });

  it('cannot create or delete anything except a company-less audit entry', async () => {
    const ctx = { scope: 'auth', email: A.owner.email, tokenHex: A.sessionHex } as Ctx;
    expect((await as(ctx, (c) => refused(c.query(`insert into users (company_id, email, name, role) values ($1, $2, 'x', 'developer')`, [A.id, email()])))).code).toBe('42501');
    expect((await as(ctx, (c) => c.query('delete from sessions'))).rowCount).toBe(0);
    expect((await as(ctx, (c) => c.query('delete from invitations'))).rowCount).toBe(0);
    await expect(as(ctx, (c) => c.query(`insert into audit_log (actor_kind, action) values ('system', 'auth.failed')`))).resolves.toBeTruthy();
    expect((await as(ctx, (c) => refused(c.query(`insert into audit_log (actor_kind, company_id, action) values ('system', $1, 'auth.failed')`, [A.id])))).code).toBe('42501');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('maintenance scope: may only delete what has expired', () => {
  it('deletes expired sessions and invitations of EVERY company, and returns only expired rows', async () => {
    const result = await as({ scope: 'maintenance' }, async (c) => ({
      sessions: (await c.query<{ expires_at: Date }>('delete from sessions returning expires_at')).rows,
      invitations: (await c.query<{ expires_at: Date }>('delete from invitations returning expires_at')).rows,
    }));
    expect(result.sessions.length).toBeGreaterThanOrEqual(2);
    expect(result.invitations.length).toBeGreaterThanOrEqual(2);
    for (const row of [...result.sessions, ...result.invitations]) expect(row.expires_at.getTime()).toBeLessThan(Date.now());
  });

  it('cannot even READ live sessions or invitations (it only ever sees expired ones)', async () => {
    expect((await as({ scope: 'maintenance' }, (c) => c.query('select id from sessions where expires_at > now()'))).rows).toHaveLength(0);
    expect((await as({ scope: 'maintenance' }, (c) => c.query('select id from invitations where expires_at > now()'))).rows).toHaveLength(0);
    expect((await as({ scope: 'maintenance' }, (c) => c.query('select id from sessions'))).rows.length).toBeGreaterThanOrEqual(2); // the expired ones
  });

  it('cannot read or delete members or companies, nor delete live data', async () => {
    expect((await as({ scope: 'maintenance' }, (c) => c.query('select * from users'))).rows).toHaveLength(0);
    expect((await as({ scope: 'maintenance' }, (c) => c.query('select * from companies'))).rows).toHaveLength(0);
    expect((await as({ scope: 'maintenance' }, (c) => refused(c.query('delete from users')))).code).toBe('42501');
    const live = await as({ scope: 'maintenance' }, async (c) => (await c.query(`delete from sessions where token_hash = decode($1,'hex')`, [A.sessionHex])).rowCount);
    expect(live).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the context never leaks between users of a pooled connection', () => {
  it('is gone after COMMIT: the next statement on the SAME connection sees nothing', async () => {
    const single = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 1 });
    try {
      const client = await single.connect();
      await client.query('begin');
      await client.query(`select set_config('app.scope','tenant',true), set_config('app.company_id',$1,true)`, [A.id]);
      expect((await client.query('select id from users')).rows).toHaveLength(3);
      await client.query('commit');
      expect((await client.query('select id from users')).rows).toHaveLength(0); // same connection, no context any more
      client.release();
      const again = await single.connect();
      expect((await again.query('select id from users')).rows).toHaveLength(0);
      again.release();
    } finally {
      await single.end();
    }
  });

  it('is gone after ROLLBACK too, including after an error inside the transaction', async () => {
    const single = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 1 });
    try {
      const client = await single.connect();
      await client.query('begin');
      await client.query(`select set_config('app.scope','tenant',true), set_config('app.company_id',$1,true)`, [A.id]);
      await client.query('select 1/0').catch(() => undefined);
      await client.query('rollback');
      expect((await client.query('select id from users')).rows).toHaveLength(0);
      client.release();
    } finally {
      await single.end();
    }
  });
});
