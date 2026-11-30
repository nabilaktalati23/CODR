import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { verifyPassword } from '../auth/password.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';

/* The command the owner runs ONCE to create the first platform administrator, run here as a real process against the test
   database — and then used to sign in over HTTP (end to end). */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let db: Database;
beforeAll(() => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 2 });
  db = createDatabase(must('TEST_DATABASE_URL'));
});
afterAll(async () => {
  await db.close();
  await admin.end();
});

function run(args: string[], stdin?: string) {
  const result = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/scripts/createPlatformAdmin.ts', ...args], {
    input: stdin ?? '',
    encoding: 'utf8',
    env: { ...process.env, DATABASE_ADMIN_URL: must('TEST_DATABASE_ADMIN_URL') },
    timeout: 60_000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
const address = () => `first-${randomUUID().slice(0, 8)}@platform.example`;
/** The ONE answer for an address that cannot be used (UA-3): it never says who holds it. */
const GENERAL = 'That e-mail address cannot be used for a new account. Nothing was created.\n';
const countAdmins = async (email: string) => (await admin.query<{ n: number }>('select count(*)::int as n from platform_admins where email = $1', [email])).rows[0]!.n;

describe('admin:create (the first platform administrator)', () => {
  it('creates an ACTIVE administrator with an Argon2id hash, prints no password, and the hash really verifies', async () => {
    const email = address();
    const password = `Kestrel-Harbor-Lantern-${randomUUID().slice(0, 6)}`;
    const result = run(['--email', ` ${email.toUpperCase()} `, '--name', 'Tester Platform', '--password-stdin'], `${password}\n`);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`Platform administrator created: ${email}\n`);
    expect(result.stderr).toBe('');
    for (const output of [result.stdout, result.stderr]) expect(output).not.toContain(password);

    const { rows } = await admin.query('select name, state, password_hash from platform_admins where email = $1', [email]);
    expect(rows[0]).toMatchObject({ name: 'Tester Platform', state: 'active' });
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$v=19\$m=47104,t=2,p=1\$/);
    expect(rows[0].password_hash).not.toContain(password);
    expect(await verifyPassword(rows[0].password_hash, password)).toBe(true);
    expect(await verifyPassword(rows[0].password_hash, `${password}x`)).toBe(false);
  });

  it('can then sign in through the real HTTP door (end to end)', async () => {
    const email = address();
    const password = `Maple-Orbit-Tundra-${randomUUID().slice(0, 6)}`;
    expect(run(['--email', email, '--name', 'Signs In', '--password-stdin'], password).status).toBe(0);

    const app = await buildApp(loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: 'silent' }), { db });
    try {
      const res = await app.inject({ method: 'POST', url: '/platform/auth/login', headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' }, payload: { email, password }, remoteAddress: '10.77.0.1' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ kind: 'platform_admin', admin: { email, name: 'Signs In' } });
    } finally {
      await app.close();
    }
  });

  it('refuses a weak password, says WHY, and creates nothing', async () => {
    const email = address();
    for (const [password, reason] of [['Ab1-xyz', 'too short'], ['password1234', 'very common'], ['aaaaaaaaaaaaaaaa', 'repeats'], [`${email.split('@')[0]}-extra-1`, 'contains your name or e-mail']] as const) {
      const result = run(['--email', email, '--name', 'Weak One', '--password-stdin'], password);
      expect(result.status, password).toBe(1);
      expect(result.stderr, password).toContain(reason);
      expect(result.stderr).not.toContain(password);
    }
    expect(await countAdmins(email)).toBe(0);
  });

  it('refuses a second administrator with the same e-mail (any letter case) and leaves the first untouched', async () => {
    const email = address();
    const first = `Quartz-River-Anchor-${randomUUID().slice(0, 6)}`;
    expect(run(['--email', email, '--name', 'First', '--password-stdin'], first).status).toBe(0);
    const again = run(['--email', email.toUpperCase(), '--name', 'Imposter', '--password-stdin'], `Different-Passphrase-${randomUUID().slice(0, 6)}`);
    expect(again.status).toBe(1);
    expect(again.stderr).toBe(GENERAL);
    const { rows } = await admin.query('select name, password_hash from platform_admins where email = $1', [email]);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('First');
    expect(await verifyPassword(rows[0].password_hash, first)).toBe(true);
  });

  it('gives ONE general answer for an address that is already used — by another platform administrator or by a company user, in any letter case — and reveals nothing (UA-3)', async () => {
    const adminAddress = address();
    expect(run(['--email', adminAddress, '--name', 'First', '--password-stdin'], `Quartz-River-Anchor-${randomUUID().slice(0, 6)}`).status).toBe(0);
    const companyId = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('Script Co', '2026-01-01', '2027-01-01', 5, 'tr') returning id`)).rows[0]!.id;
    const userAddress = `staff-${randomUUID().slice(0, 8)}@agency.example`;
    await admin.query(`insert into users (company_id, email, name, role, state) values ($1, $2, 'Staff', 'developer', 'invited')`, [companyId, userAddress]);

    const outputs = new Set<string>();
    for (const taken of [adminAddress, adminAddress.toUpperCase(), userAddress, userAddress.toUpperCase()]) {
      const result = run(['--email', taken, '--name', 'Imposter', '--password-stdin'], `Different-Passphrase-${randomUUID().slice(0, 6)}`);
      expect(result.status, taken.length.toString()).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe(GENERAL);
      outputs.add(result.stderr);
      const text = (result.stdout + result.stderr).toLowerCase();
      for (const word of [taken.toLowerCase(), 'users', 'platform_admins', 'account_emails', 'constraint', 'duplicate', 'unique', '23505', 'key (', 'table']) expect(text, word).not.toContain(word);
    }
    expect(outputs.size).toBe(1);
    expect(await countAdmins(userAddress)).toBe(0);
    expect((await admin.query('select 1 from users where email = $1', [userAddress])).rowCount).toBe(1); // the company user is untouched
  });

  it('prints neither the address nor any PostgreSQL detail, hint or message on stdout or stderr — for another administrator (PostgreSQL\'s own error) and for every registry clash (UA-3c.2)', async () => {
    const adminAddress = address();
    expect(run(['--email', adminAddress, '--name', 'First', '--password-stdin'], `Quartz-River-Anchor-${randomUUID().slice(0, 6)}`).status).toBe(0);
    const newCompanyOf = async (status: string) =>
      (await admin.query<{ id: string }>(`insert into companies (name, status, subscription_start, subscription_end, seat_cap, language) values ('Script Co', $1::company_status, '2026-01-01', '2027-01-01', 5, 'tr') returning id`, [status])).rows[0]!.id;
    const newUserOf = async (companyId: string, state: string) => {
      const userAddress = `staff-${randomUUID().slice(0, 8)}@agency.example`;
      await admin.query(`insert into users (company_id, email, name, role, state) values ($1, $2, 'Staff', 'developer', $3::account_state)`, [companyId, userAddress, state]);
      return userAddress;
    };
    const active = await newCompanyOf('active');
    const frozen = await newCompanyOf('frozen');
    const reasons: Record<string, string> = {
      'another platform administrator (PostgreSQL\'s own error, with a DETAIL)': adminAddress,
      'a company user (the registry)': await newUserOf(active, 'invited'),
      'a disabled user (the registry)': await newUserOf(active, 'disabled'),
      'a user of a frozen company (the registry)': await newUserOf(frozen, 'invited'),
    };
    const answers = new Set<string>();
    for (const [reason, taken] of Object.entries(reasons)) {
      const result = run(['--email', taken.toUpperCase(), '--name', 'Imposter', '--password-stdin'], `Different-Passphrase-${randomUUID().slice(0, 6)}`);
      expect(result.status, reason).toBe(1);
      expect(result.stdout, `${reason}: stdout`).toBe('');
      expect(result.stderr, `${reason}: stderr`).toBe(GENERAL);
      expect(result.stderr.trim().split('\n'), `${reason}: one line only`).toHaveLength(1);
      const text = (result.stdout + result.stderr).toLowerCase();
      for (const word of [taken.toLowerCase(), 'detail', 'hint', 'already exists', 'violates', 'duplicate key', 'key (', 'constraint', 'unique', '23505', 'users', 'platform_admins', 'account_emails', 'postgres', 'sql', 'error:']) {
        expect(text, `${reason}: «${word}»`).not.toContain(word);
      }
      answers.add(result.stderr);
    }
    expect(answers.size, 'one and the same answer for every reason').toBe(1);
    expect(await countAdmins(adminAddress)).toBe(1); // the first administrator is still the only one
    for (const taken of Object.values(reasons).slice(1)) expect(await countAdmins(taken), 'no administrator was made for a company user').toBe(0);
  });

  it('refuses bad input: invalid e-mail, empty or huge name, missing or unknown arguments', async () => {
    const good = 'Valid-Passphrase-Bridge-77';
    expect(run(['--email', 'not-an-email', '--name', 'X', '--password-stdin'], good).stderr).toContain('not valid');
    expect(run(['--email', address(), '--name', ' ', '--password-stdin'], good).stderr).toContain('name');
    expect(run(['--email', address(), '--name', 'N'.repeat(121), '--password-stdin'], good).stderr).toContain('name');
    expect(run(['--name', 'Only name', '--password-stdin'], good).stderr).toContain('Usage');
    expect(run(['--email', address(), '--name', 'N', '--bogus', 'x'], good).status).toBe(1);
    expect(run(['--email', address()], good).status).toBe(1);
    expect(run(['--email', address(), '--name', 'N', '--password', 'on-the-command-line'], good).status).toBe(1); // passwords are NEVER taken from arguments
  });

  it('without --password-stdin and without a terminal it stops instead of hanging or guessing', async () => {
    const result = run(['--email', address(), '--name', 'No tty'], '');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--password-stdin');
  });

  it('fails clearly (and safely) when the database is unreachable', async () => {
    const result = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/scripts/createPlatformAdmin.ts', '--email', address(), '--name', 'N', '--password-stdin'], {
      input: 'Valid-Passphrase-Bridge-77',
      encoding: 'utf8',
      env: { ...process.env, DATABASE_ADMIN_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none' },
      timeout: 60_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Could not reach');
    expect(result.stderr).not.toContain('nothing@'); // the connection string is never echoed
  });

  it('is listed as an npm script that loads .env', async () => {
    const { default: pkg } = await import('../../package.json', { with: { type: 'json' } });
    expect(pkg.scripts['admin:create']).toBe('tsx --env-file=.env src/scripts/createPlatformAdmin.ts');
  });
});
