import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Member, MemberList, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

const asRole = (role: 'owner' | 'pm' | 'developer'): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, role } } : COMPANY_OWNER);
const member = (over: Partial<Member> & { id: string; name: string }): Member => ({ email: `${over.id}@atlas.example`, role: 'developer', state: 'active', lastLoginAt: '2026-11-06T09:30:00.000Z', createdAt: '2026-11-01T09:00:00.000Z', ...over });

const OWNER = member({ id: 'u-1', name: 'Ayşe Tan', email: 'ayse@atlas.example', role: 'owner', lastLoginAt: '2026-11-07T08:00:00.000Z' });
const LIST: MemberList = {
  members: [OWNER, member({ id: 'u-2', name: 'Mert Aydın', role: 'pm' }), member({ id: 'u-3', name: 'Selin Demir', state: 'invited', lastLoginAt: null }), member({ id: 'u-4', name: 'Can Yıldız', state: 'disabled' })],
  seats: { used: 3, cap: 5 },
};

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: 'owner' | 'pm' | 'developer'; list?: MemberList | (() => Response | Promise<Response>); extra?: Handlers } = {}) {
  const { role = 'owner', list = LIST, extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /members': typeof list === 'function' ? list : () => json(list),
    ...extra,
  });
  const view = renderApp('/panel/ekip');
  await screen.findByRole('heading', { level: 1, name: T('team.title') });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr')!;
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const openActions = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(within(rowOf(name)).getByRole('button', { name: T('team.actionsFor').replace('{name}', name) }));
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));

describe('«Ekip» — the list', () => {
  it('shows every person with role, status and last sign-in, the Owner/Admin first', async () => {
    await open();
    const names = within(screen.getByRole('table')).getAllByRole('rowheader').map((c) => c.textContent);
    expect(names).toEqual(['Ayşe Tan', 'Mert Aydın', 'Selin Demir', 'Can Yıldız']);
    expect(within(rowOf('Ayşe Tan')).getByText(T('member.roleOwner'))).toBeInTheDocument();
    expect(within(rowOf('Mert Aydın')).getByText(T('member.rolePm'))).toBeInTheDocument();
    expect(within(rowOf('Selin Demir')).getByText(T('team.stateInvited'))).toBeInTheDocument();
    expect(within(rowOf('Selin Demir')).getByText(T('team.neverSignedIn'))).toBeInTheDocument();
    expect(within(rowOf('Can Yıldız')).getByText(T('team.stateDisabled'))).toBeInTheDocument();
    expect(within(rowOf('Mert Aydın')).getByText('mert aydın'.length ? 'u-2@atlas.example' : '')).toBeInTheDocument();
    expect(document.title).toBe(`${T('team.title')} — CODR`);
  });

  it('counts the seats: used / cap — a disabled person holds none', async () => {
    await open();
    const seats = screen.getByRole('region', { name: T('team.seatsTitle') });
    expect(seats.textContent).toMatch(/3\s*\/\s*5/);
    const bar = within(seats).getByRole('progressbar', { name: T('team.seatsFill') });
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect(bar).toHaveAttribute('aria-valuemax', '5');
  });

  it('is a page of the workspace: «Ekip» is current in the menu and the breadcrumb ends with it', async () => {
    await open();
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getByRole('link', { name: T('member.navTeam') })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: T('shell.breadcrumb') })).toHaveTextContent(`Atlas›${T('team.title')}`);
  });

  it('a failed load shows one alert with retry (never the server text); retry shows the list', async () => {
    let n = 0;
    const user = userEvent.setup();
    await open({ list: () => (++n === 1 ? apiError(500, 'internal_error') : json(LIST)) }).catch(() => undefined);
    const alert = await alertText();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
    await user.click(within(alert).getByRole('button', { name: T('overview.retry') }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('a session that ended (401) sends the person to sign in', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(asRole('owner'))), 'GET /members': () => apiError(401, 'unauthenticated') });
    const { router } = renderApp('/panel/ekip');
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });
});

