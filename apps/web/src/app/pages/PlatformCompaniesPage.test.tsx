import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MESSAGES } from '../../i18n/messages';
import { PLATFORM_ADMIN, apiError, company, installFakeApi, json, removeFakeApi, withToken } from '../../test/fakeApi';
import { renderApp } from '../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

const LIST = [
  company({ name: 'Çınar', status: 'expired', seatsUsed: 9, subscriptionEnd: '2026-10-01' }),
  company({ name: 'Atlas', status: 'active', seatsUsed: 2, subscriptionEnd: '2026-12-01' }),
  company({ name: 'Bora', status: 'frozen', seatsUsed: 5, subscriptionEnd: '2026-11-15', owner: { name: 'İlker Şahin', email: 'ilker@bora.example', state: 'invited' } }),
  company({ name: 'Deniz', status: 'active', seatsUsed: 5, seatCap: 15, subscriptionEnd: '2027-02-01', owner: null }),
];

const open = async (companies: unknown = LIST, address = '/platform/sirketler') => {
  const handler = typeof companies === 'function' ? (companies as () => Response | Promise<Response>) : () => json({ companies });
  const api = installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)), 'GET /platform/companies': handler });
  const view = renderApp(address);
  await screen.findByRole('heading', { level: 1, name: T('companies.title') });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
};
const rowNames = () => within(screen.getByRole('table')).getAllByRole('rowheader').map((c) => c.textContent);
const failureAlert = () => screen.findAllByRole('alert').then((all) => all.find((a) => a.textContent?.trim()) ?? all[0]!);

