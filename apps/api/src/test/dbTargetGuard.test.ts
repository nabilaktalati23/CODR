import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Client, Pool } from 'pg';
import { ALLOWED_TARGETS, approveScratchDatabase, assertApprovedDbTarget, assertMaintenanceConnection, DbTargetError, MAINTENANCE_VARIABLE, prismaChildEnv, REAL_DATABASES, type DbTargetEnv, type QueryRows } from './dbTargetGuard.js';

/* The database target guard, tried WITHOUT a database (default vitest config, no `.env`): `pg` is replaced by a stub, so a constructed `Client` or `Pool`
   would be seen. Every refusal must happen BEFORE any connection object exists, and no message may carry a password or a URL. */
vi.mock('pg', () => {
  const Client = vi.fn();
  const Pool = vi.fn();
  return { Client, Pool, default: { Client, Pool } };
});

const ADMIN_PASSWORD = 'secret-admin-pw';
const APP_PASSWORD = 'secret-app-pw';
const urlOn = (database: string, user = 'codr_admin', password = ADMIN_PASSWORD) => `postgresql://${user}:${password}@127.0.0.1:5432/${database}`;
const GOOD: DbTargetEnv = {
  CODR_DB_TEST_TARGET: 'codr_test',
  DATABASE_ADMIN_URL: urlOn('postgres'),
  DATABASE_URL: urlOn('postgres', 'codr_app', APP_PASSWORD),
};
const without = (name: string): DbTargetEnv => Object.fromEntries(Object.entries(GOOD).filter(([key]) => key !== name));
const withValue = (name: string, value: string): DbTargetEnv => ({ ...GOOD, [name]: value });

function refusal(env: DbTargetEnv, needed?: string): string {
  try {
    assertApprovedDbTarget(env, needed);
  } catch (error) {
    expect(error).toBeInstanceOf(DbTargetError);
    return (error as Error).message;
  }
  throw new Error('the guard accepted a target it must refuse');
}

beforeEach(() => {
  vi.mocked(Client).mockClear();
  vi.mocked(Pool).mockClear();
});

describe('the approved run', () => {
  it('accepts exactly the approved shape and hands back the two URLs untouched', () => {
    const accepted = assertApprovedDbTarget(GOOD, 'codr_test');
    expect(accepted).toEqual({ approved: ['codr_test'], adminUrl: GOOD.DATABASE_ADMIN_URL, appUrl: GOOD.DATABASE_URL });
  });

  it('accepts several throw-away databases in one run, each one named, and `localhost` or `[::1]` as the host', () => {
    const env = { ...GOOD, CODR_DB_TEST_TARGET: 'codr_test, codr_rc1_migration,codr_ua3_migration', DATABASE_ADMIN_URL: 'postgresql://a:b@localhost:5432/postgres', DATABASE_URL: 'postgres://a:b@[::1]:5432/postgres' };
    expect(assertApprovedDbTarget(env, 'codr_rc1_migration').approved).toEqual(['codr_test', 'codr_rc1_migration', 'codr_ua3_migration']);
  });

  it('allows only throw-away names, and none of the real databases', () => {
    expect([...ALLOWED_TARGETS].sort()).toEqual(['codr_rc1_migration', 'codr_test', 'codr_ua3_migration']);
    for (const real of REAL_DATABASES) expect(ALLOWED_TARGETS).not.toContain(real);
    expect([...REAL_DATABASES].sort()).toEqual(['codr', 'codr_demo', 'codr_w2']);
  });

  it('never touches pg while accepting (the guard has no connection code at all)', () => {
    assertApprovedDbTarget(GOOD, 'codr_test');
    expect(Client).not.toHaveBeenCalled();
    expect(Pool).not.toHaveBeenCalled();
  });
});

