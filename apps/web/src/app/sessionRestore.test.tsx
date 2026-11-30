import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../api';
import { MESSAGES } from '../i18n/messages';
import { COMPANY_OWNER, PLATFORM_ADMIN, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi } from '../test/fakeApi';
import { renderApp } from '../test/renderApp';

/* UA-2.1: what happens to a person who is ALREADY signed in when the page is refreshed or the app is opened again. The server's own answer to
   GET /auth/session (kind + role, which it always carried) decides the space; nothing in the browser's storage does. While that first answer is
   still on its way the sign-in page must not show a form the person does not need. */

const T = (key: string) => MESSAGES.tr[key] ?? key;
const PASSWORD = 'Harbor-Lantern-Quartz-8101';
const asMember = (role: 'owner' | 'pm' | 'developer'): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, role } } : COMPANY_OWNER);
const anonymous = () => apiError(401, 'unauthenticated');

const KINDS = [
  ['Platform Admin', () => PLATFORM_ADMIN, '/platform'],
  ['Company Owner', () => asMember('owner'), '/panel'],
  ['PM', () => asMember('pm'), '/panel/projeler'],
  ['Developer', () => asMember('developer'), '/panel/gorevlerim'],
] as const;

/** Remembers every moment a password field was in the page: a signed-in person must never get one. */
function watchForPasswordField() {
  const seen: string[] = [];
  const look = () => {
    if (document.querySelector('input[type=password]')) seen.push('password field');
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, subtree: true });
  look();
  return { seen, stop: () => observer.disconnect() };
}

let api: FakeApi;
beforeEach(() => localStorage.clear());
afterEach(() => {
  removeFakeApi();
  vi.restoreAllMocks();
});

describe('Refresh keeps each kind of account in its own space', () => {
  it.each(KINDS)('%s: after a Refresh the person is still in their own space, and never meets the sign-in page', async (_label, session, home) => {
    api = installFakeApi({ 'GET /auth/session': () => json(withToken(session())) });
    const watch = watchForPasswordField();
    const { router } = renderApp(home); // a Refresh = the whole app starts again on the same address
    await waitFor(() => expect(api.count('GET /auth/session')).toBe(1));
    await act(async () => undefined);
    expect(router.state.location.pathname).toBe(home);
    expect(watch.seen).toEqual([]);
    expect(screen.queryByLabelText(T('auth.password'))).not.toBeInTheDocument();
    watch.stop();
  });

  it.each(KINDS)('%s: the app asks the SERVER who they are (GET /auth/session) once, and routes by the kind and role it answered', async (_label, session, home) => {
    api = installFakeApi({ 'GET /auth/session': () => json(withToken(session())) });
    const { router } = renderApp('/giris');
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
    expect(api.count('GET /auth/session')).toBe(1);
    expect(api.count('POST /auth/sign-in')).toBe(0);
  });
});

