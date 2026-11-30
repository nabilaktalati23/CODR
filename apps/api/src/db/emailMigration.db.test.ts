import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveScratchDatabase, assertMaintenanceConnection } from '../test/dbTargetGuard.js';

/* UA-3: the migration `20261112100000_global_email_uniqueness` and its rollback script, tried on a THROW-AWAY database of their own
   (`codr_ua3_migration`, created and dropped here). It starts from the schema as it was BEFORE the migration (every earlier migration applied), puts accounts
   in it, then applies the new migration exactly as Prisma does (the whole file as one script), and the rollback exactly as a person would run it.
   No real database (codr, codr_demo, codr_w2) is touched, and no test prints an address. */

const NEW = '20261112100000_global_email_uniqueness';
const SCRATCH = 'codr_ua3_migration';
const MIGRATIONS = join(process.cwd(), 'prisma', 'migrations');
const sqlOf = (folder: string) => readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
const UP = sqlOf(NEW);
const DOWN = readFileSync(join(process.cwd(), 'prisma', 'rollbacks', `${NEW}.down.sql`), 'utf8');
const PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$not-a-real-hash'; // placeholder text only

type PgError = { code?: string; message: string; detail?: string };
async function refused(work: Promise<unknown>): Promise<PgError> {
  try {
    await work;
  } catch (error) {
    return error as PgError;
  }
  throw new Error('the database accepted a script it must refuse');
}

let db: Client;
beforeAll(async () => {
  // RC-1.0 / review F2-F3: before any connection, this run must have been approved for THIS scratch database, and the maintenance connection is its own variable (no fallback)
  const { approved, maintenanceUrl, scratchUrl } = approveScratchDatabase(process.env, SCRATCH);
  const maintenance = new Client({ connectionString: maintenanceUrl });
  await maintenance.connect();
  try {
    await assertMaintenanceConnection((sql) => maintenance.query(sql), SCRATCH, approved); // really on `postgres`, name approved: BEFORE any DROP / CREATE
    await maintenance.query(`DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`);
    await maintenance.query(`CREATE DATABASE ${SCRATCH}`);
  } finally {
    await maintenance.end();
  }
  db = new Client({ connectionString: scratchUrl });
  await db.connect();
  expect((await db.query<{ name: string }>('select current_database() as name')).rows[0]!.name).toBe(SCRATCH); // nothing below runs anywhere else
  const earlier = readdirSync(MIGRATIONS).filter((folder) => /^\d{14}_/.test(folder) && folder < NEW).sort();
  expect(earlier.length).toBeGreaterThan(5);
  for (const folder of earlier) await db.query(sqlOf(folder)); // the schema as it is BEFORE UA-3
});
afterAll(async () => {
  const { approved, maintenanceUrl } = approveScratchDatabase(process.env, SCRATCH); // the clean-up connects too: it needs the same approval (a refused set-up never reaches a connection)
  await db.end();
  const maintenance = new Client({ connectionString: maintenanceUrl });
  await maintenance.connect();
  try {
    await assertMaintenanceConnection((sql) => maintenance.query(sql), SCRATCH, approved);
    await maintenance.query(`DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`);
  } finally {
    await maintenance.end();
  }
});