describe('«Ekip» — who sees what', () => {
  it('a PM sees the people but NO button to invite or manage, and is told why', async () => {
    await open({ role: 'pm' });
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('team.invite') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(T('team.actions')) })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: T('team.actions') })).not.toBeInTheDocument(); // not even an empty column for them
    expect(screen.getByText(T('team.onlyOwner'))).toBeInTheDocument();
  });

  it('a developer gets the «no access» page — and the people of the company are never even requested for them', async () => {
    const api = installFakeApi({ 'GET /auth/session': () => json(withToken(asRole('developer'))), 'GET /members': () => json(LIST) });
    renderApp('/panel/ekip');
    expect(await screen.findByRole('heading', { level: 1, name: T('state.forbiddenTitle') })).toBeInTheDocument();
    expect(screen.getByText(T('team.noAccess'))).toBeInTheDocument();
    expect(screen.getByText(T('state.forbiddenCode'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('u-2@atlas.example')).not.toBeInTheDocument(); // no member data reaches the page
    expect(calls(api, 'GET /members')).toHaveLength(0);
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).queryByRole('link', { name: T('member.navTeam') })).not.toBeInTheDocument();
  });

  it('the Owner/Admin sees the invite button and an actions menu for everybody except themselves', async () => {
    await open();
    expect(screen.getByRole('button', { name: T('team.invite') })).toBeEnabled();
    expect(within(rowOf('Ayşe Tan')).queryByRole('button')).not.toBeInTheDocument();
    for (const name of ['Mert Aydın', 'Selin Demir', 'Can Yıldız']) expect(within(rowOf(name)).getByRole('button', { name: T('team.actionsFor').replace('{name}', name) })).toBeInTheDocument();
  });

  it('offers only what makes sense per state: invited → resend / disable; active → disable; disabled → re-enable', async () => {
    const user = userEvent.setup();
    await open();
    await openActions(user, 'Selin Demir');
    expect(screen.getByRole('menuitem', { name: T('team.resend') })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: T('team.disable') })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await openActions(user, 'Mert Aydın');
    expect(screen.queryByRole('menuitem', { name: T('team.resend') })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: T('team.disable') })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await openActions(user, 'Can Yıldız');
    expect(screen.getByRole('menuitem', { name: T('team.enable') })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: T('team.disable') })).not.toBeInTheDocument();
  });
});

describe('«Ekip» — the ceiling', () => {
  const FULL: MemberList = { members: [OWNER, member({ id: 'u-2', name: 'Mert Aydın', role: 'pm' }), member({ id: 'u-3', name: 'Selin Demir' })], seats: { used: 3, cap: 3 } };

  it('when every seat is used: the invite button is disabled, the page says why, and the seats read «full»', async () => {
    await open({ list: FULL });
    expect(screen.getByRole('button', { name: T('team.invite') })).toBeDisabled();
    expect(screen.getByText(T('team.seatsFullNote'))).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: T('team.seatsTitle') })).getByText(T('team.seatsFull'))).toBeInTheDocument();
  });

  it('a PM is not shown the owner-only «full» advice', async () => {
    await open({ role: 'pm', list: FULL });
    expect(screen.queryByText(T('team.seatsFullNote'))).not.toBeInTheDocument();
  });

  it('disabling someone frees a seat at once (the button comes back), re-enabling takes it again', async () => {
    const user = userEvent.setup();
    const disabled = member({ id: 'u-3', name: 'Selin Demir', state: 'disabled' });
    await open({ list: FULL, extra: { 'POST /members/u-3/disable': () => json({ member: disabled }), 'POST /members/u-3/enable': () => json({ member: { ...disabled, state: 'active' } }) } });
    await openActions(user, 'Selin Demir');
    await user.click(screen.getByRole('menuitem', { name: T('team.disable') }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: T('team.confirmDisable') }));
    await waitFor(() => expect(screen.getByRole('button', { name: T('team.invite') })).toBeEnabled());
    expect(screen.getByRole('region', { name: T('team.seatsTitle') }).textContent).toMatch(/2\s*\/\s*3/);
    await openActions(user, 'Selin Demir');
    await user.click(screen.getByRole('menuitem', { name: T('team.enable') }));
    await waitFor(() => expect(screen.getByRole('button', { name: T('team.invite') })).toBeDisabled());
  });

  it('re-enabling when the SERVER says the company is full (a race) shows the seat message and changes nothing', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members/u-4/enable': () => apiError(400, 'validation_failed', { fields: [{ field: 'seats', code: 'seat_cap_reached' }] }) } });
    await openActions(user, 'Can Yıldız');
    await user.click(screen.getByRole('menuitem', { name: T('team.enable') }));
    expect(await alertText()).toHaveTextContent(T('team.errSeatCap'));
    expect(within(rowOf('Can Yıldız')).getByText(T('team.stateDisabled'))).toBeInTheDocument();
  });
});

