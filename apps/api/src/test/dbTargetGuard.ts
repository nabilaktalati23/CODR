/* DATABASE TARGET GUARD (RC-1.0, docs/CLIENT_REVIEW_PLAN.md §5). Pure: it reads the values it is given, connects to NOTHING and prints no password.
   Every database test set-up calls it BEFORE the first `new Client(...)`; anything that is not exactly what the owner approved for THIS run makes it throw,
   so a database test can never reach `codr`, `codr_demo` or `codr_w2`, whatever `.env` says.

   How a run is approved (nothing is read from `.env`; the invocation passes the values, without `--env-file`):
     CODR_DB_TEST_TARGET   the throw-away database(s) the owner approved for this run, comma separated, each one named exactly:
                           `codr_test` (the main suite), `codr_rc1_migration` (the RC-1 migration trial), `codr_ua3_migration` (the UA-3 migration trial).
     DATABASE_ADMIN_URL    the ADMIN role on the MAINTENANCE database `postgres` (never on a real database), local host, port 5432.
     DATABASE_URL          the application role on `postgres` too (only its user and password are used; the test database name is put in by the set-up).

   Two connections, two variables, never mixed (RC-1 review F2/F3):
     TEST_MAINTENANCE_URL      an INTERNAL hand-off variable: the owner never sets it, src/test/dbGlobalSetup.ts does. Its value is, by construction and by check, the approved
                               DATABASE_ADMIN_URL (on `postgres`); approveScratchDatabase refuses a value that is missing, invalid or different. It is the ONLY way a migration trial
                               reaches the maintenance database: a trial never connects with DATABASE_URL, DATABASE_ADMIN_URL or `.env` itself, and a missing hand-off is a refusal, never a fallback.
     TEST_DATABASE_ADMIN_URL   set by the set-up ONLY when `codr_test` is approved: the admin role ON `codr_test`. A run that did not build `codr_test` has no such variable
                               (a stale value in the shell is deleted), so no ordinary database test can run against the maintenance database.
   «Separate» therefore means a separate CHANNEL (the maintenance connection is not the main suite's test-database connection), not a separate credential: there is one admin login, the approved one. */

export const TARGET_VARIABLE = 'CODR_DB_TEST_TARGET';
export const MAINTENANCE_VARIABLE = 'TEST_MAINTENANCE_URL';
/** The only databases a test may create and drop. */
export const ALLOWED_TARGETS: readonly string[] = ['codr_test', 'codr_rc1_migration', 'codr_ua3_migration'];
/** Real databases: never connected to by a test, whatever the URLs say. */
export const REAL_DATABASES: readonly string[] = ['codr', 'codr_demo', 'codr_w2'];
export const MAINTENANCE_DATABASE = 'postgres';

const LOCAL_HOSTS: readonly string[] = ['127.0.0.1', 'localhost', '[::1]'];
const APPROVED_PORT = '5432';
const PLAIN_NAME = /^[a-z][a-z0-9_]{0,62}$/;

export type DbTargetEnv = Readonly<Record<string, string | undefined>>;
export type ApprovedDbTarget = { approved: readonly string[]; adminUrl: string; appUrl: string };

export class DbTargetError extends Error {
  override name = 'DbTargetError';
}

const fail = (reason: string): never => {
  throw new DbTargetError(
    `database target refused (${reason}). Nothing was connected to. A database test needs the approved invocation of apps/api/README.md ("Database tests"): ${TARGET_VARIABLE} naming the approved throw-away database(s), and DATABASE_ADMIN_URL / DATABASE_URL on the maintenance database "${MAINTENANCE_DATABASE}" (local, port ${APPROVED_PORT}), without --env-file.`,
  );
};

/** A name that is safe to show in a message (never a URL, never a password). */
const shown = (value: string): string => (PLAIN_NAME.test(value) ? `"${value}"` : '(not a plain database name)');

