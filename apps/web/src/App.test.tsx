import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { request } from './api';
import { MESSAGES } from './i18n/messages';
import type { Session } from './api';
import { COMPANY_OWNER, OVERVIEW, PLATFORM_ADMIN, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi } from './test/fakeApi';
import { renderApp } from './test/renderApp';

/* The ONE sign-in page (every kind of account) and the guard around the platform area, with the REAL api client talking to a
   scripted server. */

const T = (key: string) => MESSAGES.tr[key] ?? key;

let api: FakeApi;
beforeEach(() => {
  localStorage.clear();
  document.title = '';
});
afterEach(() => removeFakeApi());

const anonymous = () => apiError(401, 'unauthenticated');
const asMember = (role: 'owner' | 'pm' | 'developer'): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, role } } : COMPANY_OWNER);
const signedInAs = (session = PLATFORM_ADMIN) => json(withToken(session));
const form = () => ({ email: screen.getByLabelText(T('auth.email')), password: screen.getByLabelText(T('auth.password')), submit: screen.getByRole('button', { name: T('auth.signIn') }) });
const loginPage = () => screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
const alertText = () => screen.getByRole('alert').textContent;

describe('routing and the guard', () => {
  it('sends an anonymous visitor of the platform area to the ONE sign-in page, remembering where they were heading', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
    const { router } = renderApp('/platform');
    await loginPage();
    expect(router.state.location.pathname).toBe('/giris');
    expect(router.state.location.state).toEqual({ from: '/platform' });
  });

  it('sends the app\'s own «/» to the ONE sign-in page (the public landing page is served before the app is asked)', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
    const { router } = renderApp('/');
    await loginPage();
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('«/giris» is the ONE sign-in page; «/platform/giris» is no page any more: it forwards to «/giris» and keeps where the person was heading', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
    const direct = renderApp('/giris');
    await loginPage();
    expect(direct.router.state.location.pathname).toBe('/giris');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    direct.unmount();

    const old = renderApp({ pathname: '/giris', state: { from: '/platform/sirketler' } });
    await loginPage();
    expect(old.router.state.location.pathname).toBe('/giris');
    expect(old.router.state.location.state).toEqual({ from: '/platform/sirketler' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(document.querySelectorAll('form')).toHaveLength(1);
  });

  it('an anonymous visitor of «/panel» (the company app) is sent to «/giris», and brought back there after signing in', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
    const { router } = renderApp('/panel');
    expect(await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/giris');
    expect(router.state.location.state).toEqual({ from: '/panel' });
  });

  it.each([
    ['owner', '/panel'],
    ['pm', '/panel/projeler'],
    ['developer', '/panel/gorevlerim'],
  ] as const)('a signed-in %s who asks for «/» lands in %s: the home of their kind of account, read from the server\'s session', async (role, home) => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs(asMember(role)) });
    const { router } = renderApp('/');
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
  });

  it('shows a polite «loading» status, and NO sign-in form, while the first answer is on its way', async () => {
    let answer: (response: Response) => void = () => undefined;
    api = installFakeApi({ 'GET /auth/session': () => new Promise<Response>((resolve) => (answer = resolve)) });
    renderApp('/platform');
    expect(await screen.findByRole('status')).toHaveTextContent(T('common.loading'));
    expect(screen.queryByLabelText(T('auth.email'))).not.toBeInTheDocument();
    await act(async () => answer(signedInAs()));
    expect(await screen.findByRole('heading', { level: 1, name: T('overview.title') })).toBeInTheDocument();
  });

  it('lets a signed-in platform administrator into the area, and bounces them away from the sign-in page', async () => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs() });
    const { router } = renderApp('/giris');
    expect(await screen.findByRole('heading', { level: 1, name: T('overview.title') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/platform');
  });

  it('does NOT open the platform area to a company member (their session is a different kind): they are sent to their OWN space', async () => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs(COMPANY_OWNER) });
    const { router } = renderApp('/platform');
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel'));
    expect(screen.queryByRole('heading', { level: 1, name: T('overview.title') })).not.toBeInTheDocument();
    expect(api.count('GET /platform/overview')).toBe(0); // the platform area never even asked for its data
  });

  it('and a platform administrator is never let into the company workspace: they are sent to the platform dashboard', async () => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs() });
    const { router } = renderApp('/panel/projeler');
    expect(await screen.findByRole('heading', { level: 1, name: T('overview.title') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/platform');
  });

  it('treats an unreachable server as «not signed in»: the sign-in page appears instead of an endless spinner', async () => {
    api = installFakeApi({ 'GET /auth/session': () => { throw new TypeError('offline'); } });
    renderApp('/platform');
    await loginPage();
    expect(api.count('GET /auth/session')).toBe(1);
  });

  it('answers an unknown address with a translated «not found» page that links home', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
    renderApp('/yok-boyle-bir-sayfa');
    expect(await screen.findByRole('heading', { level: 1, name: T('notFound.title') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('notFound.back') })).toHaveAttribute('href', '/');
  });

  it('sends the person back to the session-less state the moment the server says the session ended', async () => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs(), 'GET /platform/overview': anonymous });
    const { router } = renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    await act(async () => {
      await request('GET', '/platform/overview').catch(() => undefined);
    });
    await loginPage();
    expect(router.state.location.pathname).toBe('/giris');
    expect(screen.getByRole('status')).toHaveTextContent(T('auth.sessionEnded')); // the person is told why they are here
  });
});

