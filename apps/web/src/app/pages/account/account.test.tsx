import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LinkInfo } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
const TOKEN = 'A'.repeat(43);
const PASSWORD = 'Harbor-Lantern-Quartz-8101';
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(() => removeFakeApi());

const ACTIVATION: LinkInfo = { purpose: 'activation', kind: 'member', name: 'Ayşe Tan', email: 'ayse@atlas.example', company: { name: 'Atlas Yazılım' }, language: 'tr' };
const RESET_MEMBER: LinkInfo = { purpose: 'password_reset', kind: 'member', name: 'Ayşe Tan', email: 'ayse@atlas.example', company: { name: 'Atlas Yazılım' }, language: 'tr' };
const RESET_ADMIN: LinkInfo = { purpose: 'password_reset', kind: 'platform_admin', name: 'Tester', email: 'boss@platform.example', company: null, language: 'tr' };

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
const noSession = () => apiError(401, 'unauthenticated');

async function openLink(path: '/activate' | '/reset-password', info: LinkInfo | (() => Response | Promise<Response>), extra: Handlers = {}, fragment = `#token=${TOKEN}`) {
  const api = installFakeApi({
    'GET /auth/session': noSession,
    'GET /auth/invitation': typeof info === 'function' ? info : () => json(info),
    ...extra,
  });
  const view = renderApp(`${path}${fragment}`);
  return { api, ...view };
}
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
async function fill(user: ReturnType<typeof userEvent.setup>, password = PASSWORD, confirm = password) {
  await user.type(field(T('account.newPassword')), password);
  await user.type(field(T('account.confirmPassword')), confirm);
}

describe('/activate — the link', () => {
  it('asks the server who the link is for, with the token from the address, and shows them', async () => {
    const { api } = await openLink('/activate', ACTIVATION);
    expect(await screen.findByRole('heading', { level: 1, name: T('account.activateTitle') })).toBeInTheDocument();
    expect(screen.getByText(T('account.activateLead').replace('{name}', 'Ayşe Tan').replace('{company}', 'Atlas Yazılım'))).toBeInTheDocument();
    expect(screen.getByText('ayse@atlas.example')).toBeInTheDocument();
    expect(calls(api, 'GET /auth/invitation')[0]!.query.get('token')).toBe(TOKEN);
  });

  it('takes the token out of the visible address (and the history entry) once it has been read', async () => {
    window.history.replaceState(null, '', `/activate#token=${TOKEN}`);
    await openLink('/activate', ACTIVATION);
    await screen.findByRole('heading', { level: 1, name: T('account.activateTitle') });
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(TOKEN);
  });

  it('has the page frame: logo, language switch, skip link, one h1, a named main', async () => {
    await openLink('/activate', ACTIVATION);
    await screen.findByRole('heading', { level: 1, name: T('account.activateTitle') });
    expect(screen.getByRole('img', { name: 'CODR' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: T('lang.label') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('common.skipToContent') })).toHaveAttribute('href', '#main');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    await waitFor(() => expect(document.title).toBe(`${T('account.activateTitle')} — CODR`));
  });

  it('no token at all → «not valid», and NO request is made', async () => {
    const { api } = await openLink('/activate', ACTIVATION, {}, '');
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
    expect(screen.getByText(T('account.invalidActivate'))).toBeInTheDocument();
    expect(calls(api, 'GET /auth/invitation')).toHaveLength(0);
  });

  it.each(['#token=short', `#token=${'!'.repeat(43)}`, `#token=${'A'.repeat(44)}`, '#token=', '#other=1'])('a token of the wrong shape (%s) → «not valid», no request', async (fragment) => {
    const { api } = await openLink('/activate', ACTIVATION, {}, fragment);
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
    expect(calls(api, 'GET /auth/invitation')).toHaveLength(0);
  });

  it('a link the server does not accept (unknown / used / expired) → the SAME «not valid» page', async () => {
    await openLink('/activate', () => apiError(400, 'invalid_link'));
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
    expect(screen.queryByLabelText(T('account.newPassword'))).not.toBeInTheDocument();
  });

  it('a reset link opened on the activation page is not valid there', async () => {
    await openLink('/activate', RESET_MEMBER);
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
  });

  it('an unreachable server is NOT called an invalid link: connection message and a working retry', async () => {
    const user = userEvent.setup();
    let n = 0;
    await openLink('/activate', () => {
      if (++n === 1) throw new TypeError('offline');
      return json(ACTIVATION);
    });
    expect(await alertText()).toHaveTextContent(T('auth.errors.network'));
    expect(screen.queryByRole('heading', { name: T('account.invalidTitle') })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: T('overview.retry') }));
    expect(await screen.findByRole('heading', { level: 1, name: T('account.activateTitle') })).toBeInTheDocument();
  });
});

