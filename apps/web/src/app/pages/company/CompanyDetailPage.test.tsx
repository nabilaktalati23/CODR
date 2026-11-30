import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Company } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { PLATFORM_ADMIN, apiError, company, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

const ATLAS = company({
  name: 'Atlas Yazılım',
  id: 'id-Atlas',
  seatCap: 10,
  seatsUsed: 4,
  subscriptionStart: '2026-01-10',
  subscriptionEnd: '2026-12-01',
  owner: { name: 'Ayşe Tan', email: 'ayse@atlas.example', state: 'invited' },
});
const audit = (items: Array<{ action: string; at: string; id: string; details?: unknown }>) => (request: FakeRequest) => {
  const action = request.query.get('action');
  return json({ items: items.filter((i) => i.action === action).map((i) => ({ actorKind: 'platform_admin', actorId: 'admin-1', companyId: ATLAS.id, targetKind: 'company', targetId: ATLAS.id, details: {}, ...i })), nextBefore: null });
};

type Setup = { current?: Company; extra?: Record<string, (r: FakeRequest) => Response | Promise<Response>> };
async function open({ current = ATLAS, extra = {} }: Setup = {}, address = `/platform/sirketler/${ATLAS.id}`) {
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)),
    [`GET /platform/companies/${ATLAS.id}`]: () => json({ company: current }),
    'GET /platform/audit': audit([]),
    ...extra,
  });
  const view = renderApp(address);
  await screen.findByRole('heading', { level: 1 });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const card = (title: string) => screen.getByRole('region', { name: title });
/* the shell keeps an EMPTY alert region in the page: wait for the one that has text */
const failure = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const bodyOf = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route).at(-1)?.body;

describe('company detail — summary', () => {
  it('shows the name, the status, and every fact as text', async () => {
    await open();
    expect(screen.getByRole('heading', { level: 1, name: 'Atlas Yazılım' })).toBeInTheDocument();
    const summary = card(T('company.summary'));
    expect(within(summary).getByText('Ayşe Tan')).toBeInTheDocument();
    expect(within(summary).getByText('ayse@atlas.example')).toBeInTheDocument();
    expect(within(summary).getByText('4 / 10')).toBeInTheDocument();
    expect(within(summary).getByText('10 Ocak 2026 – 1 Aralık 2026')).toBeInTheDocument();
    expect(within(summary).getByText(T('lang.tr'))).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Atlas Yazılım — CODR'));
  });

  it('shows the last status change and its reason when there is one', async () => {
    await open({ current: { ...ATLAS, status: 'frozen', statusReason: 'Ödeme gecikti', statusChangedAt: '2026-11-01T10:00:00.000Z' } });
    expect(within(card(T('company.summary'))).getByText(new RegExp(`${T('company.reason')}: Ödeme gecikti`))).toBeInTheDocument();
  });

  it('offers a way back to the list, and the sidebar still marks «Şirketler»', async () => {
    await open();
    expect(screen.getByRole('link', { name: new RegExp(T('company.back')) })).toHaveAttribute('href', '/platform/sirketler');
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getByRole('link', { name: T('shell.companies') })).toHaveAttribute('aria-current', 'page');
  });

  it('a company that does not exist says so (404), with the way back', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)), 'GET /platform/companies/nope': () => apiError(404, 'not_found') });
    renderApp('/platform/sirketler/nope');
    expect(await screen.findByRole('heading', { level: 1, name: T('company.notFoundTitle') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(T('company.back')) })).toBeInTheDocument();
  });

  it('a failed load shows one alert with retry (never the server text); retry then shows the company', async () => {
    let calls = 0;
    const user = userEvent.setup();
    installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)), 'GET /platform/audit': audit([]), [`GET /platform/companies/${ATLAS.id}`]: () => (++calls === 1 ? apiError(500, 'internal_error') : json({ company: ATLAS })) });
    renderApp(`/platform/sirketler/${ATLAS.id}`);
    const alert = await failure();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
    await user.click(within(alert).getByRole('button', { name: T('overview.retry') }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Atlas Yazılım' })).toBeInTheDocument();
  });

  it('a session that ended (401) sends the person to sign in', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(PLATFORM_ADMIN)), [`GET /platform/companies/${ATLAS.id}`]: () => apiError(401, 'unauthenticated') });
    const { router } = renderApp(`/platform/sirketler/${ATLAS.id}`);
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });
});

