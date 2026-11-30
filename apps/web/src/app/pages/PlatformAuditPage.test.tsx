import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuditItem } from '../../api';
import { MESSAGES } from '../../i18n/messages';
import { PLATFORM_ADMIN, apiError, company, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/renderApp';
import { parseFilters } from './PlatformAuditPage';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

const ATLAS = company({ name: 'Atlas Yazılım', id: 'id-Atlas' });
const item = (over: Partial<AuditItem> & { id: string }): AuditItem => ({ at: '2026-11-05T09:00:00.000Z', actorKind: 'platform_admin', actorId: 'admin-1', companyId: ATLAS.id, action: 'company.created', targetKind: 'company', targetId: ATLAS.id, details: {}, ...over });

const SAMPLE: AuditItem[] = [
  item({ id: '9', at: '2026-11-07T10:00:00.000Z', action: 'company.status_changed', details: { from: 'active', to: 'frozen', reason: 'Ödeme gecikti' } }),
  item({ id: '8', at: '2026-11-06T10:00:00.000Z', action: 'company.updated', details: { changed: ['seatCap', 'subscriptionEnd'] } }),
  item({ id: '7', at: '2026-11-05T10:00:00.000Z', actorKind: 'system', actorId: null, companyId: null, action: 'auth.login_failed', details: { area: 'platform', reason: 'invalid_credentials' } }),
  item({ id: '6', at: '2026-11-04T10:00:00.000Z', actorKind: 'user', action: 'auth.login_blocked', details: { reason: 'company_frozen' } }),
  item({ id: '5', at: '2026-11-03T10:00:00.000Z', action: 'company.created', details: { seatCap: 5, language: 'tr' } }),
];

type Page = { items: AuditItem[]; nextBefore: string | null };
async function open(audit: (r: FakeRequest) => Response | Promise<Response> = () => json({ items: SAMPLE, nextBefore: null } satisfies Page), address = '/platform/denetim', extra: Record<string, (r: FakeRequest) => Response | Promise<Response>> = {}) {
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)),
    'GET /platform/companies': () => json({ companies: [ATLAS, company({ name: 'Bora Dijital', id: 'id-Bora' })] }),
    'GET /platform/audit': audit,
    ...extra,
  });
  const view = renderApp(address);
  await screen.findByRole('heading', { level: 1, name: T('audit.title') });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const auditCalls = (api: FakeApi) => api.calls.filter((c) => c.path === '/platform/audit');
const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const failure = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};

describe('parseFilters', () => {
  it('reads known values and falls back to «all» for anything else', () => {
    expect(parseFilters(new URLSearchParams('islem=company.updated&sirket=abc-123'))).toEqual({ action: 'company.updated', company: 'abc-123' });
    expect(parseFilters(new URLSearchParams('islem=drop%20table&sirket=%3Cscript%3E'))).toEqual({ action: 'all', company: '' });
    expect(parseFilters(new URLSearchParams(''))).toEqual({ action: 'all', company: '' });
    expect(parseFilters(new URLSearchParams({ sirket: 'a'.repeat(65) })).company).toBe('');
  });
});

describe('«Denetim Kaydı» — the list', () => {
  it('shows each record in words, in the order the server gave (newest first)', async () => {
    await open();
    const r = rows();
    expect(r).toHaveLength(5);
    expect(r[0]).toHaveTextContent(T('audit.actCompanyStatus'));
    expect(r[0]).toHaveTextContent('Aktif → Dondurulmuş — Ödeme gecikti');
    expect(r[1]).toHaveTextContent(T('audit.actCompanyUpdated'));
    expect(r[1]).toHaveTextContent(`${T('company.seatCap')}, ${T('company.end')}`);
    expect(r[2]).toHaveTextContent(T('audit.actLoginFailed'));
    expect(r[2]).toHaveTextContent(T('audit.areaPlatform'));
    expect(r[3]).toHaveTextContent(T('audit.actLoginBlocked'));
    expect(r[3]).toHaveTextContent(T('audit.blockedFrozen'));
    expect(r[4]).toHaveTextContent(T('audit.actCompanyCreated'));
    expect(screen.getByText(T('audit.count').replace('{n}', '5'))).toBeInTheDocument();
  });

  it('names who did it (platform administrator / company user / system) and links the company by NAME, never by id', async () => {
    await open();
    const r = rows();
    expect(within(r[0]!).getByText(T('audit.actorPlatform'))).toBeInTheDocument();
    expect(within(r[2]!).getByText(T('audit.actorSystem'))).toBeInTheDocument();
    expect(within(r[3]!).getByText(T('audit.actorUser'))).toBeInTheDocument();
    expect(within(r[0]!).getByRole('link', { name: 'Atlas Yazılım' })).toHaveAttribute('href', '/platform/sirketler/id-Atlas');
    expect(within(r[2]!).getByText(T('audit.noCompany'))).toBeInTheDocument(); // an event without a company
    expect(document.body.textContent).not.toContain('id-Atlas');
  });

  it('writes the time in the viewer’s locale and keeps the machine time in the element', async () => {
    await open();
    const time = within(rows()[0]!).getByText(/2026/);
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('datetime', '2026-11-07T10:00:00.000Z');
  });

  it('shows an unknown event code as plain text and a malformed detail as nothing, without failing', async () => {
    await open(() => json({ items: [item({ id: '1', action: 'future.event', details: 'garbage' }), item({ id: '2', action: 'company.updated', details: null }), item({ id: '3', action: 'company.status_changed', details: { from: 7, to: ['x'] } })], nextBefore: null }));
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toHaveTextContent('future.event');
  });

  it('a company the page could not look up shows «unknown company», not the id', async () => {
    await open(() => json({ items: [item({ id: '1', companyId: 'id-Gone' })], nextBefore: null }));
    expect(rows()[0]).toHaveTextContent(T('audit.unknownCompany'));
    expect(document.body.textContent).not.toContain('id-Gone');
  });

  it('still works when the company list itself cannot be loaded', async () => {
    await open(undefined, '/platform/denetim', { 'GET /platform/companies': () => apiError(500, 'internal_error') });
    expect(rows()).toHaveLength(5);
    expect(rows()[0]).toHaveTextContent(T('audit.unknownCompany'));
  });
});

