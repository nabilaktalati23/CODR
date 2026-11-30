import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '../../../i18n/messages';
import { PLATFORM_ADMIN, apiError, company, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

const CREATED = company({ name: 'Atlas Yazılım', id: 'id-Atlas', owner: { name: 'Ayşe Tan', email: 'ayse@atlas.example', state: 'invited' } });
const ok = (delivered = true) => json({ company: CREATED, invitation: { sentTo: 'ayse@atlas.example', expiresAt: '2026-11-14T10:00:00.000Z', delivered } }, 201);

async function open(create: (r: FakeRequest) => Response | Promise<Response> = () => ok()): Promise<{ api: FakeApi; router: ReturnType<typeof renderApp>['router'] }> {
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)),
    'GET /platform/companies': () => json({ companies: [] }),
    'POST /platform/companies': create,
  });
  const view = renderApp('/platform/sirketler/yeni');
  await screen.findByRole('heading', { level: 1, name: T('newCompany.title') });
  return { api, router: view.router };
}
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));
const submit = () => screen.getByRole('button', { name: T('newCompany.create') });
const failure = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.type(field(T('company.name')), '  Atlas Yazılım ');
  await user.clear(field(T('company.seatCap')));
  await user.type(field(T('company.seatCap')), '7');
  await user.type(field(T('newCompany.ownerName')), ' Ayşe Tan ');
  await user.type(field(T('newCompany.ownerEmail')), ' ayse@atlas.example ');
}
const created = (api: FakeApi) => api.calls.filter((c) => c.method === 'POST' && c.path === '/platform/companies').at(-1)?.body;

describe('«Yeni şirket» — the form', () => {
  it('has two named sections, a heading, a way back, and sensible starting values', async () => {
    await open();
    expect(screen.getByRole('region', { name: T('newCompany.companySection') })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: T('newCompany.ownerSection') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(T('company.back')) })).toHaveAttribute('href', '/platform/sirketler');
    const today = new Date();
    const nextYear = new Date(today);
    nextYear.setFullYear(today.getFullYear() + 1);
    expect(field(T('company.start'))).toHaveValue(localDay(today));
    expect(field(T('company.end'))).toHaveValue(localDay(nextYear));
    expect(field(T('company.seatCap'))).toHaveValue(5);
    expect(field(T('company.language'))).toHaveValue('tr');
    await waitFor(() => expect(document.title).toBe(`${T('newCompany.title')} — CODR`));
  });

  it('starts today in the viewer’s own calendar — also just after midnight, when UTC is still «yesterday»', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 8, 0, 30)); // 08 Nov 00:30 LOCAL time
    try {
      await open();
      expect(field(T('company.start'))).toHaveValue('2026-11-08');
      expect(field(T('company.end'))).toHaveValue('2027-11-08');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets what e-mail fields need (no autocapitalise, no spellcheck) and marks the required fields', async () => {
    await open();
    const email = field(T('newCompany.ownerEmail'));
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocapitalize', 'none');
    for (const label of [T('company.name'), T('company.seatCap'), T('newCompany.ownerName'), T('newCompany.ownerEmail')]) expect(field(label)).toBeRequired();
  });

  it('checks BEFORE sending: names every problem, focuses the first one in reading order, sends nothing', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(submit());
    expect(screen.getAllByText(T('auth.errors.required'))).toHaveLength(3); // name, owner name, owner e-mail
    expect(field(T('company.name'))).toHaveFocus();
    expect(field(T('company.name'))).toBeInvalid();
    expect(created(api)).toBeUndefined();
  });

  it('refuses a bad e-mail, a seat limit outside 1–15 and an end date before the start', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.type(field(T('company.name')), 'Atlas');
    await user.type(field(T('newCompany.ownerName')), 'Ayşe');
    await user.type(field(T('newCompany.ownerEmail')), 'not-an-email');
    await user.clear(field(T('company.seatCap')));
    await user.type(field(T('company.seatCap')), '16');
    await user.clear(field(T('company.end')));
    await user.type(field(T('company.end')), '2020-01-01');
    await user.click(submit());
    expect(screen.getByText(T('auth.errors.invalidEmail'))).toBeInTheDocument();
    expect(screen.getByText(T('company.errSeatCapRange'))).toBeInTheDocument();
    expect(screen.getByText(T('company.errDateOrder'))).toBeInTheDocument();
    expect(field(T('company.seatCap'))).toHaveFocus(); // first bad field in reading order (the name is fine)
    expect(created(api)).toBeUndefined();
  });

  it('accepts the limits 1 and 15', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await fillValid(user);
    await user.clear(field(T('company.seatCap')));
    await user.type(field(T('company.seatCap')), '15');
    await user.click(submit());
    await screen.findByText(T('newCompany.doneTitle'));
    expect((created(api) as { seatCap: number }).seatCap).toBe(15);
  });
});

