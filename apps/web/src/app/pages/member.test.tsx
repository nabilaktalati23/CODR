import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Session } from '../../api';
import { MESSAGES } from '../../i18n/messages';
import { COMPANY_OWNER, PLATFORM_ADMIN, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi } from '../../test/fakeApi';
import { renderApp } from '../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

const PASSWORD = 'Harbor-Lantern-Quartz-8101';
const anonymous = () => apiError(401, 'unauthenticated');
const asMember = (role: 'owner' | 'pm' | 'developer' = 'owner'): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, role } } : COMPANY_OWNER);
const field = (label: string) => screen.getByLabelText(label); // exact: «Şifre» must not also match the «Şifreyi göster» button
const signInHeading = () => screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
const homeHeading = (name = 'Ayşe Tan', role?: 'owner' | 'pm' | 'developer') => screen.findByRole('heading', { level: 1, name: role ? T(role === 'developer' ? 'dash.greetDevNone' : 'dash.greetReviewNone').replace('{name}', name) : new RegExp('^Merhaba ' + name + ',') });
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};

describe('/giris — the one sign-in page, used by a company member', () => {
  const open = async (extra: Record<string, () => Response> = {}, entry: string | { pathname: string; state?: unknown } = '/giris') => {
    const api = installFakeApi({ 'GET /auth/session': anonymous, 'POST /auth/sign-in': () => json(withToken(asMember())), ...extra });
    const view = renderApp(entry);
    await signInHeading();
    return { api, ...view };
  };
  const fill = async (user: ReturnType<typeof userEvent.setup>, email = ' ayse@atlas.example ') => {
    await user.type(field(T('auth.email')), email);
    await user.type(field(T('auth.password')), PASSWORD);
  };
  const submit = () => screen.getByRole('button', { name: T('auth.signIn') });

  it('has the frame of the product (logo, language, skip link) and one title and lead for every kind of account', async () => {
    await open();
    expect(screen.getByRole('img', { name: 'CODR' })).toBeInTheDocument();
    expect(screen.getByText(T('auth.signInLead'))).toBeInTheDocument();
    expect(screen.getByRole('group', { name: T('lang.label') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('common.skipToContent') })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`${T('auth.signInTitle')} — CODR`));
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('uses the ONE sign-in endpoint, never the old doors', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await fill(user);
    await user.click(submit());
    await homeHeading();
    expect(calls(api, 'POST /auth/sign-in')).toHaveLength(1);
    expect(calls(api, 'POST /auth/login')).toHaveLength(0);
    expect(calls(api, 'POST /platform/auth/login')).toHaveLength(0);
    expect(calls(api, 'POST /auth/sign-in')[0]!.body).toEqual({ email: 'ayse@atlas.example', password: PASSWORD });
  });

  it('checks before sending (required, e-mail shape) and puts the focus on the first problem', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(submit());
    expect(screen.getAllByText(T('auth.errors.required'))).toHaveLength(2);
    expect(field(T('auth.email'))).toHaveFocus();
    await user.type(field(T('auth.email')), 'nonsense');
    await user.type(field(T('auth.password')), 'x');
    await user.click(submit());
    expect(screen.getByText(T('auth.errors.invalidEmail'))).toBeInTheDocument();
    expect(calls(api, 'POST /auth/sign-in')).toHaveLength(0);
  });

  it('leads to the workspace, and back to where the person was heading — inside «/panel» only', async () => {
    const user = userEvent.setup();
    const { router } = await open({}, { pathname: '/giris', state: { from: '/panel?x=1' } });
    await fill(user);
    await user.click(submit());
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel'));
    expect(router.state.location.search).toBe('?x=1');
  });

  it.each(['https://evil.example/', '//evil.example', '/platform', '/baska', 42])('ignores the unsafe destination %j and opens the workspace home', async (from) => {
    const user = userEvent.setup();
    const { router } = await open({}, { pathname: '/giris', state: { from } });
    await fill(user);
    await user.click(submit());
    await homeHeading();
    expect(router.state.location.pathname).toBe('/panel');
  });

  it('a wrong password gets ONE fixed message, the password is erased and the focus returns to it', async () => {
    const user = userEvent.setup();
    await open({ 'POST /auth/sign-in': () => apiError(401, 'invalid_credentials') });
    await fill(user);
    await user.click(submit());
    expect(await alertText()).toHaveTextContent(T('auth.errors.invalidCredentials'));
    expect(field(T('auth.password'))).toHaveValue('');
    await waitFor(() => expect(field(T('auth.password'))).toHaveFocus());
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it('a frozen or expired company is said plainly — and (as the server does) only after a correct password', async () => {
    const user = userEvent.setup();
    await open({ 'POST /auth/sign-in': () => apiError(403, 'company_unavailable') });
    await fill(user);
    await user.click(submit());
    expect(await alertText()).toHaveTextContent(T('auth.errors.unavailable'));
    expect(screen.queryByRole('heading', { level: 1, name: /^Merhaba / })).not.toBeInTheDocument();
  });

  it.each([
    ['a lock-out (rounded up to minutes)', () => apiError(429, 'too_many_attempts', {}, { 'retry-after': '901' }), T('auth.errors.tooMany').replace('{minutes}', '16')],
    ['an unreachable server', () => { throw new TypeError('offline'); }, T('auth.errors.network')],
    ['a gateway page', () => new Response('<html>Bad Gateway internal-host-7</html>', { status: 502, headers: { 'content-type': 'text/html' } }), T('auth.errors.network')],
    ['a server error', () => apiError(500, 'internal_error'), T('auth.errors.generic')],
  ])('%s gets one fixed message, never the server\'s text', async (_label, answer, text) => {
    const user = userEvent.setup();
    await open({ 'POST /auth/sign-in': answer });
    await fill(user);
    await user.click(submit());
    const alert = await alertText();
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(/internal|Gateway|server says/);
  });

  it('locks while signing in and ignores a second submit', async () => {
    const user = userEvent.setup();
    let finish: (r: Response) => void = () => undefined;
    let n = 0;
    await open({ 'POST /auth/sign-in': () => { n++; return new Promise<Response>((resolve) => (finish = resolve)) as unknown as Response; } });
    await fill(user);
    await user.click(submit());
    const busy = await screen.findByRole('button', { name: T('auth.signingIn') });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await user.click(busy);
    expect(n).toBe(1);
    await act(async () => finish(json(withToken(asMember()))));
    await homeHeading();
  });

  it('offers «forgot my password», which goes to the reset page', async () => {
    const user = userEvent.setup();
    const { router } = await open();
    await user.click(screen.getByRole('link', { name: T('account.forgot') }));
    expect(router.state.location.pathname).toBe('/reset-password');
  });

  it('a member who is already signed in is taken straight to the workspace', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(asMember())) });
    const { router } = renderApp('/giris');
    await homeHeading();
    expect(router.state.location.pathname).toBe('/panel');
  });

  it('the old platform sign-in address is not a second page: it forwards to this one', async () => {
    installFakeApi({ 'GET /auth/session': anonymous });
    const { router } = renderApp('/platform/giris');
    await signInHeading();
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('speaks English and Arabic', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['auth.signInTitle'] })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['auth.signInTitle'] })).toBeInTheDocument();
  });
});