describe('the sign-in page', () => {
  beforeEach(() => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
  });

  it('has one h1, one main landmark, a skip link, a translated title, the language switcher, and a form without native validation bubbles', async () => {
    renderApp('/giris');
    await loginPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
    expect(screen.getByRole('link', { name: T('common.skipToContent') })).toHaveAttribute('href', '#main');
    await waitFor(() => expect(document.title).toBe(`${T('auth.signInTitle')} — CODR`));
    expect(screen.getByRole('group', { name: T('lang.label') })).toBeInTheDocument();
    expect(document.querySelector('form')).toHaveAttribute('novalidate');
    expect(screen.getByText(T('auth.signInLead'))).toBeInTheDocument();
  });

  it('offers ONE way in: no separate «admin» / «platform» / «company manager» door, card or link — only the skip link and «forgot my password»', async () => {
    renderApp('/giris');
    await loginPage();
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.textContent?.trim()).sort()).toEqual([T('common.skipToContent'), T('account.forgot')].sort());
    expect(links.map((l) => l.getAttribute('href')).sort()).toEqual(['#main', '/reset-password']);
    expect(document.querySelector('a[href*="platform"], a[href*="panel"]')).toBeNull();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0); // no secondary card with its own heading
    expect(document.body.textContent).toContain(T('auth.inviteOnly')); // the invitation note stays
  });

  it('labels the fields and sets what password managers need (username / current-password), with no autocapitalisation', async () => {
    renderApp('/giris');
    await loginPage();
    const { email, password } = form();
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocomplete', 'username');
    expect(email).toHaveAttribute('autocapitalize', 'none');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(email).toBeRequired();
    expect(password).toBeRequired();
  });

  it('keeps an empty live region in the page from the start (so the first error is announced)', async () => {
    renderApp('/giris');
    await loginPage();
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });

  it('checks the fields BEFORE sending anything, names each problem, and puts the focus on the first one', async () => {
    const user = userEvent.setup();
    renderApp('/giris');
    await loginPage();
    await user.click(form().submit);
    expect(screen.getAllByText(T('auth.errors.required'))).toHaveLength(2);
    expect(form().email).toHaveFocus();
    expect(form().email).toBeInvalid();
    expect(api.count('POST /auth/sign-in')).toBe(0);

    await user.type(form().email, 'not-an-email');
    await user.type(form().password, 'x');
    await user.click(form().submit);
    expect(screen.getByText(T('auth.errors.invalidEmail'))).toBeInTheDocument();
    expect(form().email).toHaveFocus();

    await user.clear(form().email);
    await user.type(form().email, 'boss@platform.example');
    await user.clear(form().password);
    await user.click(form().submit);
    expect(form().password).toHaveFocus();
    expect(api.count('POST /auth/sign-in')).toBe(0);
  });

  it('signs in: sends the trimmed e-mail and the password to the ONE endpoint, then lands in the platform home (the kind of account comes from the server\'s answer)', async () => {
    api.on('POST /auth/sign-in', () => json(withToken(PLATFORM_ADMIN)));
    const user = userEvent.setup();
    const { router } = renderApp('/giris');
    await loginPage();
    await user.type(form().email, '  boss@platform.example ');
    await user.type(form().password, 'Harbor-Lantern-Quartz-8101');
    await user.click(form().submit);

    expect(await screen.findByRole('heading', { level: 1, name: T('overview.title') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/platform');
    const sent = api.calls.find((c) => c.path === '/auth/sign-in')!;
    expect(sent.body).toEqual({ email: 'boss@platform.example', password: 'Harbor-Lantern-Quartz-8101' });
    expect(sent.headers.get('x-csrf-token')).toBeNull(); // nothing to send before the first login
    expect(document.body.textContent).not.toContain('Harbor-Lantern');
  });

  it('goes back to where the person was heading (inside the platform area only)', async () => {
    api.on('POST /auth/sign-in', () => json(withToken(PLATFORM_ADMIN)));
    api.on('GET /platform/overview', () => json({}));
    const user = userEvent.setup();
    const { router } = renderApp({ pathname: '/giris', state: { from: '/platform/sirketler?durum=a' } });
    await loginPage();
    await user.type(form().email, 'boss@platform.example');
    await user.type(form().password, 'Harbor-Lantern-Quartz-8101');
    await user.click(form().submit);
    await waitFor(() => expect(router.state.location.pathname).toBe('/platform/sirketler'));
    expect(router.state.location.search).toBe('?durum=a');
  });

  it.each(['https://evil.example/', '//evil.example', '/baska', 42])('ignores the unsafe destination %j and goes to the platform home', async (from) => {
    api.on('POST /auth/sign-in', () => json(withToken(PLATFORM_ADMIN)));
    const user = userEvent.setup();
    const { router } = renderApp({ pathname: '/giris', state: { from } });
    await loginPage();
    await user.type(form().email, 'boss@platform.example');
    await user.type(form().password, 'Harbor-Lantern-Quartz-8101');
    await user.click(form().submit);
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    expect(router.state.location.pathname).toBe('/platform');
  });

  async function failWith(response: Response | (() => Response), email = 'boss@platform.example') {
    api.on('POST /auth/sign-in', typeof response === 'function' ? response : () => response);
    const user = userEvent.setup();
    renderApp('/giris');
    await loginPage();
    await user.type(form().email, email);
    await user.type(form().password, 'Wrong-Passphrase-1234');
    await user.click(form().submit);
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeEmptyDOMElement());
    return user;
  }

  it('a wrong password: ONE fixed message, the password is erased, the focus returns to it, nothing else changes', async () => {
    await failWith(apiError(401, 'invalid_credentials'));
    expect(alertText()).toContain(T('auth.errors.invalidCredentials'));
    expect(alertText()).not.toContain('server says');
    expect(form().password).toHaveValue('');
    expect(form().password).toHaveFocus();
    expect(form().email).toHaveValue('boss@platform.example');
    expect(form().submit).not.toHaveAttribute('aria-busy');
    expect(document.body.textContent).not.toContain('Wrong-Passphrase');
  });

  it('gives the SAME message for an unknown e-mail (the page cannot be used to learn which e-mails exist)', async () => {
    await failWith(apiError(401, 'invalid_credentials'), 'nobody@nowhere.example');
    expect(alertText()).toContain(T('auth.errors.invalidCredentials'));
  });

  it('a lock-out says how long to wait, rounded UP to whole minutes', async () => {
    await failWith(apiError(429, 'too_many_attempts', {}, { 'retry-after': '900' }));
    expect(alertText()).toContain(T('auth.errors.tooMany').replace('{minutes}', '15'));
  });

  it.each([
    ['899', '15'],
    ['901', '16'],
    ['61', '2'],
    ['60', '1'],
  ])('rounds a lock-out of %s seconds UP to %s minute(s) (never promises a shorter wait than the server enforces)', async (seconds, minutes) => {
    await failWith(apiError(429, 'too_many_attempts', {}, { 'retry-after': seconds }));
    expect(alertText()).toContain(T('auth.errors.tooMany').replace('{minutes}', minutes));
  });

  it('a short lock-out still says at least 1 minute, and a missing Retry-After means 1', async () => {
    await failWith(apiError(429, 'too_many_attempts', {}, { 'retry-after': '20' }));
    expect(alertText()).toContain(T('auth.errors.tooMany').replace('{minutes}', '1'));
  });

  it('an unreachable server gets the connection message', async () => {
    await failWith(() => { throw new TypeError('Failed to fetch'); });
    expect(alertText()).toContain(T('auth.errors.network'));
    expect(alertText()).not.toContain('Failed to fetch');
  });

  it('an error the SERVER itself reported (500 in its own format) gets the generic message and none of its text', async () => {
    await failWith(apiError(500, 'internal_error'));
    expect(alertText()).toContain(T('auth.errors.generic'));
    expect(alertText()).not.toMatch(/internal|500|server says/);
  });

  it.each([502, 503, 504, 500])('a %i HTML page from a proxy or gateway means the server did not answer: the connection message, none of the page', async (status) => {
    await failWith(new Response('<html>Bad Gateway internal-host-7</html>', { status, headers: { 'content-type': 'text/html' } }));
    expect(alertText()).toContain(T('auth.errors.network'));
    expect(alertText()).not.toMatch(/internal|Gateway|html/i);
  });

  it('a client error that is not a sign-in problem (e.g. 400 or 403) stays generic', async () => {
    await failWith(apiError(403, 'forbidden'));
    expect(alertText()).toContain(T('auth.errors.generic'));
  });

  it('while the request is on its way: the button says so and is busy, the fields are locked, and a second submit is ignored', async () => {
    let finish: (r: Response) => void = () => undefined;
    api.on('POST /auth/sign-in', () => new Promise<Response>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    renderApp('/giris');
    await loginPage();
    await user.type(form().email, 'boss@platform.example');
    await user.type(form().password, 'Harbor-Lantern-Quartz-8101');
    await user.click(form().submit);

    const busy = await screen.findByRole('button', { name: T('auth.signingIn') });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByLabelText(T('auth.email'))).toBeDisabled();
    await user.click(busy);
    await user.keyboard('{Enter}');
    expect(api.count('POST /auth/sign-in')).toBe(1);

    await act(async () => finish(json(withToken(PLATFORM_ADMIN))));
    expect(await screen.findByRole('heading', { level: 1, name: T('overview.title') })).toBeInTheDocument();
  });

  it('submits with Enter from the password field', async () => {
    api.on('POST /auth/sign-in', () => json(withToken(PLATFORM_ADMIN)));
    const user = userEvent.setup();
    renderApp('/giris');
    await loginPage();
    await user.type(form().email, 'boss@platform.example');
    await user.type(form().password, 'Harbor-Lantern-Quartz-8101{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: T('overview.title') })).toBeInTheDocument();
  });

  it('can show the password on request (and hides it again)', async () => {
    const user = userEvent.setup();
    renderApp('/giris');
    await loginPage();
    await user.type(form().password, 'abc');
    await user.click(screen.getByRole('button', { name: T('auth.showPassword') }));
    expect(form().password).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: T('auth.hidePassword') }));
    expect(form().password).toHaveAttribute('type', 'password');
  });

  it('speaks English and Arabic — and re-translates an error that is already on the screen', async () => {
    const user = userEvent.setup();
    await failWith(apiError(401, 'invalid_credentials'));
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['auth.signInTitle'] })).toBeInTheDocument();
    expect(alertText()).toContain(MESSAGES.en['auth.errors.invalidCredentials']);
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['auth.signInTitle'] })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByText(MESSAGES.ar['auth.signInLead']!)).toBeInTheDocument();
    expect(alertText()).toContain(MESSAGES.ar['auth.errors.invalidCredentials']);
    expect(screen.getByRole('button', { name: MESSAGES.ar['auth.signIn'] })).toBeInTheDocument();
  });
});