const email = () => `m-${randomUUID()}@migration.example`;
async function newCompany(status = 'active'): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into companies (name, status, subscription_start, subscription_end, seat_cap, language) values ('Migration Co', $1::company_status, '2026-01-01', '2027-01-01', 5, 'tr') returning id`,
    [status],
  );
  return rows[0]!.id;
}
async function addUser(companyId: string, address: string, state = 'invited'): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, 'Migration User', 'developer', $3::account_state, $4) returning id`,
    [companyId, address, state, state === 'active' ? PASSWORD_HASH : null],
  );
  return rows[0]!.id;
}
const addAdmin = (address: string) => db.query(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Migration Admin', 'active', $2)`, [address, PASSWORD_HASH]);
async function addSession(companyId: string, userId: string): Promise<void> {
  await db.query(`insert into sessions (token_hash, company_id, user_id, expires_at) values ($1, $2, $3, now() + interval '8 hours')`, [randomBytes(32), companyId, userId]);
}

/** What must survive untouched: every account row (a digest, never the rows themselves) and every live session. */
async function state() {
  const users = await db.query(`select id, email, name, role, state, company_id from users order by id`);
  const admins = await db.query(`select id, email, name, state from platform_admins order by id`);
  const sessions = await db.query<{ id: string; revoked_at: Date | null }>(`select id, revoked_at from sessions order by id`);
  return {
    users: users.rowCount,
    admins: admins.rowCount,
    sessions: sessions.rows.map((s) => `${s.id}:${s.revoked_at === null ? 'live' : 'revoked'}`),
    digest: createHash('sha256').update(JSON.stringify([users.rows, admins.rows])).digest('hex'),
  };
}
async function objects() {
  const { rows } = await db.query<{ table_exists: boolean; type_exists: boolean; functions: number; triggers: number }>(
    `select to_regclass('public.account_emails') is not null as table_exists,
            exists (select 1 from pg_type where typname = 'account_kind') as type_exists,
            (select count(*)::int from pg_proc where proname in ('account_email_claim', 'account_email_release_all')) as functions,
            (select count(*)::int from pg_trigger where tgname ~ 'email_(claim|release)') as triggers`,
  );
  return rows[0]!;
}
const NONE = { table_exists: false, type_exists: false, functions: 0, triggers: 0 };
const ALL = { table_exists: true, type_exists: true, functions: 2, triggers: 8 };

async function registryIsComplete(): Promise<void> {
  const { rows } = await db.query<{ total: number; accounts: number; unregistered: number; orphans: number }>(
    `select (select count(*)::int from account_emails) as total,
            (select count(*)::int from users) + (select count(*)::int from platform_admins) as accounts,
            (select count(*)::int from users u where not exists (select 1 from account_emails r where r.kind = 'user' and r.account_id = u.id and r.email = u.email))
              + (select count(*)::int from platform_admins a where not exists (select 1 from account_emails r where r.kind = 'platform_admin' and r.account_id = a.id and r.email = a.email)) as unregistered,
            (select count(*)::int from account_emails r
              where not exists (select 1 from users u where r.kind = 'user' and u.id = r.account_id and u.email = r.email)
                and not exists (select 1 from platform_admins a where r.kind = 'platform_admin' and a.id = r.account_id and a.email = r.email)) as orphans`,
  );
  expect(rows[0]!.total, 'registry rows = accounts').toBe(rows[0]!.accounts);
  expect(rows[0]!.unregistered, 'accounts without a registry row').toBe(0);
  expect(rows[0]!.orphans, 'registry rows without an account').toBe(0);
}

// the accounts shared by the steps below
let clash = '';
let disabledAddress = '';
let frozenAddress = '';
let adminAddress = '';
let sessionCompany = '';

// ---------------------------------------------------------------------------------------------------------------------------------
describe('migration 20261112100000_global_email_uniqueness and its rollback (on a throw-away database)', () => {
  it('starts from the schema as it was before UA-3: no registry, no triggers, and the same address CAN live in both tables', async () => {
    expect(await objects()).toEqual(NONE);
    clash = email();
    sessionCompany = await newCompany();
    const userId = await addUser(sessionCompany, clash);
    await addSession(sessionCompany, userId);
    await expect(addAdmin(clash)).resolves.toBeTruthy(); // the very gap UA-3 closes
  });

  it('REFUSES to run, changing nothing, while an address belongs to two accounts; the message holds a count and no address', async () => {
    const before = await state();
    const error = await refused(db.query(UP));
    expect(error.message).toContain('global_email_uniqueness_preflight_failed');
    expect(error.message).toContain('1 e-mail address(es)');
    expect(JSON.stringify([error.message, error.detail])).not.toContain(clash);
    expect(await objects()).toEqual(NONE); // not even the type or the table survived: one script, one transaction
    expect(await state()).toEqual(before);
  });

  it('applies cleanly once the conflict is resolved: it back-fills EVERY account (disabled, frozen and expired included), changes no account and no session', async () => {
    await db.query(`delete from platform_admins where email = $1`, [clash]); // the operator's decision: the platform administrator gives the address up
    disabledAddress = email();
    frozenAddress = email();
    adminAddress = email();
    await addUser(await newCompany(), disabledAddress, 'disabled');
    await addUser(await newCompany('frozen'), frozenAddress);
    await addUser(await newCompany('expired'), email());
    await addAdmin(adminAddress);
    const before = await state();
    expect(before.sessions).toHaveLength(1);

    await db.query(UP);

    expect(await objects()).toEqual(ALL);
    await registryIsComplete();
    expect(await state()).toEqual(before);
  });

  it('enforces from then on: an address held by a user, a disabled user, a frozen company\'s user or an administrator is unavailable to the other kind', async () => {
    const attempts = [
      refused(addAdmin(clash)),
      refused(addAdmin(disabledAddress)),
      refused(addAdmin(frozenAddress)),
      refused(addUser(await newCompany(), adminAddress)),
    ];
    for (const error of await Promise.all(attempts)) expect([error.code, error.message]).toEqual(['23505', 'email_unavailable']);
    await registryIsComplete();
  });

  it('rolls back with the rollback script: every account, address and session stays exactly as it was, and the database behaves as before UA-3 again', async () => {
    const before = await state();
    await db.query(DOWN);
    expect(await objects()).toEqual(NONE);
    expect(await state()).toEqual(before); // nothing lost
    // as before UA-3: the other table no longer sees the address (only each table's own index stops a duplicate)
    await expect(addAdmin(clash)).resolves.toBeTruthy();
    await db.query(`delete from platform_admins where email = $1`, [clash]); // put the state back for the next step
    expect(await state()).toEqual(before);
  });

  it('can be run twice (nothing to drop the second time), and forgets the migration in Prisma\'s own table when that table exists', async () => {
    await db.query(DOWN);
    expect(await objects()).toEqual(NONE);
    await db.query(`create table "_prisma_migrations" ("migration_name" text not null)`);
    await db.query(`insert into "_prisma_migrations" values ($1), ('20260101000000_something_else')`, [NEW]);
    await db.query(DOWN);
    const { rows } = await db.query<{ migration_name: string }>(`select migration_name from "_prisma_migrations" order by 1`);
    expect(rows.map((r) => r.migration_name)).toEqual(['20260101000000_something_else']);
    await db.query(`drop table "_prisma_migrations"`);
  });

  it('can be applied AGAIN after a rollback (the cycle works) and the registry is complete again', async () => {
    const before = await state();
    await db.query(UP);
    expect(await objects()).toEqual(ALL);
    await registryIsComplete();
    expect(await state()).toEqual(before);
    expect((await refused(addAdmin(clash))).message).toBe('email_unavailable');
  });

  it('the rollback script drops exactly what the migration creates (nothing is left behind by a future edit of one of them)', () => {
    const created = (pattern: RegExp) => [...UP.matchAll(pattern)].map((m) => m[1]!);
    const triggers = created(/CREATE TRIGGER "(\w+)"/g);
    const functions = created(/CREATE FUNCTION "(\w+)"/g);
    const tables = created(/CREATE TABLE "(\w+)"/g);
    const types = created(/CREATE TYPE "(\w+)"/g);
    expect([triggers.length, functions.length, tables.length, types.length]).toEqual([8, 2, 1, 1]);
    for (const name of triggers) expect(DOWN, name).toMatch(new RegExp(`DROP TRIGGER IF EXISTS "${name}"\\s+ON`));
    for (const name of functions) expect(DOWN, name).toContain(`DROP FUNCTION IF EXISTS "${name}"()`);
    for (const name of tables) expect(DOWN, name).toContain(`DROP TABLE    IF EXISTS "${name}"`);
    for (const name of types) expect(DOWN, name).toContain(`DROP TYPE     IF EXISTS "${name}"`);
  });

  it('both scripts take the table locks first and hold no address, password or token (they are plain structure and logic)', () => {
    expect(UP.indexOf('LOCK TABLE "users", "platform_admins" IN SHARE ROW EXCLUSIVE MODE')).toBeGreaterThan(-1);
    expect(UP.indexOf('LOCK TABLE')).toBeLessThan(UP.indexOf('CREATE TYPE'));
    expect(DOWN).toContain('LOCK TABLE "users", "platform_admins" IN SHARE ROW EXCLUSIVE MODE');
    for (const script of [UP, DOWN]) expect(script.replace(/--.*$/gm, '')).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
  });
});
