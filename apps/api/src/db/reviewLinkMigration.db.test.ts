import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveScratchDatabase, assertMaintenanceConnection } from '../test/dbTargetGuard.js';
import { collectFacts, evaluateFacts, policySnapshot, privilegeMatrix, type Run } from './privilegeAudit.js';

/* RC-1: the migration `20261114100000_review_links` and its rollback script, tried on a THROW-AWAY database of their own (`codr_rc1_migration`), on the
   pattern of emailMigration.db.test.ts. Written for the approved test run: it starts with the database target guard and needs the owner's approval naming THIS database.
   The database is CREATED only if it does not exist yet, and DROPPED only if THIS run created it (owner's rule, 2026-11-21): a database of that name that was already there is never
   connected to, changed or dropped (the run stops), and what this run created is dropped only after its identity (oid and a comment holding this run's id) is checked again.
   It starts from the schema as it was BEFORE the migration (every earlier migration applied, as the real database has it), puts data in it, applies the new migration exactly as Prisma does
   (the whole file as one script), and the rollback exactly as a person would run it. Nothing of the existing tables may change, and the privileges and policies of every OTHER object
   must be identical before and after (nothing widened). No real database (codr, codr_demo, codr_w2) is touched. */

const NEW = '20261114100000_review_links';
const SCRATCH = 'codr_rc1_migration';
const MIGRATIONS = join(process.cwd(), 'prisma', 'migrations');
const sqlOf = (folder: string) => readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
const UP = sqlOf(NEW);
const DOWN = readFileSync(join(process.cwd(), 'prisma', 'rollbacks', `${NEW}.down.sql`), 'utf8');
const code = (script: string) => script.replace(/--.*$/gm, ''); // the script without its comments

let db: Client;
let dbConnected = false;
const run: Run = async (sql, params) => (await db.query(sql, params)).rows as Array<Record<string, unknown>>;

/* What THIS run owns. `created` exists only after our own successful CREATE DATABASE; `created.oid` is read right after it. The comment on the database holds this run's id: together
   with the oid it is the proof, checked again before the DROP, that the database about to be dropped is the one this run created and not another one with the same name. */
const RUN_ID = randomUUID();
const MARKER = `RC-1 migration trial, created by run ${RUN_ID} at ${new Date().toISOString()}`;
let created: { oid?: string } | undefined;
const say = (message: string) => process.stdout.write(`RC-1 trial [run ${RUN_ID}]: ${message}\n`);

