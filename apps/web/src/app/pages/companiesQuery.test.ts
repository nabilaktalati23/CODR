import { describe, expect, it } from 'vitest';
import { company } from '../../test/fakeApi';
import { DEFAULT_QUERY, PAGE_SIZE, applyQuery, parseQuery, toParams, type CompaniesQuery } from './companiesQuery';

const q = (over: Partial<CompaniesQuery> = {}): CompaniesQuery => ({ ...DEFAULT_QUERY, ...over });
const names = (rows: Array<{ name: string }>) => rows.map((r) => r.name);

describe('parseQuery / toParams (the view lives in the address)', () => {
  it('reads every parameter', () => {
    expect(parseQuery(new URLSearchParams('q=atlas&durum=frozen&sirala=end&yon=desc&sayfa=3'))).toEqual({ q: 'atlas', status: 'frozen', sort: 'end', dir: 'desc', page: 3 });
  });

  it('falls back to the defaults for anything unknown or malformed', () => {
    expect(parseQuery(new URLSearchParams('durum=hacked&sirala=password&yon=sideways&sayfa=-2'))).toEqual(DEFAULT_QUERY);
    expect(parseQuery(new URLSearchParams('sayfa=1.5')).page).toBe(1);
    expect(parseQuery(new URLSearchParams('sayfa=abc')).page).toBe(1);
    expect(parseQuery(new URLSearchParams('sayfa=0')).page).toBe(1);
    expect(parseQuery(new URLSearchParams('')).q).toBe('');
  });

  it('caps the search text at 100 characters', () => {
    expect(parseQuery(new URLSearchParams({ q: 'x'.repeat(500) })).q).toHaveLength(100);
  });

  it('round-trips, and leaves the defaults out of the address', () => {
    const query = q({ q: 'bora', status: 'expired', sort: 'seats', dir: 'desc', page: 2 });
    expect(parseQuery(toParams(query))).toEqual(query);
    expect(toParams(DEFAULT_QUERY).toString()).toBe('');
    expect(toParams(q({ q: '   ' })).toString()).toBe('');
  });
});

describe('applyQuery', () => {
  const list = [
    company({ name: 'Çınar', status: 'expired', seatsUsed: 9, subscriptionEnd: '2026-10-01' }),
    company({ name: 'Atlas', status: 'active', seatsUsed: 2, subscriptionEnd: '2026-12-01' }),
    company({ name: 'Bora', status: 'frozen', seatsUsed: 5, subscriptionEnd: '2026-11-15', owner: { name: 'İlker Şahin', email: 'ilker@bora.example', state: 'invited' } }),
    company({ name: 'Deniz', status: 'active', seatsUsed: 5, seatCap: 15, subscriptionEnd: '2027-02-01', owner: null }),
  ];

  it('sorts by name in the Turkish alphabet (Ç after C, before D), ascending and descending', () => {
    expect(names(applyQuery(list, q(), 'tr').rows)).toEqual(['Atlas', 'Bora', 'Çınar', 'Deniz']);
    expect(names(applyQuery(list, q({ dir: 'desc' }), 'tr').rows)).toEqual(['Deniz', 'Çınar', 'Bora', 'Atlas']);
  });

  it('sorts by status (active, frozen, expired), by seats used, and by end date', () => {
    expect(names(applyQuery(list, q({ sort: 'status' }), 'tr').rows)).toEqual(['Atlas', 'Deniz', 'Bora', 'Çınar']);
    expect(names(applyQuery(list, q({ sort: 'seats' }), 'tr').rows)).toEqual(['Atlas', 'Bora', 'Deniz', 'Çınar']);
    expect(names(applyQuery(list, q({ sort: 'end' }), 'tr').rows)).toEqual(['Çınar', 'Bora', 'Atlas', 'Deniz']);
    expect(names(applyQuery(list, q({ sort: 'end', dir: 'desc' }), 'tr').rows)).toEqual(['Deniz', 'Atlas', 'Bora', 'Çınar']);
  });

  it('filters by status', () => {
    expect(names(applyQuery(list, q({ status: 'active' }), 'tr').rows)).toEqual(['Atlas', 'Deniz']);
    expect(applyQuery(list, q({ status: 'frozen' }), 'tr').total).toBe(1);
  });

  it('searches name, owner name and owner e-mail, ignoring case and Turkish accents', () => {
    expect(names(applyQuery(list, q({ q: 'cinar' }), 'tr').rows)).toEqual(['Çınar']);
    expect(names(applyQuery(list, q({ q: 'ILKER' }), 'tr').rows)).toEqual(['Bora']); // owner name İlker, typed without the dot
    expect(names(applyQuery(list, q({ q: 'sahin' }), 'tr').rows)).toEqual(['Bora']);
    expect(names(applyQuery(list, q({ q: 'ilker@bora' }), 'tr').rows)).toEqual(['Bora']);
    expect(applyQuery(list, q({ q: 'nothing like this' }), 'tr').total).toBe(0);
  });

  it('a company without an owner is still found by its name', () => {
    expect(names(applyQuery(list, q({ q: 'deniz' }), 'tr').rows)).toEqual(['Deniz']);
  });

  it('combines search and status', () => {
    expect(names(applyQuery(list, q({ q: 'a', status: 'active' }), 'tr').rows)).toEqual(['Atlas']); // «Deniz» has no «a» in name; its owner is null
  });

  it('breaks ties by name so the order never jumps', () => {
    const tied = [company({ name: 'Zeta', seatsUsed: 4 }), company({ name: 'Alfa', seatsUsed: 4 }), company({ name: 'Mim', seatsUsed: 4 })];
    expect(names(applyQuery(tied, q({ sort: 'seats' }), 'tr').rows)).toEqual(['Alfa', 'Mim', 'Zeta']);
    expect(names(applyQuery(tied, q({ sort: 'seats', dir: 'desc' }), 'tr').rows)).toEqual(['Alfa', 'Mim', 'Zeta']);
  });

  it('does not change the list it was given', () => {
    const copy = names(list);
    applyQuery(list, q({ sort: 'end', dir: 'desc' }), 'tr');
    expect(names(list)).toEqual(copy);
  });

  describe('paging', () => {
    const many = Array.from({ length: PAGE_SIZE * 2 + 3 }, (_, i) => company({ name: `Sirket ${String(i + 1).padStart(2, '0')}` }));

    it('cuts pages of ten and counts them', () => {
      const first = applyQuery(many, q(), 'tr');
      expect(first.rows).toHaveLength(PAGE_SIZE);
      expect(first.pageCount).toBe(3);
      expect(first.total).toBe(23);
      expect(names(applyQuery(many, q({ page: 3 }), 'tr').rows)).toEqual(['Sirket 21', 'Sirket 22', 'Sirket 23']);
    });

    it('moves a page past the end to the last page, and is never below 1 even when nothing matches', () => {
      expect(applyQuery(many, q({ page: 99 }), 'tr').page).toBe(3);
      const none = applyQuery(many, q({ q: 'zzz', page: 5 }), 'tr');
      expect(none).toMatchObject({ page: 1, pageCount: 1, total: 0, rows: [] });
    });
  });
});
