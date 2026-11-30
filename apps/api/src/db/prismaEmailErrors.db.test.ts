import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from './database.js';
import { isEmailUnavailable, pgMessage } from './errors.js';

/* UA-3c: what an e-mail clash REALLY looks like when it comes out of Prisma, through the same `db.run(context, …)` the services use, with the limited
   application role and row-level security, against the real PostgreSQL. The expectations on `code` and `meta` are measurements, not assumptions: if a Prisma
   upgrade changes the shape, this file fails first and the classifier (`isEmailUnavailable`) is adjusted on purpose. No test prints an address. */

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with \`npm run test:db\``);
  return value;
}

let admin: Pool;
let db: Database;
beforeAll(() => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  db = createDatabase(must('TEST_DATABASE_URL'));
});
afterAll(async () => {
  await db.close();
  await admin.end();
});

const HASH = '$argon2id$v=19$m=19456,t=2,p=1$not-a-real-hash'; // placeholder text only
const address = () => `e-${randomUUID()}@prisma.example`;

type Caught = Error & { code?: string; meta?: { modelName?: string; driverAdapterError?: { cause?: { originalCode?: string; originalMessage?: string; kind?: string; constraint?: { index?: string } } } } };
async function caught(work: Promise<unknown>): Promise<Caught> {
  try {
    await work;
  } catch (error) {
    return error as Caught;
  }
  throw new Error('the database accepted a statement it must refuse');
}
const causeOf = (error: Caught) => error.meta?.driverAdapterError?.cause;

async function newCompany(cap = 5): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ('Prisma Co', '2026-01-01', '2027-01-01', $1, 'tr') returning id`,
    [cap],
  );
  return rows[0]!.id;
}
async function newAdmin(address: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Prisma Admin', 'active', $2) returning id`, [address, HASH]);
  return rows[0]!.id;
}
const newUser = (companyId: string, address: string, role = 'developer', state = 'invited') =>
  admin.query(`insert into users (company_id, email, name, role, state) values ($1, $2, 'Prisma User', $3::user_role, $4::account_state)`, [companyId, address, role, state]);

const company = (ownerEmail: string) => ({
  data: {
    name: 'Prisma New',
    subscriptionStart: new Date('2026-01-01T00:00:00Z'),
    subscriptionEnd: new Date('2027-01-01T00:00:00Z'),
    seatCap: 5,
    language: 'tr' as const,
    users: { create: { email: ownerEmail, name: 'Owner', role: 'owner' as const, state: 'invited' as const } },
  },
  include: { users: true },
});
const invitee = (companyId: string, email: string) => ({ data: { companyId, email, name: 'Invitee', role: 'developer' as const, state: 'invited' as const } });

