import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, configureDemoApi, createCompany, getCompany, listCompanies, MAX_SEATS, resendInvitation, resetDemoData, validateNewCompany } from '.';
import type { Company, NewCompanyInput } from '.';
import { COMPANY_FIXTURES, DEMO_TODAY } from '../../demo/fixtures/companies';

const VALID: NewCompanyInput = {
  name: 'Yeni Ajans',
  ownerName: 'Deniz Acar',
  ownerEmail: 'Deniz@Yeni.example',
  seatCap: 10,
  subscriptionStart: '2026-11-06',
  subscriptionEnd: '2027-11-06',
  language: 'tr',
};

beforeEach(() => {
  localStorage.clear();
  resetDemoData();
  configureDemoApi({ latencyMs: 0, failNext: false });
});

const issues = (input: Partial<NewCompanyInput>, existing: Company[] = []) => validateNewCompany({ ...VALID, ...input }, existing).map((i) => `${i.field}:${i.code}`);

describe('fixtures', () => {
  it('are consistent: caps within 1…15, seats within the cap, sane dates, fictional `.example` addresses only', () => {
    for (const c of COMPANY_FIXTURES) {
      expect(c.seatCap, c.id).toBeGreaterThanOrEqual(1);
      expect(c.seatCap, c.id).toBeLessThanOrEqual(MAX_SEATS);
      expect(c.seatsUsed, c.id).toBeLessThanOrEqual(c.seatCap);
      expect(c.subscriptionEnd > c.subscriptionStart, c.id).toBe(true);
      expect(c.owner.email, c.id).toMatch(/@[a-z]+\.example$/);
    }
    expect(new Set(COMPANY_FIXTURES.map((c) => c.id)).size).toBe(COMPANY_FIXTURES.length);
    expect(new Set(COMPANY_FIXTURES.map((c) => c.owner.email)).size).toBe(COMPANY_FIXTURES.length);
  });

  it('cover every status and both owner states, and agree with «today» (expired = ended before it)', () => {
    expect(new Set(COMPANY_FIXTURES.map((c) => c.status))).toEqual(new Set(['active', 'frozen', 'expired']));
    expect(new Set(COMPANY_FIXTURES.map((c) => c.owner.state))).toEqual(new Set(['active', 'invited']));
    for (const c of COMPANY_FIXTURES.filter((x) => x.status === 'expired')) expect(c.subscriptionEnd < DEMO_TODAY).toBe(true);
    for (const c of COMPANY_FIXTURES.filter((x) => x.status === 'active')) expect(c.subscriptionEnd >= DEMO_TODAY).toBe(true);
  });

  it('never carry a password-like field (accounts are activated from a one-time link)', () => {
    expect(JSON.stringify(COMPANY_FIXTURES).toLowerCase()).not.toMatch(/password|parola|şifre|token|secret/);
  });
});

describe('validateNewCompany', () => {
  it('accepts a complete, valid input', () => {
    expect(issues({})).toEqual([]);
  });

  it('requires a company name, an owner name and an owner e-mail', () => {
    expect(issues({ name: '  ', ownerName: '', ownerEmail: '' })).toEqual(['name:required', 'ownerName:required', 'ownerEmail:required']);
  });

  it.each(['ali', 'ali@', 'ali@x', '@x.com', 'a li@x.com'])('rejects the bad e-mail «%s»', (email) => {
    expect(issues({ ownerEmail: email })).toEqual(['ownerEmail:invalid_email']);
  });

  it('rejects an e-mail that already belongs to another company owner (case-insensitive)', () => {
    expect(issues({ ownerEmail: 'AYSE@atlas.example' }, COMPANY_FIXTURES)).toEqual(['ownerEmail:email_taken']);
  });

  it('keeps the seat cap between 1 and 15, whole numbers only', () => {
    for (const bad of [0, -1, 16, 100, 2.5, Number.NaN]) expect(issues({ seatCap: bad }), String(bad)).toEqual(['seatCap:seat_cap_range']);
    for (const good of [1, 8, 15]) expect(issues({ seatCap: good }), String(good)).toEqual([]);
  });

  it('checks the dates: real calendar dates, and the end after the start', () => {
    expect(issues({ subscriptionStart: '2026-13-01' })).toEqual(['subscriptionStart:invalid_date']);
    expect(issues({ subscriptionEnd: '2026-02-30' })).toEqual(['subscriptionEnd:invalid_date']);
    expect(issues({ subscriptionStart: '06.11.2026' })).toEqual(['subscriptionStart:invalid_date']);
    expect(issues({ subscriptionEnd: '2026-11-06' })).toEqual(['subscriptionEnd:date_order']);
    expect(issues({ subscriptionEnd: '2026-01-01' })).toEqual(['subscriptionEnd:date_order']);
  });

  it('reports every problem at once, not just the first', () => {
    expect(issues({ name: '', seatCap: 20, subscriptionEnd: '2020-01-01' })).toEqual(['name:required', 'seatCap:seat_cap_range', 'subscriptionEnd:date_order']);
  });
});