describe('«Denetim Kaydı» — filters', () => {
  it('filtering by event asks the server for exactly that event and keeps the choice in the address', async () => {
    const user = userEvent.setup();
    const { api, router } = await open();
    await user.selectOptions(screen.getByLabelText(T('audit.filterAction')), 'company.updated');
    await waitFor(() => expect(auditCalls(api).at(-1)!.query.get('action')).toBe('company.updated'));
    expect(router.state.location.search).toBe('?islem=company.updated');
  });

  it('filtering by company sends its id; the options are company NAMES', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    const select = screen.getByLabelText(T('audit.filterCompany'));
    expect(within(select).getByRole('option', { name: 'Bora Dijital' })).toBeInTheDocument();
    await user.selectOptions(select, 'id-Bora');
    await waitFor(() => expect(auditCalls(api).at(-1)!.query.get('companyId')).toBe('id-Bora'));
  });

  it('sends no filter parameters by default, and always a limit', async () => {
    const { api } = await open();
    const q = auditCalls(api)[0]!.query;
    expect(q.get('action')).toBeNull();
    expect(q.get('companyId')).toBeNull();
    expect(q.get('limit')).toBe('50');
  });

  it('opens straight into a saved view from the address, and ignores a malformed one', async () => {
    const { api } = await open(undefined, '/platform/denetim?islem=auth.login&sirket=id-Atlas');
    expect(screen.getByLabelText(T('audit.filterAction'))).toHaveValue('auth.login');
    expect(screen.getByLabelText(T('audit.filterCompany'))).toHaveValue('id-Atlas');
    expect(auditCalls(api)[0]!.query.get('action')).toBe('auth.login');
    const again = await open(undefined, '/platform/denetim?islem=hack&sirket=%3Cb%3E');
    expect(auditCalls(again.api)[0]!.query.get('action')).toBeNull();
  });

  it('with nothing found, says so; «clear filters» brings everything back', async () => {
    const user = userEvent.setup();
    await open((r) => json({ items: r.query.get('action') ? [] : SAMPLE, nextBefore: null }));
    await user.selectOptions(screen.getByLabelText(T('audit.filterAction')), 'auth.logout');
    expect(await screen.findByText(T('audit.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: T('audit.clear') }));
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(screen.getByLabelText(T('audit.filterAction'))).toHaveValue('all');
  });

  it('an empty log (no filter) says «no records yet» and offers no «clear»', async () => {
    await open(() => json({ items: [], nextBefore: null }));
    expect(screen.getByText(T('audit.emptyAll'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('audit.clear') })).not.toBeInTheDocument();
  });
});

describe('«Denetim Kaydı» — more records', () => {
  const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => item({ id: String(from - i), at: `2026-10-${String(30 - (from - i)).padStart(2, '0')}T10:00:00.000Z` }));

  it('«show more» asks for the records BEFORE the cursor and appends them; the button goes when there are no more', async () => {
    const user = userEvent.setup();
    const { api } = await open((r) => (r.query.get('before') ? json({ items: many(10, 3), nextBefore: null }) : json({ items: many(20, 10), nextBefore: '11' })));
    expect(rows()).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: T('audit.loadMore') }));
    await waitFor(() => expect(rows()).toHaveLength(13));
    expect(auditCalls(api).at(-1)!.query.get('before')).toBe('11');
    expect(screen.queryByRole('button', { name: T('audit.loadMore') })).not.toBeInTheDocument();
    expect(screen.getByText(T('audit.count').replace('{n}', '13'))).toBeInTheDocument();
  });

  it('keeps the filter when it asks for more', async () => {
    const user = userEvent.setup();
    const { api } = await open((r) => json({ items: many(20, 2), nextBefore: r.query.get('before') ? null : '11' }), '/platform/denetim?islem=auth.login');
    await user.click(screen.getByRole('button', { name: T('audit.loadMore') }));
    await waitFor(() => expect(auditCalls(api)).toHaveLength(2));
    expect(auditCalls(api)[1]!.query.get('action')).toBe('auth.login');
    expect(auditCalls(api)[1]!.query.get('before')).toBe('11');
  });

  it('a failed «show more» says so, keeps what is shown, and can be tried again', async () => {
    const user = userEvent.setup();
    let calls = 0;
    await open((r) => {
      if (!r.query.get('before')) return json({ items: many(20, 2), nextBefore: '11' });
      return ++calls === 1 ? apiError(500, 'internal_error') : json({ items: many(10, 1), nextBefore: null });
    });
    await user.click(screen.getByRole('button', { name: T('audit.loadMore') }));
    expect(await failure()).toHaveTextContent(T('auth.errors.generic'));
    expect(rows()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: T('audit.loadMore') }));
    await waitFor(() => expect(rows()).toHaveLength(3));
  });

  it('ignores a second click while loading (never asks twice for the same page)', async () => {
    const user = userEvent.setup();
    let finish: (r: Response) => void = () => undefined;
    let moreCalls = 0;
    await open((r) => {
      if (!r.query.get('before')) return json({ items: many(20, 2), nextBefore: '11' });
      moreCalls++;
      return new Promise<Response>((resolve) => (finish = resolve));
    });
    await user.click(screen.getByRole('button', { name: T('audit.loadMore') }));
    const busy = await screen.findByRole('button', { name: T('audit.loadingMore') });
    await user.click(busy);
    expect(moreCalls).toBe(1);
    await act(async () => finish(json({ items: many(10, 1), nextBefore: null })));
    await waitFor(() => expect(rows()).toHaveLength(3));
  });

  it('changing the filter starts again from the newest (records of the old view are dropped)', async () => {
    const user = userEvent.setup();
    await open((r) => {
      if (r.query.get('action') === 'auth.login') return json({ items: [item({ id: '100', action: 'auth.login' })], nextBefore: null });
      return json({ items: many(20, 2), nextBefore: '11' });
    });
    await user.click(screen.getByRole('button', { name: T('audit.loadMore') }));
    await user.selectOptions(screen.getByLabelText(T('audit.filterAction')), 'auth.login');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent(T('audit.actLogin'));
  });
});