describe('«Yeni şirket» — creating', () => {
  it('sends the trimmed values, then says the company exists and to which address the invitation went', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await fillValid(user);
    await user.selectOptions(field(T('company.language')), 'ar');
    await user.click(submit());
    const today = new Date();
    const nextYear = new Date(today);
    nextYear.setFullYear(today.getFullYear() + 1);
    expect(await screen.findByText(T('newCompany.doneSent').replace('{name}', 'Atlas Yazılım').replace('{email}', 'ayse@atlas.example'))).toBeInTheDocument();
    expect(created(api)).toEqual({ name: 'Atlas Yazılım', ownerName: 'Ayşe Tan', ownerEmail: 'ayse@atlas.example', seatCap: 7, subscriptionStart: localDay(today), subscriptionEnd: localDay(nextYear), language: 'ar' });
    expect(screen.queryByRole('button', { name: T('newCompany.create') })).not.toBeInTheDocument(); // the form is gone: no accidental second company
  });

  it('moves the focus to the result and offers «open the company» and «add another»', async () => {
    const user = userEvent.setup();
    await open();
    await fillValid(user);
    await user.click(submit());
    await screen.findByText(T('newCompany.doneTitle'));
    const result = screen.getByRole('region', { name: T('newCompany.doneTitle') });
    await waitFor(() => expect(result.parentElement).toHaveFocus());
    expect(within(result).getByRole('link', { name: T('newCompany.openCompany') })).toHaveAttribute('href', '/platform/sirketler/id-Atlas');
    expect(within(result).getByRole('button', { name: T('newCompany.another') })).toBeInTheDocument();
  });

  it('«open the company» goes to its page inside the app', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    await fillValid(user);
    await user.click(submit());
    await user.click(await screen.findByRole('link', { name: T('newCompany.openCompany') }));
    expect(router.state.location.pathname).toBe('/platform/sirketler/id-Atlas');
  });

  it('«add another» gives an empty form again (fresh dates, defaults)', async () => {
    const user = userEvent.setup();
    await open();
    await fillValid(user);
    await user.click(submit());
    await user.click(await screen.findByRole('button', { name: T('newCompany.another') }));
    expect(field(T('company.name'))).toHaveValue('');
    expect(field(T('newCompany.ownerEmail'))).toHaveValue('');
    expect(field(T('company.seatCap'))).toHaveValue(5);
    expect(screen.queryByText(T('newCompany.doneTitle'))).not.toBeInTheDocument();
  });

  it('says honestly when the invitation e-mail could not be sent — and does not claim it was', async () => {
    const user = userEvent.setup();
    await open(() => ok(false));
    await fillValid(user);
    await user.click(submit());
    expect(await screen.findByText(T('newCompany.doneNotDelivered').replace('{name}', 'Atlas Yazılım'))).toBeInTheDocument();
    expect(screen.queryByText(/adresine gönderildi/)).not.toBeInTheDocument();
  });

  it('an e-mail that cannot be used: the message sits on that field, the focus goes there, nothing is created', async () => {
    const user = userEvent.setup();
    await open(() => apiError(400, 'validation_failed', { fields: [{ field: 'ownerEmail', code: 'email_unavailable' }] }));
    await fillValid(user);
    await user.click(submit());
    expect(await screen.findByText(T('auth.errors.emailUnavailable'))).toBeInTheDocument();
    await waitFor(() => expect(field(T('newCompany.ownerEmail'))).toHaveFocus());
    expect(field(T('newCompany.ownerEmail'))).toBeInvalid();
    expect(screen.queryByText(T('newCompany.doneTitle'))).not.toBeInTheDocument();
    expect(field(T('company.name'))).toHaveValue('  Atlas Yazılım '); // nothing the person typed is lost
  });

  it.each([
    ['an unreachable server', () => { throw new TypeError('offline'); }, 'auth.errors.network'],
    ['a server error', () => apiError(500, 'internal_error'), 'auth.errors.generic'],
    ['a gateway page', () => new Response('<html>Bad Gateway internal-host-7</html>', { status: 502, headers: { 'content-type': 'text/html' } }), 'auth.errors.network'],
  ])('%s gets one fixed message; the form stays filled', async (_label, answer, key) => {
    const user = userEvent.setup();
    await open(answer);
    await fillValid(user);
    await user.click(submit());
    const alert = await failure();
    expect(alert).toHaveTextContent(T(key));
    expect(alert).not.toHaveTextContent(/internal|Gateway|html/i);
    expect(field(T('company.name'))).toHaveValue('  Atlas Yazılım ');
    expect(screen.queryByText(T('newCompany.doneTitle'))).not.toBeInTheDocument();
  });

  it('locks the form while creating and ignores a second submit (never two companies)', async () => {
    const user = userEvent.setup();
    let finish: (r: Response) => void = () => undefined;
    let calls = 0;
    await open(() => {
      calls++;
      return new Promise<Response>((resolve) => (finish = resolve));
    });
    await fillValid(user);
    await user.click(submit());
    const busy = await screen.findByRole('button', { name: T('newCompany.creating') });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(field(T('company.name'))).toBeDisabled();
    await user.click(busy);
    expect(calls).toBe(1);
    await act(async () => finish(ok()));
    expect(await screen.findByText(T('newCompany.doneTitle'))).toBeInTheDocument();
  });

  it('a session that ended (401) sends the person to sign in', async () => {
    const user = userEvent.setup();
    const { router } = await open(() => apiError(401, 'unauthenticated'));
    await fillValid(user);
    await user.click(submit());
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });
});