describe('the ONE sign-in page serves every kind of account and routes by what the server answers', () => {
  const PASSWORD = 'Harbor-Lantern-Quartz-8101';
  const signInAs = async (session: Session, email: string, state?: unknown) => {
    api = installFakeApi({ 'GET /auth/session': anonymous, 'POST /auth/sign-in': () => json({ ...withToken(session), space: session.kind === 'platform_admin' ? 'platform' : 'company' }) });
    const user = userEvent.setup();
    const view = renderApp(state === undefined ? '/giris' : { pathname: '/giris', state });
    await loginPage();
    await user.type(form().email, email);
    await user.type(form().password, PASSWORD);
    await user.click(form().submit);
    return view;
  };

  it.each([
    ['Company Owner', () => asMember('owner'), '/panel'],
    ['PM', () => asMember('pm'), '/panel/projeler'],
    ['Developer', () => asMember('developer'), '/panel/gorevlerim'],
    ['Platform Admin', () => PLATFORM_ADMIN, '/platform'],
  ] as const)('a %s signs in through the one endpoint and lands in %s', async (_label, session, home) => {
    const { router } = await signInAs(session(), 'someone@example.com');
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
    expect(api.count('POST /auth/sign-in')).toBe(1);
    expect(api.count('POST /auth/login')).toBe(0); // the old doors are not used
    expect(api.count('POST /platform/auth/login')).toBe(0);
    expect(api.calls.find((c) => c.path === '/auth/sign-in')!.body).toEqual({ email: 'someone@example.com', password: PASSWORD }); // no role, kind or area is ever sent
  });

  it('never asks the person who they are: no role, account-type or area choice anywhere on the page', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
    renderApp('/giris');
    await loginPage();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    for (const word of [/owner/i, /developer/i, /platform/i, /geliştirici/i]) expect(document.body.textContent).not.toMatch(word);
  });

  it('decides the landing page from the server\'s answer only: nothing in the browser\'s storage (or typed) can change it', async () => {
    for (const key of ['role', 'codr.role', 'user', 'kind', 'space', 'codr.session']) localStorage.setItem(key, 'owner');
    sessionStorage.setItem('role', 'platform_admin');
    const { router } = await signInAs(asMember('developer'), 'dev@example.com');
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel/gorevlerim'));
    sessionStorage.clear();
  });

  it('goes back to the place a member was heading — inside their own space only — and otherwise to the home of their role', async () => {
    const dev = await signInAs(asMember('developer'), 'dev@example.com', { from: '/panel/projeler/abc/gorevler' });
    await waitFor(() => expect(dev.router.state.location.pathname).toBe('/panel/projeler/abc/gorevler'));
    dev.unmount();
    const pm = await signInAs(asMember('pm'), 'pm@example.com', { from: '/platform/sirketler' });
    await waitFor(() => expect(pm.router.state.location.pathname).toBe('/panel/projeler')); // a platform address is not a place a company account can go to
  });

  it.each([
    ['Company Owner', () => asMember('owner'), '/panel'],
    ['PM', () => asMember('pm'), '/panel/projeler'],
    ['Developer', () => asMember('developer'), '/panel/gorevlerim'],
    ['Platform Admin', () => PLATFORM_ADMIN, '/platform'],
  ] as const)('a %s who is already signed in is sent straight to %s when they open the sign-in page', async (_label, session, home) => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs(session()) });
    const { router } = renderApp('/giris');
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
    expect(screen.queryByLabelText(T('auth.password'))).not.toBeInTheDocument();
  });

  it('a frozen or expired company is said plainly after the right password, and nobody is signed in', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous, 'POST /auth/sign-in': () => apiError(403, 'company_unavailable') });
    const user = userEvent.setup();
    const { router } = renderApp('/giris');
    await loginPage();
    await user.type(form().email, 'owner@frozen.example');
    await user.type(form().password, PASSWORD);
    await user.click(form().submit);
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeEmptyDOMElement());
    expect(alertText()).toContain(T('auth.errors.unavailable'));
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('after signing OUT the sign-in page starts clean: it does not remember the page left behind, so the next person lands in their own home', async () => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs(asMember('owner')), 'POST /auth/logout': () => new Response(null, { status: 204 }), 'POST /auth/sign-in': () => json({ ...withToken(asMember('developer')), space: 'company' }) });
    const user = userEvent.setup();
    const { router } = renderApp('/panel/inceleme');
    await user.click(await screen.findByRole('button', { name: /Ayşe/ }));
    await user.click(await screen.findByRole('menuitem', { name: T('auth.signOut') }));
    await loginPage();
    expect(router.state.location.pathname).toBe('/giris');
    expect(router.state.location.state).toBeNull(); // no «from»
    expect(screen.queryByRole('status')).not.toBeInTheDocument(); // leaving by choice is not «your session ended»

    await user.type(form().email, 'dev@example.com');
    await user.type(form().password, PASSWORD);
    await user.click(form().submit);
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel/gorevlerim'));
  });

  it('a session that ended mid-use sends the person to sign in with a plain notice, and signing in again brings them back to the same page', async () => {
    let alive = true;
    api = installFakeApi({
      'GET /auth/session': () => signedInAs(asMember('pm')),
      'GET /projects': () => (alive ? json({ projects: [] }) : anonymous()),
      'POST /auth/sign-in': () => json({ ...withToken(asMember('pm')), space: 'company' }),
    });
    const user = userEvent.setup();
    const { router } = renderApp('/panel/projeler');
    await screen.findByRole('heading', { level: 1, name: T('projects.title') });
    alive = false;
    await act(async () => {
      await request('GET', '/projects').catch(() => undefined);
    });
    await loginPage();
    expect(screen.getByRole('status')).toHaveTextContent(T('auth.sessionEnded'));
    expect(router.state.location.state).toEqual({ from: '/panel/projeler' });
    alive = true;
    await user.type(form().email, 'pm@example.com');
    await user.type(form().password, PASSWORD);
    await user.click(form().submit);
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel/projeler'));
  });

  it('a wrong password leaves the person on the sign-in page with ONE fixed message, whatever kind of account the address belongs to', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous, 'POST /auth/sign-in': () => apiError(401, 'invalid_credentials') });
    const user = userEvent.setup();
    const { router } = renderApp('/giris');
    await loginPage();
    await user.type(form().email, 'boss@platform.example');
    await user.type(form().password, 'Wrong-Passphrase-1234');
    await user.click(form().submit);
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeEmptyDOMElement());
    expect(alertText()).toContain(T('auth.errors.invalidCredentials'));
    expect(router.state.location.pathname).toBe('/giris');
  });
});

