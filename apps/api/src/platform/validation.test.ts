import { describe, expect, it } from 'vitest';
import { ApiHttpError } from '../http/errors.js';
import { isRealDate, MAX_SEATS, parseCreate, parsePatch, parseStatus } from './validation.js';

type Issues = Array<{ field: string; code: string }>;
const fieldsOf = (run: () => unknown): Issues => {
  try {
    run();
  } catch (error) {
    if (error instanceof ApiHttpError) return error.fields ?? [];
    throw error;
  }
  return [];
};

const VALID = { name: 'Atlas', ownerName: 'Ayse Kaya', ownerEmail: 'ayse@atlas.example', seatCap: 5, subscriptionStart: '2026-01-01', subscriptionEnd: '2027-01-01', language: 'tr' };
const create = (change: Record<string, unknown>) => fieldsOf(() => parseCreate({ ...VALID, ...change }));
const addressOf = (length: number) => `${'a'.repeat(length - '@b.co'.length)}@b.co`; // a well-formed address of exactly `length` characters

describe('parseCreate: the values', () => {
  it('trims the names and lower-cases the e-mail, and returns nothing else', () => {
    expect(parseCreate({ ...VALID, name: '  Atlas Yazilim ', ownerName: ' Ayse Kaya  ', ownerEmail: '  AYSE@Atlas.EXAMPLE ' })).toEqual({
      name: 'Atlas Yazilim',
      ownerName: 'Ayse Kaya',
      ownerEmail: 'ayse@atlas.example',
      seatCap: 5,
      subscriptionStart: '2026-01-01',
      subscriptionEnd: '2027-01-01',
      language: 'tr',
    });
  });

  it('the seat cap is a whole number from 1 to the platform maximum (15 people per company)', () => {
    expect(MAX_SEATS).toBe(15);
    for (const seatCap of [1, 15]) expect(create({ seatCap }), String(seatCap)).toEqual([]);
    for (const seatCap of [0, 16, -1, 1.5, 100]) expect(create({ seatCap }), String(seatCap)).toEqual([{ field: 'seatCap', code: 'seat_cap_range' }]);
  });

  it('a name is 1–120 characters AFTER trimming: spaces around it do not count, spaces alone are «required»', () => {
    for (const field of ['name', 'ownerName']) {
      expect(create({ [field]: ` ${'x'.repeat(120)} ` }), `${field} 120`).toEqual([]);
      expect(create({ [field]: 'x'.repeat(121) }), `${field} 121`).toEqual([{ field, code: 'too_long' }]);
      expect(create({ [field]: '   ' }), `${field} blank`).toEqual([{ field, code: 'required' }]);
    }
  });

  it('the owner e-mail: up to 254 characters, a real-looking shape, and blank is «required» rather than «invalid»', () => {
    expect(create({ ownerEmail: addressOf(254) })).toEqual([]);
    expect(create({ ownerEmail: addressOf(255) })).toEqual([{ field: 'ownerEmail', code: 'invalid_email' }]);
    for (const ownerEmail of ['a@b.c', 'a b@c.com', 'no-at.example.com', '@b.co', 'a@@b.co', 'a@b']) expect(create({ ownerEmail }), ownerEmail).toEqual([{ field: 'ownerEmail', code: 'invalid_email' }]);
    for (const ownerEmail of ['', '   ']) expect(create({ ownerEmail }), JSON.stringify(ownerEmail)).toEqual([{ field: 'ownerEmail', code: 'required' }]);
  });

  it('a date must exist on the calendar and be written YYYY-MM-DD; the end must be after the start', () => {
    for (const subscriptionStart of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-1-1', '2026-01-01T00:00:00Z', '', 'tomorrow']) {
      expect(create({ subscriptionStart }), subscriptionStart).toEqual([{ field: 'subscriptionStart', code: 'invalid_date' }]); // and no «date_order» on top of an unreadable date
    }
    expect(create({ subscriptionEnd: '2026-01-01' })).toEqual([{ field: 'subscriptionEnd', code: 'date_order' }]); // the same day is not «after»
    expect(create({ subscriptionEnd: '2025-12-31' })).toEqual([{ field: 'subscriptionEnd', code: 'date_order' }]);
    expect(create({ subscriptionStart: '2028-02-29', subscriptionEnd: '2028-03-01' })).toEqual([]); // a leap day
    expect(create({ subscriptionStart: '2027-02-29', subscriptionEnd: '2027-03-01' })).toEqual([{ field: 'subscriptionStart', code: 'invalid_date' }]);
  });

  it('isRealDate follows the calendar, leap years included', () => {
    expect(['2024-02-29', '2000-02-29', '2025-02-29', '1900-02-29', '2026-04-31'].map(isRealDate)).toEqual([true, true, false, false, false]);
  });

  it('reports every problem at once, in the order of the form', () => {
    expect(fieldsOf(() => parseCreate({ ...VALID, name: ' ', ownerName: '', ownerEmail: 'x', seatCap: 0, subscriptionStart: 'x' }))).toEqual([
      { field: 'name', code: 'required' },
      { field: 'ownerName', code: 'required' },
      { field: 'ownerEmail', code: 'invalid_email' },
      { field: 'seatCap', code: 'seat_cap_range' },
      { field: 'subscriptionStart', code: 'invalid_date' },
    ]);
  });
});