describe('company detail — editing', () => {
  const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));
  const save = () => screen.getByRole('button', { name: T('company.save') });

  it('starts with the current values', async () => {
    await open();
    expect(field(T('company.name'))).toHaveValue('Atlas Yazılım');
    expect(field(T('company.seatCap'))).toHaveValue(10);
    expect(field(T('company.start'))).toHaveValue('2026-01-10');
    expect(field(T('company.end'))).toHaveValue('2026-12-01');
  });

  it('checks BEFORE sending: names each problem, focuses the first, sends nothing', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.clear(field(T('company.name')));
    await user.clear(field(T('company.seatCap')));
    await user.type(field(T('company.seatCap')), '16');
    await user.click(save());
    expect(screen.getByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(screen.getByText(T('company.errSeatCapRange'))).toBeInTheDocument();
    expect(field(T('company.name'))).toHaveFocus();
    expect(api.count(`PATCH /platform/companies/${ATLAS.id}`)).toBe(0);
  });

  it('refuses an end date that is not after the start', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.clear(field(T('company.end')));
    await user.type(field(T('company.end')), '2025-01-01');
    await user.click(save());
    expect(screen.getByText(T('company.errDateOrder'))).toBeInTheDocument();
    expect(field(T('company.end'))).toHaveFocus();
    expect(api.count(`PATCH /platform/companies/${ATLAS.id}`)).toBe(0);
  });

  it('with nothing changed it says so and sends nothing', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(save());
    expect(screen.getByText(T('company.noChanges'))).toBeInTheDocument();
    expect(api.count(`PATCH /platform/companies/${ATLAS.id}`)).toBe(0);
  });

  it('sends ONLY what changed (trimmed), then shows the saved company everywhere and refreshes the history', async () => {
    const user = userEvent.setup();
    let auditCalls = 0;
    const { api } = await open({
      extra: {
        [`PATCH /platform/companies/${ATLAS.id}`]: () => json({ company: { ...ATLAS, name: 'Atlas Bilişim', seatCap: 12 } }),
        'GET /platform/audit': () => (++auditCalls, json({ items: [], nextBefore: null })),
      },
    });
    const before = auditCalls;
    await user.clear(field(T('company.name')));
    await user.type(field(T('company.name')), '  Atlas Bilişim  ');
    await user.clear(field(T('company.seatCap')));
    await user.type(field(T('company.seatCap')), '12');
    await user.click(save());
    expect(await screen.findByText(T('company.saved'))).toBeInTheDocument();
    expect(bodyOf(api, `PATCH /platform/companies/${ATLAS.id}`)).toEqual({ name: 'Atlas Bilişim', seatCap: 12 });
    expect(screen.getByRole('heading', { level: 1, name: 'Atlas Bilişim' })).toBeInTheDocument();
    expect(within(card(T('company.summary'))).getByText('4 / 12')).toBeInTheDocument();
    await waitFor(() => expect(auditCalls).toBeGreaterThan(before));
  });

  it('a seat limit below the current members: the SERVER decides, and the message sits on that field', async () => {
    const user = userEvent.setup();
    await open({ extra: { [`PATCH /platform/companies/${ATLAS.id}`]: () => apiError(400, 'validation_failed', { fields: [{ field: 'seatCap', code: 'seat_cap_below_members' }] }) } });
    await user.clear(field(T('company.seatCap')));
    await user.type(field(T('company.seatCap')), '2');
    await user.click(save());
    expect(await screen.findByText(T('company.errBelowMembers'))).toBeInTheDocument();
    expect(field(T('company.seatCap'))).toHaveFocus();
    expect(field(T('company.seatCap'))).toBeInvalid();
  });

  it.each([
    ['an unreachable server', () => { throw new TypeError('offline'); }, 'auth.errors.network'],
    ['a server error', () => apiError(500, 'internal_error'), 'auth.errors.generic'],
    ['a company that vanished (404)', () => apiError(404, 'not_found'), 'company.errNotFound'],
  ])('%s gets one fixed message in the form, and nothing is shown as saved', async (_label, answer, key) => {
    const user = userEvent.setup();
    await open({ extra: { [`PATCH /platform/companies/${ATLAS.id}`]: answer } });
    await user.clear(field(T('company.name')));
    await user.type(field(T('company.name')), 'Yeni Ad');
    await user.click(save());
    expect(await failure()).toHaveTextContent(T(key));
    expect(screen.queryByText(T('company.saved'))).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Atlas Yazılım' })).toBeInTheDocument();
  });

  it('locks the form while saving and ignores a second submit', async () => {
    const user = userEvent.setup();
    let finish: (r: Response) => void = () => undefined;
    let calls = 0;
    await open({ extra: { [`PATCH /platform/companies/${ATLAS.id}`]: () => { calls++; return new Promise<Response>((resolve) => (finish = resolve)); } } });
    await user.clear(field(T('company.name')));
    await user.type(field(T('company.name')), 'Yeni');
    await user.click(save());
    const busy = await screen.findByRole('button', { name: T('company.saving') });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(field(T('company.name'))).toBeDisabled();
    await user.click(busy);
    expect(calls).toBe(1);
    await act(async () => finish(json({ company: { ...ATLAS, name: 'Yeni' } })));
    expect(await screen.findByText(T('company.saved'))).toBeInTheDocument();
  });
});

