import { describe, expect, it } from 'vitest';
import { isEmailUnavailable, pgMessage } from './errors.js';

describe('pgMessage: only what PostgreSQL said', () => {
  it('ignores the lines of OUR code that Prisma prints around the failing call', () => {
    const wrapped = new Error("\nInvalid `tx.taskAttachment.create()` invocation in\nsrc/tasks/detail.ts:147:31\n\n  144 if (project.status !== 'active') throw invalid('project', 'board_closed');\n→ 147 await tx.taskAttachment.create(\nDatabase error. Code: `23514`. Message: `too_many_attachments`");
    expect(pgMessage(wrapped)).toBe('too_many_attachments');
    expect(pgMessage(wrapped)).not.toContain('board_closed');
  });

  it('returns the whole text when there is no PostgreSQL part, and an empty text for anything that is not an error', () => {
    expect(pgMessage(new Error('Unique constraint failed on the fields: (`company_id`,`key`)'))).toBe('Unique constraint failed on the fields: (`company_id`,`key`)');
    expect(pgMessage('boom')).toBe('');
    expect(pgMessage(null)).toBe('');
    expect(pgMessage(undefined)).toBe('');
  });
});

/* UA-3: the shapes below are the REAL ones, measured through Prisma against the real stack (see prismaEmailErrors.db.test.ts, which re-measures them
   on every database run, so a Prisma upgrade that changes one fails there). */
describe('isEmailUnavailable: an address that cannot be used, whatever the shape of the error', () => {
  const prismaUnique = (constraint: string, originalMessage: string, extra: Record<string, unknown> = {}) =>
    Object.assign(new Error("\nInvalid `tx.user.create()` invocation in\nsrc/members/service.ts:69:34\n\n  69 const created = await tx.user.create({ data: { email: input.email } })\nUnique constraint failed on the constraint: `" + constraint + '`'), {
      code: 'P2002',
      meta: { modelName: 'User', driverAdapterError: { name: 'DriverAdapterError', cause: { originalCode: '23505', originalMessage, kind: 'UniqueConstraintViolation', constraint: { index: constraint }, ...extra } } },
    });

  it('recognises Prisma\'s unique violation on the registry (a platform administrator, a disabled account… hold the address)', () => {
    expect(isEmailUnavailable(prismaUnique('account_emails_pkey', 'email_unavailable'))).toBe(true);
  });

  it('recognises Prisma\'s unique violation on either per-table index', () => {
    expect(isEmailUnavailable(prismaUnique('users_email_key', 'duplicate key value violates unique constraint "users_email_key"', { table: 'users' }))).toBe(true);
    expect(isEmailUnavailable(prismaUnique('platform_admins_email_key', 'duplicate key value violates unique constraint "platform_admins_email_key"', { table: 'platform_admins' }))).toBe(true);
  });

  it('does NOT take another unique rule for an e-mail clash, even when our own source printed in the message mentions an e-mail', () => {
    expect(isEmailUnavailable(prismaUnique('users_one_owner_per_company', 'duplicate key value violates unique constraint "users_one_owner_per_company"', { table: 'users' }))).toBe(false);
    expect(isEmailUnavailable(prismaUnique('projects_company_id_key_key', 'duplicate key value violates unique constraint "projects_company_id_key_key"', { table: 'projects' }))).toBe(false);
  });

  it('reads the classic engine\'s shape (the constraint name, or the field list, in `meta.target`) and its fixed sentence', () => {
    expect(isEmailUnavailable(Object.assign(new Error('x'), { code: 'P2002', meta: { target: 'users_email_key' } }))).toBe(true);
    expect(isEmailUnavailable(Object.assign(new Error('x'), { code: 'P2002', meta: { target: ['email'] } }))).toBe(true);
    expect(isEmailUnavailable(Object.assign(new Error('x'), { code: 'P2002', meta: { target: ['company_id', 'key'] } }))).toBe(false);
    expect(isEmailUnavailable(Object.assign(new Error('Invalid invocation\nUnique constraint failed on the fields: (`email`)'), { code: 'P2002' }))).toBe(true);
    expect(isEmailUnavailable(Object.assign(new Error('Unique constraint failed on the constraint: `account_emails_pkey`'), { code: 'P2002' }))).toBe(true);
    expect(isEmailUnavailable(Object.assign(new Error('Unique constraint failed on the fields: (`company_id`,`key`)'), { code: 'P2002' }))).toBe(false);
  });

  it('reads a plain pg error (the admin command, the tests): code 23505 with an e-mail constraint, or the registry\'s own message', () => {
    expect(isEmailUnavailable(Object.assign(new Error('email_unavailable'), { code: '23505', constraint: 'account_emails_pkey' }))).toBe(true);
    expect(isEmailUnavailable(Object.assign(new Error('duplicate key value violates unique constraint "platform_admins_email_key"'), { code: '23505', constraint: 'platform_admins_email_key' }))).toBe(true);
    expect(isEmailUnavailable(Object.assign(new Error('duplicate key value violates unique constraint "users_one_owner_per_company"'), { code: '23505', constraint: 'users_one_owner_per_company' }))).toBe(false);
    expect(isEmailUnavailable(Object.assign(new Error('email_unavailable'), { code: '23505' }))).toBe(true);
  });

  it('finds the clash inside a wrapped error (the `cause` chain), and a database «Message: `email_unavailable`» in any wrapper', () => {
    const inner = Object.assign(new Error('email_unavailable'), { code: '23505', constraint: 'account_emails_pkey' });
    expect(isEmailUnavailable(new Error('transaction failed', { cause: inner }))).toBe(true);
    expect(isEmailUnavailable(new Error('transaction failed', { cause: new Error('transaction failed', { cause: inner }) }))).toBe(true);
    expect(isEmailUnavailable(Object.assign(new Error('Database error. Code: `23505`. Message: `email_unavailable`'), { code: 'P2010' }))).toBe(true);
  });

  it('is false for every other rule (the seat ceiling included), for foreign values and for anything unrecognised', () => {
    expect(isEmailUnavailable(Object.assign(new Error('Database error. Code: `23514`. Message: `seat_cap_exceeded`'), { code: 'P2039', meta: { driverAdapterError: { cause: { originalCode: '23514', originalMessage: 'seat_cap_exceeded' } } } }))).toBe(false);
    expect(isEmailUnavailable(new Error('connection refused'))).toBe(false);
    expect(isEmailUnavailable(new Error('the text email_unavailable is only mentioned in passing'))).toBe(false);
    for (const value of [null, undefined, 'email_unavailable', 42, {}, [], { code: 'P2002' }, { code: '23505' }]) expect(isEmailUnavailable(value), String(value)).toBe(false);
  });

  it('does not loop on a cyclic cause chain', () => {
    const a: Record<string, unknown> = { message: 'a' };
    a.cause = a;
    expect(isEmailUnavailable(a)).toBe(false);
  });
});
