import { randomBytes, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* Runs against the REAL PostgreSQL (npm run test:db). Rows are never cleaned up between tests (audit_log cannot be truncated, by
   design), so every test creates its own company and unique e-mails and never depends on the table being empty. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let app: Pool;
beforeAll(() => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 12 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
});
afterAll(async () => {
  await admin.end();
  await app.end();
});

type PgError = { code?: string; constraint?: string; message: string };

/** Runs `work` and returns the error the database raised; fails the test if the database accepted the statement. */
async function refused(work: Promise<unknown>): Promise<PgError> {
  try {
    await work;
  } catch (error) {
    return error as PgError;
  }
  throw new Error('the database accepted a statement it must refuse');
}

const email = () => `u-${randomUUID()}@test.example`;

type AppCtx = { scope: string; company?: string; actor?: string };
/** Runs `work` as the LIMITED application role inside a transaction under a context (since B3 nothing works without one). */
async function asApp<T>(ctx: AppCtx, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await app.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.scope', $1, true), set_config('app.company_id', $2, true), set_config('app.actor_id', $3, true)`, [ctx.scope, ctx.company ?? '', ctx.actor ?? '']);
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
const hash = (bytes = 32) => randomBytes(bytes);
const PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$not-a-real-hash'; // placeholder text only, no real credential

type CompanyInput = { name?: string; start?: string; end?: string; cap?: number; language?: string; status?: string };
async function company(input: CompanyInput = {}, db: Pool = admin): Promise<string> {
  const result = await db.query<{ id: string }>(
    `insert into companies (name, status, subscription_start, subscription_end, seat_cap, language)
     values ($1, coalesce($2, 'active')::company_status, $3, $4, $5, $6::language) returning id`,
    [input.name ?? 'Test Co', input.status ?? null, input.start ?? '2026-01-01', input.end ?? '2027-01-01', input.cap ?? 5, input.language ?? 'tr'],
  );
  return result.rows[0]!.id;
}

type UserInput = { role?: string; state?: string; password?: boolean; email?: string; name?: string };
async function user(companyId: string, input: UserInput = {}, db: Pool = admin): Promise<string> {
  const state = input.state ?? 'invited';
  const result = await db.query<{ id: string }>(
    `insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, $5::account_state, $6) returning id`,
    [companyId, input.email ?? email(), input.name ?? 'Test User', input.role ?? 'developer', state, input.password ?? state === 'active' ? PASSWORD_HASH : null],
  );
  return result.rows[0]!.id;
}

async function platformAdmin(): Promise<string> {
  const result = await admin.query<{ id: string }>(`insert into platform_admins (email, name) values ($1, 'Root') returning id`, [email()]);
  return result.rows[0]!.id;
}

describe('structure', () => {
  it('has exactly the nineteen tables of the data model, the UA-3 e-mail registry and the RC-1 review links included (a new table must be added here ON PURPOSE)', async () => {
    const { rows } = await admin.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_schema = 'public' and table_name <> '_prisma_migrations' order by 1`,
    );
    expect(rows.map((r) => r.table_name)).toEqual(['account_emails', 'audit_log', 'clients', 'companies', 'delivery_checklist_items', 'invitations', 'platform_admins', 'project_members', 'project_modules', 'project_plan_versions', 'project_task_dependencies', 'project_tasks', 'projects', 'releases', 'review_links', 'sessions', 'task_attachments', 'task_events', 'users']);
  });

  it('can only hold HASHES of secrets: every password/token/secret column is named *_hash', async () => {
    const { rows } = await admin.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and column_name ~* '(password|token|secret)'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.column_name, row.column_name).toMatch(/_hash$/);
  });

  it('carries company_id on every company-owned table (the key B3 row-level security will use)', async () => {
    const { rows } = await admin.query<{ table_name: string }>(
      `select table_name from information_schema.columns where table_schema = 'public' and column_name = 'company_id' order by 1`,
    );
    expect(rows.map((r) => r.table_name)).toEqual(['audit_log', 'clients', 'delivery_checklist_items', 'invitations', 'project_members', 'project_modules', 'project_plan_versions', 'project_task_dependencies', 'project_tasks', 'projects', 'releases', 'review_links', 'sessions', 'task_attachments', 'task_events', 'users']);
  });

  it('uses timezone-aware timestamps and uuid keys', async () => {
    const { rows } = await admin.query<{ data_type: string }>(
      `select data_type from information_schema.columns where table_schema = 'public' and table_name = 'companies' and column_name in ('created_at','id') order by column_name`,
    );
    expect(rows.map((r) => r.data_type)).toEqual(['timestamp with time zone', 'uuid']);
  });
});

describe('companies', () => {
  it.each([0, -1, 16, 100])('refuses a seat cap of %i (the product maximum is 15)', async (cap) => {
    const error = await refused(company({ cap }));
    expect(error.code).toBe('23514');
    expect(error.constraint).toBe('companies_seat_cap_range');
  });

  it.each([1, 8, 15])('accepts a seat cap of %i', async (cap) => {
    await expect(company({ cap })).resolves.toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuses a subscription that ends on or before it starts', async () => {
    for (const end of ['2026-01-01', '2025-12-31']) {
      const error = await refused(company({ start: '2026-01-01', end }));
      expect(error.constraint, end).toBe('companies_subscription_order');
    }
  });

  it('refuses a blank name and an unknown status or language', async () => {
    expect((await refused(company({ name: '   ' }))).constraint).toBe('companies_name_not_blank');
    expect((await refused(company({ status: 'paused' }))).code).toBe('22P02');
    expect((await refused(company({ language: 'de' }))).code).toBe('22P02');
  });

  it('cannot be deleted while it still has members (history is never orphaned)', async () => {
    const id = await company();
    await user(id);
    expect((await refused(admin.query('delete from companies where id = $1', [id]))).code).toBe('23503');
  });
});

describe('users', () => {
  it('stores only lower-case, well-formed e-mails', async () => {
    const id = await company();
    for (const bad of ['Ali@Test.Example', 'ali', 'ali@', '@test.example', 'a li@test.example', 'ali@test']) {
      const error = await refused(user(id, { email: bad }));
      expect(error.constraint, bad).toBe('users_email_format');
    }
  });

  it('makes an e-mail unique across the WHOLE platform (one e-mail = one account)', async () => {
    const shared = email();
    await user(await company(), { email: shared });
    const error = await refused(user(await company(), { email: shared }));
    expect(error.code).toBe('23505');
    expect(error.constraint).toBe('users_email_key');
  });

  it('lets an account be «active» only once it has a password hash; «invited» has none', async () => {
    const id = await company();
    expect((await refused(user(id, { state: 'active', password: false }))).constraint).toBe('users_active_has_password');
    await expect(user(id, { state: 'invited', password: false })).resolves.toBeTruthy();
    await expect(user(id, { state: 'active', password: true })).resolves.toBeTruthy();
  });

  it('allows one Owner/Admin per company, but any number of owners across companies', async () => {
    const a = await company();
    await user(a, { role: 'owner' });
    const error = await refused(user(a, { role: 'owner' }));
    expect(error.code).toBe('23505');
    expect(error.constraint).toBe('users_one_owner_per_company');
    await expect(user(a, { role: 'pm' })).resolves.toBeTruthy();
    await expect(user(await company(), { role: 'owner' })).resolves.toBeTruthy();
  });

  it('can never be moved to another company', async () => {
    const a = await company();
    const b = await company();
    const id = await user(a);
    const error = await refused(admin.query('update users set company_id = $1 where id = $2', [b, id]));
    expect(error.message).toContain('company_change_forbidden');
  });
});

describe('seat cap (enforced by a trigger)', () => {
  it('stops the member that would exceed the cap, and says why', async () => {
    const id = await company({ cap: 2 });
    await user(id, { role: 'owner' });
    await user(id, { role: 'pm' });
    const error = await refused(user(id, { role: 'developer' }));
    expect(error.code).toBe('23514');
    expect(error.message).toContain('seat_cap_exceeded');
  });

  it('counts invited people (an invitation already holds a seat)', async () => {
    const id = await company({ cap: 1 });
    await user(id, { state: 'invited' });
    expect((await refused(user(id))).message).toContain('seat_cap_exceeded');
  });

  it('frees the seat of a disabled member, and refuses to re-enable one when the company is full', async () => {
    const id = await company({ cap: 2 });
    await user(id, { role: 'owner' });
    const pm = await user(id, { role: 'pm', state: 'active' });
    await admin.query(`update users set state = 'disabled' where id = $1`, [pm]);
    await expect(user(id, { role: 'developer' })).resolves.toBeTruthy(); // the freed seat is reusable
    const error = await refused(admin.query(`update users set state = 'active' where id = $1`, [pm]));
    expect(error.message).toContain('seat_cap_exceeded');
  });

  it('still lets disabled history rows be inserted beyond the cap', async () => {
    const id = await company({ cap: 1 });
    await user(id, { role: 'owner' });
    await expect(user(id, { state: 'disabled' })).resolves.toBeTruthy();
  });

  it('refuses to lower the cap below the members the company already has, but accepts exactly that number', async () => {
    const id = await company({ cap: 5 });
    await user(id, { role: 'owner' });
    await user(id, { role: 'pm' });
    await user(id, { role: 'developer' });
    const error = await refused(admin.query('update companies set seat_cap = 2 where id = $1', [id]));
    expect(error.message).toContain('seat_cap_below_members');
    await expect(admin.query('update companies set seat_cap = 3 where id = $1', [id])).resolves.toBeTruthy();
  });

  it('is race-proof: 8 transactions that overlap in time for 1 free seat let exactly one commit', async () => {
    const id = await company({ cap: 3 });
    await user(id, { role: 'owner' });
    await user(id, { role: 'pm' });

    // Each attempt inserts, then WAITS 300 ms before committing, so all eight are genuinely open at the same time.
    // Without the row lock every one of them would still see "2 members" and all would commit.
    const attempt = async () => {
      const client = await admin.connect();
      try {
        await client.query('begin');
        await client.query(
          `insert into users (company_id, email, name, role, state) values ($1, $2, 'Racer', 'developer', 'invited')`,
          [id, email()],
        );
        await client.query('select pg_sleep(0.3)');
        await client.query('commit');
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    };
    const results = await Promise.allSettled(Array.from({ length: 8 }, attempt));

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(7);
    const { rows } = await admin.query<{ n: string }>(`select count(*) as n from users where company_id = $1 and state <> 'disabled'`, [id]);
    expect(Number(rows[0]!.n)).toBe(3);
  });
});

describe('invitations', () => {
  async function invite(over: { hashBytes?: number; userId?: string | null; companyId?: string | null; adminId?: string | null; purpose?: string; expiresIn?: string } = {}) {
    return admin.query(
      `insert into invitations (token_hash, purpose, company_id, user_id, platform_admin_id, expires_at)
       values ($1, $2::invitation_purpose, $3, $4, $5, now() + $6::interval)`,
      [hash(over.hashBytes ?? 32), over.purpose ?? 'activation', over.companyId ?? null, over.userId ?? null, over.adminId ?? null, over.expiresIn ?? '3 days'],
    );
  }

  it('stores a 32-byte hash only (a SHA-256), never anything else', async () => {
    const c = await company();
    const u = await user(c);
    for (const size of [0, 16, 31, 33, 64]) {
      expect((await refused(invite({ hashBytes: size, userId: u, companyId: c }))).constraint, String(size)).toBe('invitations_token_hash_len');
    }
    await expect(invite({ userId: u, companyId: c })).resolves.toBeTruthy();
  });

  it('refuses the same token hash twice', async () => {
    const c = await company();
    const u = await user(c);
    const same = hash();
    const insert = () => admin.query(`insert into invitations (token_hash, purpose, company_id, user_id, expires_at) values ($1, 'activation', $2, $3, now() + interval '1 day')`, [same, c, u]);
    await insert();
    expect((await refused(insert())).constraint).toBe('invitations_token_hash_key');
  });

  it('belongs to exactly ONE subject: a member or a platform admin, never none, never both', async () => {
    const c = await company();
    const u = await user(c);
    const a = await platformAdmin();
    expect((await refused(invite({}))).constraint).toBe('invitations_one_subject');
    expect((await refused(invite({ userId: u, companyId: c, adminId: a }))).constraint).toBe('invitations_one_subject');
    await expect(invite({ adminId: a, purpose: 'password_reset' })).resolves.toBeTruthy();
  });

  it('keeps company_id and user_id consistent (set together or not at all)', async () => {
    const c = await company();
    const u = await user(c);
    const a = await platformAdmin();
    expect((await refused(invite({ userId: u }))).constraint).toBe('invitations_company_matches_user');
    expect((await refused(invite({ adminId: a, companyId: c }))).constraint).toBe('invitations_company_matches_user');
  });

  it('only lets a company member receive a member invitation', async () => {
    const a = await platformAdmin();
    expect((await refused(invite({ adminId: a, purpose: 'member_invite' }))).constraint).toBe('invitations_member_invite_needs_user');
  });

  it('expires after it was created and at most 30 days later (no link lives forever)', async () => {
    const c = await company();
    const u = await user(c);
    expect((await refused(invite({ userId: u, companyId: c, expiresIn: '0 seconds' }))).constraint).toBe('invitations_expiry_order');
    expect((await refused(invite({ userId: u, companyId: c, expiresIn: '-1 hour' }))).constraint).toBe('invitations_expiry_order');
    expect((await refused(invite({ userId: u, companyId: c, expiresIn: '31 days' }))).constraint).toBe('invitations_max_lifetime');
    await expect(invite({ userId: u, companyId: c, expiresIn: '30 days' })).resolves.toBeTruthy();
  });

  it('disappears with its member (no orphan one-time links)', async () => {
    const c = await company();
    const u = await user(c);
    await invite({ userId: u, companyId: c });
    await admin.query('delete from users where id = $1', [u]);
    const { rows } = await admin.query<{ n: string }>('select count(*) as n from invitations where user_id = $1', [u]);
    expect(Number(rows[0]!.n)).toBe(0);
  });
});

describe('sessions', () => {
  const session = (over: { hashBytes?: number; userId?: string | null; companyId?: string | null; adminId?: string | null; expiresIn?: string } = {}) =>
    admin.query(
      `insert into sessions (token_hash, company_id, user_id, platform_admin_id, expires_at) values ($1, $2, $3, $4, now() + $5::interval)`,
      [hash(over.hashBytes ?? 32), over.companyId ?? null, over.userId ?? null, over.adminId ?? null, over.expiresIn ?? '8 hours'],
    );

  it('stores a 32-byte hash, one subject, and a consistent company', async () => {
    const c = await company();
    const u = await user(c);
    const a = await platformAdmin();
    expect((await refused(session({ hashBytes: 16, userId: u, companyId: c }))).constraint).toBe('sessions_token_hash_len');
    expect((await refused(session({}))).constraint).toBe('sessions_one_subject');
    expect((await refused(session({ userId: u, companyId: c, adminId: a }))).constraint).toBe('sessions_one_subject');
    expect((await refused(session({ userId: u }))).constraint).toBe('sessions_company_matches_user');
    await expect(session({ userId: u, companyId: c })).resolves.toBeTruthy();
    await expect(session({ adminId: a })).resolves.toBeTruthy();
  });

  it('has a bounded life: ends after it began, within 90 days', async () => {
    const a = await platformAdmin();
    expect((await refused(session({ adminId: a, expiresIn: '0 seconds' }))).constraint).toBe('sessions_expiry_order');
    expect((await refused(session({ adminId: a, expiresIn: '91 days' }))).constraint).toBe('sessions_max_lifetime');
    await expect(session({ adminId: a, expiresIn: '90 days' })).resolves.toBeTruthy();
  });

  it('is deleted with its member', async () => {
    const c = await company();
    const u = await user(c);
    await session({ userId: u, companyId: c });
    await admin.query('delete from users where id = $1', [u]);
    const { rows } = await admin.query<{ n: string }>('select count(*) as n from sessions where user_id = $1', [u]);
    expect(Number(rows[0]!.n)).toBe(0);
  });
});

describe('audit log is append-only', () => {
  const insertSql = `insert into audit_log (actor_kind, action, details) values ('system', 'test.event', '{"ok":true}'::jsonb) returning id`;
  // The application role needs a context since B3: a platform administrator may append any entry.
  const entry = (db?: Pool) => (db ? db.query(insertSql) : asApp({ scope: 'platform' }, (c) => c.query(insertSql)));

  it('lets the application role append and read (inside a context)', async () => {
    const first = await entry();
    const second = await entry();
    expect(Number((second.rows[0] as { id: string }).id)).toBeGreaterThan(Number((first.rows[0] as { id: string }).id));
    const { rows } = await asApp({ scope: 'platform' }, (c) => c.query(`select details from audit_log where id = $1`, [(first.rows[0] as { id: string }).id]));
    expect(rows[0]).toEqual({ details: { ok: true } });
  });

  it('forbids the application role to change or erase it (no privilege)', async () => {
    await entry();
    expect((await refused(app.query(`update audit_log set action = 'x'`))).code).toBe('42501');
    expect((await refused(app.query('delete from audit_log'))).code).toBe('42501');
    expect((await refused(app.query('truncate audit_log'))).code).toBe('42501');
  });

  it('forbids even the ADMIN role to rewrite history (trigger), so a mistake cannot erase it', async () => {
    await entry(admin);
    for (const sql of [`update audit_log set action = 'x'`, 'delete from audit_log', 'truncate audit_log']) {
      const error = await refused(admin.query(sql));
      expect(error.code, sql).toBe('23001');
      expect(error.message, sql).toContain('audit_log_is_append_only');
    }
  });

  it('refuses a blank action', async () => {
    expect((await refused(admin.query(`insert into audit_log (actor_kind, action) values ('system', '  ')`))).constraint).toBe('audit_log_action_not_blank');
  });
});

describe('the application role (what the API connects as)', () => {
  it('is not a superuser, cannot create databases/roles, cannot replicate, and does NOT bypass row-level security', async () => {
    const { rows } = await app.query(
      `select rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname = current_user`,
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false });
  });

  it('cannot change the schema: no CREATE, ALTER, DROP or TRUNCATE', async () => {
    expect((await refused(app.query('create table sneaky (a int)'))).code).toBe('42501');
    expect((await refused(app.query('alter table companies add column x int'))).code).toBe('42501');
    expect((await refused(app.query('drop table companies'))).code).toBe('42501');
    expect((await refused(app.query('truncate users'))).code).toBe('42501');
    expect((await refused(app.query('drop trigger users_seat_cap on users'))).code).toBe('42501');
    expect((await refused(app.query('alter table users disable row level security'))).code).toBe('42501');
    expect((await refused(app.query('drop policy users_tenant_select on users'))).code).toBe('42501');
  });

  it('cannot create databases or roles, switch to the admin role, or read password hashes of database roles', async () => {
    expect((await refused(app.query('create database sneaky'))).code).toBe('42501');
    expect((await refused(app.query(`create role sneaky`))).code).toBe('42501');
    expect((await refused(app.query('set role codr_admin'))).code).toBe('42501');
    expect((await refused(app.query('select * from pg_authid'))).code).toBe('42501');
  });

  it('cannot delete companies, members or platform admins (they are disabled, never erased)', async () => {
    for (const table of ['companies', 'users', 'platform_admins']) {
      expect((await refused(app.query(`delete from ${table}`))).code, table).toBe('42501');
    }
  });

  it('can do its normal work inside a context: create a company with its Owner, change a state, clean expired links', async () => {
    await asApp({ scope: 'platform' }, async (c) => {
      const created = await c.query<{ id: string }>(
        `insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('Normal work','2026-01-01','2027-01-01',5,'tr') returning id`,
      );
      const companyId = created.rows[0]!.id;
      const owner = await c.query<{ id: string }>(`insert into users (company_id, email, name, role) values ($1, $2, 'Owner', 'owner') returning id`, [companyId, email()]);
      await expect(c.query(`update users set state = 'disabled' where id = $1`, [owner.rows[0]!.id])).resolves.toBeTruthy();
    });
    await expect(asApp({ scope: 'maintenance' }, (c) => c.query(`delete from invitations where expires_at < now()`))).resolves.toBeTruthy();
    await expect(asApp({ scope: 'maintenance' }, (c) => c.query(`delete from sessions where expires_at < now()`))).resolves.toBeTruthy();
  });

  it('can still not bypass the seat cap or any CHECK (rules apply to it exactly as to the admin)', async () => {
    const c = await company({ cap: 1 });
    await asApp({ scope: 'tenant', company: c }, async (client) => {
      await client.query(`insert into users (company_id, email, name, role) values ($1, $2, 'One', 'owner')`, [c, email()]);
      const error = await refused(client.query(`insert into users (company_id, email, name, role) values ($1, $2, 'Two', 'pm')`, [c, email()]));
      expect(error.message).toContain('seat_cap_exceeded');
    });
    const bad = await asApp({ scope: 'platform' }, (client) =>
      refused(client.query(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('Huge','2026-01-01','2027-01-01',99,'tr')`)),
    );
    expect(bad.constraint).toBe('companies_seat_cap_range');
  });
});