export function checkUrl(name: 'DATABASE_ADMIN_URL' | 'DATABASE_URL' | typeof MAINTENANCE_VARIABLE, value: string | undefined): string {
  if (value === undefined || value === '') return fail(`${name} is not set; there is no fallback to .env or to a default`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail(`${name} is not a valid URL`);
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') return fail(`${name} is not a PostgreSQL connection URL`);
  if (!LOCAL_HOSTS.includes(url.hostname)) return fail(`${name} host is not local (127.0.0.1, localhost or ::1)`);
  if (url.port !== APPROVED_PORT) return fail(`${name} port is not ${APPROVED_PORT}`);
  // pg reads `?host=…&database=…` and lets them override the URL: no query string and no fragment may exist at all
  if (url.search !== '' || url.hash !== '') return fail(`${name} carries a query string or a fragment`);
  let database: string;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch {
    return fail(`${name} has an unreadable database name`);
  }
  if (REAL_DATABASES.includes(database)) return fail(`${name} points at the real database ${shown(database)}`);
  if (database !== MAINTENANCE_DATABASE) return fail(`${name} must point at the maintenance database "${MAINTENANCE_DATABASE}", not ${shown(database)}`);
  return value;
}

/** Throws unless the run is approved exactly. `needed` = the database the caller is about to create and drop: it must be one of the approved names. */
export function assertApprovedDbTarget(env: DbTargetEnv, needed?: string): ApprovedDbTarget {
  const raw = env[TARGET_VARIABLE];
  if (raw === undefined || raw.trim() === '') return fail(`${TARGET_VARIABLE} is not set`);
  const approved = raw.split(',').map((name) => name.trim());
  for (const name of approved) {
    if (name === '') return fail(`${TARGET_VARIABLE} has an empty entry`);
    if (REAL_DATABASES.includes(name)) return fail(`${TARGET_VARIABLE} names the real database ${shown(name)}`);
    if (!ALLOWED_TARGETS.includes(name)) return fail(`${TARGET_VARIABLE} names ${shown(name)}, which is not an approved throw-away database (${ALLOWED_TARGETS.join(', ')})`);
  }
  if (new Set(approved).size !== approved.length) return fail(`${TARGET_VARIABLE} names a database twice`);
  if (needed !== undefined && !approved.includes(needed)) return fail(`this set-up would create ${shown(needed)}, which this run was not approved for`);
  const adminUrl = checkUrl('DATABASE_ADMIN_URL', env.DATABASE_ADMIN_URL);
  const appUrl = checkUrl('DATABASE_URL', env.DATABASE_URL);
  return { approved, adminUrl, appUrl };
}

export type ApprovedScratch = { approved: readonly string[]; maintenanceUrl: string; scratchUrl: string };

/** For a migration trial that creates and drops ITS OWN scratch database: refuses unless the run is approved for exactly `scratch`, and the maintenance connection (TEST_MAINTENANCE_URL,
    handed down by the set-up) is the approved one. Reads TEST_MAINTENANCE_URL and nothing else to connect: if it is missing there is NO fallback to DATABASE_ADMIN_URL or DATABASE_URL.
    It only COMPARES it with the approved DATABASE_ADMIN_URL, so a value that was changed or left over from somewhere else is refused. */
export function approveScratchDatabase(env: DbTargetEnv, scratch: string): ApprovedScratch {
  const { approved, adminUrl } = assertApprovedDbTarget(env, scratch);
  const value = env[MAINTENANCE_VARIABLE];
  if (value === undefined || value === '') return fail(`${MAINTENANCE_VARIABLE} is not set; there is no fallback to DATABASE_ADMIN_URL, DATABASE_URL or .env`);
  const maintenanceUrl = checkUrl(MAINTENANCE_VARIABLE, value);
  if (maintenanceUrl !== adminUrl) return fail(`${MAINTENANCE_VARIABLE} is not the approved DATABASE_ADMIN_URL of this run`);
  const url = new URL(maintenanceUrl);
  url.pathname = `/${scratch}`; // `scratch` is on the approved list and is none of the real databases: assertApprovedDbTarget has just proved it
  return { approved, maintenanceUrl, scratchUrl: url.toString() };
}

export type QueryRows = (sql: string) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>;

/** Run on the maintenance connection AFTER it is open and BEFORE any CREATE / DROP DATABASE: the connection must really be on `postgres`, and the database about to be created or dropped
    must be an approved throw-away one. Anything unexpected, including a failing or empty answer, refuses (fail closed). Takes a query function, so it connects to nothing itself. */
export async function assertMaintenanceConnection(query: QueryRows, target: string, approved: readonly string[]): Promise<void> {
  const refuse = (reason: string): never => {
    throw new DbTargetError(`database target refused (${reason}). Nothing was dropped or created.`);
  };
  if (REAL_DATABASES.includes(target) || !ALLOWED_TARGETS.includes(target) || !approved.includes(target)) return refuse(`${shown(target)} is not an approved throw-away database for this run`);
  let name: unknown;
  try {
    name = (await query('select current_database() as name')).rows[0]?.['name'];
  } catch {
    return refuse('the connection could not say which database it is on');
  }
  if (name !== MAINTENANCE_DATABASE) return refuse(`the connection is on ${shown(String(name))}, not on the maintenance database "${MAINTENANCE_DATABASE}"`);
}

/** What `prisma migrate deploy` may inherit: the operating system's own variables and the ONE database it must reach, by an allow-list.
    The application's DATABASE_URL, CODR_DB_TEST_TARGET and everything else are NOT passed on. */
const CHILD_ENV_KEYS: readonly string[] = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'];

export function prismaChildEnv(env: DbTargetEnv, adminUrl: string): Record<string, string> {
  const child: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && CHILD_ENV_KEYS.includes(key.toUpperCase())) child[key] = value; // Windows keeps the original case («Path», «SystemRoot»)
  }
  child.DATABASE_ADMIN_URL = adminUrl;
  return child;
}
