import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from './client.js';
import { applyContext, createDatabase, settingsFor, type Database } from './database.js';

/* The code door to the database (`createDatabase().run`) against the real PostgreSQL: it must install the right context, validate it
   BEFORE touching the database, and never let one request's context reach another's, even under concurrency. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let db: Database;
let A: string;
let B: string;

async function seed(label: string, members: number): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1,'2026-01-01','2027-01-01',15,'tr') returning id`,
    [`${label} ${randomUUID().slice(0, 6)}`],
  );
  const id = rows[0]!.id;
  for (let i = 0; i < members; i++) {
    await admin.query(`insert into users (company_id, email, name, role, state) values ($1, $2, 'm', $3::user_role, 'invited')`, [id, `d-${randomUUID()}@test.example`, i === 0 ? 'owner' : 'developer']);
  }
  return id;
}

beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 3 });
  db = createDatabase(must('TEST_DATABASE_URL'));
  A = await seed('Code A', 3);
  B = await seed('Code B', 5);
});
afterAll(async () => {
  await db.close();
  await admin.end();
});

describe('contexts through the code door', () => {
  it('tenant: reads only its own company and members, whatever the query', async () => {
    const result = await db.run({ scope: 'tenant', companyId: A }, async (tx) => ({
      users: await tx.user.findMany(),
      companies: await tx.company.findMany(),
      other: await tx.user.findMany({ where: { companyId: B } }),
    }));
    expect(result.users).toHaveLength(3);
    expect(result.users.every((u) => u.companyId === A)).toBe(true);
    expect(result.companies.map((c) => c.id)).toEqual([A]);
    expect(result.other).toHaveLength(0);
  });

  it('platform: sees both companies but only their Owner accounts', async () => {
    const result = await db.run({ scope: 'platform', adminId: randomUUID() }, async (tx) => ({
      companies: await tx.company.findMany({ where: { id: { in: [A, B] } } }),
      users: await tx.user.findMany({ where: { companyId: { in: [A, B] } } }),
    }));
    expect(result.companies).toHaveLength(2);
    expect(result.users).toHaveLength(2);
    expect(result.users.every((u) => u.role === 'owner')).toBe(true);
  });

  it('tenant B counts its own 5 members, A its 3 (the same code, different context)', async () => {
    expect(await db.run({ scope: 'tenant', companyId: A }, (tx) => tx.user.count())).toBe(3);
    expect(await db.run({ scope: 'tenant', companyId: B }, (tx) => tx.user.count())).toBe(5);
  });

  it('a tenant that does not exist sees nothing (no error, no fallback to "everything")', async () => {
    expect(await db.run({ scope: 'tenant', companyId: randomUUID() }, (tx) => tx.user.count())).toBe(0);
  });
});

describe('isolation holds under concurrency', () => {
  it('60 overlapping requests alternating between A and B each see exactly their own company', async () => {
    const results = await Promise.all(
      Array.from({ length: 60 }, async (_, i) => {
        const companyId = i % 2 === 0 ? A : B;
        const seen = await db.run({ scope: 'tenant', companyId }, async (tx) => {
          await tx.$queryRaw`select pg_sleep(0.02)::text as slept`; // keep transactions open together so they interleave on the pool
          return tx.user.findMany({ select: { companyId: true } });
        });
        return { companyId, count: seen.length, foreign: seen.filter((u) => u.companyId !== companyId).length };
      }),
    );
    expect(results.every((r) => r.foreign === 0)).toBe(true);
    expect(results.filter((r) => r.companyId === A).every((r) => r.count === 3)).toBe(true);
    expect(results.filter((r) => r.companyId === B).every((r) => r.count === 5)).toBe(true);
  });

  it('a pool of ONE connection: the next request never inherits the previous request\'s company', async () => {
    const single = createDatabase(must('TEST_DATABASE_URL'), { poolMax: 1 });
    try {
      expect(await single.run({ scope: 'tenant', companyId: B }, (tx) => tx.user.count())).toBe(5);
      expect(await single.run({ scope: 'tenant', companyId: A }, (tx) => tx.user.count())).toBe(3);
      expect(await single.run({ scope: 'maintenance' }, (tx) => tx.user.count())).toBe(0); // nothing left from tenant A
      expect(await single.run({ scope: 'tenant', companyId: B }, (tx) => tx.user.count())).toBe(5);
    } finally {
      await single.close();
    }
  });

  it('after the context is applied and the transaction ends, a plain query on the same connection sees nothing', async () => {
    const client = createPrismaClient(must('TEST_DATABASE_URL'), 1);
    try {
      const inside = await client.$transaction(async (tx) => {
        await applyContext(tx, { scope: 'tenant', companyId: A });
        return tx.user.count();
      });
      expect(inside).toBe(3);
      expect(await client.user.count()).toBe(0); // no context at all
    } finally {
      await client.$disconnect();
    }
  });

  it('a failing request rolls back its writes, releases the connection, and leaves no context behind', async () => {
    const single = createDatabase(must('TEST_DATABASE_URL'), { poolMax: 1 });
    try {
      const before = await single.run({ scope: 'tenant', companyId: A }, (tx) => tx.user.count());
      await expect(
        single.run({ scope: 'tenant', companyId: A }, async (tx) => {
          await tx.user.create({ data: { companyId: A, email: `rb-${randomUUID()}@test.example`, name: 'temp', role: 'developer' } });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await single.run({ scope: 'tenant', companyId: A }, (tx) => tx.user.count())).toBe(before);
      expect(await single.run({ scope: 'maintenance' }, (tx) => tx.user.count())).toBe(0);
    } finally {
      await single.close();
    }
  });
});

describe('the context is validated BEFORE any query is sent', () => {
  it.each([
    ['a company id that is not a UUID', { scope: 'tenant', companyId: "x'; drop table users; --" }],
    ['an empty company id', { scope: 'tenant', companyId: '' }],
    ['an admin id that is not a UUID', { scope: 'platform', adminId: '123' }],
    ['an empty e-mail', { scope: 'auth', email: '   ' }],
    ['an e-mail that is far too long', { scope: 'auth', email: `${'a'.repeat(300)}@x.example` }],
    ['a token hash of the wrong length', { scope: 'auth', tokenHash: new Uint8Array(16) }],
    ['an unknown scope', { scope: 'root' }],
  ] as const)('rejects %s', async (_label, bad) => {
    // @ts-expect-error — deliberately wrong shapes
    await expect(db.run(bad, async () => 'never reached')).rejects.toBeInstanceOf(TypeError);
  });

  it('normalises an e-mail (trim + lower-case) so the lookup matches how e-mails are stored', () => {
    expect(settingsFor({ scope: 'auth', email: '  Ali@Test.Example ' }).email).toBe('ali@test.example');
  });

  it('turns a UUID into lower case and a token hash into hex; unused settings are blank, never stale', () => {
    const company = randomUUID().toUpperCase();
    expect(settingsFor({ scope: 'tenant', companyId: company })).toEqual({ scope: 'tenant', companyId: company.toLowerCase(), actorId: '', email: '', tokenHashHex: '' });
    expect(settingsFor({ scope: 'auth', tokenHash: new Uint8Array(32).fill(255) }).tokenHashHex).toBe('ff'.repeat(32));
    expect(settingsFor({ scope: 'maintenance' })).toEqual({ scope: 'maintenance', companyId: '', actorId: '', email: '', tokenHashHex: '' });
  });

  it('looks up an account by e-mail through the code door (auth scope), case-insensitively', async () => {
    const address = `auth-${randomUUID()}@test.example`;
    await admin.query(`insert into users (company_id, email, name, role, state) values ($1, $2, 'Login', 'developer', 'invited')`, [A, address]);
    const found = await db.run({ scope: 'auth', email: address.toUpperCase() }, (tx) => tx.user.findMany());
    expect(found).toHaveLength(1);
    expect(found[0]?.email).toBe(address);
  });
});