describe('an e-mail clash, as Prisma really reports it', () => {
  it('cross-table: a company created with an Owner whose address belongs to a PLATFORM ADMIN (platform scope)', async () => {
    const taken = address();
    const adminId = await newAdmin(taken);
    const before = (await admin.query<{ n: number }>('select count(*)::int as n from companies')).rows[0]!.n;
    const error = await caught(db.run({ scope: 'platform', adminId }, (tx) => tx.company.create(company(taken))));

    expect([error.name, error.code]).toEqual(['PrismaClientKnownRequestError', 'P2002']);
    expect(causeOf(error)).toMatchObject({ originalCode: '23505', originalMessage: 'email_unavailable', kind: 'UniqueConstraintViolation', constraint: { index: 'account_emails_pkey' } });
    expect(error.message).not.toContain(taken);
    expect(isEmailUnavailable(error)).toBe(true);
    expect((await admin.query<{ n: number }>('select count(*)::int as n from companies')).rows[0]!.n).toBe(before); // all or nothing
  });

  it('cross-table: an invitation (tenant scope) whose address belongs to a PLATFORM ADMIN', async () => {
    const taken = address();
    await newAdmin(taken);
    const id = await newCompany();
    const error = await caught(db.run({ scope: 'tenant', companyId: id }, (tx) => tx.user.create(invitee(id, taken))));
    expect([error.code, causeOf(error)?.originalMessage, causeOf(error)?.constraint?.index]).toEqual(['P2002', 'email_unavailable', 'account_emails_pkey']);
    expect(error.message).not.toContain(taken);
    expect(isEmailUnavailable(error)).toBe(true);
  });

  it('same table: an address held by a user of the SAME company, and by a user of ANOTHER company (row-level security hides that row, the unique index does not)', async () => {
    const taken = address();
    const one = await newCompany();
    const other = await newCompany();
    await newUser(one, taken);
    const same = await caught(db.run({ scope: 'tenant', companyId: one }, (tx) => tx.user.create(invitee(one, taken))));
    const across = await caught(db.run({ scope: 'tenant', companyId: other }, (tx) => tx.user.create(invitee(other, taken))));
    for (const error of [same, across]) {
      expect([error.name, error.code]).toEqual(['PrismaClientKnownRequestError', 'P2002']);
      expect(causeOf(error)).toMatchObject({ originalCode: '23505', kind: 'UniqueConstraintViolation', constraint: { index: 'users_email_key' } });
      expect(error.message).not.toContain(taken);
      expect(isEmailUnavailable(error)).toBe(true);
    }
  });

  it('a DISABLED account and an account of a FROZEN company hold their address: the same shape, the same classification', async () => {
    const disabled = address();
    const frozen = address();
    const live = await newCompany();
    await newUser(live, disabled, 'developer', 'disabled');
    const frozenCompany = (await admin.query<{ id: string }>(`insert into companies (name, status, subscription_start, subscription_end, seat_cap, language) values ('Frozen', 'frozen', '2026-01-01', '2027-01-01', 5, 'tr') returning id`)).rows[0]!.id;
    await newUser(frozenCompany, frozen);
    const target = await newCompany();
    for (const taken of [disabled, frozen]) {
      const error = await caught(db.run({ scope: 'tenant', companyId: target }, (tx) => tx.user.create(invitee(target, taken))));
      expect([error.code, isEmailUnavailable(error)]).toEqual(['P2002', true]);
    }
  });

  it('the seat ceiling is a DIFFERENT shape (P2039, «Message: `seat_cap_exceeded`») and is not an e-mail clash — and it still reads exactly as before', async () => {
    const id = await newCompany(1);
    await newUser(id, address(), 'owner');
    const error = await caught(db.run({ scope: 'tenant', companyId: id }, (tx) => tx.user.create(invitee(id, address()))));
    expect(error.code).toBe('P2039');
    expect(pgMessage(error)).toBe('seat_cap_exceeded');
    expect(error.message.includes('seat_cap_exceeded')).toBe(true); // what members/service.ts reads
    expect(isEmailUnavailable(error)).toBe(false);
  });

  it('another unique rule is NOT an e-mail clash: a second Owner in a company is P2002 too, on a different constraint', async () => {
    const id = await newCompany();
    await newUser(id, address(), 'owner');
    const error = await caught(db.run({ scope: 'tenant', companyId: id }, (tx) => tx.user.create({ data: { companyId: id, email: address(), name: 'Second owner', role: 'owner', state: 'invited' } })));
    expect(error.code).toBe('P2002');
    expect(causeOf(error)?.constraint?.index).toBe('users_one_owner_per_company');
    expect(isEmailUnavailable(error)).toBe(false);
  });

  it('a clash inside a transaction aborts it: nothing else written in the same transaction survives', async () => {
    const taken = address();
    await newAdmin(taken);
    const id = await newCompany();
    const mine = address();
    const error = await caught(
      db.run({ scope: 'tenant', companyId: id }, async (tx) => {
        await tx.user.create(invitee(id, mine)); // succeeds…
        await tx.user.create(invitee(id, taken)); // …then the clash
      }),
    );
    expect(isEmailUnavailable(error)).toBe(true);
    expect((await admin.query('select 1 from users where email = $1', [mine])).rowCount).toBe(0); // the first insert was rolled back with it
    expect((await admin.query('select 1 from account_emails where email = $1', [mine])).rowCount).toBe(0);
  });
});
