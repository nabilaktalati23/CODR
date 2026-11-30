import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import setup, {
  approveRunDatabase,
  assertApproved,
  assertMigrationTarget,
  createRunDatabase,
  dropOwn,
  IDENTITY_SQL,
  markerOf,
  MARKER_PREFIX,
  NEVER,
  RUN_NAME,
  RunDatabaseError,
  sameRun,
  scrub,
  withDatabase,
  withoutSecrets,
  type Query,
  type RunDeps,
  type Session,
} from './dbRunSetup.js';
import { checkUrl, DbTargetError, type DbTargetEnv } from './dbTargetGuard.js';

/* RC-2 phase 4A: the per-run database logic, tried WITHOUT a database. `pg` and `child_process` are replaced by stubs, and the logic itself gets a small stand-in for
   `pg_database` and for the sessions that talk to it. Every statement is written down, in order, so the tests can say what was NEVER sent: a DROP of a database that is not
   proven to be this run's, a statement naming a database of the owner, a CREATE of a name that exists. */
vi.mock('pg', () => {
  const Client = vi.fn(() => {
    throw new Error('a database client must not be created in this test');
  });
  return { Client, Pool: vi.fn(), default: { Client, Pool: vi.fn() } };
});
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(() => Buffer.alloc(0)) }));

const ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const NAME = `codr_rc2_run_${ID}`;
const urlOn = (database: string, user = 'codr_admin', password = 'secret-admin-pw') => `postgresql://${user}:${password}@127.0.0.1:5432/${database}`;
const GOOD: DbTargetEnv = { CODR_DB_TEST_TARGET: NAME, DATABASE_ADMIN_URL: urlOn('postgres'), DATABASE_URL: urlOn('postgres', 'codr_app', 'secret-app-pw') };
const APPROVED = { name: NAME, adminUrl: GOOD.DATABASE_ADMIN_URL!, appUrl: GOOD.DATABASE_URL! };

function refusal(env: DbTargetEnv): string {
  try {
    approveRunDatabase(env);
  } catch (error) {
    expect(error).toBeInstanceOf(DbTargetError);
    return (error as Error).message;
  }
  throw new Error('the run was approved, a refusal was expected');
}

