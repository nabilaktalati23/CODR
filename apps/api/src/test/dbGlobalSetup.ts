import { execFileSync } from 'node:child_process';
import { Client } from 'pg';
import { assertApprovedDbTarget, assertMaintenanceConnection, MAINTENANCE_VARIABLE, prismaChildEnv } from './dbTargetGuard.js';

/* Rebuilds the throw-away database `codr_test` from the real migrations, so every run proves that the migrations work on an EMPTY
   database. Connects as the admin role; the tests then use the limited `codr_app` role exactly as the API will.

   RC-1.0: it starts with the database TARGET GUARD (src/test/dbTargetGuard.ts). Nothing is read from `.env` and nothing is connected to unless the run was
   approved for exactly this database (CODR_DB_TEST_TARGET) and both URLs point at the local MAINTENANCE database `postgres`: the default
   `npm run test:db` (whose `.env` points at `codr`) therefore FAILS here, before any connection. See apps/api/README.md, «Database tests».

   RC-1 review (F2/F3): the maintenance connection travels in its OWN variable (TEST_MAINTENANCE_URL) and the variables of the main suite (TEST_DATABASE_ADMIN_URL, TEST_DATABASE_URL)
   exist ONLY when `codr_test` was built here; every CREATE / DROP DATABASE is preceded by `assertMaintenanceConnection` (the connection really is on `postgres`, the name is approved). */

const TEST_DB = 'codr_test';

function withDatabase(connectionString: string, database: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

export default async function setup(): Promise<() => Promise<void>> {
  const { approved, adminUrl, appUrl } = assertApprovedDbTarget(process.env); // FIRST: before any Client exists
  process.env[MAINTENANCE_VARIABLE] = adminUrl; // for the migration trials, which build their own database on the maintenance connection

  if (!approved.includes(TEST_DB)) {
    // A run approved for other throw-away databases only (e.g. the RC-1 migration trial, which builds its own): nothing to build, no connection here.
    // The variables of the main suite must NOT exist: a database test that is not a trial then fails at once instead of running on the maintenance database,
    // and a value left over in the shell is deleted, never used.
    delete process.env.TEST_DATABASE_ADMIN_URL;
    delete process.env.TEST_DATABASE_URL;
    return async () => undefined;
  }

  const maintenance = new Client({ connectionString: adminUrl });
  try {
    await maintenance.connect();
  } catch {
    throw new Error('Cannot reach PostgreSQL. Start it with `npm run db:up` (Docker Desktop must be running). The database tests are never skipped.');
  }
  // second defence: the connection really is the maintenance database, and the name about to be dropped is the approved one (refuses before any DROP / CREATE)
  try {
    await assertMaintenanceConnection((sql) => maintenance.query(sql), TEST_DB, approved);
  } catch (error) {
    await maintenance.end();
    throw error;
  }
  await maintenance.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await maintenance.query(`CREATE DATABASE ${TEST_DB}`);
  // Same posture as the real database (db/init/01-roles.sh): nobody but the two roles may even connect.
  await maintenance.query(`REVOKE ALL ON DATABASE ${TEST_DB} FROM PUBLIC`);
  await maintenance.query(`GRANT CONNECT ON DATABASE ${TEST_DB} TO codr_app`);
  await maintenance.end();

  const testAdminUrl = withDatabase(adminUrl, TEST_DB);
  const prepare = new Client({ connectionString: testAdminUrl });
  await prepare.connect();
  await prepare.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await prepare.query('GRANT USAGE ON SCHEMA public TO codr_app');
  await prepare.end();

  // The real migration files, applied by the real Prisma CLI, in a process that inherits NOTHING but the operating system's variables and this one URL.
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: prismaChildEnv(process.env, testAdminUrl),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  process.env.TEST_DATABASE_ADMIN_URL = testAdminUrl;
  process.env.TEST_DATABASE_URL = withDatabase(appUrl, TEST_DB);

  return async () => {
    const cleanup = new Client({ connectionString: adminUrl });
    await cleanup.connect();
    try {
      await assertMaintenanceConnection((sql) => cleanup.query(sql), TEST_DB, approved); // the clean-up drops a database too: same second defence
      await cleanup.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    } finally {
      await cleanup.end();
    }
  };
}