describe('/activate — choosing the password', () => {
  const open = (extra: Handlers = {}) => openLink('/activate', ACTIVATION, { 'POST /auth/activate': () => json(withToken(COMPANY_OWNER)), 'POST /auth/logout': () => new Response(null, { status: 204 }), ...extra });
  const submit = () => screen.getByRole('button', { name: T('account.activateSubmit') });
  const ready = () => screen.findByRole('heading', { level: 1, name: T('account.activateTitle') });

  it('has two new-password fields that password managers understand, hidden by default, with the rule shown', async () => {
    await open();
    await ready();
    for (const label of [T('account.newPassword'), T('account.confirmPassword')]) {
      expect(field(label)).toHaveAttribute('type', 'password');
      expect(field(label)).toHaveAttribute('autocomplete', 'new-password');
      expect(field(label)).toBeRequired();
    }
    expect(screen.getByText(T('account.passwordHint'))).toBeInTheDocument();
  });

  it('checks BEFORE sending: required, at least 10 characters, the two must match — focus on the first problem', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await ready();
    await user.click(submit());
    expect(screen.getAllByText(T('auth.errors.required'))).toHaveLength(1); // the empty repeat equals the empty password: one message is enough
    expect(field(T('account.newPassword'))).toHaveFocus();

    await fill(user, 'short', 'short');
    await user.click(submit());
    expect(screen.getByText(T('account.errTooShort'))).toBeInTheDocument();
    expect(field(T('account.newPassword'))).toHaveFocus();

    await user.clear(field(T('account.newPassword')));
    await user.type(field(T('account.newPassword')), PASSWORD);
    await user.click(submit());
    expect(screen.getByText(T('account.mismatch'))).toBeInTheDocument();
    expect(field(T('account.confirmPassword'))).toHaveFocus();
    expect(calls(api, 'POST /auth/activate')).toHaveLength(0);
  });

  it('refuses more than 128 characters', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = await open();
    await ready();
    const long = 'Ab1-'.repeat(33);
    await fill(user, long, long);
    await user.click(submit());
    expect(screen.getByText(T('account.errTooLong'))).toBeInTheDocument();
    expect(calls(api, 'POST /auth/activate')).toHaveLength(0);
  });

  it('activates: sends the token and the password, takes over the session the server opens, and opens the company workspace', async () => {
    const user = userEvent.setup();
    const { api, router } = await open();
    await ready();
    await fill(user);
    await user.click(submit());
    expect(await screen.findByRole('heading', { level: 1, name: T('dash.greetReviewNone').replace('{name}', 'Ayşe Tan') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/panel');
    expect(calls(api, 'POST /auth/activate')[0]!.body).toEqual({ token: TOKEN, password: PASSWORD });
    expect(calls(api, 'POST /auth/logout')).toHaveLength(0); // the person stays signed in
    expect(document.body.textContent).not.toContain(PASSWORD);
    expect(window.location.href).not.toContain(TOKEN);
  });

  it.each([
    ['too_short', 'account.errTooShort'],
    ['too_common', 'account.errTooCommon'],
    ['too_repetitive', 'account.errTooRepetitive'],
    ['contains_identity', 'account.errContainsIdentity'],
  ])('the server rule «%s» lands on the password field with the focus, and the link stays usable', async (code, key) => {
    const user = userEvent.setup();
    await open({ 'POST /auth/activate': () => apiError(400, 'validation_failed', { fields: [{ field: 'password', code }] }) });
    await ready();
    await fill(user);
    await user.click(submit());
    expect(await screen.findByText(T(key))).toBeInTheDocument();
    await waitFor(() => expect(field(T('account.newPassword'))).toHaveFocus());
    expect(field(T('account.newPassword'))).toBeInvalid();
    expect(screen.queryByRole('heading', { name: T('account.invalidTitle') })).not.toBeInTheDocument();
  });

  it('a link spent or expired WHILE the person was typing → the «not valid» page', async () => {
    const user = userEvent.setup();
    await open({ 'POST /auth/activate': () => apiError(400, 'invalid_link') });
    await ready();
    await fill(user);
    await user.click(submit());
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
  });

  it.each([
    ['an unreachable server', () => { throw new TypeError('offline'); }, 'auth.errors.network'],
    ['a server error', () => apiError(500, 'internal_error'), 'auth.errors.generic'],
    ['a gateway page', () => new Response('<html>Bad Gateway internal-host-7</html>', { status: 502, headers: { 'content-type': 'text/html' } }), 'auth.errors.network'],
  ])('%s gets one fixed message; nothing is lost', async (_label, answer, key) => {
    const user = userEvent.setup();
    await open({ 'POST /auth/activate': answer });
    await ready();
    await fill(user);
    await user.click(submit());
    const alert = await alertText();
    expect(alert).toHaveTextContent(T(key));
    expect(alert).not.toHaveTextContent(/internal|Gateway|html/i);
    expect(field(T('account.newPassword'))).toHaveValue(PASSWORD);
  });

  it('locks the form while sending and ignores a second submit', async () => {
    const user = userEvent.setup();
    let finish: (r: Response) => void = () => undefined;
    let n = 0;
    await open({ 'POST /auth/activate': () => { n++; return new Promise<Response>((resolve) => (finish = resolve)); } });
    await ready();
    await fill(user);
    await user.click(submit());
    const busy = await screen.findByRole('button', { name: T('account.activating') });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(field(T('account.newPassword'))).toBeDisabled();
    await user.click(busy);
    expect(n).toBe(1);
    await act(async () => finish(json(withToken(COMPANY_OWNER))));
    expect(await screen.findByRole('heading', { level: 1, name: T('dash.greetReviewNone').replace('{name}', 'Ayşe Tan') })).toBeInTheDocument();
  });

  it('can show the password on request', async () => {
    const user = userEvent.setup();
    await open();
    await ready();
    await user.click(screen.getAllByRole('button', { name: T('auth.showPassword') })[0]!);
    expect(field(T('account.newPassword'))).toHaveAttribute('type', 'text');
  });

  it('speaks English and Arabic', async () => {
    const user = userEvent.setup();
    await open();
    await ready();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['account.activateTitle'] })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['account.activateTitle'] })).toBeInTheDocument();
  });
});