describe('company detail — status operations', () => {
  const statusCard = () => card(T('company.statusTitle'));
  const dialog = () => screen.getByRole('alertdialog');

  it('offers the two OTHER statuses (an active company: freeze and expire, no reactivate)', async () => {
    await open();
    const panel = within(statusCard());
    expect(panel.getByRole('button', { name: T('company.freeze') })).toBeInTheDocument();
    expect(panel.getByRole('button', { name: T('company.expire') })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: T('company.reactivate') })).not.toBeInTheDocument();
  });

  it('offers reactivate (and expire) for a frozen company', async () => {
    await open({ current: { ...ATLAS, status: 'frozen' } });
    const panel = within(statusCard());
    expect(panel.getByRole('button', { name: T('company.reactivate') })).toBeInTheDocument();
    expect(panel.getByRole('button', { name: T('company.expire') })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: T('company.freeze') })).not.toBeInTheDocument();
  });

  it('freezing needs a reason: the dialog warns, refuses an empty reason, then sends status + trimmed reason and shows the new status', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { [`POST /platform/companies/${ATLAS.id}/status`]: () => json({ company: { ...ATLAS, status: 'frozen', statusReason: 'Ödeme gecikti', statusChangedAt: '2026-11-07T10:00:00.000Z' } }) } });
    await user.click(within(statusCard()).getByRole('button', { name: T('company.freeze') }));
    expect(within(dialog()).getByText(T('company.freezeBody'))).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: T('company.confirmFreeze') }));
    expect(within(dialog()).getByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(api.count(`POST /platform/companies/${ATLAS.id}/status`)).toBe(0);
    await user.type(within(dialog()).getByLabelText(new RegExp(T('company.reasonLabel'))), '  Ödeme gecikti ');
    await user.click(within(dialog()).getByRole('button', { name: T('company.confirmFreeze') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(bodyOf(api, `POST /platform/companies/${ATLAS.id}/status`)).toEqual({ status: 'frozen', reason: 'Ödeme gecikti' });
    expect(within(screen.getByRole('banner', { hidden: true }).ownerDocument.body).getAllByText(T('overview.frozen')).length).toBeGreaterThan(0);
    expect(screen.getByText(T('company.statusUpdated'))).toBeInTheDocument();
    expect(within(card(T('company.summary'))).getByText(new RegExp('Ödeme gecikti'))).toBeInTheDocument();
    expect(within(statusCard()).getByRole('button', { name: T('company.reactivate') })).toBeInTheDocument();
  });

  it('cancelling sends nothing and leaves the status as it was', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(within(statusCard()).getByRole('button', { name: T('company.expire') }));
    await user.click(within(dialog()).getByRole('button', { name: T('company.cancel') }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.count(`POST /platform/companies/${ATLAS.id}/status`)).toBe(0);
  });

  it('reactivating asks only to confirm and sends no reason', async () => {
    const user = userEvent.setup();
    const { api } = await open({ current: { ...ATLAS, status: 'expired' }, extra: { [`POST /platform/companies/${ATLAS.id}/status`]: () => json({ company: { ...ATLAS, status: 'active' } }) } });
    await user.click(within(statusCard()).getByRole('button', { name: T('company.reactivate') }));
    expect(within(dialog()).queryByLabelText(new RegExp(T('company.reasonLabel')))).not.toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: T('company.confirmReactivate') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(bodyOf(api, `POST /platform/companies/${ATLAS.id}/status`)).toEqual({ status: 'active' });
    expect(within(statusCard()).getByRole('button', { name: T('company.freeze') })).toBeInTheDocument();
  });

  it('a failure keeps the dialog open with ONE fixed message, and the status unchanged', async () => {
    const user = userEvent.setup();
    await open({ extra: { [`POST /platform/companies/${ATLAS.id}/status`]: () => apiError(400, 'validation_failed', { fields: [{ field: 'status', code: 'unchanged' }] }) } });
    await user.click(within(statusCard()).getByRole('button', { name: T('company.freeze') }));
    await user.type(within(dialog()).getByLabelText(new RegExp(T('company.reasonLabel'))), 'x');
    await user.click(within(dialog()).getByRole('button', { name: T('company.confirmFreeze') }));
    await waitFor(() => expect(within(dialog()).getByText(T('company.errUnchanged'))).toBeInTheDocument());
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(within(statusCard()).queryByRole('button', { name: T('company.reactivate') })).not.toBeInTheDocument();
  });

  it('caps the reason at 500 characters', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(within(statusCard()).getByRole('button', { name: T('company.freeze') }));
    expect(within(dialog()).getByLabelText(new RegExp(T('company.reasonLabel')))).toHaveAttribute('maxlength', '500');
  });
});

