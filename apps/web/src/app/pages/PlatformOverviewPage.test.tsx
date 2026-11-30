import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MESSAGES } from '../../i18n/messages';
import { OVERVIEW, PLATFORM_ADMIN, apiError, installFakeApi, json, removeFakeApi, withToken } from '../../test/fakeApi';
import { renderApp } from '../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
const session = () => json(withToken(PLATFORM_ADMIN));
beforeEach(() => localStorage.clear()); // a test that switched language must not leak it into the next
afterEach(() => removeFakeApi());

const open = async (overview: () => Response | Promise<Response>) => {
  const api = installFakeApi({ 'GET /auth/session': session, 'GET /platform/overview': overview });
  const view = renderApp('/platform');
  await screen.findByRole('heading', { level: 1, name: T('overview.title') });
  await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument()); // the answer (figures or failure) has arrived
  return { api, ...view };
};
/* the shell keeps an EMPTY alert region in the page; the failure message is the one with text in it */
const failureAlert = () => screen.findAllByRole('alert').then((all) => all.find((a) => a.textContent?.trim()) ?? all[0]!);
const card = (title: string) => screen.getByRole('region', { name: title });

describe('«Genel Bakış» (platform overview)', () => {
  it('shows a polite loading status first, then the figures', async () => {
    let answer: ((r: Response) => void) | null = null;
    installFakeApi({ 'GET /auth/session': session, 'GET /platform/overview': () => new Promise<Response>((resolve) => (answer = resolve)) });
    renderApp('/platform');
    expect(await screen.findByRole('status')).toHaveTextContent(T('common.loading'));
    await waitFor(() => expect(answer).not.toBeNull()); // the request has really been sent
    expect(screen.getByRole('button', { name: T('overview.refresh') })).toBeDisabled();
    await act(async () => answer!(json(OVERVIEW)));
    expect(await screen.findByRole('region', { name: T('overview.companies') })).toBeInTheDocument();
  });

  it('writes every figure as text: companies, seats «used / capacity», owners who have not activated', async () => {
    await open(() => json(OVERVIEW));
    expect(within(card(T('overview.companies'))).getByText('5')).toBeInTheDocument();
    expect(card(T('overview.seats')).textContent).toMatch(/9\s*\/\s*20/);
    const bar = within(card(T('overview.seats'))).getByRole('progressbar', { name: T('overview.seatsFill') });
    expect(bar).toHaveAttribute('aria-valuenow', '9');
    expect(bar).toHaveAttribute('aria-valuemax', '20');
    expect(within(card(T('overview.notActivated'))).getByText('1')).toBeInTheDocument();
    expect(within(card(T('overview.notActivated'))).getByText(T('overview.attention'))).toHaveAttribute('data-tone', 'warn');
  });

  it('lists the company statuses with names, counts and shares (the ring alone carries nothing)', async () => {
    await open(() => json(OVERVIEW));
    const figure = within(card(T('overview.statusTitle'))).getByRole('figure');
    const expected: Array<[string, string]> = [[T('overview.active'), '2'], [T('overview.frozen'), '1'], [T('overview.expired'), '2']];
    for (const [label, count] of expected) {
      const row = within(figure).getByText(label).closest('li')!;
      expect(row).toHaveTextContent(count);
    }
  });

  it('lists subscriptions ending soon with the date and the days left, urgent ones (≤ 7 days) first-class', async () => {
    await open(() => json(OVERVIEW));
    const list = card(T('overview.endingTitle'));
    expect(within(list).getByText('Atlas Yazılım')).toBeInTheDocument();
    expect(within(list).getByText(T('overview.daysLeft').replace('{n}', '5'))).toBeInTheDocument();
    expect(within(list).getByText('12 Kasım 2026')).toBeInTheDocument();
    expect(within(list).getByText(T('overview.daysLeft').replace('{n}', '23'))).toBeInTheDocument();
    expect(within(list).getByText(T('overview.daysLeft').replace('{n}', '5'))).toHaveAttribute('data-tone', 'bad'); // 7 days or fewer = urgent
    expect(within(list).getByText(T('overview.daysLeft').replace('{n}', '23'))).toHaveAttribute('data-tone', 'warn');
  });

  it('says «ends today» for 0 days and «1 day left» for 1', async () => {
    await open(() =>
      json({ ...OVERVIEW, endingSoon: [{ id: 'a', name: 'Sıfır', subscriptionEnd: '2026-11-07', daysLeft: 0 }, { id: 'b', name: 'Bir', subscriptionEnd: '2026-11-08', daysLeft: 1 }] }),
    );
    expect(screen.getByText(T('overview.endsToday'))).toBeInTheDocument();
    expect(screen.getByText(T('overview.daysLeftOne'))).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'English' })); // Turkish writes «1 gün kaldı» both ways; English tells «1 day» from «N days»
    expect(screen.getByText('1 day left')).toBeInTheDocument();
    expect(screen.getByText('Ends today')).toBeInTheDocument();
  });

  it('says so when nothing ends soon, and when every owner has activated', async () => {
    await open(() => json({ ...OVERVIEW, endingSoon: [], ownersNotActivated: 0 }));
    expect(screen.getByText(T('overview.endingEmpty'))).toBeInTheDocument();
    expect(screen.getByText(T('overview.notActivatedNone'))).toHaveAttribute('data-tone', 'ok');
  });

  it('shows an honest empty state (no figures, no charts) when there are no companies', async () => {
    await open(() => json({ companies: { total: 0, active: 0, frozen: 0, expired: 0 }, seats: { used: 0, capacity: 0 }, ownersNotActivated: 0, endingSoon: [] }));
    expect(screen.getByRole('region', { name: T('overview.emptyTitle') })).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
  });

  it('does not divide by zero when capacity is 0 but companies exist', async () => {
    await open(() => json({ ...OVERVIEW, seats: { used: 0, capacity: 0 } }));
    expect(card(T('overview.seats')).textContent).toMatch(/0\s*\/\s*0/);
  });

  it('a failed load shows one alert with a retry; retry asks again and then shows the figures', async () => {
    let calls = 0;
    const { api } = await open(() => (++calls === 1 ? apiError(500, 'internal_error') : json(OVERVIEW)));
    const alert = await failureAlert();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
    await userEvent.setup().click(within(alert).getByRole('button', { name: T('overview.retry') }));
    expect(await screen.findByRole('region', { name: T('overview.companies') })).toBeInTheDocument();
    expect(screen.getAllByRole('alert').every((a) => !a.textContent?.trim())).toBe(true);
    expect(api.count('GET /platform/overview')).toBe(2);
  });

  it('a proxy or gateway page (HTML, 502) means the server did not answer: the connection wording, none of the page', async () => {
    await open(() => new Response('<html>Bad Gateway internal-host-7</html>', { status: 502, headers: { 'content-type': 'text/html' } }));
    const alert = await failureAlert();
    expect(alert).toHaveTextContent(T('auth.errors.network'));
    expect(alert).not.toHaveTextContent(/Gateway|internal|html/i);
  });

  it('while refreshing, the OLD figures are replaced by the loading status (never shown as if they were new)', async () => {
    let second: ((r: Response) => void) | null = null;
    let calls = 0;
    await open(() => (++calls === 1 ? json(OVERVIEW) : new Promise<Response>((resolve) => (second = resolve))));
    await userEvent.setup().click(screen.getByRole('button', { name: T('overview.refresh') }));
    expect(await screen.findByRole('status')).toHaveTextContent(T('common.loading'));
    expect(screen.queryByRole('region', { name: T('overview.companies') })).not.toBeInTheDocument();
    await waitFor(() => expect(second).not.toBeNull());
    await act(async () => second!(json(OVERVIEW)));
    expect(await screen.findByRole('region', { name: T('overview.companies') })).toBeInTheDocument();
  });

  it('an unreachable server gets the connection wording', async () => {
    await open(() => {
      throw new TypeError('offline');
    });
    expect(await failureAlert()).toHaveTextContent(T('auth.errors.network'));
  });

  it('refresh asks the server again and shows the NEW figures', async () => {
    let total = 5;
    await open(() => json({ ...OVERVIEW, companies: { ...OVERVIEW.companies, total: total++ } }));
    expect(within(card(T('overview.companies'))).getByText('5')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: T('overview.refresh') }));
    await waitFor(() => expect(within(card(T('overview.companies'))).getByText('6')).toBeInTheDocument());
  });

  it('a session that ended (401) sends the person to sign in instead of showing an error', async () => {
    const { router } = await open(() => apiError(401, 'unauthenticated'));
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('speaks English and Arabic (labels and dates), keeping Latin digits', async () => {
    await open(() => json(OVERVIEW));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['overview.title'] })).toBeInTheDocument();
    expect(screen.getByText('November 12, 2026')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['overview.title'] })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: MESSAGES.ar['overview.seats'] }).textContent).toMatch(/9\s*\/\s*20/);
  });
});