beforeAll(async () => {
  // RC-1.0 / review F2-F3: before any connection, this run must have been approved for THIS scratch database. The maintenance connection is a hand-off variable (TEST_MAINTENANCE_URL):
  // the set-up copies the approved DATABASE_ADMIN_URL into it, and this trial connects with it ONLY (it never connects with DATABASE_URL, DATABASE_ADMIN_URL or the main suite's variables)
  const { approved, maintenanceUrl, scratchUrl } = approveScratchDatabase(process.env, SCRATCH);
  const maintenance = new Client({ connectionString: maintenanceUrl });
  await maintenance.connect();
  try {
    await assertMaintenanceConnection((sql) => maintenance.query(sql), SCRATCH, approved); // really on `postgres`, name approved: BEFORE any CREATE
    // a database of that name that is already there is NOT ours: stop here, without connecting to it, changing it or dropping it (a read of the catalog of `postgres` is all that happened)
    const existing = await maintenance.query('select 1 from pg_database where datname = $1', [SCRATCH]);
    if (existing.rowCount !== 0) {
      throw new Error(
        `database "${SCRATCH}" already exists, so this run STOPPED: it did not connect to it, did not change it and did not drop it. If it is a leftover of an interrupted trial, see apps/api/README.md, «Cleaning a leftover trial database».`,
      );
    }
    await maintenance.query(`CREATE DATABASE ${SCRATCH}`);
    created = {}; // from here on THIS run owns a database of that name
    say(`"${SCRATCH}" did NOT exist: CREATED by this run`);
    created.oid = (await maintenance.query<{ oid: string }>('select oid::text as oid from pg_database where datname = $1', [SCRATCH])).rows[0]!.oid;
    await maintenance.query(`COMMENT ON DATABASE ${SCRATCH} IS '${MARKER}'`); // the owner can see who made it, whatever happens next
    say(`created "${SCRATCH}" has oid ${created.oid}, comment «${MARKER}»`);
    // the same posture as the real database (db/init/01-roles.sh) and as codr_test: nobody but the two roles may connect, and PUBLIC cannot create in schema public
    await maintenance.query(`REVOKE ALL ON DATABASE ${SCRATCH} FROM PUBLIC`);
    await maintenance.query(`GRANT CONNECT ON DATABASE ${SCRATCH} TO codr_app`);
  } finally {
    await maintenance.end();
  }
  db = new Client({ connectionString: scratchUrl });
  await db.connect();
  dbConnected = true;
  expect((await db.query<{ name: string }>('select current_database() as name')).rows[0]!.name).toBe(SCRATCH); // the connection really is on the scratch database: nothing below runs anywhere else
  await db.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await db.query('GRANT USAGE ON SCHEMA public TO codr_app');
  const earlier = readdirSync(MIGRATIONS).filter((folder) => /^\d{14}_/.test(folder) && folder < NEW).sort();
  expect(earlier.length).toBeGreaterThan(10);
  expect(earlier.at(-1)).toBe('20261112100000_global_email_uniqueness'); // the last migration before this one
  for (const folder of earlier) await db.query(sqlOf(folder)); // the schema as it is BEFORE RC-1
});
afterAll(async () => {
  if (dbConnected) await db.end();
  if (!created) {
    say(`this run created nothing, so it drops nothing ("${SCRATCH}", if it exists, is not ours and was left exactly as it was)`);
    return;
  }
  const { approved, maintenanceUrl } = approveScratchDatabase(process.env, SCRATCH); // the clean-up connects too: it needs the same approval
  const maintenance = new Client({ connectionString: maintenanceUrl });
  await maintenance.connect();
  try {
    await assertMaintenanceConnection((sql) => maintenance.query(sql), SCRATCH, approved);
    const row = (await maintenance.query<{ oid: string; comment: string | null }>(`select oid::text as oid, shobj_description(oid, 'pg_database') as comment from pg_database where datname = $1`, [SCRATCH])).rows[0];
    if (!row) {
      say(`"${SCRATCH}" is already gone: nothing to drop`);
      return;
    }
    // only the database THIS run created: same oid, and the comment with this run's id. Anything else is left untouched and reported as a failure.
    if (created.oid === undefined || row.oid !== created.oid || row.comment !== MARKER) {
      throw new Error(`a database named "${SCRATCH}" exists but this run cannot prove that it created it (oid or comment differ): it was NOT dropped. See apps/api/README.md, «Cleaning a leftover trial database».`);
    }
    await maintenance.query(`DROP DATABASE ${SCRATCH} WITH (FORCE)`); // no IF EXISTS: it was checked one statement ago; FORCE only ends this run's own stray connections
    say(`dropped "${SCRATCH}" (oid ${row.oid}), the database this run created`);
  } finally {
    await maintenance.end();
  }
});