describe('refusals (every one happens before any Client or Pool exists)', () => {
  const cases: Array<[string, DbTargetEnv, string?]> = [
    ['no CODR_DB_TEST_TARGET at all (the default `npm run test:db`, which loads .env and points at `codr`)', without('CODR_DB_TEST_TARGET')],
    ['an empty CODR_DB_TEST_TARGET', withValue('CODR_DB_TEST_TARGET', '  ')],
    ['the real database `codr` as the target', withValue('CODR_DB_TEST_TARGET', 'codr')],
    ['the real database `codr_demo` as the target', withValue('CODR_DB_TEST_TARGET', 'codr_demo')],
    ['the real database `codr_w2` as the target', withValue('CODR_DB_TEST_TARGET', 'codr_w2')],
    ['a real database hidden in a list', withValue('CODR_DB_TEST_TARGET', 'codr_test,codr_demo')],
    ['a target that is not on the approved list', withValue('CODR_DB_TEST_TARGET', 'codr_other')],
    ['an empty entry in the list', withValue('CODR_DB_TEST_TARGET', 'codr_test,')],
    ['the same database twice', withValue('CODR_DB_TEST_TARGET', 'codr_test,codr_test')],
    ['a target that is not even a name (a URL pasted by mistake)', withValue('CODR_DB_TEST_TARGET', urlOn('codr_test'))],
    ['a set-up that would create a database this run was not approved for', GOOD, 'codr_rc1_migration'],
    ['no DATABASE_ADMIN_URL (no fallback to .env or to a constant)', without('DATABASE_ADMIN_URL')],
    ['no DATABASE_URL', without('DATABASE_URL')],
    ['an empty DATABASE_ADMIN_URL', withValue('DATABASE_ADMIN_URL', '')],
    ['an empty DATABASE_URL', withValue('DATABASE_URL', '')],
    ['an admin URL on `codr` (what .env holds)', withValue('DATABASE_ADMIN_URL', urlOn('codr'))],
    ['an admin URL on `codr_demo`', withValue('DATABASE_ADMIN_URL', urlOn('codr_demo'))],
    ['an admin URL on `codr_w2`', withValue('DATABASE_ADMIN_URL', urlOn('codr_w2'))],
    ['an admin URL on `codr_test` (it is the TARGET, never the maintenance database)', withValue('DATABASE_ADMIN_URL', urlOn('codr_test'))],
    ['an admin URL with no database name', withValue('DATABASE_ADMIN_URL', 'postgresql://codr_admin:secret-admin-pw@127.0.0.1:5432')],
    ['an admin URL on some other database', withValue('DATABASE_ADMIN_URL', urlOn('template1'))],
    ['an app URL on `codr`', withValue('DATABASE_URL', urlOn('codr', 'codr_app', APP_PASSWORD))],
    ['an app URL on `codr_demo`', withValue('DATABASE_URL', urlOn('codr_demo', 'codr_app', APP_PASSWORD))],
    ['an app URL on `codr_w2`', withValue('DATABASE_URL', urlOn('codr_w2', 'codr_app', APP_PASSWORD))],
    ['an app URL on `codr_test`', withValue('DATABASE_URL', urlOn('codr_test', 'codr_app', APP_PASSWORD))],
    ['an app URL with no database name', withValue('DATABASE_URL', 'postgresql://codr_app:secret-app-pw@127.0.0.1:5432/')],
    ['a host that is not local', withValue('DATABASE_ADMIN_URL', 'postgresql://codr_admin:secret-admin-pw@10.0.0.5:5432/postgres')],
    ['a remote host name', withValue('DATABASE_URL', 'postgresql://codr_app:secret-app-pw@db.example.com:5432/postgres')],
    ['a port that is not 5432', withValue('DATABASE_ADMIN_URL', 'postgresql://codr_admin:secret-admin-pw@127.0.0.1:5433/postgres')],
    ['no port in the URL (the environment could change it)', withValue('DATABASE_URL', 'postgresql://codr_app:secret-app-pw@127.0.0.1/postgres')],
    ['a query string that could override the host or the database', withValue('DATABASE_ADMIN_URL', 'postgresql://codr_admin:secret-admin-pw@127.0.0.1:5432/postgres?database=codr')],
    ['a fragment', withValue('DATABASE_URL', 'postgresql://codr_app:secret-app-pw@127.0.0.1:5432/postgres#codr')],
    ['a value that is not a URL (and holds something that looks like a password)', withValue('DATABASE_ADMIN_URL', 'not a url secret-admin-pw')],
    ['a URL of another kind of database', withValue('DATABASE_URL', 'mysql://codr_app:secret-app-pw@127.0.0.1:5432/postgres')],
  ];

  it.each(cases)('refuses %s', (_label, env, needed) => {
    const message = refusal(env, needed);
    expect(message).toContain('Nothing was connected to');
    for (const secret of [ADMIN_PASSWORD, APP_PASSWORD, '127.0.0.1:5432', 'postgresql://', 'postgres://']) expect(message, `the message must not carry «${secret}»`).not.toContain(secret);
    expect(Client).not.toHaveBeenCalled();
    expect(Pool).not.toHaveBeenCalled();
  });

  it('says WHAT is wrong in plain words (the name of the variable or database, never a value)', () => {
    expect(refusal(without('CODR_DB_TEST_TARGET'))).toContain('CODR_DB_TEST_TARGET is not set');
    expect(refusal(withValue('DATABASE_ADMIN_URL', urlOn('codr')))).toContain('real database "codr"');
    expect(refusal(withValue('DATABASE_URL', urlOn('codr_test', 'codr_app', APP_PASSWORD)))).toContain('must point at the maintenance database "postgres"');
    expect(refusal(withValue('CODR_DB_TEST_TARGET', 'codr_w2'))).toContain('real database "codr_w2"');
  });
});