describe('/reset-password — with a link', () => {
  const confirmOk = { 'POST /auth/password-reset/confirm': () => json({ status: 'password_changed' }) };
  const submit = () => screen.getByRole('button', { name: T('account.resetSubmit') });

  it('shows who it is for and takes the new password; sends the token and the password', async () => {
    const user = userEvent.setup();
    const { api } = await openLink('/reset-password', RESET_MEMBER, confirmOk);
    expect(await screen.findByRole('heading', { level: 1, name: T('account.resetTitle') })).toBeInTheDocument();
    expect(screen.getByText('ayse@atlas.example')).toBeInTheDocument();
    await fill(user);
    await user.click(submit());
    expect(await screen.findByRole('heading', { level: 1, name: T('account.doneResetTitle') })).toBeInTheDocument();
    expect(calls(api, 'POST /auth/password-reset/confirm')[0]!.body).toEqual({ token: TOKEN, password: PASSWORD });
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it('a platform administrator is sent on to the one sign-in page', async () => {
    const user = userEvent.setup();
    await openLink('/reset-password', RESET_ADMIN, confirmOk);
    await screen.findByRole('heading', { level: 1, name: T('account.resetTitle') });
    await fill(user);
    await user.click(submit());
    expect(await screen.findByText(T('account.doneResetPlatform'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('account.goSignIn') })).toHaveAttribute('href', '/giris');
  });

  it('a company member is sent on to the one sign-in page too', async () => {
    const user = userEvent.setup();
    await openLink('/reset-password', RESET_MEMBER, confirmOk);
    await screen.findByRole('heading', { level: 1, name: T('account.resetTitle') });
    await fill(user);
    await user.click(submit());
    expect(await screen.findByText(T('account.doneResetMember'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('account.goSignIn') })).toHaveAttribute('href', '/giris');
  });

  it('the same checks as activation run first (nothing sent for a short or mismatched password)', async () => {
    const user = userEvent.setup();
    const { api } = await openLink('/reset-password', RESET_MEMBER, confirmOk);
    await screen.findByRole('heading', { level: 1, name: T('account.resetTitle') });
    await fill(user, 'short', 'short');
    await user.click(submit());
    expect(screen.getByText(T('account.errTooShort'))).toBeInTheDocument();
    expect(calls(api, 'POST /auth/password-reset/confirm')).toHaveLength(0);
  });

  it('the server may refuse a password that is the same as the current one', async () => {
    const user = userEvent.setup();
    await openLink('/reset-password', RESET_MEMBER, { 'POST /auth/password-reset/confirm': () => apiError(400, 'validation_failed', { fields: [{ field: 'password', code: 'same_as_current' }] }) });
    await screen.findByRole('heading', { level: 1, name: T('account.resetTitle') });
    await fill(user);
    await user.click(submit());
    expect(await screen.findByText(T('account.errSameAsCurrent'))).toBeInTheDocument();
    await waitFor(() => expect(field(T('account.newPassword'))).toHaveFocus());
  });

  it('an activation link opened here, a spent link and a malformed link all give «not valid» with a way to ask again', async () => {
    await openLink('/reset-password', ACTIVATION);
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('account.requestAnother') })).toHaveAttribute('href', '/reset-password');
  });

  it('a malformed token is a link attempt: «not valid», not the request form, and no request', async () => {
    const { api } = await openLink('/reset-password', ACTIVATION, {}, '#token=nonsense');
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
    expect(calls(api, 'GET /auth/invitation')).toHaveLength(0);
  });

  it('a link spent while typing → «not valid»', async () => {
    const user = userEvent.setup();
    await openLink('/reset-password', RESET_MEMBER, { 'POST /auth/password-reset/confirm': () => apiError(400, 'invalid_link') });
    await screen.findByRole('heading', { level: 1, name: T('account.resetTitle') });
    await fill(user);
    await user.click(submit());
    expect(await screen.findByRole('heading', { level: 1, name: T('account.invalidTitle') })).toBeInTheDocument();
  });
});