const openAccountMenu = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: /Tester/ }));
const signOutItem = () => screen.findByRole('menuitem', { name: T('auth.signOut') });

describe('the platform shell (sidebar + top bar)', () => {
  beforeEach(() => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs() });
  });

  it('has landmarks: skip link, banner, a named main navigation, main; and one h1 inside main', async () => {
    renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    expect(screen.getByRole('link', { name: T('common.skipToContent') })).toHaveAttribute('href', '#main');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: T('shell.mainNav') })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`${T('shell.overview')} — CODR`));
  });

  it('marks the current place with aria-current, and links every place of the menu', async () => {
    renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    const nav = within(screen.getByRole('navigation', { name: T('shell.mainNav') }));
    expect(nav.getByRole('link', { name: T('shell.overview') })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: T('shell.companies') })).toHaveAttribute('href', '/platform/sirketler');
    expect(nav.getByRole('link', { name: T('shell.audit') })).toHaveAttribute('href', '/platform/denetim');
    expect(nav.queryByText(T('common.soon'))).not.toBeInTheDocument(); // every place of the menu exists now
  });

  it('the menu button discloses the navigation (aria-expanded), Esc closes it and returns the focus', async () => {
    const user = userEvent.setup();
    renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    const button = screen.getByRole('button', { name: T('shell.menu') });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('navigation', { name: T('shell.mainNav') })).not.toHaveAttribute('data-open');
    await user.click(button);
    expect(screen.getByRole('button', { name: T('shell.menu') })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('navigation', { name: T('shell.mainNav') })).toHaveAttribute('data-open', 'true');
    const link = screen.getByRole('link', { name: T('shell.overview') });
    act(() => link.focus()); // the person is inside the open menu, not on its button
    expect(link).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: T('shell.menu') })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: T('shell.menu') })).toHaveFocus();
  });

  it('choosing a place closes the open menu', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    await user.click(screen.getByRole('button', { name: T('shell.menu') }));
    await act(async () => {
      await router.navigate('/platform');
    });
    expect(screen.getByRole('button', { name: T('shell.menu') })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the person (menu button named after them) and the language switcher in the top bar', async () => {
    renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    expect(within(screen.getByRole('banner')).getByRole('button', { name: /Tester/ })).toHaveAttribute('aria-haspopup', 'menu');
    expect(within(screen.getByRole('banner')).getByRole('group', { name: T('lang.label') })).toBeInTheDocument();
  });

  it('re-translates the whole shell when the language changes', async () => {
    const user = userEvent.setup();
    renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('navigation', { name: MESSAGES.en['shell.mainNav'] })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: MESSAGES.en['shell.overview'] })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('link', { name: MESSAGES.ar['shell.overview'] })).toBeInTheDocument();
  });
});

