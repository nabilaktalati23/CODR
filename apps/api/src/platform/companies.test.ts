import { describe, expect, it } from 'vitest';
import type { Database, DbContext, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { createCompany, listAudit, PLATFORM_AUDIT_ACTIONS, updateCompany } from './companies.js';
import { parseCreate } from './validation.js';

/* No database here: `listAudit`, `createCompany` and `updateCompany` take a `Database`, and in these tests it is either a recorder of the one query
   that would be sent, or a database that fails with a chosen error. What the real PostgreSQL / Prisma answers is in platform.db.test.ts. */

const ADMIN = 'admin-1';
const COMPANY = '5f0c9c7e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

type FindManyArgs = { where: Record<string, unknown>; orderBy: unknown; take: number };
function recordingDb(rows: unknown[] = []) {
  const calls: Array<{ context: DbContext; args: FindManyArgs }> = [];
  const db: Database = {
    // only `auditLog.findMany` exists on this stand-in for the transaction: anything else the code touched would fail the test
    run: async (context, work) =>
      work({
        auditLog: {
          findMany: async (args: FindManyArgs) => {
            calls.push({ context, args });
            return rows;
          },
        },
      } as unknown as Tx),
    close: async () => undefined,
  };
  return { db, calls };
}
const failingDb = (error: unknown): Database => ({
  run: async () => {
    throw error;
  },
  close: async () => undefined,
});
const row = (id: bigint, action = 'company.created') => ({ id, at: new Date('2026-11-01T10:00:00Z'), actorKind: 'platform_admin', actorId: null, companyId: COMPANY, action, targetKind: 'company', targetId: COMPANY, details: { seatCap: 5 } });

describe('listAudit: what the platform administrator may read (deny by default)', () => {
  it('is a closed list of events about companies, their accounts, invitations and sign-ins — nothing from inside a company\'s work', () => {
    for (const action of PLATFORM_AUDIT_ACTIONS) expect(action, action).toMatch(/^(company|member|invitation|auth)\.[a-z_]+$|^deny$/);
    for (const inside of ['task.status_changed', 'task.attachment_added', 'project.created', 'project.blueprint_applied', 'plan.task_added', 'release.published', 'delivery.item_ticked', 'client.created', 'review_link.decided']) {
      expect(PLATFORM_AUDIT_ACTIONS as readonly string[], inside).not.toContain(inside);
    }
    expect(new Set(PLATFORM_AUDIT_ACTIONS).size).toBe(PLATFORM_AUDIT_ACTIONS.length);
  });

  it('without a filter, asks for the listed actions only — in the platform scope, as that administrator, newest first', async () => {
    const { db, calls } = recordingDb();
    await listAudit(db, ADMIN, { limit: 50 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.context).toEqual({ scope: 'platform', adminId: ADMIN });
    expect(calls[0]!.args).toEqual({ where: { action: { in: [...PLATFORM_AUDIT_ACTIONS] } }, orderBy: { id: 'desc' }, take: 51 });
  });

  it('a listed action is asked for as it is, one at a time', async () => {
    const { db, calls } = recordingDb();
    for (const action of PLATFORM_AUDIT_ACTIONS) await listAudit(db, ADMIN, { action, limit: 10 });
    expect(calls.map((call) => call.args.where.action)).toEqual([...PLATFORM_AUDIT_ACTIONS]);
  });

  it.each([
    ['an action of the companies\' own work', 'task.status_changed'],
    ['an unknown action', 'company.deleted'],
    ['a different letter case', 'Company.Created'],
    ['spaces around a listed action', ' company.created '],
    ['a pattern', 'company.%'],
    ['two actions in one', 'company.created,task.status_changed'],
    ['an injection attempt', "x' OR '1'='1"],
    ['a name from the object prototype', 'constructor'],
  ])('%s is not an action the platform may read: an empty page, and the database is never asked', async (_label, action) => {
    const { db, calls } = recordingDb([row(1n)]);
    expect(await listAudit(db, ADMIN, { action, limit: 50 })).toEqual({ items: [], nextBefore: null });
    expect(calls).toHaveLength(0);
  });

  it('a company filter must be a UUID (anything else: an empty page, no query); a valid one narrows the list but never widens it', async () => {
    const { db, calls } = recordingDb();
    for (const companyId of ['abc', '', COMPANY.slice(1), `${COMPANY}0`, "1' or '1'='1"]) {
      expect(await listAudit(db, ADMIN, { companyId, limit: 50 }), companyId).toEqual({ items: [], nextBefore: null });
    }
    expect(calls).toHaveLength(0);

    await listAudit(db, ADMIN, { companyId: COMPANY.toUpperCase(), limit: 50 }); // the letter case of a UUID does not matter
    await listAudit(db, ADMIN, { companyId: COMPANY, action: 'auth.login', limit: 50 });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.args.where.action).toEqual({ in: [...PLATFORM_AUDIT_ACTIONS] }); // a company filter alone still asks for the listed actions only
    expect(String(calls[0]!.args.where.companyId).toLowerCase()).toBe(COMPANY);
    expect(calls[1]!.args.where).toEqual({ companyId: COMPANY, action: 'auth.login' });
  });

  it('the page cursor means «older than this entry»', async () => {
    const { db, calls } = recordingDb();
    await listAudit(db, ADMIN, { before: '123', limit: 50 });
    expect(calls[0]!.args.where).toMatchObject({ id: { lt: 123n } });
  });

  it('returns at most `limit` entries, and a cursor to the last one shown only when there is more', async () => {
    const rows = [row(30n, 'auth.login'), row(20n), row(10n)];
    const more = await listAudit(recordingDb(rows).db, ADMIN, { limit: 2 });
    expect(more.items.map((item) => item.id)).toEqual(['30', '20']);
    expect(more.nextBefore).toBe('20');

    const last = await listAudit(recordingDb(rows.slice(0, 2)).db, ADMIN, { limit: 2 });
    expect(last.items).toHaveLength(2);
    expect(last.nextBefore).toBeNull();
  });

  it('turns a row into plain JSON: the id as text, the time as ISO, and the stored details as they are', async () => {
    const { items } = await listAudit(recordingDb([row(7n, 'auth.login_failed')]).db, ADMIN, { limit: 10 });
    expect(items).toEqual([{ id: '7', at: '2026-11-01T10:00:00.000Z', actorKind: 'platform_admin', actorId: null, companyId: COMPANY, action: 'auth.login_failed', targetKind: 'company', targetId: COMPANY, details: { seatCap: 5 } }]);
  });
});

/* `translateDbError` is not exported; it is what `createCompany` and `updateCompany` do with an error from the database. The shapes below are the ones
   db/errors.test.ts documents (measured against the real stack in prismaEmailErrors.db.test.ts). */
const input = parseCreate({ name: 'Atlas', ownerName: 'Ayse Kaya', ownerEmail: 'ayse@atlas.example', seatCap: 5, subscriptionStart: '2026-01-01', subscriptionEnd: '2027-01-01', language: 'tr' });
const prismaUnique = (constraint: string) =>
  Object.assign(new Error('\nInvalid `tx.company.create()` invocation in\nsrc/platform/companies.ts:101:30\n\nUnique constraint failed on the constraint: `' + constraint + '`'), {
    code: 'P2002',
    meta: { driverAdapterError: { cause: { originalCode: '23505', originalMessage: 'duplicate key value violates unique constraint', constraint: { index: constraint } } } },
  });
const pgUnique = (constraint: string, message: string) => Object.assign(new Error(message), { code: '23505', constraint });
const thrownBy = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};
const create = (error: unknown) => thrownBy(() => createCompany(failingDb(error), ADMIN, input));
const update = (error: unknown) => thrownBy(() => updateCompany(failingDb(error), ADMIN, COMPANY, () => ({})));
const answerOf = (error: unknown) => (error instanceof ApiHttpError ? { status: error.status, code: error.code, message: error.message, fields: error.fields } : error);