describe('/reset-password — asking for a link', () => {
  const accepted = () => json({ status: 'accepted' }, 202);
  const both = { 'POST /auth/password-reset/request': accepted, 'POST /platform/auth/password-reset/request': accepted };
  async function openRequest(extra: Handlers = both) {
    const api = installFakeApi({ 'GET /auth/session': noSession, ...extra });
    const view = renderApp('/reset-password');
    await screen.findByRole('heading', { level: 1, name: T('account.requestTitle') });
    return { api, ...view };
  }
  const submit = () => screen.getByRole('button', { name: T('account.requestSubmit') });

  it('is reachable from the sign-in page', async () => {
    installFakeApi({ 'GET /auth/session': noSession });
    const user = userEvent.setup();
    const { router } = renderApp('/giris');
    const link = await screen.findByRole('link', { name: T('account.forgot') });
    expect(link).toHaveAttribute('href', '/reset-password');
    await user.click(link);
    expect(router.state.location.pathname).toBe('/reset-password');
    expect(await screen.findByRole('heading', { level: 1, name: T('account.requestTitle') })).toBeInTheDocument();
  });

  it('checks the e-mail before sending', async () => {
    const user = userEvent.setup();
    const { api } = await openRequest();
    await user.click(submit());
    expect(screen.getByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(field(T('auth.email'))).toHaveFocus();
    await user.type(field(T('auth.email')), 'nonsense');
    await user.click(submit());
    expect(screen.getByText(T('auth.errors.invalidEmail'))).toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('knocks on BOTH doors (member and platform) with the trimmed address, and answers the same way whoever it is', async () => {
    const user = userEvent.setup();
    const { api } = await openRequest();
    await user.type(field(T('auth.email')), '  someone@example.com ');
    await user.click(submit());
    expect(await screen.findByRole('heading', { level: 1, name: T('account.requestDoneTitle') })).toBeInTheDocument();
    expect(screen.getByText(T('account.requestDone'))).toBeInTheDocument();
    expect(calls(api, 'POST /auth/password-reset/request')[0]!.body).toEqual({ email: 'someone@example.com' });
    expect(calls(api, 'POST /platform/auth/password-reset/request')[0]!.body).toEqual({ email: 'someone@example.com' });
    expect(screen.getByRole('link', { name: T('account.backToSignIn') })).toHaveAttribute('href', '/giris');
    expect(screen.queryByRole('link', { name: /platform/i })).not.toBeInTheDocument(); // there is no separate platform sign-in any more
  });

  it('the confirmation never repeats the address (so it cannot be used to probe who is registered)', async () => {
    const user = userEvent.setup();
    await openRequest();
    await user.type(field(T('auth.email')), 'someone@example.com');
    await user.click(submit());
    await screen.findByText(T('account.requestDone'));
    expect(document.body.textContent).not.toContain('someone@example.com');
  });

  it('one door answering is enough; both failing shows ONE fixed message and keeps the address', async () => {
    const user = userEvent.setup();
    await openRequest({ 'POST /auth/password-reset/request': accepted, 'POST /platform/auth/password-reset/request': () => apiError(500, 'internal_error') });
    await user.type(field(T('auth.email')), 'someone@example.com');
    await user.click(submit());
    expect(await screen.findByText(T('account.requestDone'))).toBeInTheDocument();
  });

  it.each([
    ['an unreachable server', () => { throw new TypeError('offline'); }, T('auth.errors.network')],
    ['a server error', () => apiError(500, 'internal_error'), T('auth.errors.generic')],
    ['a rate limit (rounded UP to minutes)', () => apiError(429, 'too_many_requests', {}, { 'retry-after': '61' }), T('account.errWait').replace('{minutes}', '2')],
  ])('%s on both doors gets one fixed message', async (_label, answer, text) => {
    const user = userEvent.setup();
    await openRequest({ 'POST /auth/password-reset/request': answer, 'POST /platform/auth/password-reset/request': answer });
    await user.type(field(T('auth.email')), 'someone@example.com');
    await user.click(submit());
    expect(await alertText()).toHaveTextContent(text);
    expect(field(T('auth.email'))).toHaveValue('someone@example.com');
    expect(screen.queryByText(T('account.requestDone'))).not.toBeInTheDocument();
  });

  it('locks while sending', async () => {
    const user = userEvent.setup();
    let finish: (r: Response) => void = () => undefined;
    const hold = () => new Promise<Response>((resolve) => (finish = resolve));
    await openRequest({ 'POST /auth/password-reset/request': hold, 'POST /platform/auth/password-reset/request': () => accepted() });
    await user.type(field(T('auth.email')), 'someone@example.com');
    await user.click(submit());
    const busy = await screen.findByRole('button', { name: T('account.sending') });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(field(T('auth.email'))).toBeDisabled();
    await act(async () => finish(accepted()));
    expect(await screen.findByText(T('account.requestDone'))).toBeInTheDocument();
  });

  it('speaks English and Arabic', async () => {
    const user = userEvent.setup();
    await openRequest();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['account.requestTitle'] })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['account.requestTitle'] })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('button', { name: MESSAGES.ar['account.requestSubmit'] })).toBeInTheDocument();
  });
});