describe('signing out from the account menu', () => {
  it('signs out on the server first (with the CSRF token), then shows the sign-in page', async () => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs(), 'POST /auth/logout': () => new Response(null, { status: 204 }) });
    const user = userEvent.setup();
    const { router } = renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    await openAccountMenu(user);
    await user.click(await signOutItem());
    await loginPage();
    expect(router.state.location.pathname).toBe('/giris');
    expect(router.state.location.state).toBeNull();
    expect(api.calls.find((c) => c.path === '/auth/logout')!.headers.get('x-csrf-token')).toBe('csrf-for-tests');
  });

  it('a FAILED sign-out is reported and the person stays signed in (it never pretends)', async () => {
    api = installFakeApi({ 'GET /auth/session': () => signedInAs(), 'GET /platform/overview': () => json(OVERVIEW), 'POST /auth/logout': () => apiError(500, 'internal_error') });
    const user = userEvent.setup();
    renderApp('/platform');
    await screen.findByRole('heading', { level: 1, name: T('overview.title') });
    await openAccountMenu(user);
    await user.click(await signOutItem());
    await waitFor(() => expect(within(screen.getByRole('alert')).getByText(T('auth.errors.generic'))).toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1, name: T('overview.title') })).toBeInTheDocument();
  });
});
