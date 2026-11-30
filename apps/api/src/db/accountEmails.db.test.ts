import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* UA-3: ONE e-mail = ONE account across `users` AND `platform_admins`, enforced by the DATABASE (the `account_emails` registry, PRIMARY KEY (email), kept in
   step by SECURITY DEFINER triggers). Runs against the real PostgreSQL (npm run test:db), on the throw-away codr_test database only. Rows are never cleaned up
   between tests, so every test uses its own addresses. No test prints an address: a failure message names what was checked, never the address. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let app: Pool;
let adminRole: string;
beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 24 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  adminRole = (await admin.query<{ role: string }>('select current_user as role')).rows[0]!.role;
});
afterAll(async () => {
  await admin.end();
  await app.end();
});

type PgError = { code?: string; constraint?: string; message: string; detail?: string; hint?: string; where?: string };
async function refused(work: Promise<unknown>): Promise<PgError> {
  try {
    await work;
  } catch (error) {
    return error as PgError;
  }
  throw new Error('the database accepted a statement it must refuse');
}
/** True when the error carries the address anywhere (message, detail, hint, context). */
const leaks = (error: PgError, address: string) => JSON.stringify([error.message, error.detail, error.hint, error.where]).includes(address);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const email = () => `u-${randomUUID()}@uniq.example`;
const PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$not-a-real-hash'; // placeholder text only, no real credential

/** The pool and a checked-out client take the same statements; the cast only settles TypeScript's view of the two overload sets. */
type Db = Pool | PoolClient;
async function company(status = 'active', db: Db = admin): Promise<string> {
  const { rows } = await (db as Pool).query<{ id: string }>(
    `insert into companies (name, status, subscription_start, subscription_end, seat_cap, language) values ('Uniq Co', $1::company_status, '2026-01-01', '2027-01-01', 5, 'tr') returning id`,
    [status],
  );
  return rows[0]!.id;
}
const insertUser = (companyId: string, address: string, state = 'invited', db: Db = admin) =>
  (db as Pool).query<{ id: string }>(
    `insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, 'Uniq User', 'developer', $3::account_state, $4) returning id`,
    [companyId, address, state, state === 'active' ? PASSWORD_HASH : null],
  );
const insertAdmin = (address: string, db: Db = admin) =>
  (db as Pool).query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Uniq Admin', 'active', $2) returning id`, [address, PASSWORD_HASH]);
const registryRows = async (address: string) => (await admin.query<{ kind: string; account_id: string }>(`select kind::text, account_id from account_emails where email = $1`, [address])).rows;