describe('listCompanies / getCompany', () => {
  it('lists the fixtures, newest first', async () => {
    const list = await listCompanies();
    expect(list).toHaveLength(COMPANY_FIXTURES.length);
    expect(list[0]?.id).toBe('c-006'); // created 2026-11-03
    for (let i = 1; i < list.length; i++) expect((list[i - 1]?.createdAt ?? '') >= (list[i]?.createdAt ?? '')).toBe(true);
  });

  it('returns copies: changing a result never changes the store', async () => {
    const [first] = await listCompanies();
    if (first) first.name = 'HACKED';
    expect((await listCompanies())[0]?.name).not.toBe('HACKED');
  });

  it('finds one company, or fails with not_found', async () => {
    expect((await getCompany('c-003')).name).toBe('Nile Studio');
    await expect(getCompany('c-999')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('createCompany', () => {
  it('creates an active company whose Owner/Admin is «invited» and holds the first seat', async () => {
    const { company } = await createCompany(VALID);

    expect(company).toMatchObject({ name: 'Yeni Ajans', status: 'active', seatCap: 10, seatsUsed: 1, language: 'tr', createdAt: DEMO_TODAY });
    expect(company.owner).toEqual({ name: 'Deniz Acar', email: 'deniz@yeni.example', state: 'invited' });
    expect(company.id).toBe('c-008');
  });

  it('«sends» a simulated invitation to the lowercase e-mail, valid for 72 hours, with no password and no link in the result', async () => {
    const { invitation } = await createCompany(VALID);

    expect(invitation).toEqual({ sentTo: 'deniz@yeni.example', expiresAt: '2026-11-09T12:00:00.000Z', simulated: true });
    expect(JSON.stringify(invitation).toLowerCase()).not.toMatch(/password|token|http/);
  });

  it('puts the new company first in the list and keeps it after a «reload» (localStorage)', async () => {
    await createCompany(VALID);
    expect((await listCompanies())[0]?.name).toBe('Yeni Ajans');

    // a fresh module state reads the same data back from localStorage
    expect(JSON.parse(localStorage.getItem('codr.demo.companies') ?? '[]')).toHaveLength(COMPANY_FIXTURES.length + 1);
  });

  it('rejects invalid input with ALL the issues and stores nothing', async () => {
    const error = await createCompany({ ...VALID, name: '', seatCap: 99 }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('validation');
    expect((error as ApiError).issues.map((i) => i.code)).toEqual(['required', 'seat_cap_range']);
    expect(await listCompanies()).toHaveLength(COMPANY_FIXTURES.length);
  });

  it('refuses a second company for the same owner e-mail', async () => {
    await createCompany(VALID);
    await expect(createCompany({ ...VALID, name: 'Başka' })).rejects.toMatchObject({ code: 'validation', issues: [{ field: 'ownerEmail', code: 'email_taken' }] });
  });

  it('gives each new company the next free id', async () => {
    const a = await createCompany(VALID);
    const b = await createCompany({ ...VALID, ownerEmail: 'iki@yeni.example' });
    expect([a.company.id, b.company.id]).toEqual(['c-008', 'c-009']);
  });
});

describe('resendInvitation', () => {
  it('re-sends to an owner who has not activated yet', async () => {
    const receipt = await resendInvitation('c-006');
    expect(receipt).toMatchObject({ sentTo: 'omar@delta.example', simulated: true });
  });

  it('refuses an owner who is already active, and an unknown company', async () => {
    await expect(resendInvitation('c-001')).rejects.toMatchObject({ code: 'validation', issues: [{ code: 'already_active' }] });
    await expect(resendInvitation('c-999')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('simulated network', () => {
  it('can fail the next call like a lost connection, then works again', async () => {
    configureDemoApi({ failNext: true });
    await expect(listCompanies()).rejects.toMatchObject({ code: 'network' });
    await expect(listCompanies()).resolves.toHaveLength(COMPANY_FIXTURES.length);
  });

  it('can fail a write without storing anything', async () => {
    configureDemoApi({ failNext: true });
    await expect(createCompany(VALID)).rejects.toMatchObject({ code: 'network' });
    expect(await listCompanies()).toHaveLength(COMPANY_FIXTURES.length);
  });

  it('really waits when a latency is set', async () => {
    configureDemoApi({ latencyMs: 60 });
    const started = Date.now();
    await listCompanies();
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });
});

describe('storage problems', () => {
  it('falls back to the fixtures when the stored data is corrupt', async () => {
    localStorage.setItem('codr.demo.companies', '{not json');
    resetDemoData();
    localStorage.setItem('codr.demo.companies', '{not json');
    expect(await listCompanies()).toHaveLength(COMPANY_FIXTURES.length);
  });
});