describe('approving a run database', () => {
  it('accepts exactly one name of the form codr_rc2_run_<32 hex digits>, with both addresses on the maintenance database', () => {
    expect(approveRunDatabase(GOOD)).toEqual(APPROVED);
    expect(RUN_NAME.test(NAME)).toBe(true);
    expect(NAME.length).toBeLessThanOrEqual(63);
  });

  it.each([...NEVER, 'codr_ua3_migration', 'postgres', 'template1', 'codr_rc2_run_', `codr_rc2_run_${ID.slice(1)}`, `codr_rc2_run_${ID}0`, `codr_rc2_run_${ID.toUpperCase()}`, `codr_rc2_run_${ID.replace('a', 'g')}`, `codr_rc2_${ID}`, ` ${NAME}`, `${NAME} `, `${NAME}\n`, `${NAME},codr_test`, `${NAME};drop database codr`, `"${NAME}"`, `${NAME}x`, `x${NAME}`])('refuses the target %j', (target) => {
    refusal({ ...GOOD, CODR_DB_TEST_TARGET: target });
  });

  it('refuses a missing or empty target, and says which variable', () => {
    expect(refusal({ DATABASE_ADMIN_URL: GOOD.DATABASE_ADMIN_URL, DATABASE_URL: GOOD.DATABASE_URL })).toContain('CODR_DB_TEST_TARGET');
    expect(refusal({ ...GOOD, CODR_DB_TEST_TARGET: '' })).toContain('CODR_DB_TEST_TARGET');
  });

  it.each([
    ['an admin address on a real database', { DATABASE_ADMIN_URL: urlOn('codr') }],
    ['an admin address on the database of the run itself', { DATABASE_ADMIN_URL: urlOn(NAME) }],
    ['an admin address on codr_test', { DATABASE_ADMIN_URL: urlOn('codr_test') }],
    ['an application address on codr_demo', { DATABASE_URL: urlOn('codr_demo', 'codr_app') }],
    ['a host that is not local', { DATABASE_ADMIN_URL: 'postgresql://codr_admin:x@db.example:5432/postgres' }],
    ['another port', { DATABASE_ADMIN_URL: 'postgresql://codr_admin:x@127.0.0.1:5433/postgres' }],
    ['a query string', { DATABASE_ADMIN_URL: `${urlOn('postgres')}?host=elsewhere` }],
    ['a missing application address', { DATABASE_URL: undefined }],
    ['a missing admin address', { DATABASE_ADMIN_URL: undefined }],
    ['not an address at all', { DATABASE_ADMIN_URL: 'not a url' }],
  ])('refuses %s', (_name, over) => {
    refusal({ ...GOOD, ...over });
  });

  it('never puts a password or an address in a refusal', () => {
    for (const env of [{ ...GOOD, DATABASE_ADMIN_URL: urlOn('codr') }, { ...GOOD, CODR_DB_TEST_TARGET: 'codr' }, { ...GOOD, DATABASE_URL: 'postgresql://codr_app:secret-app-pw@db.example:5432/postgres' }]) {
      const message = refusal(env);
      expect(message).not.toMatch(/secret-admin-pw|secret-app-pw|postgresql:\/\//);
    }
  });

  it('re-uses the very address check of the guard (checkUrl), which is now exported unchanged', () => {
    expect(typeof checkUrl).toBe('function');
    expect(checkUrl('DATABASE_ADMIN_URL', GOOD.DATABASE_ADMIN_URL)).toBe(GOOD.DATABASE_ADMIN_URL);
    expect(() => checkUrl('DATABASE_ADMIN_URL', urlOn('codr'))).toThrow(DbTargetError);
  });
});

describe('the small pieces', () => {
  it('withDatabase changes only the database of an address', () => {
    expect(withDatabase(urlOn('postgres'), NAME)).toBe(urlOn(NAME));
    expect(new URL(withDatabase(urlOn('postgres', 'codr_app', 'p%40ss'), NAME)).password).toBe('p%40ss');
  });

  it('the migration address must be the local server and name the run database', () => {
    expect(() => assertMigrationTarget(urlOn(NAME), NAME)).not.toThrow();
    for (const bad of [urlOn('postgres'), urlOn('codr'), urlOn('codr_test'), urlOn(`${NAME}0`), 'postgresql://codr_admin:x@db.example:5432/' + NAME, `postgresql://codr_admin:x@127.0.0.1:5433/${NAME}`]) {
      expect(() => assertMigrationTarget(bad, NAME)).toThrow(RunDatabaseError);
    }
    expect(() => assertMigrationTarget(urlOn('codr_test'), 'codr_test')).toThrow(RunDatabaseError);
  });

  it('the marker names the run, holds a nonce and a time, and refuses an unsafe character', () => {
    const marker = markerOf(NAME, 'n-123', new Date('2030-01-01T00:00:00.000Z'));
    expect(marker).toBe(`${MARKER_PREFIX} ${NAME} | run n-123 | created 2030-01-01T00:00:00.000Z`);
    expect(() => markerOf(NAME, "x'; drop database codr; --", new Date())).toThrow(RunDatabaseError);
    expect(() => markerOf('codr_test', 'n', new Date())).toThrow(RunDatabaseError);
  });

  it('scrub takes the address and the password, in every spelling, out of a text', () => {
    const url = 'postgresql://codr_admin:p%40ss%20w0rd@127.0.0.1:5432/x';
    const text = `failed for ${url}; the password p@ss w0rd and p%40ss%20w0rd and p%40ss%20w0rd again`;
    const clean = scrub(text, url);
    expect(clean).not.toMatch(/p@ss|p%40ss|w0rd|postgresql:\/\//);
    expect(clean).toContain('[address]');
  });

  it('sameRun needs name, oid AND marker, and all three known', () => {
    const run = { name: NAME, oid: '16500', marker: 'm' };
    const found = { datname: NAME, oid: '16500', comment: 'm' };
    expect(sameRun(found, run)).toBe(true);
    for (const over of [{ datname: 'codr' }, { oid: '16501' }, { comment: 'other' }, { comment: null }, { comment: '' }]) expect(sameRun({ ...found, ...over }, run)).toBe(false);
    expect(sameRun(undefined, run)).toBe(false);
    expect(sameRun(found, { ...run, oid: undefined })).toBe(false);
    expect(sameRun(found, { ...run, marker: undefined })).toBe(false);
  });
});

/** A stand-in for the server: `pg_database` and the sessions of the logic under test. Every statement lands in `log`, tagged with the database it ran on. */
function server(
  options: {
    existing?: boolean;
    failMigration?: boolean;
    holdMigration?: boolean;
    /** the databases that must never be touched (and two system ones) exist in the stand-in, each with an oid and a comment that a wrong DROP would make disappear */
    decoys?: boolean;
    /** the n-th statement (1-based, counted over all sessions) is refused as if the connection were lost: it has no effect */
    failQueryAt?: readonly number[];
    /** the n-th connection attempt is refused */
    failConnectAt?: readonly number[];
    /** the n-th statement never answers: the process is considered stopped there */
    hangQueryAt?: number;
  } = {},
) {
  const databases = new Map<string, { oid: string; comment: string | null }>();
  if (options.existing) databases.set(NAME, { oid: '9999', comment: 'made by somebody else' });
  if (options.decoys) for (const decoy of [...NEVER, 'postgres', 'template1']) databases.set(decoy, { oid: `d-${decoy}`, comment: `decoy ${decoy}` });
  /** what each DROP that really took effect removed, as it was at that moment, and what each CREATE that took effect made */
  const dropped: Array<{ name: string; oid: string; comment: string | null }> = [];
  const made: Array<{ name: string; oid: string }> = [];
  let queries = 0;
  let connects = 0;
  const log: string[] = [];
  const said: string[] = [];
  const events: string[] = [];
  let open = 0;
  let nextOid = 16500;
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // runs before the statement that contains the word; used to change the world behind the logic's back, like another session would
  const before = new Map<string, () => void>();
  const failing = new Map<string, Error>();
  const dbOf = (url: string) => new URL(url).pathname.slice(1);

  const deps: RunDeps = {
    async connect(url) {
      connects += 1;
      if (options.failConnectAt?.includes(connects)) throw new Error('connection refused');
      const on = dbOf(url);
      open += 1;
      events.push(`connect ${on}`);
      const query: Query = async (sql, params = []) => {
        log.push(`${on}: ${sql}`);
        events.push(`sql ${sql}`);
        queries += 1;
        if (options.failQueryAt?.includes(queries)) throw new Error('connection lost');
        if (options.hangQueryAt === queries) await new Promise<never>(() => undefined);
        for (const [word, act] of before) {
          if (sql.includes(word)) {
            act();
            before.delete(word);
          }
        }
        for (const [word, error] of failing) if (sql.includes(word)) throw error;
        const name = String(params[0] ?? '');
        if (sql.startsWith('select current_database()')) return { rows: [{ name: on }] };
        if (sql.startsWith('select 1 from pg_database')) return { rows: databases.has(name) ? [{ '?column?': 1 }] : [] };
        if (sql.startsWith('CREATE DATABASE')) {
          const created = sql.slice('CREATE DATABASE '.length);
          if (databases.has(created)) throw new Error(`database "${created}" already exists`);
          databases.set(created, { oid: String(nextOid), comment: null });
          made.push({ name: created, oid: String(nextOid) });
          nextOid += 1;
          return { rows: [] };
        }
        if (sql.startsWith('select oid::text as oid')) return { rows: databases.has(name) ? [{ oid: databases.get(name)!.oid }] : [] };
        if (sql.startsWith('COMMENT ON DATABASE')) {
          const match = /^COMMENT ON DATABASE (\S+) IS '(.*)'$/.exec(sql)!;
          databases.get(match[1]!)!.comment = match[2]!;
          return { rows: [] };
        }
        if (sql === IDENTITY_SQL) return { rows: databases.has(name) ? [{ datname: name, oid: databases.get(name)!.oid, comment: databases.get(name)!.comment }] : [] };
        if (sql.startsWith('DROP DATABASE')) {
          const gone = /^DROP DATABASE (\S+) WITH \(FORCE\)$/.exec(sql)![1]!;
          const was = databases.get(gone);
          dropped.push({ name: gone, oid: was?.oid ?? 'absent', comment: was?.comment ?? null });
          databases.delete(gone);
          return { rows: [] };
        }
        return { rows: [] }; // REVOKE / GRANT
      };
      const session: Session = {
        query,
        end: async () => {
          open -= 1;
          events.push(`end ${on}`);
        },
      };
      return session;
    },
    async migrate(url) {
      events.push(`migrate ${dbOf(url)}`);
      log.push(`migrate ${dbOf(url)}`);
      if (options.holdMigration) await held;
      if (options.failMigration) throw new RunDatabaseError('prisma migrate deploy failed (exit status 1)');
      events.push('migrated');
    },
    nonce: () => 'nonce-1',
    now: () => new Date('2030-01-01T00:00:00.000Z'),
    say: (message) => {
      said.push(message);
    },
  };
  return { deps, databases, log, said, events, before, failing, dropped, made, queryCount: () => queries, release: () => release(), open: () => open };
}
const statements = (log: string[], word: string) => log.filter((entry) => entry.includes(word));

describe('building the run database', () => {
  it('creates it only after seeing it is absent, on the maintenance database, names it, then builds it on ITS OWN address', async () => {
    const s = server();
    const run = createRunDatabase(s.deps);
    const urls = await run.create(APPROVED);
    expect(urls).toEqual({ adminUrl: urlOn(NAME), appUrl: urlOn(NAME, 'codr_app', 'secret-app-pw') });
    expect(s.log).toEqual([
      'postgres: select current_database() as name',
      'postgres: select 1 from pg_database where datname = $1',
      `postgres: CREATE DATABASE ${NAME}`,
      'postgres: select oid::text as oid from pg_database where datname = $1',
      `postgres: COMMENT ON DATABASE ${NAME} IS '${MARKER_PREFIX} ${NAME} | run nonce-1 | created 2030-01-01T00:00:00.000Z'`,
      `postgres: REVOKE ALL ON DATABASE ${NAME} FROM PUBLIC`,
      `postgres: GRANT CONNECT ON DATABASE ${NAME} TO codr_app`,
      `${NAME}: select current_database() as name`,
      `${NAME}: REVOKE CREATE ON SCHEMA public FROM PUBLIC`,
      `${NAME}: GRANT USAGE ON SCHEMA public TO codr_app`,
      `migrate ${NAME}`,
    ]);
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(statements(s.log, 'CREATE DATABASE')).toHaveLength(1);
    expect(s.databases.get(NAME)).toEqual({ oid: '16500', comment: `${MARKER_PREFIX} ${NAME} | run nonce-1 | created 2030-01-01T00:00:00.000Z` });
    expect(s.said[0]).toContain('CREATED by this run');
    expect(s.open()).toBe(0);
  });

  it('touches only its own name: no statement ever names a database of the owner', async () => {
    const s = server();
    const run = createRunDatabase(s.deps);
    await run.create(APPROVED);
    await run.cleanup();
    const text = s.log.join('\n') + s.events.join('\n');
    for (const never of NEVER) expect(text).not.toMatch(new RegExp(`\\b${never}\\b`));
  });

  it('a database of that name that is already there STOPS the run: not connected to, not changed, not dropped, and the clean-up after it does nothing', async () => {
    const s = server({ existing: true });
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow(/already exists, so this run STOPPED/);
    expect(s.log).toEqual(['postgres: select current_database() as name', 'postgres: select 1 from pg_database where datname = $1']);
    expect(s.events.filter((e) => e.startsWith('connect'))).toEqual(['connect postgres']);
    await run.cleanup();
    expect(s.events.filter((e) => e.startsWith('connect'))).toEqual(['connect postgres']); // the clean-up did not even connect
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(s.databases.get(NAME)).toEqual({ oid: '9999', comment: 'made by somebody else' });
    expect(s.open()).toBe(0);
  });

  it('a connection that is not on the maintenance database refuses before it looks at anything', async () => {
    const s = server();
    s.deps.connect = ((connect) => async (url: string) => connect(withDatabase(url, 'codr')))(s.deps.connect);
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow(/not on the "postgres" database/);
    expect(s.log).toEqual(['codr: select current_database() as name']);
    expect(statements(s.log, 'CREATE')).toEqual([]);
    expect(statements(s.log, 'DROP')).toEqual([]);
  });

  it('a CREATE that fails (another session took the name a moment ago) leaves this run owning nothing, and nothing is dropped', async () => {
    const s = server();
    s.before.set('CREATE DATABASE', () => s.databases.set(NAME, { oid: '7777', comment: null })); // somebody else created it between our look and our CREATE
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow(/already exists/);
    await run.cleanup();
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(s.databases.get(NAME)).toEqual({ oid: '7777', comment: null });
    expect(s.said).toContain('this run created nothing, so it drops nothing');
  });

  it('can be used once: a second creation is refused and sends nothing', async () => {
    const s = server();
    const run = createRunDatabase(s.deps);
    await run.create(APPROVED);
    const sent = s.log.length;
    await expect(run.create(APPROVED)).rejects.toThrow(/already used/);
    expect(s.log).toHaveLength(sent);
  });

  it('only the address of a run database goes to Prisma: any other address is stopped before it is handed over', async () => {
    const s = server();
    const run = createRunDatabase(s.deps);
    await run.create(APPROVED);
    expect(s.events.filter((e) => e.startsWith('migrate '))).toEqual([`migrate ${NAME}`]);
  });
});

describe('create() does not rely on its caller having approved the run (it is exported)', () => {
  const bad: Array<[string, Partial<typeof APPROVED>]> = [
    ...NEVER.map((name): [string, Partial<typeof APPROVED>] => [`the name ${name}`, { name }]),
    ['a name that is only the prefix', { name: 'codr_rc2_run_' }],
    ['a list of names', { name: `${NAME},codr_test` }],
    ['a statement in the name', { name: `${NAME}; select 1` }],
    ['an upper-case name', { name: NAME.toUpperCase() }],
    ['a name with a trailing new line', { name: `${NAME}\n` }],
    ['an admin address on a real database', { adminUrl: urlOn('codr') }],
    ['an admin address on the run database itself', { adminUrl: urlOn(NAME) }],
    ['an application address on codr_test', { appUrl: urlOn('codr_test', 'codr_app') }],
    ['a host that is not local', { adminUrl: 'postgresql://codr_admin:x@db.example:5432/postgres' }],
    ['another port', { appUrl: 'postgresql://codr_app:x@127.0.0.1:5433/postgres' }],
    ['no admin address', { adminUrl: '' }],
  ];

  it.each(bad)('refuses %s before any connection: nothing is opened, nothing is sent, nothing is dropped', async (_label, over) => {
    const s = server();
    const run = createRunDatabase(s.deps);
    await expect(run.create({ ...APPROVED, ...over })).rejects.toThrow(DbTargetError);
    await run.cleanup();
    expect(s.events).toEqual([]);
    expect(s.log).toEqual([]);
  });

  it('a refused call does not use up the single use: the properly approved call that follows still works', async () => {
    const s = server();
    const run = createRunDatabase(s.deps);
    await expect(run.create({ ...APPROVED, name: 'codr' })).rejects.toThrow(DbTargetError);
    await expect(run.create(APPROVED)).resolves.toEqual({ adminUrl: urlOn(NAME), appUrl: urlOn(NAME, 'codr_app', 'secret-app-pw') });
    expect(statements(s.log, 'CREATE DATABASE')).toHaveLength(1);
  });

  it('assertApproved accepts exactly what approveRunDatabase produces', () => {
    expect(() => assertApproved(approveRunDatabase(GOOD))).not.toThrow();
  });
});

describe('a failure after the CREATE', () => {
  it('runs the identity-checked clean-up before the error leaves: the database is dropped once and the ORIGINAL error is what the caller sees', async () => {
    const s = server({ failMigration: true });
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow('prisma migrate deploy failed (exit status 1)');
    expect(statements(s.log, 'DROP')).toEqual([`postgres: DROP DATABASE ${NAME} WITH (FORCE)`]);
    expect(s.databases.has(NAME)).toBe(false);
    expect(s.open()).toBe(0);
  });

  it('if the identity of what it created is not known (the oid could not be read), nothing is dropped and the error says so', async () => {
    const s = server();
    s.before.set('select oid::text as oid', () => s.databases.delete(NAME)); // the row vanishes before the oid is read
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow(/oid of the database this run created could not be read.*clean-up did not drop/s);
    expect(statements(s.log, 'DROP')).toEqual([]);
  });

  it('if the comment could not be written, nothing is dropped (no marker, no proof) and the database is reported as left behind', async () => {
    const s = server();
    s.failing.set('COMMENT ON DATABASE', new Error('permission denied'));
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow(/permission denied.*clean-up did not drop/s);
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(s.databases.has(NAME)).toBe(true);
  });

  it('if somebody changed the comment meanwhile, the clean-up refuses, drops nothing, and both messages reach the caller', async () => {
    const s = server({ failMigration: true });
    s.before.set(IDENTITY_SQL, () => {
      s.databases.get(NAME)!.comment = 'changed by somebody else';
    });
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow(/prisma migrate deploy failed.*NOT dropped/s);
    expect(statements(s.log, 'DROP')).toEqual([]);
  });
});

describe('cleaning up', () => {
  async function built() {
    const s = server();
    const run = createRunDatabase(s.deps);
    await run.create(APPROVED);
    return { s, run };
  }

  it('drops the database it created, and only after reading its name, oid and marker, with the DROP immediately after: no other statement in between', async () => {
    const { s, run } = await built();
    await run.cleanup();
    const cleanup = s.log.slice(s.log.findIndex((e, i) => i > 8 && e === 'postgres: select current_database() as name'));
    expect(cleanup).toEqual(['postgres: select current_database() as name', `postgres: ${IDENTITY_SQL}`, `postgres: DROP DATABASE ${NAME} WITH (FORCE)`]);
    expect(s.databases.has(NAME)).toBe(false);
    expect(s.said.at(-1)).toBe(`dropped "${NAME}" (oid 16500), the database this run created`);
    expect(s.open()).toBe(0);
  });

  it.each([
    ['a different oid (another database of the same name)', (s: ReturnType<typeof server>) => (s.databases.get(NAME)!.oid = '99999')],
    ['a different marker (another run, or somebody else)', (s: ReturnType<typeof server>) => (s.databases.get(NAME)!.comment = `${MARKER_PREFIX} ${NAME} | run nonce-OTHER | created 2030-01-01T00:00:00.000Z`)],
    ['no comment at all', (s: ReturnType<typeof server>) => (s.databases.get(NAME)!.comment = null)],
    ['an empty comment', (s: ReturnType<typeof server>) => (s.databases.get(NAME)!.comment = '')],
    ['no database of that name any more', (s: ReturnType<typeof server>) => s.databases.delete(NAME)],
  ])('refuses, drops nothing and fails loudly when there is %s', async (_name, tamper) => {
    const { s, run } = await built();
    tamper(s);
    const before = new Map(s.databases);
    await expect(run.cleanup()).rejects.toThrow(RunDatabaseError);
    await expect(run.cleanup()).rejects.toThrow(/NOT dropped/);
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(new Map(s.databases)).toEqual(before);
    expect(s.open()).toBe(0);
  });

  it('refuses when the connection is not on the maintenance database, before it reads anything', async () => {
    const { s, run } = await built();
    const connect = s.deps.connect;
    s.deps.connect = async (url) => connect(withDatabase(url, 'codr'));
    await expect(run.cleanup()).rejects.toThrow(/not on the "postgres" database/);
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(statements(s.log, IDENTITY_SQL)).toEqual([]);
  });

  it('dropOwn alone: a name that is not a run name is refused before any statement', async () => {
    const sent: string[] = [];
    const query: Query = async (sql) => (sent.push(sql), { rows: [] });
    for (const name of [...NEVER, 'postgres', 'x']) await expect(dropOwn(query, { name, oid: '1', marker: 'm' })).rejects.toThrow(RunDatabaseError);
    expect(sent).toEqual([]);
  });

  it('can be asked twice, one after the other or at the same moment: ONE drop', async () => {
    const { s, run } = await built();
    await Promise.all([run.cleanup(), run.cleanup(), run.cleanup()]);
    await run.cleanup();
    expect(statements(s.log, 'DROP')).toHaveLength(1);
  });

  it('takes its turn: a clean-up asked while the database is still being built waits for the build, then drops once', async () => {
    const s = server({ holdMigration: true });
    const run = createRunDatabase(s.deps);
    const building = run.create(APPROVED);
    await vi.waitFor(() => expect(s.events).toContain(`migrate ${NAME}`)); // the build is in its last step, holding
    const cleaning = run.cleanup();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(statements(s.log, 'DROP')).toEqual([]); // not before the build is over
    s.release();
    await building;
    await cleaning;
    expect(statements(s.log, 'DROP')).toHaveLength(1);
    expect(s.events.indexOf('migrated')).toBeLessThan(s.events.findIndex((e) => e === `sql ${IDENTITY_SQL}`));
    expect(s.open()).toBe(0);
  });
});

/* THE PROOF, by enumeration (no database): the stand-in server holds decoy databases named like the ones that must never be touched, each with an oid and a comment that a wrong DROP would make
   disappear. Every statement and every connection of the build is made to fail, one at a time; the process is stopped at every step; the clean-up itself is made to fail; the name is taken by
   someone else. After EVERY scenario the same invariants must hold. */
describe('fault injection: every statement and connection of the build can fail, the process can stop at every step', () => {
  const OTHERS = [...NEVER, 'postgres', 'template1'];
  const MARKER = `${MARKER_PREFIX} ${NAME} | run nonce-1 | created 2030-01-01T00:00:00.000Z`;
  /** The statements of a normal build, in order (the migration is not a statement). The scenarios below are derived from this list; the first test proves it is what the build really sends. */
  const BUILD = [
    'select current_database()', // the maintenance connection really is on `postgres`
    'select 1 from pg_database', // the name is free
    'CREATE DATABASE',
    'select oid::text as oid',
    'COMMENT ON DATABASE', // the marker
    'REVOKE ALL ON DATABASE',
    'GRANT CONNECT ON DATABASE',
    'select current_database()', // the connection to the run database really is on it
    'REVOKE CREATE ON SCHEMA',
    'GRANT USAGE ON SCHEMA',
  ];
  const CREATED_AT = BUILD.indexOf('CREATE DATABASE') + 1; // from this statement on, the database may exist
  const MARKED_AT = BUILD.indexOf('COMMENT ON DATABASE') + 1; // from the statement after this one, oid AND marker are known
  const points = BUILD.map((label, index) => [index + 1, label] as const);
  const after = (entry: string) => entry.slice(entry.indexOf(': ') + 2);

  async function failedBuild(options: Parameters<typeof server>[0]) {
    const s = server({ decoys: true, ...options });
    const run = createRunDatabase(s.deps);
    const error = await run.create(APPROVED).then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    return { s, run, error };
  }

  /** What must be true after ANY scenario. */
  function invariants(s: ReturnType<typeof server>) {
    // every DROP that was sent came right after the read of name, oid and comment, on the same session
    s.log.forEach((entry, index) => {
      if (entry.includes('DROP DATABASE')) expect(s.log[index - 1]).toBe(`postgres: ${IDENTITY_SQL}`);
    });
    // at most one DROP took effect, and it removed the database THIS run made, with the marker THIS run wrote, nothing else
    expect(s.made.length).toBeLessThanOrEqual(1);
    expect(s.dropped.length).toBeLessThanOrEqual(1);
    for (const gone of s.dropped) expect(gone).toEqual({ name: NAME, oid: s.made[0]!.oid, comment: MARKER });
    // the databases of the owner (and the system ones) are all still there, unchanged, and no statement names them
    for (const other of OTHERS) expect(s.databases.get(other)).toEqual({ oid: `d-${other}`, comment: `decoy ${other}` });
    for (const never of NEVER) expect(s.log.join('\n')).not.toMatch(new RegExp(`\\b${never}\\b`));
    // every statement that mentions a database mentions this run's own name
    for (const entry of s.log) if (/^(CREATE|DROP|COMMENT ON|REVOKE ALL ON|GRANT CONNECT ON) DATABASE/.test(after(entry))) expect(entry).toContain(NAME);
  }

  it('a normal build sends exactly the statements this proof is derived from, and passes the invariants', async () => {
    const s = server({ decoys: true });
    await createRunDatabase(s.deps).create(APPROVED);
    const sent = s.log.filter((entry) => !entry.startsWith('migrate '));
    expect(sent).toHaveLength(BUILD.length);
    sent.forEach((entry, index) => expect(after(entry).startsWith(BUILD[index]!)).toBe(true));
    invariants(s);
    expect(s.open()).toBe(0);
  });

  it.each(points)('statement %i (%s) is lost: nothing is dropped unless its own identity is complete, and then exactly its own database', async (k) => {
    const { s, run, error } = await failedBuild({ failQueryAt: [k] });
    expect(error).toBeInstanceOf(Error);
    invariants(s);
    expect(s.open()).toBe(0);
    if (k <= CREATED_AT) {
      // the database was never made: nothing to drop, nothing left, and the error is the original one
      expect([s.made.length, s.dropped.length, s.databases.has(NAME)]).toEqual([0, 0, false]);
      expect(statements(s.log, 'DROP')).toEqual([]);
      expect((error as Error).message).toBe('connection lost');
    } else if (k <= MARKED_AT) {
      // made, but this run cannot yet prove it is its own (oid or marker unknown): it drops NOTHING, leaves the database, and says so
      expect([s.made.length, s.dropped.length, s.databases.has(NAME)]).toEqual([1, 0, true]);
      expect(statements(s.log, 'DROP')).toEqual([]);
      expect((error as Error).message).toContain('the clean-up did not drop the database');
    } else {
      // the identity is complete: ONE checked DROP of its own database
      expect([s.made.length, s.dropped.length, s.databases.has(NAME)]).toEqual([1, 1, false]);
    }
    const effective = s.dropped.length;
    await run.cleanup().catch(() => undefined); // a second clean-up (a teardown after the failure)...
    expect(s.dropped.length).toBe(effective); // ...never drops anything more
    invariants(s);
  });

  it.each([
    ['the connection to the maintenance database is refused', [1], { made: 0, dropped: 0 }],
    ['the connection to the run database is refused (after the identity is complete)', [2], { made: 1, dropped: 1 }],
    ['the connection to the run database is refused and the clean-up cannot connect either', [2, 3], { made: 1, dropped: 0 }],
  ])('%s', async (_label, failConnectAt, expected) => {
    const { s, error } = await failedBuild({ failConnectAt });
    expect(error).toBeInstanceOf(Error);
    expect([s.made.length, s.dropped.length]).toEqual([expected.made, expected.dropped]);
    // what is left behind, if anything, carries this run's marker, so the owner can verify it (README)
    if (expected.made === 1 && expected.dropped === 0) expect(s.databases.get(NAME)).toEqual({ oid: s.made[0]!.oid, comment: MARKER });
    invariants(s);
  });

  it('a failed migration: one checked DROP of the run database, decoys untouched', async () => {
    const { s, error } = await failedBuild({ failMigration: true });
    expect((error as Error).message).toContain('prisma migrate deploy failed');
    expect([s.made.length, s.dropped.length, s.databases.has(NAME)]).toEqual([1, 1, false]);
    invariants(s);
    expect(s.open()).toBe(0);
  });

  it.each([
    ['the clean-up cannot ask where it is', 11],
    ['the clean-up cannot read the identity', 12],
    ['the DROP itself is lost', 13],
  ])('the build fails after its identity is complete AND %s: nothing is dropped by that attempt, the database is left, and a later clean-up drops it once', async (_label, cleanupStatement) => {
    const { s, run, error } = await failedBuild({ failQueryAt: [BUILD.length, cleanupStatement] });
    expect((error as Error).message).toContain('the clean-up did not drop the database');
    expect([s.made.length, s.dropped.length, s.databases.has(NAME)]).toEqual([1, 0, true]);
    invariants(s);
    await run.cleanup(); // the teardown that follows: the identity is still complete and still proven by the database
    expect([s.dropped.length, s.databases.has(NAME)]).toEqual([1, false]);
    await run.cleanup(); // and once more: nothing more happens
    expect(s.dropped.length).toBe(1);
    invariants(s);
    expect(s.open()).toBe(0);
  });

  it.each(points)('the process stops at statement %i (%s): no DROP is ever sent, the decoys are untouched, and what is left is a database with this run\'s own name (and its marker once written)', async (k) => {
    const s = server({ decoys: true, hangQueryAt: k });
    const run = createRunDatabase(s.deps);
    void run.create(APPROVED); // it never answers: from here on the process is gone, no code of this run executes again
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(s.queryCount()).toBe(k);
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(s.dropped).toHaveLength(0);
    expect(s.databases.has(NAME)).toBe(k > CREATED_AT);
    expect(s.databases.get(NAME)?.comment ?? null).toBe(k > MARKED_AT ? MARKER : null);
    for (const other of OTHERS) expect(s.databases.get(other)).toEqual({ oid: `d-${other}`, comment: `decoy ${other}` });
  });

  it('a database of the run name that is already there (and every decoy): not connected to, not changed, not dropped, by the build or by the clean-up', async () => {
    const s = server({ existing: true, decoys: true });
    const run = createRunDatabase(s.deps);
    await expect(run.create(APPROVED)).rejects.toThrow(/already exists, so this run STOPPED/);
    await run.cleanup();
    expect(statements(s.log, 'CREATE')).toEqual([]);
    expect(statements(s.log, 'DROP')).toEqual([]);
    expect(s.databases.get(NAME)).toEqual({ oid: '9999', comment: 'made by somebody else' });
    for (const other of OTHERS) expect(s.databases.get(other)).toEqual({ oid: `d-${other}`, comment: `decoy ${other}` });
    expect(s.events.filter((entry) => entry.startsWith('connect')).every((entry) => entry === 'connect postgres')).toBe(true);
    expect(s.open()).toBe(0);
  });

  it('THE RESIDUAL WINDOW, stated: if somebody with the rights replaces the database after the identity was read and before the DROP, that DROP removes the replacement; but the statement names only this run\'s own random name, so nothing else can disappear', async () => {
    const s = server({ decoys: true });
    const run = createRunDatabase(s.deps);
    await run.create(APPROVED);
    s.before.set('DROP DATABASE', () => s.databases.set(NAME, { oid: '7777', comment: 'a replacement made by somebody else' }));
    await run.cleanup();
    expect(s.dropped).toEqual([{ name: NAME, oid: '7777', comment: 'a replacement made by somebody else' }]);
    expect(statements(s.log, 'DROP DATABASE').every((entry) => entry === `postgres: DROP DATABASE ${NAME} WITH (FORCE)`)).toBe(true);
    for (const other of OTHERS) expect(s.databases.get(other)).toEqual({ oid: `d-${other}`, comment: `decoy ${other}` });
  });
});

describe('the set-up as Vitest calls it', () => {
  const keep = { ...process.env };
  const refuseClient = (): never => {
    throw new Error('a database client must not be created in this test');
  };
  let stdout: { text: () => string; restore: () => void } | undefined;
  /** What the set-up prints (its «RC-2 run database: …» lines): captured, so a test can look for an address or a password in it. */
  const captureStdout = () => {
    const chunks: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => (chunks.push(String(chunk)), true)) as never);
    stdout = { text: () => chunks.join(''), restore: () => spy.mockRestore() };
    return stdout;
  };
  /** `pg.Client` answered by the stand-in server of the tests above: the real `connect` of the set-up runs, over a fake wire. */
  const serve = (s: ReturnType<typeof server>) => {
    vi.mocked(Client).mockImplementation(function (options: { connectionString: string }) {
      let session: Session | undefined;
      return {
        connect: async () => {
          session = await s.deps.connect(options.connectionString);
        },
        query: (sql: string, params?: unknown[]) => session!.query(sql, params),
        end: () => session!.end(),
      };
    } as never);
  };
  const hasNone = (text: string, secrets: readonly string[]) => secrets.every((secret) => !text.includes(secret)); // a boolean: a failure never prints the text it searched
  const SECRETS = ['secret-admin-pw', 'secret-app-pw', 'postgresql://'];
  beforeEach(() => {
    vi.mocked(Client).mockReset().mockImplementation(refuseClient as never);
    vi.mocked(execFileSync).mockReset().mockImplementation(() => Buffer.alloc(0));
  });
  afterEach(() => {
    stdout?.restore();
    stdout = undefined;
    for (const key of Object.keys(process.env)) if (!(key in keep)) delete process.env[key];
    Object.assign(process.env, keep);
  });

  it.each([
    ['no target', { CODR_DB_TEST_TARGET: undefined }],
    ['codr_test', { CODR_DB_TEST_TARGET: 'codr_test' }],
    ['a real database', { CODR_DB_TEST_TARGET: 'codr' }],
    ['a list', { CODR_DB_TEST_TARGET: `${NAME},codr_test` }],
    ['an admin address on a real database', { DATABASE_ADMIN_URL: urlOn('codr') }],
  ])('refuses %s BEFORE any client exists and before anything is spawned, and removes the values left over in the shell', async (_name, over) => {
    Object.assign(process.env, GOOD, { TEST_DATABASE_URL: urlOn('codr', 'codr_app'), TEST_DATABASE_ADMIN_URL: urlOn('codr'), TEST_MAINTENANCE_URL: urlOn('postgres') });
    for (const [key, value] of Object.entries(over)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await expect(setup()).rejects.toThrow(DbTargetError);
    expect(Client).not.toHaveBeenCalled();
    expect(execFileSync).not.toHaveBeenCalled();
    expect(process.env.TEST_DATABASE_URL).toBeUndefined();
    expect(process.env.TEST_DATABASE_ADMIN_URL).toBeUndefined();
    expect(process.env.TEST_MAINTENANCE_URL).toBeUndefined();
  });

  it('an approved run: creates its database, gives the test workers ONLY its addresses, gives Prisma its one address and the allow-list, and the teardown drops it once', async () => {
    const s = server();
    serve(s);
    const out = captureStdout();
    Object.assign(process.env, GOOD, { PGPASSWORD: 'leaky-pg-password', NODE_OPTIONS: '--leaky-option', MY_OTHER_SECRET: 'leaky-secret', TEST_DATABASE_URL: urlOn('codr', 'codr_app') });
    const teardown = await setup();

    // what the workers inherit: the run database's addresses and its name, and no address of the maintenance database
    expect(process.env.DATABASE_URL).toBeUndefined();
    expect(process.env.DATABASE_ADMIN_URL).toBeUndefined();
    expect(process.env.TEST_MAINTENANCE_URL).toBeUndefined();
    expect(process.env.CODR_DB_TEST_TARGET).toBe(NAME);
    expect(process.env.TEST_DATABASE_ADMIN_URL).toBe(urlOn(NAME));
    expect(process.env.TEST_DATABASE_URL).toBe(urlOn(NAME, 'codr_app', 'secret-app-pw'));

    // what Prisma gets: the deploy command only, from the folder of the API, one address, the operating system's variables
    expect(execFileSync).toHaveBeenCalledTimes(1);
    const [file, args, options] = vi.mocked(execFileSync).mock.calls[0] as unknown as [string, string[], { cwd: string; env: Record<string, string> }];
    expect(file).toBe(process.execPath);
    expect(args).toEqual(['node_modules/prisma/build/index.js', 'migrate', 'deploy']);
    expect(existsSync(join(options.cwd, 'prisma.config.ts'))).toBe(true);
    expect(existsSync(join(options.cwd, args[0]!))).toBe(true);
    expect(options.env.DATABASE_ADMIN_URL).toBe(urlOn(NAME));
    const allowed = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'DATABASE_ADMIN_URL']);
    expect(Object.keys(options.env).filter((key) => !allowed.has(key.toUpperCase()))).toEqual([]);

    // the teardown: one DROP, of the database this run created
    expect(s.databases.has(NAME)).toBe(true);
    await teardown();
    expect(statements(s.log, 'DROP')).toEqual([`postgres: DROP DATABASE ${NAME} WITH (FORCE)`]);
    expect(s.databases.has(NAME)).toBe(false);
    expect(out.text()).toContain('CREATED by this run');
    expect(hasNone(out.text(), SECRETS)).toBe(true);
  });

  it('a failed migration: the one checked DROP runs, nothing is left, and neither the error nor the output holds an address or a password; the set-up can start again', async () => {
    const s = server();
    serve(s);
    const out = captureStdout();
    Object.assign(process.env, GOOD);
    vi.mocked(execFileSync).mockImplementationOnce(((_file: string, _args: string[], opts: { env: Record<string, string> }) => {
      throw Object.assign(new Error('Command failed'), { status: 1, stderr: Buffer.from(`P1000: authentication failed for ${opts.env.DATABASE_ADMIN_URL}\nthe password is secret-admin-pw`) });
    }) as never);
    const error = await setup().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RunDatabaseError);
    expect((error as Error).message).toContain('prisma migrate deploy failed (exit status 1)');
    expect(hasNone((error as Error).message + String((error as Error).stack), SECRETS)).toBe(true);
    expect(hasNone(out.text(), SECRETS)).toBe(true);
    expect(statements(s.log, 'DROP')).toEqual([`postgres: DROP DATABASE ${NAME} WITH (FORCE)`]);
    expect(s.databases.has(NAME)).toBe(false);
    expect(process.env.TEST_DATABASE_URL).toBeUndefined();
    // a failure does not leave the set-up «already active»: a new run in this process, properly approved again, builds and drops its database
    Object.assign(process.env, GOOD);
    const again = await setup();
    await again();
    expect(statements(s.log, 'DROP')).toHaveLength(2);
  });

  it('an error from the driver that carries the address or the password is cleaned before it leaves the set-up; nothing was created, so nothing is dropped', async () => {
    const sent: string[] = [];
    captureStdout();
    vi.mocked(Client).mockImplementation(function (options: { connectionString: string }) {
      return {
        connect: async () => {
          throw new Error(`cannot connect with ${options.connectionString} (the password is secret-admin-pw)`);
        },
        query: async (sql: string) => (sent.push(sql), { rows: [] }),
        end: async () => undefined,
      };
    } as never);
    Object.assign(process.env, GOOD);
    const error = await setup().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RunDatabaseError);
    expect((error as Error).message).toContain('cannot connect with [address] (the password is [redacted])');
    expect(hasNone((error as Error).message + String((error as Error).stack), SECRETS)).toBe(true);
    expect(sent).toEqual([]);
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('withoutSecrets passes on an error that has nothing to take out (the same object) and a value that is not an error', () => {
    const plain = new RunDatabaseError('nothing to hide');
    expect(withoutSecrets(plain, [GOOD.DATABASE_ADMIN_URL!, GOOD.DATABASE_URL!])).toBe(plain);
    expect(withoutSecrets('a string', [GOOD.DATABASE_ADMIN_URL!])).toBe('a string');
    const cleaned = withoutSecrets(new Error(`${GOOD.DATABASE_URL!} and secret-app-pw and ${encodeURIComponent('secret-app-pw')}`), [GOOD.DATABASE_ADMIN_URL!, GOOD.DATABASE_URL!]) as Error;
    expect(cleaned).toBeInstanceOf(RunDatabaseError);
    expect(hasNone(cleaned.message, SECRETS)).toBe(true);
  });
});