type AppCtx = { scope: string; company?: string; actor?: string };
/** Runs `work` as the LIMITED application role inside one transaction, under a context (nothing works for it without one). */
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

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the registry itself: shape, privileges, functions and triggers', () => {
  it('is a table owned by the admin role, with row-level security ENABLED and FORCED and one deny-everything policy for codr_app only', async () => {
    const table = await admin.query<{ owner: string; rls: boolean; forced: boolean }>(
      `select pg_get_userbyid(c.relowner) as owner, c.relrowsecurity as rls, c.relforcerowsecurity as forced from pg_class c where c.oid = 'public.account_emails'::regclass`,
    );
    expect(table.rows[0]).toEqual({ owner: adminRole, rls: true, forced: true });
    const policies = await admin.query<{ policyname: string; cmd: string; roles: string[]; qual: string; with_check: string }>(
      `select policyname, cmd, roles::text[] as roles, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'account_emails'`,
    );
    expect(policies.rows).toHaveLength(1);
    expect(policies.rows[0]).toMatchObject({ cmd: 'ALL', roles: ['codr_app'], qual: 'false', with_check: 'false' });
  });

  it('gives the application role (and PUBLIC) no privilege at all on it, not even SELECT', async () => {
    for (const verb of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      for (const who of ['codr_app', 'public']) {
        const { rows } = await admin.query<{ ok: boolean }>(`select has_table_privilege($1, 'public.account_emails', $2) as ok`, [who, verb]);
        expect(rows[0]!.ok, `${who} ${verb}`).toBe(false);
      }
    }
  });

  it('has the primary key on the e-mail, one row per account, and only lower-case addresses', async () => {
    const { rows } = await admin.query<{ conname: string; contype: string; def: string }>(
      `select conname, contype::text, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.account_emails'::regclass order by conname`,
    );
    expect(rows.map((r) => `${r.conname}:${r.contype}`)).toEqual(['account_emails_account_key:u', 'account_emails_lowercase:c', 'account_emails_pkey:p']);
    expect(rows.find((r) => r.conname === 'account_emails_pkey')!.def).toBe('PRIMARY KEY (email)');
    expect(rows.find((r) => r.conname === 'account_emails_account_key')!.def).toBe('UNIQUE (kind, account_id)');
    const error = await refused(admin.query(`insert into account_emails (email, kind, account_id) values ('Upper@Case.Example', 'user', $1)`, [randomUUID()]));
    expect(error.constraint).toBe('account_emails_lowercase');
  });

  it('is maintained by SECURITY DEFINER functions with a fixed search_path, owned by the admin role and executable by nobody else', async () => {
    const { rows } = await admin.query<{ proname: string; owner: string; prosecdef: boolean; proconfig: string[] | null; public_exec: boolean; app_exec: boolean }>(
      `select p.proname, pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proconfig,
              has_function_privilege('public', p.oid, 'execute') as public_exec, has_function_privilege('codr_app', p.oid, 'execute') as app_exec
         from pg_proc p where p.proname in ('account_email_claim', 'account_email_release_all') order by 1`,
    );
    expect(rows.map((r) => r.proname)).toEqual(['account_email_claim', 'account_email_release_all']);
    for (const row of rows) {
      expect(row.owner, row.proname).toBe(adminRole);
      expect(row.prosecdef, row.proname).toBe(true);
      expect(row.proconfig?.join(' '), row.proname).toContain('search_path=pg_catalog, public');
      expect(row.public_exec, `${row.proname} PUBLIC`).toBe(false);
      expect(row.app_exec, `${row.proname} codr_app`).toBe(false);
    }
  });

  it('has the insert / update-of-e-mail / delete / truncate triggers on BOTH account tables, all AFTER the row is stored', async () => {
    const { rows } = await admin.query<{ tbl: string; tgname: string; def: string }>(
      `select tgrelid::regclass::text as tbl, tgname, pg_get_triggerdef(oid) as def from pg_trigger
        where tgrelid in ('users'::regclass, 'platform_admins'::regclass) and tgname ~ 'email_(claim|release)' order by 1, 2`,
    );
    expect(rows.map((r) => `${r.tbl}.${r.tgname}`)).toEqual([
      'platform_admins.admins_email_claim_del',
      'platform_admins.admins_email_claim_ins',
      'platform_admins.admins_email_claim_upd',
      'platform_admins.admins_email_release_all',
      'users.users_email_claim_del',
      'users.users_email_claim_ins',
      'users.users_email_claim_upd',
      'users.users_email_release_all',
    ]);
    for (const row of rows) expect(row.def, row.tgname).toContain(' AFTER ');
    expect(rows.find((r) => r.tgname === 'users_email_claim_upd')!.def).toContain('UPDATE OF email');
    expect(rows.find((r) => r.tgname === 'users_email_claim_ins')!.def).toContain("account_email_claim('user')");
    expect(rows.find((r) => r.tgname === 'admins_email_claim_ins')!.def).toContain("account_email_claim('platform_admin')");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('one e-mail = one account, across BOTH tables', () => {
  it('refuses a company user whose address belongs to a platform administrator, and the answer reveals nothing', async () => {
    const address = email();
    await insertAdmin(address);
    const error = await refused(insertUser(await company(), address));
    expect(error.code).toBe('23505');
    expect(error.message).toBe('email_unavailable');
    expect(error.constraint).toBe('account_emails_pkey');
    expect(leaks(error, address)).toBe(false);
    expect((await registryRows(address)).map((r) => r.kind)).toEqual(['platform_admin']); // the first account keeps it
    expect((await admin.query(`select 1 from users where email = $1`, [address])).rowCount).toBe(0); // and the refused row does not exist
  });

  it('refuses a platform administrator whose address belongs to a company user, and the answer reveals nothing', async () => {
    const address = email();
    await insertUser(await company(), address);
    const error = await refused(insertAdmin(address));
    expect(error.code).toBe('23505');
    expect(error.message).toBe('email_unavailable');
    expect(error.constraint).toBe('account_emails_pkey');
    expect(leaks(error, address)).toBe(false);
    expect((await registryRows(address)).map((r) => r.kind)).toEqual(['user']);
    expect((await admin.query(`select 1 from platform_admins where email = $1`, [address])).rowCount).toBe(0);
  });

  it('gives the SAME answer whatever the reason (a user in another company, the same company, or a platform administrator)', async () => {
    const a = email();
    const b = email();
    const c = email();
    const companyOne = await company();
    await insertUser(companyOne, a);
    await insertUser(await company(), b);
    await insertAdmin(c);
    const answers = await Promise.all([refused(insertAdmin(a)), refused(insertAdmin(b)), refused(insertUser(companyOne, c))]);
    for (const error of answers) expect([error.code, error.message, error.constraint]).toEqual(['23505', 'email_unavailable', 'account_emails_pkey']);
  });

  it('the registry\'s refusal carries no DETAIL and no HINT, in both directions and for an address held by a disabled account (UA-3c.2)', async () => {
    const heldByAdmin = email();
    const heldByUser = email();
    const heldByDisabled = email();
    await insertAdmin(heldByAdmin);
    const companyOne = await company();
    await insertUser(companyOne, heldByUser);
    await insertUser(companyOne, heldByDisabled, 'disabled');
    const errors = await Promise.all([refused(insertUser(await company(), heldByAdmin)), refused(insertAdmin(heldByUser)), refused(insertAdmin(heldByDisabled))]);
    for (const error of errors) {
      expect([error.code, error.message, error.constraint]).toEqual(['23505', 'email_unavailable', 'account_emails_pkey']);
      expect(error.detail, 'DETAIL').toBeUndefined();
      expect(error.hint, 'HINT').toBeUndefined();
    }
  });

  it('still stops a duplicate inside one table at that table\'s own index (the existing constraint names are unchanged)', async () => {
    const address = email();
    await insertUser(await company(), address);
    expect((await refused(insertUser(await company(), address))).constraint).toBe('users_email_key');
    const other = email();
    await insertAdmin(other);
    expect((await refused(insertAdmin(other))).constraint).toBe('platform_admins_email_key');
  });

  it('keeps the address reserved for a DISABLED account and for an account of a FROZEN company', async () => {
    const disabled = email();
    await insertUser(await company(), disabled, 'disabled');
    expect((await refused(insertAdmin(disabled))).message).toBe('email_unavailable');

    const frozen = email();
    await insertUser(await company('frozen'), frozen);
    expect((await refused(insertAdmin(frozen))).message).toBe('email_unavailable');

    const expired = email();
    await insertUser(await company('expired'), expired);
    expect((await refused(insertAdmin(expired))).message).toBe('email_unavailable');
  });

  it('releases an address only when the account ROW is deleted', async () => {
    const address = email();
    const { rows } = await insertUser(await company(), address);
    await admin.query(`update users set state = 'disabled' where id = $1`, [rows[0]!.id]);
    expect((await refused(insertAdmin(address))).message).toBe('email_unavailable'); // disabling does not free it
    await admin.query(`delete from users where id = $1`, [rows[0]!.id]);
    expect(await registryRows(address)).toEqual([]);
    await expect(insertAdmin(address)).resolves.toBeTruthy(); // now it is free, for the other kind too
    expect((await registryRows(address)).map((r) => r.kind)).toEqual(['platform_admin']);
  });

  it('moves the reservation when an e-mail is changed, and refuses a change to an address that is taken (the row stays as it was)', async () => {
    const first = email();
    const second = email();
    const taken = email();
    const { rows } = await insertUser(await company(), first);
    const id = rows[0]!.id;
    await insertAdmin(taken);

    await admin.query(`update users set email = $1 where id = $2`, [second, id]);
    expect(await registryRows(first)).toEqual([]);
    expect((await registryRows(second)).map((r) => r.account_id)).toEqual([id]);
    await expect(insertAdmin(first)).resolves.toBeTruthy(); // the old address is free again

    const error = await refused(admin.query(`update users set email = $1 where id = $2`, [taken, id]));
    expect([error.code, error.message]).toEqual(['23505', 'email_unavailable']);
    expect(leaks(error, taken)).toBe(false);
    expect((await admin.query<{ email: string }>(`select email from users where id = $1`, [id])).rows[0]!.email).toBe(second); // unchanged
    expect((await registryRows(second)).map((r) => r.account_id)).toEqual([id]); // and so is the registry

    await admin.query(`update users set email = $1 where id = $2`, [second, id]); // «changing» to the same address is a no-op
    expect((await registryRows(second)).map((r) => r.account_id)).toEqual([id]);
  });

  it('also follows a platform administrator\'s change of address, in both directions', async () => {
    const before = email();
    const after = email();
    const userAddress = email();
    const { rows } = await insertAdmin(before);
    await insertUser(await company(), userAddress);
    await admin.query(`update platform_admins set email = $1 where id = $2`, [after, rows[0]!.id]);
    expect(await registryRows(before)).toEqual([]);
    expect((await registryRows(after)).map((r) => r.kind)).toEqual(['platform_admin']);
    expect((await refused(admin.query(`update platform_admins set email = $1 where id = $2`, [userAddress, rows[0]!.id]))).message).toBe('email_unavailable');
  });

  it('registers an account that has no registry row yet (self-healing), but still refuses an address that is taken', async () => {
    const address = email();
    const taken = email();
    const { rows } = await insertUser(await company(), address);
    await insertAdmin(taken);
    await admin.query(`delete from account_emails where email = $1`, [address]); // simulate a missing row (the administrator role can write the registry)
    const next = email();
    await admin.query(`update users set email = $1 where id = $2`, [next, rows[0]!.id]);
    expect((await registryRows(next)).map((r) => r.account_id)).toEqual([rows[0]!.id]);
    expect((await refused(admin.query(`update users set email = $1 where id = $2`, [taken, rows[0]!.id]))).message).toBe('email_unavailable');
  });

  it('never holds an address that no account has, and every account made by this file is registered under its own address and kind', async () => {
    const userAddress = email();
    const adminAddress = email();
    const u = await insertUser(await company(), userAddress);
    const a = await insertAdmin(adminAddress);
    expect(await registryRows(userAddress)).toEqual([{ kind: 'user', account_id: u.rows[0]!.id }]);
    expect(await registryRows(adminAddress)).toEqual([{ kind: 'platform_admin', account_id: a.rows[0]!.id }]);
    const orphans = await admin.query<{ n: number }>(
      `select count(*)::int as n from account_emails r
        where not exists (select 1 from users u where r.kind = 'user' and u.id = r.account_id and u.email = r.email)
          and not exists (select 1 from platform_admins a where r.kind = 'platform_admin' and a.id = r.account_id and a.email = r.email)`,
    );
    expect(orphans.rows[0]!.n).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('transactions: the step that failed is rolled back, nothing half-done is left', () => {
  it('creates a company with its first Owner ALL OR NOTHING: if the Owner\'s address is taken, no company is left behind (platform scope, the application role)', async () => {
    const takenByAdmin = email();
    await insertAdmin(takenByAdmin);
    let companyId = '';
    const error = await refused(
      asApp({ scope: 'platform' }, async (client) => {
        companyId = await company('active', client);
        await client.query(
          `insert into users (company_id, email, name, role, state) values ($1, $2, 'Owner', 'owner', 'invited')`,
          [companyId, takenByAdmin],
        );
      }),
    );
    expect([error.code, error.message]).toEqual(['23505', 'email_unavailable']);
    expect(companyId).not.toBe('');
    expect((await admin.query(`select 1 from companies where id = $1`, [companyId])).rowCount).toBe(0);
    expect((await admin.query(`select 1 from users where email = $1`, [takenByAdmin])).rowCount).toBe(0);
  });

  it('lets the application role create accounts normally: the SECURITY DEFINER trigger writes the registry although that role has no privilege on it', async () => {
    const id = await company();
    const address = email();
    await asApp({ scope: 'tenant', company: id }, (client) => insertUser(id, address, 'invited', client));
    expect((await registryRows(address)).map((r) => r.kind)).toEqual(['user']);
  });

  it('refuses an invitation-style insert for an address that belongs to a platform administrator and leaves the company\'s seats unchanged', async () => {
    const id = await company();
    const address = email();
    await insertAdmin(address);
    const seatsBefore = (await admin.query<{ n: number }>(`select count(*)::int as n from users where company_id = $1 and state <> 'disabled'`, [id])).rows[0]!.n;
    const error = await refused(asApp({ scope: 'tenant', company: id }, (client) => insertUser(id, address, 'invited', client)));
    expect(error.message).toBe('email_unavailable');
    const seatsAfter = (await admin.query<{ n: number }>(`select count(*)::int as n from users where company_id = $1 and state <> 'disabled'`, [id])).rows[0]!.n;
    expect(seatsAfter).toBe(seatsBefore);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('racing for the same address', () => {
  it('a second transaction WAITS for the first: when the first commits the second is refused', async () => {
    const address = email();
    const companyId = await company();
    const first = await admin.connect();
    const second = await admin.connect();
    try {
      await first.query('begin');
      await insertUser(companyId, address, 'invited', first);
      await second.query('begin');
      let settled = false;
      const attempt = insertAdmin(address, second).then(
        () => {
          settled = true;
        },
        (error: unknown) => {
          settled = true;
          throw error;
        },
      );
      attempt.catch(() => undefined);
      await sleep(400);
      expect(settled, 'the second insert must wait while the first transaction is open').toBe(false);
      await first.query('commit');
      const error = await refused(attempt);
      expect([error.code, error.message]).toEqual(['23505', 'email_unavailable']);
    } finally {
      await first.query('rollback').catch(() => undefined);
      await second.query('rollback').catch(() => undefined);
      first.release();
      second.release();
    }
    expect((await registryRows(address)).map((r) => r.kind)).toEqual(['user']);
  });

  it('a second transaction WAITS for the first: when the first rolls back the second succeeds and owns the address', async () => {
    const address = email();
    const companyId = await company();
    const first = await admin.connect();
    const second = await admin.connect();
    try {
      await first.query('begin');
      await insertUser(companyId, address, 'invited', first);
      await second.query('begin');
      let settled = false;
      const attempt = insertAdmin(address, second).then(() => {
        settled = true;
      });
      await sleep(400);
      expect(settled).toBe(false);
      await first.query('rollback');
      await attempt;
      await second.query('commit');
    } finally {
      await first.query('rollback').catch(() => undefined);
      await second.query('rollback').catch(() => undefined);
      first.release();
      second.release();
    }
    expect((await registryRows(address)).map((r) => r.kind)).toEqual(['platform_admin']);
  });

  it('20 rounds of a company user and a platform administrator inserted at the same instant: exactly ONE wins each time (the two tables share no other index)', async () => {
    for (let round = 0; round < 20; round++) {
      const address = email();
      const companyId = await company();
      const results = await Promise.allSettled([insertUser(companyId, address), insertAdmin(address)]);
      expect(results.filter((r) => r.status === 'fulfilled'), `round ${round}: winners`).toHaveLength(1);
      const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
      expect((lost.reason as PgError).message, `round ${round}: the loser`).toBe('email_unavailable');
      expect(await registryRows(address), `round ${round}: registry rows`).toHaveLength(1);
    }
  });

  it('12 company users in 12 companies and 12 platform administrators, all at once, for ONE address: exactly one account exists afterwards', async () => {
    const address = email();
    const companies = await Promise.all(Array.from({ length: 12 }, () => company()));
    const attempts = [...companies.map((id) => insertUser(id, address)), ...Array.from({ length: 12 }, () => insertAdmin(address))];
    const results = await Promise.allSettled(attempts);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'rejected') expect((result.reason as PgError).code).toBe('23505');
    }
    const inUsers = (await admin.query<{ n: number }>(`select count(*)::int as n from users where email = $1`, [address])).rows[0]!.n;
    const inAdmins = (await admin.query<{ n: number }>(`select count(*)::int as n from platform_admins where email = $1`, [address])).rows[0]!.n;
    expect(inUsers + inAdmins).toBe(1);
    expect(await registryRows(address)).toHaveLength(1);
  });

  it('many different addresses at once do not block each other and all succeed (no false conflicts)', async () => {
    const companyId = await company();
    const addresses = Array.from({ length: 5 }, () => email());
    const admins = Array.from({ length: 10 }, () => email());
    const results = await Promise.allSettled([...addresses.map((a) => insertUser(companyId, a)), ...admins.map((a) => insertAdmin(a))]);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(0);
    for (const address of [...addresses, ...admins]) expect(await registryRows(address)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the application role cannot reach the registry in any context', () => {
  const contexts: Array<[string, AppCtx]> = [
    ['no context at all', { scope: '' }],
    ['tenant', { scope: 'tenant' }],
    ['platform', { scope: 'platform' }],
    ['auth', { scope: 'auth' }],
    ['maintenance', { scope: 'maintenance' }],
  ];
  for (const [label, ctx] of contexts) {
    it(`is refused (permission denied) for every verb under «${label}»`, async () => {
      const id = await company();
      const withCompany: AppCtx = ctx.scope === 'tenant' ? { ...ctx, company: id } : ctx;
      const statements: Array<[string, string, unknown[]]> = [
        ['select', 'select email from account_emails limit 1', []],
        ['insert', `insert into account_emails (email, kind, account_id) values ($1, 'user', $2)`, [email(), randomUUID()]],
        ['update', `update account_emails set kind = 'user'`, []],
        ['delete', 'delete from account_emails', []],
        ['truncate', 'truncate account_emails', []],
      ];
      for (const [verb, sql, params] of statements) {
        const error = await refused(asApp(withCompany, (client) => client.query(sql, params)));
        expect(error.code, `${label} ${verb}`).toBe('42501');
      }
    });
  }
});