describe('the environment handed to `prisma migrate deploy`', () => {
  it('is an allow-list: the operating system\'s variables and the ONE admin URL, nothing else (no DATABASE_URL, no target, no secrets)', () => {
    const child = prismaChildEnv(
      { Path: 'C:\\bin', SystemRoot: 'C:\\Windows', TEMP: 'C:\\tmp', DATABASE_URL: urlOn('codr', 'codr_app'), DATABASE_ADMIN_URL: urlOn('codr'), CODR_DB_TEST_TARGET: 'codr_test', SESSION_SECRET: 'x', NODE_OPTIONS: '--inspect', PGPASSWORD: 'x', PGHOST: 'elsewhere' },
      urlOn('codr_test'),
    );
    expect(Object.keys(child).sort()).toEqual(['DATABASE_ADMIN_URL', 'Path', 'SystemRoot', 'TEMP']);
    expect(child.DATABASE_ADMIN_URL).toBe(urlOn('codr_test'));
    expect(child.Path).toBe('C:\\bin'); // the original spelling is kept
  });

  it('never invents a value for a variable that is not there', () => {
    expect(prismaChildEnv({}, urlOn('codr_test'))).toEqual({ DATABASE_ADMIN_URL: urlOn('codr_test') });
  });
});

/* RC-1 review F2/F3: a migration trial reaches the maintenance database through ITS OWN variable, with no fallback, and checks the connection before any DROP / CREATE. */
describe('the maintenance connection of a migration trial (F2)', () => {
  const TRIAL: DbTargetEnv = { ...GOOD, CODR_DB_TEST_TARGET: 'codr_rc1_migration', [MAINTENANCE_VARIABLE]: GOOD.DATABASE_ADMIN_URL };
  const trialWithout = (name: string): DbTargetEnv => Object.fromEntries(Object.entries(TRIAL).filter(([key]) => key !== name));
  const trialWith = (name: string, value: string): DbTargetEnv => ({ ...TRIAL, [name]: value });

  it('accepts exactly the approved shape, and puts the scratch database name into ITS OWN url only (the maintenance url is handed back untouched)', () => {
    const accepted = approveScratchDatabase(TRIAL, 'codr_rc1_migration');
    expect(accepted.approved).toEqual(['codr_rc1_migration']);
    expect(accepted.maintenanceUrl).toBe(GOOD.DATABASE_ADMIN_URL);
    expect(new URL(accepted.maintenanceUrl).pathname).toBe('/postgres');
    expect(new URL(accepted.scratchUrl).pathname).toBe('/codr_rc1_migration');
    expect(Client).not.toHaveBeenCalled();
    expect(Pool).not.toHaveBeenCalled();
  });

  const refusals: Array<[string, DbTargetEnv, string]> = [
    ['no TEST_MAINTENANCE_URL, although DATABASE_ADMIN_URL and DATABASE_URL are perfect (NO fallback to either)', trialWithout(MAINTENANCE_VARIABLE), 'codr_rc1_migration'],
    ['an empty TEST_MAINTENANCE_URL', trialWith(MAINTENANCE_VARIABLE, ''), 'codr_rc1_migration'],
    ['a TEST_MAINTENANCE_URL on the real database `codr`', trialWith(MAINTENANCE_VARIABLE, urlOn('codr')), 'codr_rc1_migration'],
    ['a TEST_MAINTENANCE_URL on `codr_test` (the main suite\'s database, never the maintenance one)', trialWith(MAINTENANCE_VARIABLE, urlOn('codr_test')), 'codr_rc1_migration'],
    ['a TEST_MAINTENANCE_URL that is not local', trialWith(MAINTENANCE_VARIABLE, 'postgresql://codr_admin:secret-admin-pw@10.0.0.5:5432/postgres'), 'codr_rc1_migration'],
    ['a TEST_MAINTENANCE_URL with a query string', trialWith(MAINTENANCE_VARIABLE, `${urlOn('postgres')}?host=elsewhere`), 'codr_rc1_migration'],
    ['a well-formed TEST_MAINTENANCE_URL that is NOT the approved DATABASE_ADMIN_URL (another password, so another login)', trialWith(MAINTENANCE_VARIABLE, urlOn('postgres', 'codr_admin', 'another-password')), 'codr_rc1_migration'],
    ['a TEST_MAINTENANCE_URL on `postgres` while DATABASE_ADMIN_URL is missing (the approval itself is missing)', trialWithout('DATABASE_ADMIN_URL'), 'codr_rc1_migration'],
    ['a scratch database this run was not approved for', trialWith('CODR_DB_TEST_TARGET', 'codr_ua3_migration'), 'codr_rc1_migration'],
    ['a scratch database that is a real one', TRIAL, 'codr_demo'],
    ['a scratch database that is not on the approved list at all', trialWith('CODR_DB_TEST_TARGET', 'codr_rc1_migration'), 'codr_other'],
  ];

  it.each(refusals)('refuses %s, before any Client or Pool exists, and without a password in the message', (_label, env, scratch) => {
    const message = (() => {
      try {
        approveScratchDatabase(env, scratch);
      } catch (error) {
        expect(error).toBeInstanceOf(DbTargetError);
        return (error as Error).message;
      }
      throw new Error('the guard accepted a maintenance connection it must refuse');
    })();
    for (const secret of [ADMIN_PASSWORD, APP_PASSWORD, 'another-password', '127.0.0.1:5432', '10.0.0.5', 'postgresql://']) expect(message, `the message must not carry «${secret}»`).not.toContain(secret);
    expect(Client).not.toHaveBeenCalled();
    expect(Pool).not.toHaveBeenCalled();
  });

  it('says that there is no fallback, in plain words', () => {
    expect(() => approveScratchDatabase(trialWithout(MAINTENANCE_VARIABLE), 'codr_rc1_migration')).toThrow(/TEST_MAINTENANCE_URL is not set; there is no fallback to DATABASE_ADMIN_URL/);
  });
});