describe('what the source itself must not do', () => {
  const code = (file: string): string => readFileSync(join(process.cwd(), file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const SETUP = 'src/test/dbRunSetup.ts';
  const DB_TEST = 'src/delivery/reviewLink.api.db.test.ts';

  it('dbRunSetup.ts never uses IF EXISTS, creates once, drops once, and creates only after looking at pg_database', () => {
    const source = code(SETUP);
    expect(source).not.toMatch(/IF\s+(NOT\s+)?EXISTS/i);
    expect(source.match(/CREATE\s+DATABASE/g)).toHaveLength(1);
    expect(source.match(/DROP\s+DATABASE/g)).toHaveLength(1);
    expect(source.indexOf('select 1 from pg_database where datname')).toBeGreaterThan(-1);
    expect(source.indexOf('select 1 from pg_database where datname')).toBeLessThan(source.indexOf('CREATE DATABASE'));
  });

  it('the DROP sits in dropOwn, after the identity read and its comparison, with no other await in between', () => {
    const source = code(SETUP);
    const start = source.indexOf('export async function dropOwn');
    const end = source.indexOf('\n}\n', start);
    const body = source.slice(start, end);
    expect(source.indexOf('DROP DATABASE')).toBeGreaterThan(start);
    expect(source.indexOf('DROP DATABASE')).toBeLessThan(end);
    expect(body.match(/\bawait\b/g)).toHaveLength(2); // the identity read, and the DROP
    expect(body.indexOf('IDENTITY_SQL')).toBeLessThan(body.indexOf('sameRun('));
    expect(body.indexOf('sameRun(')).toBeLessThan(body.indexOf('DROP DATABASE'));
    // between the comparison and the DROP the only await is the DROP's own, right in front of its statement
    const between = body.slice(body.indexOf('sameRun('), body.indexOf('DROP DATABASE'));
    expect(between.match(/\bawait\b/g)).toHaveLength(1);
    expect(between.trimEnd().endsWith('await query(`')).toBe(true);
  });

  it('creation and clean-up take their turns on one queue', () => {
    const source = code(SETUP);
    expect(source).toContain('const create = (approved: ApprovedRun): Promise<RunUrls> =>\n    exclusive(');
    expect(source).toContain('const cleanup = (): Promise<void> => exclusive(cleanupNow);');
  });

  it('the databases of the owner are named once, in the list that forbids them, and in no statement', () => {
    const source = code(SETUP);
    for (const never of ['codr_demo', 'codr_w2', 'codr_rc1_migration', 'codr_test']) expect(source.match(new RegExp(never, 'g')), never).toHaveLength(1);
  });

  it('Prisma gets the deploy command only, the allow-listed environment, and no .env', () => {
    const source = code(SETUP);
    expect(source).toContain("['node_modules/prisma/build/index.js', 'migrate', 'deploy']");
    expect(source).toContain('prismaChildEnv(process.env, adminUrl)');
    expect(source).not.toMatch(/'(dev|reset|push|status|resolve|diff|db)'|--env-file|--schema|['"`]\.env|dotenv/);
    expect(source).not.toMatch(/process\.env\.(DATABASE_URL|DATABASE_ADMIN_URL|TEST_MAINTENANCE_URL)\s*=/);
  });

  it('the test file reads only the two addresses of the run database and the name of the run, and cannot reach another database', () => {
    const source = code(DB_TEST);
    expect([...new Set([...source.matchAll(/must\('([A-Z_]+)'\)/g)].map((m) => m[1]))].sort()).toEqual(['TEST_DATABASE_ADMIN_URL', 'TEST_DATABASE_URL']);
    expect([...new Set([...source.matchAll(/process\.env\b(?:\.|\[')([A-Z_]+)/g)].map((m) => m[1]))].sort()).toEqual(['CODR_DB_TEST_TARGET']);
    expect(source).not.toMatch(/codr_demo|codr_w2|codr_rc1_migration|codr_test|postgresql:\/\/|127\.0\.0\.1/);
    expect(source).not.toMatch(/DROP\s+DATABASE|CREATE\s+DATABASE|dblink|postgres_fdw|\\connect|\\c\s/i);
    expect(source).toContain('current_database()');
    expect(source).not.toMatch(/\bconsole\./); // the addresses it reads (with the admin password in one of them) are never printed
  });

  it('the test file looks for the database addresses and passwords in its logs and answers through a helper that returns a boolean, so a failed assertion cannot print them', () => {
    const source = code(DB_TEST);
    expect(source).toContain('const leaksDatabaseSecret');
    expect(source.match(/leaksDatabaseSecret\(/g)!.length).toBeGreaterThanOrEqual(3); // its uses on the logs and the answers
  });
});
