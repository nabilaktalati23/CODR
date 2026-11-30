import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { checkUrl, DbTargetError, MAINTENANCE_DATABASE, prismaChildEnv, TARGET_VARIABLE, type DbTargetEnv } from './dbTargetGuard.js';

/* A throw-away database of its OWN for one run (RC-2, phase 4; docs/CLIENT_REVIEW_PLAN.md). Used as the `globalSetup` of ONE named test file, never as that of the whole suite.
   - The name is unique per run and approved by the owner as an exact name: `codr_rc2_run_<32 hex digits>`. It is never `codr`, `codr_demo`, `codr_w2`, `codr_rc1_migration`
     or `codr_test`, and nothing here can name them: the pattern refuses them before any connection exists.
   - The database is CREATED only if it does not exist (a database of that name that is already there stops the run: it is never connected to, changed or dropped), and what this run
     created is remembered by name, oid and a marker that is also written into the database as its comment.
   - It is DROPPED only by `dropOwn`: the name, the oid and the marker are read back and compared, and the DROP follows at once: no other step of this program sits in between.
     (PostgreSQL has no conditional DROP DATABASE, so the check and the DROP are two statements; what covers the instant between them is that the name is a random one that only this
     run knows.) Any difference, or a database that is not there, drops nothing and fails loudly. No `IF EXISTS` anywhere.
   - Creation and clean-up take turns (one queue): a clean-up that arrives while the database is being created waits for it, and two clean-ups never overlap.
   - `create` trusts nobody: whoever calls it, the name and both addresses are checked again before the first connection.
   - `prisma migrate deploy` runs with an allow-listed environment whose only database is this one (never `DATABASE_URL`, never `.env`), from the folder of the API.
   - After the approval the set-up DELETES `DATABASE_URL` and `DATABASE_ADMIN_URL` (the maintenance-database addresses) from the process environment: the test workers inherit that
     environment, and they must see only the addresses of the run database. Nothing that leaves this module carries an address or a password.
   - Nothing is read from `.env`; the owner's invocation passes the values. A failure after the CREATE runs the same identity-checked clean-up before the error leaves. */

export const RUN_NAME = /^codr_rc2_run_[0-9a-f]{32}$/;
export const MARKER_PREFIX = 'CODR RC-2 throw-away run database';
/** Names this set-up must never create, drop, connect to or put in a statement. The pattern above already excludes them; this says it in words. */
export const NEVER: readonly string[] = ['codr', 'codr_demo', 'codr_w2', 'codr_rc1_migration', 'codr_test'];

export type Query = (sql: string, params?: readonly unknown[]) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>;
export type Session = { query: Query; end: () => Promise<void> };
export type RunDeps = {
  connect: (url: string) => Promise<Session>;
  /** Applies the migrations to the database named by the URL. */
  migrate: (adminUrl: string) => void | Promise<void>;
  nonce: () => string;
  now: () => Date;
  say: (message: string) => void;
};
export type ApprovedRun = { name: string; adminUrl: string; appUrl: string };
export type RunUrls = { adminUrl: string; appUrl: string };
/** What THIS run created. `oid` and `marker` are filled in right after the CREATE; until both are known nothing may be dropped. */
export type RunIdentity = { name: string; oid: string | undefined; marker: string | undefined };

export class RunDatabaseError extends Error {
  override name = 'RunDatabaseError';
}

const refuse = (reason: string): never => {
  throw new DbTargetError(`run database refused (${reason}). Nothing was connected to.`);
};

/** Throws unless the run is approved for exactly ONE database of the form codr_rc2_run_<32 hex digits>, with both URLs on the maintenance database `postgres`. Connects to nothing. */
export function approveRunDatabase(env: DbTargetEnv): ApprovedRun {
  const name = env[TARGET_VARIABLE];
  if (name === undefined || name === '') return refuse(`${TARGET_VARIABLE} is not set`);
  if (NEVER.includes(name)) return refuse(`${TARGET_VARIABLE} names a database this run must never touch`);
  if (!RUN_NAME.test(name)) return refuse(`${TARGET_VARIABLE} must be exactly one name of the form codr_rc2_run_ followed by 32 hex digits`);
  const adminUrl = checkUrl('DATABASE_ADMIN_URL', env.DATABASE_ADMIN_URL);
  const appUrl = checkUrl('DATABASE_URL', env.DATABASE_URL);
  return { name, adminUrl, appUrl };
}

/** `createRunDatabase().create` is exported, so it does not rely on its caller having called `approveRunDatabase`: the name and both addresses are checked again here, before any connection. */
export function assertApproved(approved: ApprovedRun): void {
  const { name } = approved;
  if (typeof name !== 'string' || NEVER.includes(name) || !RUN_NAME.test(name)) return refuse('the name is not a run database name of the form codr_rc2_run_ followed by 32 hex digits');
  checkUrl('DATABASE_ADMIN_URL', approved.adminUrl);
  checkUrl('DATABASE_URL', approved.appUrl);
}