describe('parseCreate: the shape (checked first, so a bad shape never reaches the rules)', () => {
  it('refuses any key the form does not have: a company cannot be created «frozen», with a chosen id or with another role', () => {
    for (const extra of [{ status: 'frozen' }, { id: '00000000-0000-4000-8000-000000000000' }, { role: 'owner' }, { seatsUsed: 0 }]) {
      expect(create(extra), JSON.stringify(extra)).toEqual([{ field: '(body)', code: 'unrecognized_keys' }]);
    }
  });

  it('refuses wrong types and a language that is not one of the three', () => {
    expect(create({ seatCap: '5' })).toEqual([{ field: 'seatCap', code: 'invalid_type' }]);
    expect(create({ name: 42 })).toEqual([{ field: 'name', code: 'invalid_type' }]);
    for (const language of ['fr', 'TR', '', undefined, null]) expect(create({ language }), String(language)).toEqual([{ field: 'language', code: 'invalid_value' }]);
    for (const language of ['tr', 'en', 'ar']) expect(create({ language }), language).toEqual([]);
  });

  it('a body that is not an object is refused as a whole', () => {
    for (const body of [null, undefined, [], 'text', 7]) expect(fieldsOf(() => parseCreate(body)), JSON.stringify(body)).toHaveLength(1);
    expect(fieldsOf(() => parseCreate(null))).toEqual([{ field: '(body)', code: 'invalid_type' }]);
  });

  it('a text beyond 500 characters is cut off by the shape with zod\'s own code, and then the rules are NOT run', () => {
    expect(create({ name: 'x'.repeat(501), seatCap: 0 })).toEqual([{ field: 'name', code: 'too_big' }]);
    expect(create({ ownerEmail: addressOf(501) })).toEqual([{ field: 'ownerEmail', code: 'too_big' }]);
  });
});