describe('«Denetim Kaydı» — around the list', () => {
  it('a failed load shows one alert with retry (never the server text); retry then shows the list', async () => {
    let calls = 0;
    const user = userEvent.setup();
    const { api } = await open(() => (++calls === 1 ? apiError(500, 'internal_error') : json({ items: SAMPLE, nextBefore: null })));
    const alert = await failure();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
    await user.click(within(alert).getByRole('button', { name: T('overview.retry') }));
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(auditCalls(api)).toHaveLength(2);
  });

  it('an unreachable server gets the connection wording', async () => {
    await open(() => {
      throw new TypeError('offline');
    });
    expect(await failure()).toHaveTextContent(T('auth.errors.network'));
  });

  it('refresh asks again and shows the new records', async () => {
    const user = userEvent.setup();
    let calls = 0;
    await open(() => json({ items: ++calls === 1 ? SAMPLE : SAMPLE.slice(0, 2), nextBefore: null }));
    expect(rows()).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: T('overview.refresh') }));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it('a session that ended (401) sends the person to sign in', async () => {
    const { router } = await open(() => apiError(401, 'unauthenticated'));
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('is in the menu, marked as the current place, with its breadcrumb', async () => {
    await open();
    const nav = screen.getByRole('navigation', { name: T('shell.mainNav') });
    expect(within(nav).getByRole('link', { name: T('shell.audit') })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: T('shell.breadcrumb') })).toHaveTextContent(`${T('shell.platform')}›${T('shell.audit')}`);
    await waitFor(() => expect(document.title).toBe(`${T('audit.title')} — CODR`));
  });

  it('speaks English and Arabic', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['audit.title'] })).toBeInTheDocument();
    expect(rows()[0]).toHaveTextContent('Company status changed');
    expect(rows()[0]).toHaveTextContent('Active → Frozen');
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['audit.title'] })).toBeInTheDocument();
  });
});