describe('opening the sign-in address with a valid cookie', () => {
  it.each(KINDS)('%s: while the first answer is on its way there is a loading status and NO form; then the person goes to their own space', async (_label, session, home) => {
    let answer: (response: Response) => void = () => undefined;
    api = installFakeApi({ 'GET /auth/session': () => new Promise<Response>((resolve) => (answer = resolve)) });
    const watch = watchForPasswordField();
    const { router } = renderApp('/giris');

    expect(await screen.findByRole('status')).toHaveTextContent(T('common.loading'));
    expect(screen.getByRole('heading', { level: 1, name: T('auth.signInTitle') })).toBeInTheDocument(); // the frame does not jump
    expect(screen.queryByLabelText(T('auth.email'))).not.toBeInTheDocument();
    expect(screen.queryByLabelText(T('auth.password'))).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('auth.signIn') })).not.toBeInTheDocument();

    await act(async () => answer(json(withToken(session()))));
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
    expect(watch.seen).toEqual([]);
    watch.stop();
  });

  it('a person who is NOT signed in gets the form as soon as the server says so (and the loading status is gone)', async () => {
    let answer: (response: Response) => void = () => undefined;
    api = installFakeApi({ 'GET /auth/session': () => new Promise<Response>((resolve) => (answer = resolve)) });
    renderApp('/giris');
    expect(await screen.findByRole('status')).toHaveTextContent(T('common.loading'));
    await act(async () => answer(anonymous()));
    expect(await screen.findByLabelText(T('auth.password'))).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('an unreachable server is treated as «not signed in»: the form appears (no endless loading)', async () => {
    api = installFakeApi({ 'GET /auth/session': () => { throw new TypeError('offline'); } });
    renderApp('/giris');
    expect(await screen.findByLabelText(T('auth.password'))).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('the session ends, then the page is refreshed', () => {
  it('a Refresh with an ended session shows the sign-in page, remembers where the person was, and signing in brings them back', async () => {
    api = installFakeApi({ 'GET /auth/session': anonymous, 'POST /auth/sign-in': () => json({ ...withToken(asMember('pm')), space: 'company' }) });
    const user = userEvent.setup();
    const { router } = renderApp('/panel/projeler');
    expect(await screen.findByLabelText(T('auth.password'))).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/giris');
    expect(router.state.location.state).toEqual({ from: '/panel/projeler' });
    expect(screen.queryByRole('status')).not.toBeInTheDocument(); // a fresh page load cannot know the session «just» ended: no false notice

    await user.type(screen.getByLabelText(T('auth.email')), 'pm@example.com');
    await user.type(screen.getByLabelText(T('auth.password')), PASSWORD);
    await user.click(screen.getByRole('button', { name: T('auth.signIn') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel/projeler'));
  });

  it.each([
    ['/platform', 'Platform Admin'],
    ['/panel', 'Owner'],
    ['/panel/projeler', 'PM'],
    ['/panel/gorevlerim', 'Developer'],
  ])('%s (%s): an ended session never leaves the protected area open — the guard sends the person to /giris', async (home) => {
    api = installFakeApi({ 'GET /auth/session': anonymous });
    const { router } = renderApp(home);
    await screen.findByLabelText(T('auth.password'));
    expect(router.state.location.pathname).toBe('/giris');
    expect(api.count('GET /platform/overview')).toBe(0);
    expect(api.count('GET /projects')).toBe(0);
  });
});

describe('sign out, then somebody with another role signs in', () => {
  it.each([
    ['PM', 'Platform Admin', () => asMember('pm'), '/panel/projeler', () => PLATFORM_ADMIN, '/platform'],
    ['Platform Admin', 'PM', () => PLATFORM_ADMIN, '/platform', () => asMember('pm'), '/panel/projeler'],
    ['Developer', 'Owner', () => asMember('developer'), '/panel/gorevlerim', () => asMember('owner'), '/panel'],
  ] as const)('%s signs out, then a %s signs in: each lands in their own space, and a Refresh keeps it', async (_a, _b, first, firstHome, second, secondHome) => {
    let current: Session | null = first();
    api = installFakeApi({
      'GET /auth/session': () => (current ? json(withToken(current)) : anonymous()),
      'POST /auth/logout': () => {
        current = null;
        return new Response(null, { status: 204 });
      },
      'POST /auth/sign-in': () => {
        current = second();
        return json({ ...withToken(current), space: current.kind === 'platform_admin' ? 'platform' : 'company' });
      },
    });
    const user = userEvent.setup();
    const view = renderApp(firstHome);
    await waitFor(() => expect(view.router.state.location.pathname).toBe(firstHome));
    await user.click(await screen.findByRole('button', { name: new RegExp(first().kind === 'platform_admin' ? 'Tester' : 'Ayşe') }));
    await user.click(await screen.findByRole('menuitem', { name: T('auth.signOut') }));
    await screen.findByLabelText(T('auth.password'));
    expect(view.router.state.location.pathname).toBe('/giris');
    expect(view.router.state.location.state).toBeNull();

    await user.type(screen.getByLabelText(T('auth.email')), 'next@example.com');
    await user.type(screen.getByLabelText(T('auth.password')), PASSWORD);
    await user.click(screen.getByRole('button', { name: T('auth.signIn') }));
    await waitFor(() => expect(view.router.state.location.pathname).toBe(secondHome));

    view.unmount(); // Refresh
    const again = renderApp(secondHome);
    await act(async () => undefined);
    await waitFor(() => expect(again.router.state.location.pathname).toBe(secondHome));
  });
});

describe('company and platform sessions stay separate, also after a Refresh', () => {
  it.each([
    ['Owner', () => asMember('owner'), '/panel'],
    ['PM', () => asMember('pm'), '/panel/projeler'],
    ['Developer', () => asMember('developer'), '/panel/gorevlerim'],
  ] as const)('a %s session that asks for the platform area is sent to its own space, and the platform area never loads', async (_label, session, home) => {
    api = installFakeApi({ 'GET /auth/session': () => json(withToken(session())), 'GET /platform/overview': () => json({}) });
    const { router } = renderApp('/platform');
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
    expect(api.count('GET /platform/overview')).toBe(0);
  });

  it('a Platform Admin session that asks for any company page is sent to the platform dashboard, and no company data is requested', async () => {
    api = installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)), 'GET /projects': () => json({ projects: [] }), 'GET /members': () => json({ members: [] }) });
    for (const place of ['/panel', '/panel/projeler', '/panel/gorevlerim', '/panel/ekip']) {
      const { router, unmount } = renderApp(place);
      await waitFor(() => expect(router.state.location.pathname).toBe('/platform'));
      unmount();
    }
    expect(api.count('GET /projects')).toBe(0);
    expect(api.count('GET /members')).toBe(0);
  });
});

describe('nothing in the browser decides the account kind or the role', () => {
  it.each(KINDS)('%s: storage filled with other roles changes nothing, and no role-like key is even read', async (_label, session, home) => {
    for (const key of ['role', 'codr.role', 'kind', 'space', 'user', 'codr.session', 'isAdmin']) localStorage.setItem(key, key === 'isAdmin' ? 'true' : 'platform_admin');
    sessionStorage.setItem('role', 'owner');
    const reads: string[] = [];
    const original = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      reads.push(key);
      return original.call(this, key);
    });
    api = installFakeApi({ 'GET /auth/session': () => json(withToken(session())) });
    const { router } = renderApp('/giris');
    await waitFor(() => expect(router.state.location.pathname).toBe(home));
    expect(reads.filter((key) => /role|kind|space|session|user|admin/i.test(key))).toEqual([]);
    sessionStorage.clear();
  });
});