describe('the second defence before any CREATE / DROP DATABASE (F3)', () => {
  const on = (database: unknown): QueryRows => vi.fn(async (sql: string) => ({ rows: [{ name: database, sql }] }));
  const APPROVED = ['codr_test', 'codr_rc1_migration'];

  it('lets a connection that really is on `postgres` go on, for an approved throw-away database, after asking which database it is on', async () => {
    const query = on('postgres');
    await expect(assertMaintenanceConnection(query, 'codr_rc1_migration', APPROVED)).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
    expect(vi.mocked(query).mock.calls[0]![0]).toBe('select current_database() as name');
  });

  it.each([
    ['a connection on the real database `codr`', on('codr'), 'codr_rc1_migration'],
    ['a connection on `codr_demo`', on('codr_demo'), 'codr_rc1_migration'],
    ['a connection on `codr_test` (the throw-away database itself, not the maintenance one)', on('codr_test'), 'codr_rc1_migration'],
    ['a connection on another database', on('template1'), 'codr_rc1_migration'],
    ['an answer that is not a name', on(null), 'codr_rc1_migration'],
    ['no row at all', vi.fn(async () => ({ rows: [] })) as QueryRows, 'codr_rc1_migration'],
    ['a query that fails', vi.fn(async () => Promise.reject(new Error('secret-admin-pw leaked by the driver'))) as QueryRows, 'codr_rc1_migration'],
  ])('refuses %s (nothing is dropped or created)', async (_label, query, target) => {
    const error = await assertMaintenanceConnection(query, target, APPROVED).then(
      () => undefined,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(DbTargetError);
    expect((error as Error).message).toContain('Nothing was dropped or created');
    expect((error as Error).message, 'the message must carry no value the driver reported').not.toContain('secret-admin-pw');
  });

  it.each([
    ['a real database as the target', 'codr_demo'],
    ['a target that is not on the allowed list', 'codr_other'],
    ['a target this run was not approved for', 'codr_ua3_migration'],
  ])('refuses %s BEFORE it even asks the connection anything', async (_label, target) => {
    const query = on('postgres');
    await expect(assertMaintenanceConnection(query, target, APPROVED)).rejects.toBeInstanceOf(DbTargetError);
    expect(query).not.toHaveBeenCalled();
  });
});

/* The three places that create or drop a database take the maintenance connection from the guard only. A file reading (a copy of) it by hand would be a way around it. */
describe('no way around the guard in the set-up and the migration trials (F2: no fallback)', () => {
  const code = (file: string): string => readFileSync(join(process.cwd(), file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1'); // comments removed: only code is judged
  const TRIALS = ['src/db/emailMigration.db.test.ts', 'src/db/reviewLinkMigration.db.test.ts'];

  it.each([...TRIALS, 'src/test/dbGlobalSetup.ts'])('%s never reads DATABASE_URL or DATABASE_ADMIN_URL by itself', (file) => {
    expect(code(file)).not.toMatch(/process\.env\s*(\.\s*DATABASE_|\[\s*['"`]DATABASE_)/);
    expect(code(file)).not.toMatch(/must\(\s*['"`](DATABASE_|TEST_DATABASE_)/);
  });

  it.each(TRIALS)('%s reaches the maintenance database through the guard (approveScratchDatabase) and checks it before any DROP / CREATE; it uses none of the main suite\'s variables', (file) => {
    const source = code(file);
    expect(source).not.toMatch(/TEST_DATABASE_ADMIN_URL|TEST_DATABASE_URL/);
    expect(source.match(/approveScratchDatabase\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2); // set-up and clean-up
    expect(source.match(/assertMaintenanceConnection\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source.indexOf('assertMaintenanceConnection(')).toBeLessThan(source.indexOf('DROP DATABASE'));
    expect(source.indexOf('approveScratchDatabase(')).toBeLessThan(source.indexOf('new Client('));
  });

  it('the set-up hands the maintenance connection down in its own variable, and deletes (never reuses) the main suite\'s variables when `codr_test` is not built', () => {
    const source = code('src/test/dbGlobalSetup.ts');
    expect(source).toContain('process.env[MAINTENANCE_VARIABLE] = adminUrl');
    expect(source).toContain('delete process.env.TEST_DATABASE_ADMIN_URL');
    expect(source).toContain('delete process.env.TEST_DATABASE_URL');
    expect(source.match(/assertMaintenanceConnection\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2); // before the DROP of the set-up and before the DROP of the clean-up
    expect(source.indexOf('delete process.env.TEST_DATABASE_ADMIN_URL')).toBeLessThan(source.indexOf('new Client('));
  });

  it('the RC-1 trial never drops a database that was there before: no IF EXISTS on a DROP, CREATE only after a look at pg_database, DROP only after the identity (oid and comment) of what THIS run created is checked, and nothing is dropped when this run created nothing', () => {
    const source = code('src/db/reviewLinkMigration.db.test.ts');
    const at = (text: string) => source.indexOf(text);
    expect(source).not.toMatch(/DROP\s+DATABASE\s+IF\s+EXISTS/i);
    expect(source.match(/CREATE\s+DATABASE/gi)?.length ?? 0, 'exactly one CREATE DATABASE').toBe(1);
    expect(source.match(/DROP\s+DATABASE/gi)?.length ?? 0, 'exactly one DROP DATABASE').toBe(1);
    expect(at('from pg_database where datname = $1')).toBeGreaterThan(-1);
    expect(at('from pg_database where datname = $1'), 'it looks before it creates').toBeLessThan(at('CREATE DATABASE'));
    expect(at('created = {}'), 'it owns the database only after its own CREATE').toBeGreaterThan(at('CREATE DATABASE'));
    expect(at('if (!created)'), 'nothing created, nothing dropped').toBeLessThan(at('DROP DATABASE'));
    expect(at("shobj_description(oid, 'pg_database')"), 'the comment is read before the DROP').toBeLessThan(at('DROP DATABASE'));
    expect(at('row.oid !== created.oid'), 'the oid is compared before the DROP').toBeLessThan(at('DROP DATABASE'));
    expect(at('row.comment !== MARKER'), 'the run id in the comment is compared before the DROP').toBeLessThan(at('DROP DATABASE'));
  });
});