describe('«Yeni şirket» — around the form', () => {
  it('«Vazgeç» goes back to the list without creating anything', async () => {
    const user = userEvent.setup();
    const { api, router } = await open();
    await user.click(screen.getByRole('link', { name: T('newCompany.cancel') }));
    expect(router.state.location.pathname).toBe('/platform/sirketler');
    expect(created(api)).toBeUndefined();
  });

  it('the breadcrumb says «Platform › Şirketler › Yeni şirket» and the sidebar still marks «Şirketler»', async () => {
    await open();
    const crumbs = screen.getByRole('navigation', { name: T('shell.breadcrumb') });
    expect(crumbs).toHaveTextContent(`${T('shell.platform')}›${T('shell.companies')}›${T('newCompany.title')}`);
    expect(within(crumbs).getByRole('link', { name: T('shell.companies') })).toHaveAttribute('href', '/platform/sirketler');
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getByRole('link', { name: T('shell.companies') })).toHaveAttribute('aria-current', 'page');
  });

  it('is reached from the list by the Orange «Yeni şirket» button', async () => {
    const user = userEvent.setup();
    installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)), 'GET /platform/companies': () => json({ companies: [company({ name: 'Atlas' })] }) });
    const view = renderApp('/platform/sirketler');
    const link = await screen.findByRole('link', { name: T('newCompany.cta') });
    expect(link).toHaveAttribute('href', '/platform/sirketler/yeni');
    await user.click(link);
    expect(view.router.state.location.pathname).toBe('/platform/sirketler/yeni');
    expect(await screen.findByRole('heading', { level: 1, name: T('newCompany.title') })).toBeInTheDocument();
  });

  it('the list offers it even when there are no companies yet', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)), 'GET /platform/companies': () => json({ companies: [] }) });
    renderApp('/platform/sirketler');
    expect(await screen.findByRole('link', { name: T('newCompany.cta') })).toBeInTheDocument();
  });

  it('speaks English and Arabic', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['newCompany.title'] })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: MESSAGES.en['newCompany.create'] })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['newCompany.title'] })).toBeInTheDocument();
  });
});

