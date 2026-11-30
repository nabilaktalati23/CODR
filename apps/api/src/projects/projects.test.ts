import { describe, expect, it } from 'vitest';
import { ApiHttpError } from '../http/errors.js';
import { parseClientCreate, parseClientPatch, parseMemberAdd, parseProjectCreate, parseProjectPatch, parseStatusFilter, PROJECT_KEY } from './validation.js';

const ID = '3f2b8c1e-9d4a-4e6b-8a57-0c1d2e3f4a5b';
const fieldsOf = (work: () => unknown): Array<{ field: string; code: string }> => {
  try {
    work();
  } catch (error) {
    if (error instanceof ApiHttpError) return ((error as unknown as { fields?: Array<{ field: string; code: string }> }).fields ?? []);
    throw error;
  }
  return [];
};

describe('parseProjectCreate', () => {
  it('stores the key in capitals, trims the texts, and turns empty optionals into null', () => {
    expect(parseProjectCreate({ key: ' atl ', name: '  Atlas  ', description: '  ', clientId: null, managerId: undefined, dueDate: '' })).toEqual({ key: 'ATL', name: 'Atlas', description: null, clientId: null, managerId: null, dueDate: null });
    expect(parseProjectCreate({ key: 'Shop', name: 'N', description: ' d ', clientId: ID, managerId: ID, dueDate: '2027-03-15' })).toEqual({ key: 'SHOP', name: 'N', description: 'd', clientId: ID, managerId: ID, dueDate: '2027-03-15' });
  });

  it('the key is 2–6 letters A–Z', () => {
    expect(PROJECT_KEY.test('AB')).toBe(true);
    expect(PROJECT_KEY.test('ABCDEF')).toBe(true);
    for (const bad of ['A', 'ABCDEFG', 'A1', 'A-B', 'ab', 'ÇA', '']) expect(PROJECT_KEY.test(bad), bad).toBe(false);
    for (const bad of ['A', 'ABCDEFG', 'A1B', 'A B', 'ÇAB']) expect(fieldsOf(() => parseProjectCreate({ key: bad, name: 'N' })), bad).toEqual([{ field: 'key', code: 'invalid_key' }]);
    expect(fieldsOf(() => parseProjectCreate({ key: '  ', name: 'N' }))).toEqual([{ field: 'key', code: 'required' }]);
  });

  it('reports every problem at once, by field and code', () => {
    expect(fieldsOf(() => parseProjectCreate({ key: 'x', name: ' ', description: 'd'.repeat(2001), clientId: 'nope', managerId: 'nope', dueDate: '2027-02-31' }))).toEqual([
      { field: 'key', code: 'invalid_key' },
      { field: 'name', code: 'required' },
      { field: 'description', code: 'too_long' },
      { field: 'clientId', code: 'invalid_id' },
      { field: 'managerId', code: 'invalid_id' },
      { field: 'dueDate', code: 'invalid_date' },
    ]);
  });

  it('limits: name 120, description 2000', () => {
    expect(fieldsOf(() => parseProjectCreate({ key: 'AB', name: 'x'.repeat(120), description: 'x'.repeat(2000) }))).toEqual([]);
    expect(fieldsOf(() => parseProjectCreate({ key: 'AB', name: 'x'.repeat(121) }))).toEqual([{ field: 'name', code: 'too_long' }]);
  });

  it.each([[null], [undefined], ['text'], [5], [[]], [{}], [{ key: 'AB', name: 'N', status: 'active' }], [{ key: 'AB', name: 'N', companyId: ID }], [{ key: 5, name: 'N' }]])('refuses the wrong shape %j', (body) => {
    expect(() => parseProjectCreate(body)).toThrow(ApiHttpError);
  });
});