describe('parsePatch: a partial edit', () => {
  const current = { subscriptionStart: '2026-01-01', subscriptionEnd: '2027-01-01' };
  const patch = (body: unknown) => fieldsOf(() => parsePatch(body, current));

  it('an empty edit is refused, so no audit entry or write is made for nothing', () => {
    expect(patch({})).toEqual([{ field: '(body)', code: 'nothing_to_change' }]);
  });

  it('returns only what was sent, with the name trimmed', () => {
    expect(parsePatch({ name: '  New name ' }, current)).toEqual({ name: 'New name' });
    expect(parsePatch({ seatCap: 3 }, current)).toEqual({ seatCap: 3 });
    expect(parsePatch({ language: 'ar' }, current)).toEqual({ language: 'ar' });
  });

  it('the end-after-start rule is checked on the RESULT: against the date that is NOT being changed', () => {
    expect(patch({ subscriptionEnd: '2026-01-01' })).toEqual([{ field: 'subscriptionEnd', code: 'date_order' }]); // not after the current start
    expect(patch({ subscriptionEnd: '2025-06-01' }).map((i) => i.code)).toEqual(['date_order']);
    expect(patch({ subscriptionStart: '2027-01-01' }).map((i) => i.code)).toEqual(['date_order']); // not before the current end
    expect(patch({ subscriptionStart: '2030-01-01' }).map((i) => i.code)).toEqual(['date_order']);
    expect(patch({ subscriptionEnd: '2027-06-01' })).toEqual([]);
    expect(patch({ subscriptionStart: '2026-06-01' })).toEqual([]);
  });

  it('two dates sent together are judged together, even if each alone would clash with the stored one', () => {
    expect(parsePatch({ subscriptionStart: '2028-01-01', subscriptionEnd: '2029-01-01' }, current)).toEqual({ subscriptionStart: '2028-01-01', subscriptionEnd: '2029-01-01' });
    expect(patch({ subscriptionStart: '2029-01-01', subscriptionEnd: '2028-01-01' }).map((i) => i.code)).toEqual(['date_order']);
  });

  it('applies the same value rules as creation, and reports them together', () => {
    expect(patch({ name: '  ', seatCap: 16, subscriptionEnd: 'x' })).toEqual([
      { field: 'name', code: 'required' },
      { field: 'seatCap', code: 'seat_cap_range' },
      { field: 'subscriptionEnd', code: 'invalid_date' },
    ]);
    expect(patch({ name: '  ', language: 'xx' })).toEqual([{ field: 'language', code: 'invalid_value' }]); // the language is part of the SHAPE: checked first, the rules do not run
  });

  it('cannot reach what only another operation may change: the owner, the status, the id', () => {
    for (const extra of [{ ownerEmail: 'x@y.co' }, { status: 'frozen' }, { id: '00000000-0000-4000-8000-000000000000' }, { seatsUsed: 0 }]) {
      expect(patch({ name: 'Valid', ...extra }), JSON.stringify(extra)).toEqual([{ field: '(body)', code: 'unrecognized_keys' }]); // the whole body is refused, not just the key
    }
  });
});

describe('parseStatus: freeze, expire or re-activate', () => {
  const status = (body: unknown) => fieldsOf(() => parseStatus(body));

  it('re-activating needs no reason; the reason, when given, is trimmed and kept', () => {
    expect(parseStatus({ status: 'active' })).toEqual({ status: 'active', reason: null });
    expect(parseStatus({ status: 'active', reason: '   ' })).toEqual({ status: 'active', reason: null });
    expect(parseStatus({ status: 'active', reason: '  paid  ' })).toEqual({ status: 'active', reason: 'paid' });
  });

  it('freezing or expiring needs a reason, and spaces are not a reason', () => {
    for (const next of ['frozen', 'expired']) {
      expect(status({ status: next }), next).toEqual([{ field: 'reason', code: 'required' }]);
      expect(status({ status: next, reason: '   ' }), next).toEqual([{ field: 'reason', code: 'required' }]);
      expect(parseStatus({ status: next, reason: ' unpaid invoice ' })).toEqual({ status: next, reason: 'unpaid invoice' });
    }
  });

  it('a reason is at most 500 characters after trimming (the shape stops anything over 2000 first)', () => {
    expect(status({ status: 'frozen', reason: ` ${'x'.repeat(500)} ` })).toEqual([]);
    expect(status({ status: 'frozen', reason: 'x'.repeat(501) })).toEqual([{ field: 'reason', code: 'too_long' }]);
    expect(status({ status: 'frozen', reason: 'x'.repeat(2001) })).toEqual([{ field: 'reason', code: 'too_big' }]);
  });

  it('only the three statuses exist, spelled exactly; and no other key is taken', () => {
    for (const next of ['deleted', 'ACTIVE', 'Frozen', '', undefined]) expect(status({ status: next, reason: 'x' }), String(next)).toEqual([{ field: 'status', code: 'invalid_value' }]);
    expect(status({ status: 'active', companyId: 'x' })).toEqual([{ field: '(body)', code: 'unrecognized_keys' }]);
    expect(status(null)).toEqual([{ field: '(body)', code: 'invalid_type' }]);
  });
});