/** The folder of the API (apps/api), found from this file: `prisma migrate deploy` runs there, whatever the folder the run was started from. */
const API_ROOT = fileURLToPath(new URL('../..', import.meta.url));

export function withDatabase(url: string, database: string): string {
  const next = new URL(url);
  next.pathname = `/${database}`;
  return next.toString();
}

/** The URL handed to `prisma migrate deploy` must be the local server's and name the run database, nothing else. */
export function assertMigrationTarget(url: string, name: string): void {
  const target = new URL(url);
  if (target.pathname !== `/${name}` || !RUN_NAME.test(name)) throw new RunDatabaseError('the address given to prisma migrate deploy is not the run database');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || target.port !== '5432') throw new RunDatabaseError('the address given to prisma migrate deploy is not the local server');
}

const SAFE_MARKER = /^[A-Za-z0-9 _|:.-]+$/;
export function markerOf(name: string, nonce: string, at: Date): string {
  const marker = `${MARKER_PREFIX} ${name} | run ${nonce} | created ${at.toISOString()}`;
  if (!SAFE_MARKER.test(marker) || !RUN_NAME.test(name)) throw new RunDatabaseError('the marker of the run database holds a character that is not allowed');
  return marker;
}

const safeDecode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
/** Takes the address and its password, in any spelling, out of a text before it is shown. */
export function scrub(text: string, url: string): string {
  let out = text.split(url).join('[address]');
  const password = new URL(url).password;
  for (const secret of new Set([password, safeDecode(password), encodeURIComponent(safeDecode(password))])) {
    if (secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  return out;
}

export const IDENTITY_SQL = "select datname, oid::text as oid, shobj_description(oid, 'pg_database') as comment from pg_database where datname = $1";

/** The database found by name is the one this run created: same name, same oid, same marker. */
export function sameRun(found: Record<string, unknown> | undefined, run: RunIdentity): boolean {
  return found !== undefined && run.oid !== undefined && run.marker !== undefined && found.datname === run.name && found.oid === run.oid && found.comment === run.marker;
}

async function assertOnMaintenance(query: Query): Promise<void> {
  const name = (await query('select current_database() as name')).rows[0]?.name;
  if (name !== MAINTENANCE_DATABASE) throw new RunDatabaseError(`the maintenance connection is not on the "${MAINTENANCE_DATABASE}" database: nothing was created or dropped`);
}

/** THE ONLY DROP. The identity is read, compared and the DROP follows immediately: no other statement and no other step of this program in between. */
export async function dropOwn(query: Query, run: RunIdentity): Promise<void> {
  if (!RUN_NAME.test(run.name)) throw new RunDatabaseError('not a run database name: nothing was dropped');
  const found = (await query(IDENTITY_SQL, [run.name])).rows[0];
  if (!sameRun(found, run)) throw new RunDatabaseError(`a database named "${run.name}" is missing, or this run cannot prove that it created it (name, oid or marker differ): it was NOT dropped`);
  await query(`DROP DATABASE ${run.name} WITH (FORCE)`);
}

export function createRunDatabase(deps: RunDeps) {
  let used = false; // one run, one database
  let identity: RunIdentity | undefined; // set only after OUR OWN successful CREATE
  let maintenanceUrl: string | undefined;
  let dropped = false;
  let queue: Promise<void> = Promise.resolve();
  /** Creation and clean-up take turns: a later one starts only when the earlier one has finished, whatever its outcome. */
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const turn = queue.then(work);
    queue = turn.then(
      () => undefined,
      () => undefined,
    );
    return turn;
  };

  async function cleanupNow(): Promise<void> {
    if (identity === undefined || maintenanceUrl === undefined) {
      deps.say('this run created nothing, so it drops nothing');
      return;
    }
    if (dropped) return;
    const run = identity;
    const session = await deps.connect(maintenanceUrl);
    try {
      await assertOnMaintenance(session.query);
      await dropOwn(session.query, run);
    } finally {
      await session.end().catch(() => undefined);
    }
    dropped = true;
    deps.say(`dropped "${run.name}" (oid ${run.oid}), the database this run created`);
  }

  async function build(approved: ApprovedRun): Promise<RunUrls> {
    const { name } = approved;
    const maintenance = await deps.connect(approved.adminUrl);
    try {
      await assertOnMaintenance(maintenance.query);
      // a database of that name that is already there is NOT ours: stop, without connecting to it, changing it or dropping it
      const existing = await maintenance.query('select 1 from pg_database where datname = $1', [name]);
      if (existing.rows.length !== 0) throw new RunDatabaseError(`database "${name}" already exists, so this run STOPPED: it did not connect to it, did not change it and did not drop it`);
      await maintenance.query(`CREATE DATABASE ${name}`);
      identity = { name, oid: undefined, marker: undefined };
      maintenanceUrl = approved.adminUrl;
      deps.say(`"${name}" did NOT exist: CREATED by this run`);
      const oid = (await maintenance.query('select oid::text as oid from pg_database where datname = $1', [name])).rows[0]?.oid;
      if (typeof oid !== 'string' || oid === '') throw new RunDatabaseError('the oid of the database this run created could not be read');
      const marker = markerOf(name, deps.nonce(), deps.now());
      await maintenance.query(`COMMENT ON DATABASE ${name} IS '${marker}'`);
      identity = { name, oid, marker };
      deps.say(`oid ${oid}, comment «${marker}»`);
      // the same posture as the real database (db/init/01-roles.sh): nobody but the two roles may connect
      await maintenance.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
      await maintenance.query(`GRANT CONNECT ON DATABASE ${name} TO codr_app`);
    } finally {
      await maintenance.end().catch(() => undefined);
    }
    const adminUrl = withDatabase(approved.adminUrl, name);
    const appUrl = withDatabase(approved.appUrl, name);
    const inside = await deps.connect(adminUrl);
    try {
      const here = (await inside.query('select current_database() as name')).rows[0]?.name;
      if (here !== name) throw new RunDatabaseError('the connection is not on the run database: nothing was changed there');
      await inside.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
      await inside.query('GRANT USAGE ON SCHEMA public TO codr_app');
    } finally {
      await inside.end().catch(() => undefined);
    }
    assertMigrationTarget(adminUrl, name);
    await deps.migrate(adminUrl);
    deps.say('migrations applied (prisma migrate deploy)');
    return { adminUrl, appUrl };
  }

  /** Creates the run database and builds it. If anything fails after the CREATE, the identity-checked clean-up runs before the error leaves. */
  const create = (approved: ApprovedRun): Promise<RunUrls> =>
    exclusive(async () => {
      assertApproved(approved); // before anything else: a refused call connects to nothing and does not use up the single use
      if (used) throw new RunDatabaseError('this set-up was already used: one run, one database');
      used = true;
      try {
        return await build(approved);
      } catch (error) {
        try {
          await cleanupNow();
        } catch (cleanupError) {
          const first = error instanceof Error ? error.message : 'unknown error';
          const second = cleanupError instanceof Error ? cleanupError.message : 'unknown error';
          throw new RunDatabaseError(`${first}. In addition, the clean-up did not drop the database: ${second}`);
        }
        throw error;
      }
    });

  /** Drops the database this run created, if it can prove it is the same one; drops nothing otherwise. Safe to call twice and at any time. */
  const cleanup = (): Promise<void> => exclusive(cleanupNow);

  return { create, cleanup };
}

function realDeps(): RunDeps {
  return {
    async connect(url) {
      const client = new Client({ connectionString: url });
      await client.connect();
      return { query: (sql, params) => client.query(sql, params as unknown[] | undefined), end: () => client.end() };
    },
    migrate(adminUrl) {
      // the real migrations, applied by the real Prisma CLI, in a process that inherits NOTHING but the operating system's variables and this one address
      try {
        execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { cwd: API_ROOT, env: prismaChildEnv(process.env, adminUrl), stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        const failed = error as { status?: number | null; stderr?: Buffer | string; stdout?: Buffer | string };
        const tail = String(failed.stderr ?? failed.stdout ?? '').split('\n').slice(-25).join('\n');
        throw new RunDatabaseError(`prisma migrate deploy failed (exit status ${failed.status ?? 'unknown'}):\n${scrub(tail, adminUrl)}`);
      }
    },
    nonce: () => randomUUID(),
    now: () => new Date(),
    say: (message) => {
      process.stdout.write(`RC-2 run database: ${message}\n`);
    },
  };
}

/** An error that leaves this module never carries an address or a password of this run's databases, in any spelling. An error with nothing to take out is passed on as it is. */
export function withoutSecrets(error: unknown, urls: readonly string[]): unknown {
  if (!(error instanceof Error)) return error;
  let message = error.message;
  for (const url of urls) message = scrub(message, url);
  return message === error.message ? error : new RunDatabaseError(message);
}

let inUse = false;

export default async function setup(): Promise<() => Promise<void>> {
  // a value left over in the shell is deleted, never used
  for (const stale of ['TEST_DATABASE_ADMIN_URL', 'TEST_DATABASE_URL', 'TEST_MAINTENANCE_URL']) delete process.env[stale];
  const approved = approveRunDatabase(process.env); // FIRST: before any Client exists
  // the test workers inherit this process's environment: they must not inherit the addresses of the maintenance database (and the admin password in them)
  delete process.env.DATABASE_URL;
  delete process.env.DATABASE_ADMIN_URL;
  if (inUse) throw new RunDatabaseError('a run database set-up is already active in this process');
  inUse = true;
  const secrets = [approved.adminUrl, approved.appUrl];
  const run = createRunDatabase(realDeps());
  let urls: RunUrls;
  try {
    urls = await run.create(approved);
  } catch (error) {
    inUse = false; // the clean-up inside `create` has already run
    throw withoutSecrets(error, secrets);
  }
  process.env.TEST_DATABASE_ADMIN_URL = urls.adminUrl;
  process.env.TEST_DATABASE_URL = urls.appUrl;
  return async () => {
    try {
      await run.cleanup();
    } catch (error) {
      throw withoutSecrets(error, secrets);
    }
    inUse = false;
  };
}