describe('/panel — the guard', () => {
  it('sends an anonymous visitor to the members\' sign-in and remembers the place', async () => {
    installFakeApi({ 'GET /auth/session': anonymous });
    const { router } = renderApp('/panel');
    await signInHeading();
    expect(router.state.location.pathname).toBe('/giris');
    expect(router.state.location.state).toEqual({ from: '/panel' });
  });

  it('shows a polite «loading» status, and nothing of the workspace, until the first answer', async () => {
    let answer: (r: Response) => void = () => undefined;
    installFakeApi({ 'GET /auth/session': () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response });
    renderApp('/panel');
    expect(await screen.findByRole('status')).toHaveTextContent(T('common.loading'));
    expect(screen.queryByRole('navigation', { name: T('shell.mainNav') })).not.toBeInTheDocument();
    await act(async () => answer(json(withToken(asMember()))));
    await homeHeading();
  });

  it('does NOT open to the platform administrator (their session is a different kind): they are sent to the platform dashboard', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)) });
    const { router } = renderApp('/panel');
    await waitFor(() => expect(router.state.location.pathname).toBe('/platform'));
    expect(await screen.findByRole('navigation', { name: T('shell.mainNav') })).toBeInTheDocument(); // the platform shell, not the company one
    expect(screen.queryByRole('link', { name: T('shell.projects') })).not.toBeInTheDocument();
  });

  it('and the platform area does not open to a company member: they are sent to their own workspace', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(asMember())) });
    const { router } = renderApp('/platform');
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel'));
    expect(screen.queryByRole('link', { name: T('shell.companies') })).not.toBeInTheDocument();
  });

  it('a session that ends mid-use (401) sends the person back to sign in', async () => {
    const { request } = await import('../../api');
    installFakeApi({ 'GET /auth/session': () => json(withToken(asMember())), 'GET /anything': anonymous });
    const { router } = renderApp('/panel');
    await homeHeading();
    await act(async () => {
      await request('GET', '/anything').catch(() => undefined);
    });
    await signInHeading();
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('an address inside «/panel» that does not exist is the translated «not found» page', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(asMember())) });
    renderApp('/panel/yok-boyle-bir-sayfa');
    expect(await screen.findByRole('heading', { level: 1, name: T('notFound.title') })).toBeInTheDocument();
  });
});