describe('company detail — owner invitation', () => {
  const inviteCard = () => card(T('company.inviteTitle'));

  it('while the owner has not activated: says so and offers «resend»', async () => {
    await open();
    expect(within(inviteCard()).getByText(T('company.invitePending'))).toBeInTheDocument();
    expect(within(inviteCard()).getByRole('button', { name: T('company.resend') })).toBeInTheDocument();
  });

  it('resends and says to which address (the link itself is never shown)', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { [`POST /platform/companies/${ATLAS.id}/resend-invitation`]: () => json({ invitation: { sentTo: 'ayse@atlas.example', expiresAt: '2026-11-14T10:00:00.000Z', delivered: true } }) } });
    await user.click(within(inviteCard()).getByRole('button', { name: T('company.resend') }));
    expect(await screen.findByText(T('company.inviteSent').replace('{email}', 'ayse@atlas.example'))).toBeInTheDocument();
    expect(api.count(`POST /platform/companies/${ATLAS.id}/resend-invitation`)).toBe(1);
    expect(document.body.textContent).not.toMatch(/token|activate#/i);
  });

  it('says honestly when the e-mail could not be sent', async () => {
    const user = userEvent.setup();
    await open({ extra: { [`POST /platform/companies/${ATLAS.id}/resend-invitation`]: () => json({ invitation: { sentTo: 'ayse@atlas.example', expiresAt: null, delivered: false } }) } });
    await user.click(within(inviteCard()).getByRole('button', { name: T('company.resend') }));
    expect(await screen.findByText(T('company.inviteNotDelivered'))).toBeInTheDocument();
    expect(screen.queryByText(T('company.inviteSent').replace('{email}', 'ayse@atlas.example'))).not.toBeInTheDocument();
  });

  it('a too-frequent resend (429) says how many minutes to wait, rounded up', async () => {
    const user = userEvent.setup();
    await open({ extra: { [`POST /platform/companies/${ATLAS.id}/resend-invitation`]: () => apiError(429, 'too_many_requests', {}, { 'retry-after': '61' }) } });
    await user.click(within(inviteCard()).getByRole('button', { name: T('company.resend') }));
    expect(await failure()).toHaveTextContent(T('company.errResendWait').replace('{minutes}', '2'));
  });

  it('is not offered once the owner has activated (or when the account is disabled)', async () => {
    await open({ current: { ...ATLAS, owner: { name: 'Ayşe Tan', email: 'ayse@atlas.example', state: 'active' } } });
    expect(within(inviteCard()).getByText(T('company.inviteActive'))).toBeInTheDocument();
    expect(within(inviteCard()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('a company without an owner says so', async () => {
    await open({ current: { ...ATLAS, owner: null } });
    expect(within(inviteCard()).getByText(T('company.noOwner'))).toBeInTheDocument();
  });
});

describe('company detail — history', () => {
  const items = [
    { id: '1', at: '2026-11-01T09:00:00.000Z', action: 'company.created' },
    { id: '2', at: '2026-11-03T09:00:00.000Z', action: 'company.updated', details: { changed: ['seatCap', 'subscriptionEnd'] } },
    { id: '3', at: '2026-11-05T09:00:00.000Z', action: 'company.status_changed', details: { from: 'active', to: 'frozen', reason: 'Ödeme gecikti' } },
  ];

  it('lists what was done to the company, newest first, in words (one request per kind of event)', async () => {
    const { api } = await open({ extra: { 'GET /platform/audit': audit(items) } });
    const list = within(card(T('company.activityTitle'))).getAllByRole('listitem');
    expect(list).toHaveLength(3);
    expect(list[0]).toHaveTextContent('Durum: Aktif → Dondurulmuş — Ödeme gecikti');
    expect(list[1]).toHaveTextContent(`Bilgiler güncellendi: ${T('company.seatCap')}, ${T('company.end')}`);
    expect(list[2]).toHaveTextContent(T('company.actCreated'));
    expect(api.calls.filter((c) => c.path === '/platform/audit').map((c) => c.query.get('action')).sort()).toEqual(['company.created', 'company.status_changed', 'company.updated']);
    expect(api.calls.filter((c) => c.path === '/platform/audit').every((c) => c.query.get('companyId') === ATLAS.id)).toBe(true);
  });

  it('says so when there is no history yet', async () => {
    await open();
    expect(within(card(T('company.activityTitle'))).getByText(T('company.activityEmpty'))).toBeInTheDocument();
  });

  it('a history that fails to load does not break the rest of the page', async () => {
    await open({ extra: { 'GET /platform/audit': () => apiError(500, 'internal_error') } });
    expect(await within(card(T('company.activityTitle'))).findByRole('alert')).toHaveTextContent(T('auth.errors.generic'));
    expect(screen.getByRole('heading', { level: 1, name: 'Atlas Yazılım' })).toBeInTheDocument();
    expect(within(card(T('company.statusTitle'))).getByRole('button', { name: T('company.freeze') })).toBeInTheDocument();
  });

  it('shows an unknown event or a malformed detail as plain safe text instead of failing', async () => {
    await open({ extra: { 'GET /platform/audit': audit([{ id: '9', at: '2026-11-05T09:00:00.000Z', action: 'company.updated', details: 'garbage' }]) } });
    expect(within(card(T('company.activityTitle'))).getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('company detail — languages', () => {
  it('speaks English and Arabic, keeping Latin digits', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('region', { name: MESSAGES.en['company.summary'] })).toBeInTheDocument();
    expect(screen.getByText('January 10, 2026 – December 1, 2026')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('region', { name: MESSAGES.ar['company.summary'] })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: MESSAGES.ar['company.summary'] })).getByText('4 / 10')).toBeInTheDocument();
  });
});