describe('a database error while creating or editing a company', () => {
  it('an Owner e-mail that cannot be used gets ONE answer, whichever rule said so — it never says who holds the address', async () => {
    const shapes: Record<string, unknown> = {
      'a member of any company (the unique index of users)': prismaUnique('users_email_key'),
      'a platform administrator (the unique index of platform_admins)': prismaUnique('platform_admins_email_key'),
      'the registry of every address (a disabled account, a frozen company)': prismaUnique('account_emails_pkey'),
      'the registry\'s trigger, as a plain pg error': pgUnique('account_emails_pkey', 'email_unavailable'),
      'any of them wrapped in another error': Object.assign(new Error('transaction failed'), { cause: prismaUnique('users_email_key') }),
    };
    const answers = new Set<string>();
    for (const [reason, error] of Object.entries(shapes)) {
      const answer = answerOf(await create(error));
      expect(answer, reason).toEqual({ status: 400, code: 'validation_failed', message: 'Some fields are not valid.', fields: [{ field: 'ownerEmail', code: 'email_unavailable' }] });
      answers.add(JSON.stringify(answer));
    }
    expect(answers.size).toBe(1);
  });

  it('is not fooled by another rule that merely MENTIONS an e-mail: the original error is rethrown, untouched', async () => {
    const otherUnique = Object.assign(prismaUnique('companies_name_key'), { message: 'Invalid `tx.company.create()` for ownerEmail ayse@atlas.example\nUnique constraint failed on the constraint: `companies_name_key`' });
    const connection = Object.assign(new Error("Can't reach database server at `db:5432`"), { code: 'P1001' });
    for (const error of [otherUnique, pgUnique('companies_pkey', 'duplicate key'), connection]) expect(await create(error)).toBe(error);
    expect(await create('boom')).toBe('boom'); // not even an Error
  });

  it('the seat ceiling keeps its own precise answer when the cap is cut below the people already in the company', async () => {
    const seatRule = Object.assign(new Error('\nInvalid `tx.company.update()` invocation in\nsrc/platform/companies.ts:138:34\n\n→ 138 const updated = await tx.company.update({\nMessage: `seat_cap_below_members`'), { code: 'P2039' });
    expect(answerOf(await update(seatRule))).toEqual({ status: 400, code: 'validation_failed', message: 'Some fields are not valid.', fields: [{ field: 'seatCap', code: 'seat_cap_below_members' }] });
  });

  it('reads only what PostgreSQL said: another rule is NOT taken for the seat ceiling when the source lines Prisma prints happen to hold the word', async () => {
    const other = Object.assign(new Error("\nInvalid `tx.company.update()` invocation in\nsrc/platform/companies.ts:138:34\n\n  76 if (pgMessage(error).includes('seat_cap_below_members')) {\n→ 138 const updated = await tx.company.update({\nMessage: `some_other_rule`"), { code: 'P2039' });
    expect(await update(other)).toBe(other);
  });

  it('keeps the previous reading when the error carries no PostgreSQL part at all: the whole text is searched', async () => {
    expect(answerOf(await update(new Error('seat_cap_below_members')))).toMatchObject({ status: 400, fields: [{ field: 'seatCap', code: 'seat_cap_below_members' }] });
  });
});