describe('«Şirketler» (companies list)', () => {
  it('shows each company with owner, status, seats «used / cap» and the subscription end date', async () => {
    await open();
    const table = screen.getByRole('table', { name: T('companies.caption') });
    const bora = within(table).getByRole('rowheader', { name: 'Bora' }).closest('tr')!;
    expect(within(bora).getByText('İlker Şahin')).toBeInTheDocument();
    expect(within(bora).getByText('ilker@bora.example')).toBeInTheDocument();
    expect(within(bora).getByText(T('companies.ownerInvited'))).toBeInTheDocument();
    expect(within(bora).getByText(T('overview.frozen'))).toBeInTheDocument();
    expect(within(bora).getByText('5 / 10')).toBeInTheDocument();
    expect(within(bora).getByText('15 Kasım 2026')).toBeInTheDocument();
    const deniz = within(table).getByRole('rowheader', { name: 'Deniz' }).closest('tr')!;
    expect(within(deniz).getByText(T('companies.noOwner'))).toBeInTheDocument();
  });

  it('each company name is a link to its detail page', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    const link = screen.getByRole('link', { name: 'Bora' });
    expect(link).toHaveAttribute('href', '/platform/sirketler/id-Bora');
    await user.click(link);
    expect(router.state.location.pathname).toBe('/platform/sirketler/id-Bora');
  });

  it('starts sorted by name (Turkish alphabet) and says how many there are', async () => {
    await open();
    expect(rowNames()).toEqual(['Atlas', 'Bora', 'Çınar', 'Deniz']);
    expect(screen.getByText(T('companies.count').replace('{n}', '4'))).toBeInTheDocument();
  });

  it('a column header sorts: first click ascending, second click descending, with aria-sort telling which', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    const header = () => screen.getByRole('columnheader', { name: new RegExp(T('companies.colEnd')) });
    expect(header()).toHaveAttribute('aria-sort', 'none');
    await user.click(within(header()).getByRole('button'));
    expect(header()).toHaveAttribute('aria-sort', 'ascending');
    expect(rowNames()).toEqual(['Çınar', 'Bora', 'Atlas', 'Deniz']);
    await user.click(within(header()).getByRole('button'));
    expect(header()).toHaveAttribute('aria-sort', 'descending');
    expect(rowNames()).toEqual(['Deniz', 'Atlas', 'Bora', 'Çınar']);
    expect(router.state.location.search).toBe('?sirala=end&yon=desc');
    expect(screen.getByRole('columnheader', { name: new RegExp(T('companies.colCompany')) })).toHaveAttribute('aria-sort', 'none');
  });

  it('filters by status and keeps the choice in the address', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    await user.selectOptions(screen.getByLabelText(T('companies.status')), 'active');
    expect(rowNames()).toEqual(['Atlas', 'Deniz']);
    expect(screen.getByText(T('companies.count').replace('{n}', '2'))).toBeInTheDocument();
    expect(router.state.location.search).toBe('?durum=active');
  });

  it('searches while typing — by name, owner name (Turkish letters folded) and e-mail', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    const box = screen.getByLabelText(T('companies.search'));
    await user.type(box, 'ilker');
    await waitFor(() => expect(rowNames()).toEqual(['Bora']));
    expect(screen.getByText(T('companies.countOne'))).toBeInTheDocument();
    expect(router.state.location.search).toBe('?q=ilker');
    await user.clear(box);
    await user.type(box, 'CINAR');
    await waitFor(() => expect(rowNames()).toEqual(['Çınar']));
    expect(box).toHaveFocus(); // typing never loses the focus while the list updates
  });

  it('keeps every letter of fast typing (the address catches up a moment later, never the other way round)', async () => {
    const user = userEvent.setup({ delay: null });
    const { router } = await open();
    const box = screen.getByLabelText(T('companies.search'));
    await user.type(box, 'abcdefghij');
    expect(box).toHaveValue('abcdefghij');
    await waitFor(() => expect(router.state.location.search).toBe('?q=abcdefghij'));
    expect(box).toHaveValue('abcdefghij');
  });

  it('follows the address when it changes from outside the box (back button, a shared link)', async () => {
    const { router } = await open();
    await act(async () => {
      await router.navigate('/platform/sirketler?q=bora');
    });
    expect(screen.getByLabelText(T('companies.search'))).toHaveValue('bora');
    await waitFor(() => expect(rowNames()).toEqual(['Bora']));
    await act(async () => {
      await router.navigate('/platform/sirketler');
    });
    expect(screen.getByLabelText(T('companies.search'))).toHaveValue('');
    expect(rowNames()).toHaveLength(4);
  });

  it('opens straight into a saved view from the address (reload / back / shared link)', async () => {
    await open(LIST, '/platform/sirketler?durum=active&sirala=seats&yon=desc&q=e');
    expect(rowNames()).toEqual(['Deniz', 'Atlas']); // «e» matches Deniz by name and Atlas by its owner's e-mail («…example»)
    expect(screen.getByLabelText(T('companies.search'))).toHaveValue('e');
    expect(screen.getByLabelText(T('companies.status'))).toHaveValue('active');
  });

  it('ignores a malformed address instead of breaking', async () => {
    await open(LIST, '/platform/sirketler?durum=zzz&sirala=password&yon=up&sayfa=-4');
    expect(rowNames()).toEqual(['Atlas', 'Bora', 'Çınar', 'Deniz']);
  });

  it('with no match: says so and «clear filters» brings everything back', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText(T('companies.status')), 'frozen');
    await user.type(screen.getByLabelText(T('companies.search')), 'zzzz');
    expect(await screen.findByRole('heading', { name: T('companies.noMatchTitle') })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: T('companies.clear') }));
    expect(rowNames()).toHaveLength(4); // the status filter was cleared too, not only the text
    expect(screen.getByLabelText(T('companies.search'))).toHaveValue('');
    expect(screen.getByLabelText(T('companies.status'))).toHaveValue('all');
  });

  it('pages of ten: next/previous work, the page is in the address, and a new filter returns to page 1', async () => {
    const many = Array.from({ length: 23 }, (_, i) => company({ name: `Sirket ${String(i + 1).padStart(2, '0')}` }));
    const user = userEvent.setup();
    const { router } = await open(many);
    expect(rowNames()).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: T('pagination.next') }));
    expect(rowNames()?.[0]).toBe('Sirket 11');
    expect(router.state.location.search).toBe('?sayfa=2');
    await user.click(screen.getByRole('button', { name: T('pagination.page').replace('{n}', '3') }));
    expect(rowNames()).toEqual(['Sirket 21', 'Sirket 22', 'Sirket 23']);
    await user.selectOptions(screen.getByLabelText(T('companies.status')), 'active');
    expect(rowNames()?.[0]).toBe('Sirket 01');
    expect(router.state.location.search).toBe('?durum=active');
  });

  it('no pagination when everything fits one page', async () => {
    await open();
    expect(screen.queryByRole('navigation', { name: T('pagination.label') })).not.toBeInTheDocument();
  });

  it('an empty platform shows the honest empty state, no table and no filters', async () => {
    await open([]);
    expect(screen.getByRole('region', { name: T('overview.emptyTitle') })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(T('companies.search'))).not.toBeInTheDocument();
  });

  it('a failed load shows one alert with retry; retry loads the list', async () => {
    let calls = 0;
    const user = userEvent.setup();
    const { api } = await open(() => (++calls === 1 ? apiError(500, 'internal_error') : json({ companies: LIST })));
    const alert = await failureAlert();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
    await user.click(within(alert).getByRole('button', { name: T('overview.retry') }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(api.count('GET /platform/companies')).toBe(2);
  });

  it('a proxy or gateway page (HTML, 502) means the server did not answer: the connection wording, none of the page', async () => {
    await open(() => new Response('<html>Bad Gateway internal-host-7</html>', { status: 502, headers: { 'content-type': 'text/html' } }));
    const alert = await failureAlert();
    expect(alert).toHaveTextContent(T('auth.errors.network'));
    expect(alert).not.toHaveTextContent(/Gateway|internal|html/i);
  });

  it('an unreachable server gets the connection wording', async () => {
    await open(() => {
      throw new TypeError('offline');
    });
    expect(await failureAlert()).toHaveTextContent(T('auth.errors.network'));
  });

  it('refresh asks again and shows the new list; the old list is replaced by the loading status meanwhile', async () => {
    let second: ((r: Response) => void) | null = null;
    let calls = 0;
    const user = userEvent.setup();
    await open(() => (++calls === 1 ? json({ companies: LIST }) : new Promise<Response>((resolve) => (second = resolve))));
    await user.click(screen.getByRole('button', { name: T('overview.refresh') }));
    expect(await screen.findByRole('status')).toHaveTextContent(T('common.loading'));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await waitFor(() => expect(second).not.toBeNull());
    await act(async () => second!(json({ companies: [company({ name: 'Yeni' })] })));
    expect(await screen.findByRole('rowheader', { name: 'Yeni' })).toBeInTheDocument();
  });

  it('a session that ended (401) sends the person to sign in', async () => {
    const { router } = await open(() => apiError(401, 'unauthenticated'));
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('the sidebar marks «Şirketler» as the current place', async () => {
    await open();
    const nav = screen.getByRole('navigation', { name: T('shell.mainNav') });
    expect(within(nav).getByRole('link', { name: T('shell.companies') })).toHaveAttribute('aria-current', 'page');
  });

  it('speaks English and Arabic (labels, headers, dates), keeping Latin digits', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['companies.title'] })).toBeInTheDocument();
    expect(screen.getByText('November 15, 2026')).toBeInTheDocument();
    expect(screen.getByText('4 companies')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Search company, owner or e-mail'), 'bora');
    expect(await screen.findByText('1 company')).toBeInTheDocument(); // singular, not «1 companies»
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['companies.title'] })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: MESSAGES.ar['companies.caption'] })).toBeInTheDocument();
    expect(screen.getByText('5 / 10')).toBeInTheDocument();
  });
});