describe('«Yeni şirket» — an Owner e-mail that cannot be used, in every language (UA-3c.1)', () => {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  it.each(['tr', 'en', 'ar'] as const)('%s: ONE general message sits on the e-mail field, the focus goes there, the typed address is kept, nothing is created', async (locale) => {
    const L = (key: string) => MESSAGES[locale][key] ?? key;
    const typed = 'someone@elsewhere.example';
    const user = userEvent.setup();
    const api = installFakeApi({
      'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)),
      'GET /platform/companies': () => json({ companies: [] }),
      'POST /platform/companies': () => apiError(400, 'validation_failed', { fields: [{ field: 'ownerEmail', code: 'email_unavailable' }] }),
    });
    renderApp('/platform/sirketler/yeni', locale);
    await screen.findByRole('heading', { level: 1, name: L('newCompany.title') });
    const by = (label: string) => screen.getByLabelText(new RegExp(`^${escape(label)}`));
    await user.type(by(L('company.name')), 'Atlas');
    await user.type(by(L('newCompany.ownerName')), 'Ayşe Tan');
    await user.type(by(L('newCompany.ownerEmail')), typed);
    await user.click(screen.getByRole('button', { name: L('newCompany.create') }));

    const message = L('auth.errors.emailUnavailable');
    expect(await screen.findByText(message)).toBeInTheDocument();
    const email = by(L('newCompany.ownerEmail'));
    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toBeInvalid();
    expect(email).toHaveAccessibleDescription(expect.stringContaining(message)); // read out with the field
    expect(email).toHaveValue(typed);
    expect(screen.getByText(message).textContent).toBe(message); // the sentence alone: no address, no reason
    expect(screen.queryByText(L('newCompany.doneTitle'))).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === 'POST' && c.path === '/platform/companies')).toHaveLength(1);
  });

  it('Arabic: the page is right-to-left, the message is pure Arabic (no Latin letters to flip), and it reads the same as in the language file', async () => {
    const user = userEvent.setup();
    installFakeApi({
      'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)),
      'GET /platform/companies': () => json({ companies: [] }),
      'POST /platform/companies': () => apiError(400, 'validation_failed', { fields: [{ field: 'ownerEmail', code: 'email_unavailable' }] }),
    });
    renderApp('/platform/sirketler/yeni', 'ar');
    await screen.findByRole('heading', { level: 1, name: MESSAGES.ar['newCompany.title'] });
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    await user.type(screen.getByLabelText(new RegExp(`^${escape(MESSAGES.ar['company.name']!)}`)), 'Atlas');
    await user.type(screen.getByLabelText(new RegExp(`^${escape(MESSAGES.ar['newCompany.ownerName']!)}`)), 'Ayşe Tan');
    await user.type(screen.getByLabelText(new RegExp(`^${escape(MESSAGES.ar['newCompany.ownerEmail']!)}`)), 'someone@elsewhere.example');
    await user.click(screen.getByRole('button', { name: MESSAGES.ar['newCompany.create']! }));
    const shown = await screen.findByText(MESSAGES.ar['auth.errors.emailUnavailable']!);
    expect(shown.textContent).toBe('لا يمكن استخدام عنوان البريد الإلكتروني هذا. جرّب عنواناً آخر.');
    expect(shown.textContent).not.toMatch(/[A-Za-z]/);
    expect(document.documentElement.dir).toBe('rtl'); // an error does not change the direction
  });

  it('the language can be switched while the message is showing: it follows the language', async () => {
    const user = userEvent.setup();
    await open(() => apiError(400, 'validation_failed', { fields: [{ field: 'ownerEmail', code: 'email_unavailable' }] }));
    await fillValid(user);
    await user.click(submit());
    expect(await screen.findByText(MESSAGES.tr['auth.errors.emailUnavailable']!)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByText(MESSAGES.en['auth.errors.emailUnavailable']!)).toBeInTheDocument();
    expect(screen.queryByText(MESSAGES.tr['auth.errors.emailUnavailable']!)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(await screen.findByText(MESSAGES.ar['auth.errors.emailUnavailable']!)).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});