describe('«Ekip» — inviting', () => {
  const NEW = member({ id: 'u-9', name: 'Elif Kaya', email: 'elif@atlas.example', role: 'pm', state: 'invited', lastLoginAt: null });
  const created = (delivered = true) => () => json({ member: NEW, invitation: { sentTo: 'elif@atlas.example', expiresAt: '2026-11-14T10:00:00.000Z', delivered } }, 201);
  const dialog = () => screen.getByRole('dialog');
  const send = () => within(dialog()).getByRole('button', { name: T('team.send') });

  it('opens a dialog with name, e-mail and role (developer by default); Esc closes it', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    expect(within(dialog()).getByRole('heading', { name: T('team.inviteTitle') })).toBeInTheDocument();
    expect(field(T('team.fieldRole'))).toHaveValue('developer');
    expect(within(field(T('team.fieldRole'))).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['developer', 'pm']); // «owner» is not offered
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('checks before sending (name, e-mail shape) and puts the focus on the first problem', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    await user.click(send());
    expect(within(dialog()).getAllByText(T('auth.errors.required'))).toHaveLength(2);
    expect(field(T('team.fieldName'))).toHaveFocus();
    await user.type(field(T('team.fieldName')), 'Elif Kaya');
    await user.type(field(T('team.fieldEmail')), 'nonsense');
    await user.click(send());
    expect(within(dialog()).getByText(T('auth.errors.invalidEmail'))).toBeInTheDocument();
    expect(field(T('team.fieldEmail'))).toHaveFocus();
    expect(calls(api, 'POST /members')).toHaveLength(0);
  });

  it('sends the trimmed values with the chosen role, adds the person to the list, says where the link went, and takes a seat', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'POST /members': created() } });
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    await user.type(field(T('team.fieldName')), '  Elif Kaya ');
    await user.type(field(T('team.fieldEmail')), ' elif@atlas.example ');
    await user.selectOptions(field(T('team.fieldRole')), 'pm');
    await user.click(send());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /members')[0]!.body).toEqual({ name: 'Elif Kaya', email: 'elif@atlas.example', role: 'pm' });
    expect(within(rowOf('Elif Kaya')).getByText(T('team.stateInvited'))).toBeInTheDocument();
    expect(screen.getByText(T('team.invitedOk').replace('{name}', 'Elif Kaya').replace('{email}', 'elif@atlas.example'))).toBeInTheDocument();
    expect(screen.getByRole('region', { name: T('team.seatsTitle') }).textContent).toMatch(/4\s*\/\s*5/);
    expect(document.body.textContent).not.toMatch(/token|#token/);
  });

  it('says honestly when the e-mail could not be sent (the person is added; «resend» is offered)', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members': created(false) } });
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    await user.type(field(T('team.fieldName')), 'Elif Kaya');
    await user.type(field(T('team.fieldEmail')), 'elif@atlas.example');
    await user.click(send());
    expect(await screen.findByText(T('team.invitedNotDelivered').replace('{name}', 'Elif Kaya'))).toBeInTheDocument();
    expect(screen.queryByText(/bağlantı .* adresine gönderildi/)).not.toBeInTheDocument();
    expect(within(rowOf('Elif Kaya')).getByRole('button', { name: /İşlemler/ })).toBeInTheDocument();
  });

  it('an e-mail that cannot be used: the message sits on the field, the focus goes there, nothing is added', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members': () => apiError(400, 'validation_failed', { fields: [{ field: 'email', code: 'email_unavailable' }] }) } });
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    await user.type(field(T('team.fieldName')), 'Elif Kaya');
    await user.type(field(T('team.fieldEmail')), 'taken@other.example');
    await user.click(send());
    expect(await within(dialog()).findByText(T('auth.errors.emailUnavailable'))).toBeInTheDocument();
    await waitFor(() => expect(field(T('team.fieldEmail'))).toHaveFocus());
    expect(screen.queryByRole('rowheader', { name: 'Elif Kaya' })).not.toBeInTheDocument();
    expect(field(T('team.fieldName'))).toHaveValue('Elif Kaya'); // what was typed is kept
  });

  it('the server\'s «seats full» answer (a race) is shown in the dialog as ONE clear sentence', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members': () => apiError(400, 'validation_failed', { fields: [{ field: 'seats', code: 'seat_cap_reached' }] }) } });
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    await user.type(field(T('team.fieldName')), 'Elif Kaya');
    await user.type(field(T('team.fieldEmail')), 'elif@atlas.example');
    await user.click(send());
    expect(await within(dialog()).findByText(T('team.errSeatCap'))).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it.each([
    ['an unreachable server', () => { throw new TypeError('offline'); }, 'auth.errors.network'],
    ['a server error', () => apiError(500, 'internal_error'), 'auth.errors.generic'],
    ['a gateway page', () => new Response('<html>Bad Gateway internal-host-7</html>', { status: 502, headers: { 'content-type': 'text/html' } }), 'auth.errors.network'],
  ])('%s gets one fixed message in the dialog; the dialog stays open', async (_label, answer, key) => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members': answer } });
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    await user.type(field(T('team.fieldName')), 'Elif Kaya');
    await user.type(field(T('team.fieldEmail')), 'elif@atlas.example');
    await user.click(send());
    const alert = await alertText();
    expect(alert).toHaveTextContent(T(key));
    expect(alert).not.toHaveTextContent(/internal|Gateway|html/i);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('locks the form while sending and ignores a second submit', async () => {
    const user = userEvent.setup();
    let finish: (r: Response) => void = () => undefined;
    let n = 0;
    await open({ extra: { 'POST /members': () => { n++; return new Promise<Response>((resolve) => (finish = resolve)) as unknown as Response; } } });
    await user.click(screen.getByRole('button', { name: T('team.invite') }));
    await user.type(field(T('team.fieldName')), 'Elif Kaya');
    await user.type(field(T('team.fieldEmail')), 'elif@atlas.example');
    await user.click(send());
    const busy = await within(dialog()).findByRole('button', { name: T('team.sending') });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(field(T('team.fieldName'))).toBeDisabled();
    await user.click(busy);
    expect(n).toBe(1);
    await act(async () => finish(created()() as Response));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('«Ekip» — resend, disable, enable', () => {
  it('resends the invitation and says to which address', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'POST /members/u-3/resend-invitation': () => json({ invitation: { sentTo: 'u-3@atlas.example', expiresAt: '2026-11-14T10:00:00.000Z', delivered: true } }) } });
    await openActions(user, 'Selin Demir');
    await user.click(screen.getByRole('menuitem', { name: T('team.resend') }));
    expect(await screen.findByText(T('team.resentOk').replace('{email}', 'u-3@atlas.example'))).toBeInTheDocument();
    expect(calls(api, 'POST /members/u-3/resend-invitation')).toHaveLength(1);
  });

  it('says honestly when the resent mail could not be delivered', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members/u-3/resend-invitation': () => json({ invitation: { sentTo: 'u-3@atlas.example', expiresAt: null, delivered: false } }) } });
    await openActions(user, 'Selin Demir');
    await user.click(screen.getByRole('menuitem', { name: T('team.resend') }));
    expect(await screen.findByText(T('team.resentNotDelivered'))).toBeInTheDocument();
  });

  it('a too-frequent resend (429) says how many minutes to wait, rounded up', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members/u-3/resend-invitation': () => apiError(429, 'too_many_attempts', {}, { 'retry-after': '61' }) } });
    await openActions(user, 'Selin Demir');
    await user.click(screen.getByRole('menuitem', { name: T('team.resend') }));
    expect(await alertText()).toHaveTextContent(T('company.errResendWait').replace('{minutes}', '2'));
  });

  it('disabling asks first (it ends sessions at once), and «Vazgeç» changes nothing', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await openActions(user, 'Mert Aydın');
    await user.click(screen.getByRole('menuitem', { name: T('team.disable') }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText(T('team.disableBody').replace('{name}', 'Mert Aydın'))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: T('company.cancel') }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(calls(api, 'POST /members/u-2/disable')).toHaveLength(0);
  });

  it('confirming disables: the person turns «Devre dışı», the seat is freed and the page says so', async () => {
    const user = userEvent.setup();
    const off = member({ id: 'u-2', name: 'Mert Aydın', role: 'pm', state: 'disabled' });
    const { api } = await open({ extra: { 'POST /members/u-2/disable': () => json({ member: off }) } });
    await openActions(user, 'Mert Aydın');
    await user.click(screen.getByRole('menuitem', { name: T('team.disable') }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: T('team.confirmDisable') }));
    await waitFor(() => expect(within(rowOf('Mert Aydın')).getByText(T('team.stateDisabled'))).toBeInTheDocument());
    expect(calls(api, 'POST /members/u-2/disable')[0]!.headers.get('x-csrf-token')).toBe('csrf-for-tests');
    expect(screen.getByText(T('team.disabledOk').replace('{name}', 'Mert Aydın'))).toBeInTheDocument();
    expect(screen.getByRole('region', { name: T('team.seatsTitle') }).textContent).toMatch(/2\s*\/\s*5/);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('a failed disable keeps the person as they were and says why', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /members/u-2/disable': () => apiError(500, 'internal_error') } });
    await openActions(user, 'Mert Aydın');
    await user.click(screen.getByRole('menuitem', { name: T('team.disable') }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: T('team.confirmDisable') }));
    expect(await alertText()).toHaveTextContent(T('auth.errors.generic'));
    expect(within(rowOf('Mert Aydın')).getByText(T('team.stateActive'))).toBeInTheDocument();
  });

  it('re-enabling brings the person back and says so', async () => {
    const user = userEvent.setup();
    const on = member({ id: 'u-4', name: 'Can Yıldız', state: 'active' });
    await open({ extra: { 'POST /members/u-4/enable': () => json({ member: on }) } });
    await openActions(user, 'Can Yıldız');
    await user.click(screen.getByRole('menuitem', { name: T('team.enable') }));
    await waitFor(() => expect(within(rowOf('Can Yıldız')).getByText(T('team.stateActive'))).toBeInTheDocument());
    expect(screen.getByText(T('team.enabledOk').replace('{name}', 'Can Yıldız'))).toBeInTheDocument();
  });
});