type World = { company: string; owner: string; pm: string; project: string; release: string };
async function seed(): Promise<World> {
  const one = async (sql: string, params: unknown[] = []) => (await db.query<{ id: string }>(sql, params)).rows[0]!.id;
  const company = await one(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('Migration Co', '2026-01-01', '2027-01-01', 5, 'tr') returning id`);
  const person = (role: string) => one(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, 'active', 'x') returning id`, [company, `m-${randomUUID()}@migration.example`, role, role]);
  const owner = await person('owner');
  const pm = await person('pm');
  const project = await one(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, 'MIG', 'P', $2, $2) returning id`, [company, pm]);
  await db.query(`update projects set status = 'active', published_at = now() where id = $1`, [project]);
  const release = await one(`insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'Sürüm', $3) returning id`, [company, project, pm]);
  await db.query(`update releases set state = 'published', snapshot = '{"tasks": [], "requirements": [], "files": []}'::jsonb, published_by_id = $2, published_at = now() where id = $1`, [release, pm]);
  return { company, owner, pm, project, release };
}

/** What must survive untouched: a digest of every existing row of the tables RC-1 sits next to (the audit entries of a decision are left out: they are written BY the feature and stay on a rollback). */
async function state() {
  const digest = createHash('sha256');
  for (const table of ['companies', 'users', 'projects', 'releases', 'sessions']) digest.update(JSON.stringify((await db.query(`select * from ${table} order by id`)).rows));
  digest.update(JSON.stringify((await db.query(`select * from audit_log where action <> 'review_link.decided' order by id`)).rows));
  return digest.digest('hex');
}
async function indexes(table: string): Promise<string[]> {
  return (await db.query<{ indexdef: string }>(`select indexdef from pg_indexes where schemaname = 'public' and tablename = $1 order by indexname`, [table])).rows.map((r) => r.indexdef);
}
async function objects() {
  const { rows } = await db.query<{ table_exists: boolean; type_exists: boolean; functions: number; triggers: number; policies: number; release_index: boolean }>(
    `select to_regclass('public.review_links') is not null as table_exists,
            exists (select 1 from pg_type where typname = 'review_decision') as type_exists,
            (select count(*)::int from pg_proc where proname in ('review_link_open', 'review_link_decide', 'enforce_review_link_rules')) as functions,
            (select count(*)::int from pg_trigger where tgname = 'review_links_rules') as triggers,
            (select count(*)::int from pg_policies where tablename = 'review_links') as policies,
            to_regclass('public.releases_company_id_id_key') is not null as release_index`,
  );
  return rows[0]!;
}
const NONE = { table_exists: false, type_exists: false, functions: 0, triggers: 0, policies: 0, release_index: false };
const ALL = { table_exists: true, type_exists: true, functions: 3, triggers: 1, policies: 3, release_index: true };

let world: World;
let before: { data: string; matrix: string[]; policies: string[]; releaseIndexes: string[] };

// ---------------------------------------------------------------------------------------------------------------------------------
describe('migration 20261114100000_review_links and its rollback (on a throw-away database)', () => {
  it('starts from the schema as it was before RC-1: no table, no type, no functions; a pre-flight audit finds nothing wider than the design (the B13 queries, here on the scratch database only)', async () => {
    expect(await objects()).toEqual(NONE);
    world = await seed();
    const facts = await collectFacts(run);
    expect(facts.reviewLinks).toBeNull();
    expect(evaluateFacts(facts, { expectObjects: false }), JSON.stringify(facts, null, 2)).toEqual([]);
    before = { data: await state(), matrix: await privilegeMatrix(run), policies: await policySnapshot(run), releaseIndexes: await indexes('releases') };
    expect(before.matrix.length).toBeGreaterThan(20); // a real matrix, not an empty one
    expect(before.policies.length).toBeGreaterThan(20);
  });

  it('applies cleanly: it adds exactly the new objects, changes no existing row, and WIDENS nothing (every other table and function keeps the same privileges, every other policy is unchanged)', async () => {
    await db.query(UP);
    expect(await objects()).toEqual(ALL);
    expect(await state()).toBe(before.data);
    expect(await privilegeMatrix(run), 'privileges of codr_app on every other object').toEqual(before.matrix);
    expect(await policySnapshot(run), 'row-level-security policies of every other table').toEqual(before.policies);
    const after = await indexes('releases');
    expect(after.filter((d) => !before.releaseIndexes.includes(d))).toHaveLength(1);
    expect(after.find((d) => !before.releaseIndexes.includes(d))).toMatch(/UNIQUE INDEX releases_company_id_id_key .*\(company_id, id\)/);
    expect(before.releaseIndexes.every((d) => after.includes(d))).toBe(true); // nothing of `releases` was dropped or changed: the ONLY addition on it is that index
  });

  it('B10/B11 on the freshly migrated scratch database: nothing wider than the design allows', async () => {
    const facts = await collectFacts(run);
    expect(evaluateFacts(facts, { expectObjects: true }), JSON.stringify(facts, null, 2)).toEqual([]);
    process.stdout.write(`RC-1 migration trial, privilege facts: ${JSON.stringify(facts)}\n`);
  });

  it('the new objects WORK as migrated: a link opens, the decision is recorded once with an audit entry, the next one is refused', async () => {
    const hash = randomBytes(32);
    await db.query(`insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days')`, [world.company, world.project, world.release, hash, world.pm]);
    expect((await db.query(`select * from review_link_open($1)`, [hash])).rowCount).toBe(1);
    expect((await db.query(`select review_link_decide($1, 'approved', 'Ayşe', 'tamam') as ok`, [hash])).rows[0]).toEqual({ ok: true });
    expect((await db.query(`select review_link_decide($1, 'rejected', 'Ali', null) as ok`, [hash])).rows[0]).toEqual({ ok: false });
    expect((await db.query(`select count(*)::int as n from audit_log where action = 'review_link.decided'`)).rows[0]).toEqual({ n: 1 });
  });

  it('rolls back with the rollback script: the review links go, NOTHING else changes (every row, every privilege, every policy, every index of `releases`), and the audit history of the decision stays', async () => {
    expect(await db.query(`select count(*)::int as n from review_links`).then((r) => r.rows[0])).toEqual({ n: 1 }); // there IS something to lose: that is what the backup before the rollback is for
    await db.query(DOWN);
    expect(await objects()).toEqual(NONE);
    expect(await state()).toBe(before.data);
    expect(await privilegeMatrix(run)).toEqual(before.matrix);
    expect(await policySnapshot(run)).toEqual(before.policies);
    expect(await indexes('releases')).toEqual(before.releaseIndexes);
    expect((await db.query(`select count(*)::int as n from audit_log where action = 'review_link.decided'`)).rows[0]).toEqual({ n: 1 }); // append-only history
    const facts = await collectFacts(run);
    expect(evaluateFacts(facts, { expectObjects: false }), 'after the rollback the database is as before RC-1').toEqual([]);
  });

  it('can be run twice (nothing to drop the second time, not even the type the function mentions), and forgets the migration in Prisma\'s own table when that table exists', async () => {
    await db.query(DOWN);
    expect(await objects()).toEqual(NONE);
    await db.query(`create table "_prisma_migrations" ("migration_name" text not null)`);
    await db.query(`insert into "_prisma_migrations" values ($1), ('20260101000000_something_else')`, [NEW]);
    await db.query(DOWN);
    const { rows } = await db.query<{ migration_name: string }>(`select migration_name from "_prisma_migrations" order by 1`);
    expect(rows.map((r) => r.migration_name)).toEqual(['20260101000000_something_else']);
    await db.query(`drop table "_prisma_migrations"`);
  });

  it('can be applied AGAIN after a rollback (the cycle works), leaves the same state as the first time, and is clean again', async () => {
    await db.query(UP);
    expect(await objects()).toEqual(ALL);
    expect(await state()).toBe(before.data);
    expect(await privilegeMatrix(run)).toEqual(before.matrix);
    expect(await policySnapshot(run)).toEqual(before.policies);
    expect(evaluateFacts(await collectFacts(run), { expectObjects: true })).toEqual([]);
    await db.query(DOWN); // leave the scratch database as it was before RC-1 (it is dropped right after anyway)
    expect(await objects()).toEqual(NONE);
  });

  it('the rollback script drops exactly what the migration creates (nothing is left behind by a future edit of one of them)', () => {
    const created = (pattern: RegExp) => [...UP.matchAll(pattern)].map((m) => m[1]!);
    const functions = created(/CREATE FUNCTION "(\w+)"/g);
    const tables = created(/CREATE TABLE "(\w+)"/g);
    const types = created(/CREATE TYPE "(\w+)"/g);
    const triggers = created(/CREATE TRIGGER "(\w+)"/g);
    const indexesOnExisting = [...UP.matchAll(/CREATE (?:UNIQUE )?INDEX "(\w+)" ON "(\w+)"/g)].filter((m) => m[2] !== 'review_links').map((m) => m[1]!);
    expect([functions.length, tables.length, types.length, triggers.length]).toEqual([3, 1, 1, 1]);
    expect(indexesOnExisting).toEqual(['releases_company_id_id_key']);
    for (const name of functions) expect(DOWN, name).toContain(`DROP FUNCTION IF EXISTS "${name}"(`);
    for (const name of tables) expect(DOWN, name).toContain(`DROP TABLE    IF EXISTS "${name}"`);
    for (const name of types) expect(DOWN, name).toContain(`DROP TYPE     IF EXISTS "${name}"`);
    for (const name of indexesOnExisting) expect(DOWN, name).toContain(`DROP INDEX    IF EXISTS "${name}"`);
    expect(code(DOWN).indexOf('DROP TABLE')).toBeLessThan(code(DOWN).indexOf('DROP TYPE')); // the table (which uses the type) goes first
    expect(DOWN).toContain("'20261114100000_review_links'");
  });

  it('the migration only ADDS (no DROP, no TRUNCATE, no change to an existing table beyond one new index), and both scripts hold no address, password or token', () => {
    const up = code(UP);
    expect(up).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|TYPE|INDEX|POLICY|TRIGGER|CONSTRAINT)\b/i);
    expect(up).not.toMatch(/\bTRUNCATE\b/i);
    const alters = [...up.matchAll(/\bALTER\s+TABLE\s+"(\w+)"/gi)].map((m) => m[1]);
    expect([...new Set(alters)]).toEqual(['review_links']); // only the new table is altered; `releases` gets one CREATE UNIQUE INDEX and nothing else
    expect(up).toMatch(/CREATE UNIQUE INDEX "releases_company_id_id_key" ON "releases"\("company_id", "id"\)/);
    expect(up).not.toMatch(/\bip_?address\b|\bremote_?(addr|port)\b|"ip"/i); // D-07: no IP anywhere
    for (const script of [UP, DOWN]) expect(code(script)).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
  });

  it('the migration pins its SECURITY DEFINER objects as the plan requires (written in the SQL itself, so a future edit cannot drop it silently)', () => {
    const up = code(UP);
    expect(up.match(/SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp/g)).toHaveLength(3); // the trigger function and the two doors
    expect(up).toContain('REVOKE ALL ON FUNCTION "enforce_review_link_rules"(), "review_link_open"(bytea), "review_link_decide"(bytea, public."review_decision", text, text) FROM PUBLIC');
    expect(up).toContain('GRANT EXECUTE ON FUNCTION "review_link_open"(bytea), "review_link_decide"(bytea, public."review_decision", text, text) TO "codr_app"');
    expect(up).not.toMatch(/\bEXECUTE\s+'/i); // no dynamic SQL
    expect(up).not.toMatch(/\bp_(?:now|company|project|release)/); // no time and no identifier argument
    expect(up).toContain('pg_catalog.clock_timestamp()'); // the database clock, read in the functions
  });
});