describe('parseProjectPatch', () => {
  it('passes only what was sent, and null clears an optional field', () => {
    expect(parseProjectPatch({ name: ' Yeni ' })).toEqual({ name: 'Yeni' });
    expect(parseProjectPatch({ description: null, clientId: null, dueDate: null })).toEqual({ description: null, clientId: null, dueDate: null });
    expect(parseProjectPatch({ managerId: ID })).toEqual({ managerId: ID });
  });

  it('an empty PATCH, the key, the company, the status and unknown keys are refused', () => {
    expect(fieldsOf(() => parseProjectPatch({}))).toEqual([{ field: '(body)', code: 'nothing_to_change' }]);
    for (const body of [{ key: 'NEW' }, { companyId: ID }, { status: 'active' }, { createdById: ID }, { name: 'ok', extra: 1 }]) expect(() => parseProjectPatch(body)).toThrow(ApiHttpError);
  });

  it('checks the values it does get', () => {
    expect(fieldsOf(() => parseProjectPatch({ name: ' ', dueDate: 'soon', clientId: 'x', managerId: 'y' }))).toEqual([
      { field: 'name', code: 'required' },
      { field: 'clientId', code: 'invalid_id' },
      { field: 'managerId', code: 'invalid_id' },
      { field: 'dueDate', code: 'invalid_date' },
    ]);
  });
});

describe('clients', () => {
  it('create: name required; e-mail lower-cased; empty optionals become null', () => {
    expect(parseClientCreate({ name: ' Atlas ', contactEmail: ' A@B.CO ', contactName: '', note: '  ' })).toEqual({ name: 'Atlas', contactName: null, contactEmail: 'a@b.co', note: null });
    expect(parseClientCreate({ name: 'X' })).toEqual({ name: 'X', contactName: null, contactEmail: null, note: null });
    expect(fieldsOf(() => parseClientCreate({}))).toEqual([{ field: 'name', code: 'required' }]);
    expect(fieldsOf(() => parseClientCreate({ name: ' ' }))).toEqual([{ field: 'name', code: 'required' }]);
  });

  it('limits: name 120, contact name 120, note 1000, a real e-mail', () => {
    expect(fieldsOf(() => parseClientCreate({ name: 'x'.repeat(121), contactName: 'y'.repeat(121), note: 'z'.repeat(1001), contactEmail: 'bad' }))).toEqual([
      { field: 'name', code: 'too_long' },
      { field: 'contactName', code: 'too_long' },
      { field: 'contactEmail', code: 'invalid_email' },
      { field: 'note', code: 'too_long' },
    ]);
  });

  it('patch: only what was sent; null clears; empty and unknown are refused', () => {
    expect(parseClientPatch({ contactName: 'Yeni', note: null })).toEqual({ contactName: 'Yeni', note: null });
    expect(fieldsOf(() => parseClientPatch({}))).toEqual([{ field: '(body)', code: 'nothing_to_change' }]);
    expect(() => parseClientPatch({ companyId: ID })).toThrow(ApiHttpError);
    expect(() => parseClientCreate({ name: 'A', id: ID })).toThrow(ApiHttpError);
  });
});

describe('small parsers', () => {
  it('the team: a user id and nothing else', () => {
    expect(parseMemberAdd({ userId: ID })).toEqual({ userId: ID });
    expect(fieldsOf(() => parseMemberAdd({ userId: 'nope' }))).toEqual([{ field: 'userId', code: 'invalid_id' }]);
    for (const body of [{}, { userId: ID, role: 'manager' }, null, 'x']) expect(() => parseMemberAdd(body)).toThrow(ApiHttpError);
  });

  it('the status filter defaults to «open» and refuses anything unknown', () => {
    expect(parseStatusFilter({})).toBe('open');
    expect(parseStatusFilter(undefined)).toBe('open');
    for (const ok of ['open', 'draft', 'active', 'archived', 'all']) expect(parseStatusFilter({ status: ok })).toBe(ok);
    for (const bad of ['deleted', '', 'ALL', ['open']]) expect(fieldsOf(() => parseStatusFilter({ status: bad }))).toEqual([{ field: 'status', code: 'invalid_value' }]);
  });
});