describe('«Ekip» — languages', () => {
  it('speaks English and Arabic (heading, columns, states, roles) keeping Latin digits', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.en['team.title'] })).toBeInTheDocument();
    expect(within(rowOf('Selin Demir')).getByText(MESSAGES.en['team.stateInvited'] ?? '')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: MESSAGES.en['team.seatsTitle'] }).textContent).toMatch(/3\s*\/\s*5/);
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['team.title'] })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: MESSAGES.ar['team.seatsTitle'] }).textContent).toMatch(/3\s*\/\s*5/);
  });
});

describe('«Ekip» — an invited e-mail that cannot be used, in every language (UA-3c.1)', () => {
  it.each(['tr', 'en', 'ar'] as const)('%s: ONE general message sits on the e-mail field of the dialog, the focus goes there, nothing is added; a full company still says «seats»', async (locale) => {
    const L = (key: string) => MESSAGES[locale][key] ?? key;
    const typed = 'taken@other.example';
    const user = userEvent.setup();
    let answer: Response | null = null;
    const api = installFakeApi({
      'GET /auth/session': () => json(withToken(asRole('owner'))),
      'GET /members': () => json(LIST),
      'POST /members': () => answer!,
    });
    renderApp('/panel/ekip', locale);
    await screen.findByRole('heading', { level: 1, name: L('team.title') });
    await waitFor(() => expect(screen.queryByText(L('common.loading'))).not.toBeInTheDocument());
    const by = (label: string) => screen.getByLabelText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    const dialog = () => screen.getByRole('dialog');

    await user.click(screen.getByRole('button', { name: L('team.invite') }));
    await user.type(by(L('team.fieldName')), 'Elif Kaya');
    await user.type(by(L('team.fieldEmail')), typed);

    answer = apiError(400, 'validation_failed', { fields: [{ field: 'email', code: 'email_unavailable' }] });
    await user.click(within(dialog()).getByRole('button', { name: L('team.send') }));
    const message = L('auth.errors.emailUnavailable');
    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(by(L('team.fieldEmail'))).toHaveFocus());
    expect(by(L('team.fieldEmail'))).toBeInvalid();
    expect(by(L('team.fieldEmail'))).toHaveAccessibleDescription(expect.stringContaining(message));
    expect(within(dialog()).getByText(message).textContent).toBe(message);
    expect(by(L('team.fieldName'))).toHaveValue('Elif Kaya');
    expect(document.documentElement.dir).toBe(locale === 'ar' ? 'rtl' : 'ltr');
    expect(api.calls.filter((c) => c.method === 'POST' && c.path === '/members')).toHaveLength(1);

    // …and the other answer of the same form is unchanged: a full company says «seats», not the e-mail sentence
    answer = apiError(400, 'validation_failed', { fields: [{ field: 'seats', code: 'seat_cap_reached' }] });
    await user.click(within(dialog()).getByRole('button', { name: L('team.send') }));
    expect(await within(dialog()).findByText(L('team.errSeatCap'))).toBeInTheDocument();
    expect(within(dialog()).queryByText(message)).not.toBeInTheDocument();
  });
});