describe('/panel — the workspace', () => {
  const open = async (session: Session = asMember(), extra: Record<string, () => Response> = {}) => {
    const api = installFakeApi({ 'GET /auth/session': () => json(withToken(session)), 'POST /auth/logout': () => new Response(null, { status: 204 }), ...extra });
    const view = renderApp('/panel');
    await homeHeading(session.kind === 'user' ? session.user.name : '');
    return { api, ...view };
  };

  it('has the frame of the approved style: logo, sections, named navigation, breadcrumb, one h1 inside main', async () => {
    await open();
    const nav = screen.getByRole('navigation', { name: T('shell.mainNav') });
    expect(within(nav).getByRole('img', { name: 'CODR' })).toBeInTheDocument();
    expect(within(nav).getByRole('heading', { level: 2, name: T('member.navWork') })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: T('shell.breadcrumb') })).toHaveTextContent(`Atlas›${T('shell.overview')}`);
    await waitFor(() => expect(document.title).toBe(`${T('shell.overview')} — CODR`));
  });

  it('marks the current place and links the two built places («Projeler», «Ekip»); only «Ayarlar» is still «Yakında» (not a link)', async () => {
    await open();
    const nav = within(screen.getByRole('navigation', { name: T('shell.mainNav') }));
    expect(nav.getByRole('link', { name: T('shell.overview') })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: T('member.navProjects') })).toHaveAttribute('href', '/panel/projeler');
    expect(nav.getByRole('link', { name: T('member.navClients') })).toHaveAttribute('href', '/panel/musteriler');
    expect(nav.getByRole('link', { name: T('member.navTeam') })).toHaveAttribute('href', '/panel/ekip');
    expect(nav.getAllByText(T('common.soon'))).toHaveLength(1);
    expect(nav.queryByRole('link', { name: new RegExp(T('member.navSettings')) })).not.toBeInTheDocument();
  });

  it('top bar: the bell shows the real number waiting for review (a manager) and leads to the queue', async () => {
    const { EMPTY_OVERVIEW } = await import('../../test/fakeApi');
    await open(asMember('owner'), { 'GET /overview': () => json({ ...EMPTY_OVERVIEW, review: { waiting: 3, oldestSince: null } }) });
    const bell = await screen.findByRole('link', { name: T('shell.bellReview').replace('{n}', '3') });
    expect(bell).toHaveAttribute('href', '/panel/inceleme');
  });

  it('top bar: with nothing waiting the bell says so and shows no number; a developer bell counts tasks returned to them', async () => {
    const { EMPTY_OVERVIEW } = await import('../../test/fakeApi');
    await open(asMember('owner'));
    expect(await screen.findByRole('link', { name: `${T('shell.bell')}: ${T('shell.bellNone')}` })).toBeInTheDocument();
    removeFakeApi();
    await open(asMember('developer'), { 'GET /overview': () => json({ ...EMPTY_OVERVIEW, mine: { open: 2, inReview: 0, returned: 2 } }) });
    expect(await screen.findByRole('link', { name: T('shell.bellMine').replace('{n}', '2') })).toHaveAttribute('href', '/panel/gorevlerim');
  });

  it('top bar: while the numbers are unknown (the overview failed) the bell claims NOTHING — it never says «nothing is waiting» without knowing', async () => {
    // the review-queue page asks nothing of /overview itself, so only the top bar's bell depends on the failing answer
    installFakeApi({ 'GET /auth/session': () => json(withToken(asMember('owner'))), 'GET /overview': () => apiError(500, 'internal_error'), 'GET /review-queue': () => json({ items: [] }) });
    renderApp('/panel/inceleme');
    await screen.findByRole('heading', { level: 1, name: T('review.title') });
    const bell = await screen.findByRole('link', { name: T('shell.bell') });
    expect(bell).toHaveAttribute('href', '/panel/inceleme');
    expect(screen.queryByRole('link', { name: `${T('shell.bell')}: ${T('shell.bellNone')}` })).not.toBeInTheDocument();
  });

  it('top bar: the search box takes you to «Projeler» filtered by what was typed', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(screen.getByRole('searchbox', { name: T('shell.search') }), ' atlas {Enter}');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: T('projects.title') })).toBeInTheDocument());
  });

  it.each([
    ['owner', 'member.roleOwner'],
    ['pm', 'member.rolePm'],
    ['developer', 'member.roleDeveloper'],
  ] as const)('shows the %s role in the sidebar', async (role, key) => {
    await open(asMember(role));
    const nav = screen.getByRole('navigation', { name: T('shell.mainNav') });
    expect(within(nav).getByText(T(key))).toBeInTheDocument();
  });

  it.each([
    ['owner', { settings: true, records: true, team: true }],
    ['pm', { settings: false, records: true, team: true }],
    ['developer', { settings: false, records: false, team: false }],
  ] as const)('the menu of the %s lists only what that role may use («Ayarlar» is the Owner/Admin\'s alone; a developer has no «Kayıtlar» group)', async (role, expected) => {
    await open(asMember(role));
    const nav = within(screen.getByRole('navigation', { name: T('shell.mainNav') }));
    expect(nav.queryByText(T('member.navSettings')) !== null).toBe(expected.settings);
    expect(nav.queryByRole('heading', { level: 2, name: T('member.navRecords') }) !== null).toBe(expected.records);
    expect(nav.queryByRole('link', { name: T('member.navClients') }) !== null).toBe(expected.records);
    expect(nav.queryByRole('link', { name: T('member.navTeam') }) !== null).toBe(expected.team);
    expect(nav.queryByRole('link', { name: T('member.navReview') }) !== null).toBe(role !== 'developer');
  });

  it('the menu counts are the server\'s numbers: «Projeler» is a quiet total, «Görevlerim» and «İnceleme» are orange (something waits), nothing shows at zero, and 99 is the ceiling', async () => {
    const { EMPTY_OVERVIEW } = await import('../../test/fakeApi');
    const nav = () => within(screen.getByRole('navigation', { name: T('shell.mainNav') }));
    const badge = (label: string) => nav().getByRole('link', { name: new RegExp(`^${label}`) }).querySelector('[data-tone]');
    await open(asMember('owner'), { 'GET /overview': () => json({ ...EMPTY_OVERVIEW, projects: { active: 2, overdue: 0 }, mine: { open: 4, inReview: 0, returned: 0 }, review: { waiting: 150, oldestSince: null } }) });
    await waitFor(() => expect(badge(T('member.navProjects'))).toHaveTextContent('2'));
    expect(badge(T('member.navProjects'))).toHaveAttribute('data-tone', 'quiet');
    expect(badge(T('member.navMyTasks'))).toHaveTextContent('4');
    expect(badge(T('member.navMyTasks'))).toHaveAttribute('data-tone', 'orange');
    expect(badge(T('member.navReview'))).toHaveTextContent('99+');
    removeFakeApi();
    document.body.replaceChildren(); // a second, empty-company screen in the same test
    await open(asMember('owner'));
    for (const label of ['member.navProjects', 'member.navMyTasks', 'member.navReview']) expect(badge(T(label))).toBeNull();
  });

  it('keyboard: the «Menü» button hands the keyboard to the first place in the menu; Esc closes it and returns to the button; a click outside closes it too', async () => {
    const user = userEvent.setup();
    await open();
    const toggle = screen.getByRole('button', { name: T('shell.menu') });
    const nav = within(screen.getByRole('navigation', { name: T('shell.mainNav') }));
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(nav.getByRole('link', { name: T('shell.overview') })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.pointer({ keys: '[MouseLeft]', target: screen.getByRole('main') });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    await user.click(toggle); // the button itself still closes it (the outside-click rule does not fight it)
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('the home page greets the person, names the company, and shows only figures the server counted (an empty company shows zeros and «no tasks yet», never invented numbers)', async () => {
    await open();
    expect(await homeHeading()).toBeInTheDocument();
    expect(screen.getByText(/Atlas/, { selector: 'p' })).toBeInTheDocument();
    for (const label of ['dash.kpiProjects', 'dash.kpiReview', 'dash.kpiProgress', 'dash.kpiOverdue']) expect(screen.getByRole('heading', { level: 2, name: T(label) })).toBeInTheDocument();
    expect(screen.getByText(T('dash.queueEmpty'))).toBeInTheDocument();
    expect(screen.getByText(T('dash.healthNone'))).toBeInTheDocument();
    expect(screen.getAllByText(T('dash.areaNone'))).toHaveLength(5); // four areas + the progress card (same sentence)
    expect(screen.getByText(T('dash.activityNone'))).toBeInTheDocument();
  });

  it('shows NOTHING that belongs to the platform area (no «Platform», no companies, no audit)', async () => {
    await open();
    const nav = screen.getByRole('navigation', { name: T('shell.mainNav') });
    expect(within(nav).queryByText(T('shell.companies'))).not.toBeInTheDocument();
    expect(within(nav).queryByText(T('shell.audit'))).not.toBeInTheDocument();
    expect(screen.queryByText(T('shell.roleAdmin'))).not.toBeInTheDocument();
  });

  it('signs out through the account menu: on the server first (with the CSRF token), then the sign-in page', async () => {
    const user = userEvent.setup();
    const { api, router } = await open();
    await user.click(screen.getByRole('button', { name: /Ayşe Tan/ }));
    await user.click(await screen.findByRole('menuitem', { name: T('auth.signOut') }));
    await signInHeading();
    expect(router.state.location.pathname).toBe('/giris');
    expect(calls(api, 'POST /auth/logout')[0]!.headers.get('x-csrf-token')).toBe('csrf-for-tests');
  });

  it('a FAILED sign-out is reported and the person stays signed in', async () => {
    const user = userEvent.setup();
    await open(asMember(), { 'POST /auth/logout': () => apiError(500, 'internal_error') });
    await user.click(screen.getByRole('button', { name: /Ayşe Tan/ }));
    await user.click(await screen.findByRole('menuitem', { name: T('auth.signOut') }));
    await alertText();
    await homeHeading();
  });

  it('opens and closes the menu on narrow screens (Esc returns the focus)', async () => {
    const user = userEvent.setup();
    await open();
    const button = screen.getByRole('button', { name: T('shell.menu') });
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });

  it('speaks English and Arabic (menu, roles, page)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: (MESSAGES.en['dash.greetReviewNone'] ?? '').replace('{name}', 'Ayşe Tan') })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: MESSAGES.en['shell.mainNav'] })).getByText(MESSAGES.en['member.roleOwner'] ?? '')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('navigation', { name: MESSAGES.ar['shell.mainNav'] })).toBeInTheDocument();
  });
});
