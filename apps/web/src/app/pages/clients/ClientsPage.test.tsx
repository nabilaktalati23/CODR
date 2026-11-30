import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClientSummary, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, role } } : COMPANY_OWNER);
const client = (over: Partial<ClientSummary> & { id: string; name: string }): ClientSummary => ({ contactName: null, contactEmail: null, note: null, projectCount: 0, createdAt: '2026-11-01T09:00:00.000Z', ...over });
const LIST = [client({ id: 'c-2', name: 'Zeta Lojistik', projectCount: 0 }), client({ id: 'c-1', name: 'Atlas Mağaza', contactName: 'Ali Veli', contactEmail: 'ali@atlas.example', note: 'Önemli', projectCount: 3 })];

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; list?: ClientSummary[] | (() => Response | Promise<Response>); extra?: Handlers } = {}) {
  const { role = 'owner', list = LIST, extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /clients': typeof list === 'function' ? list : () => json({ clients: list }),
    ...extra,
  });
  const view = renderApp('/panel/musteriler');
  // a developer gets the 403 screen (Phase 2) instead of the page's own heading
  await screen.findByRole('heading', { level: 1, name: role === 'developer' ? T('state.forbiddenTitle') : T('clients.title') });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const names = () => within(screen.getByRole('table')).getAllByRole('rowheader').map((c) => c.textContent);
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));
const save = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: T('projectPage.save') });

describe('«Müşteriler»', () => {
  it('lists the clients alphabetically with contact, e-mail and project count; the menu item is current', async () => {
    await open();
    expect(names()).toEqual(['Atlas Mağaza', 'Zeta Lojistik']);
    const row = screen.getByRole('rowheader', { name: 'Atlas Mağaza' }).closest('tr')!;
    expect(within(row).getByText('Ali Veli')).toBeInTheDocument();
    expect(within(row).getByText('ali@atlas.example')).toBeInTheDocument();
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getByRole('link', { name: T('member.navClients') })).toHaveAttribute('aria-current', 'page');
    expect(document.title).toBe(`${T('clients.title')} — CODR`);
  });

  it('invites the first client when there is none', async () => {
    await open({ list: [] });
    expect(screen.getByText(T('clients.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('a PM may use it too', async () => {
    await open({ role: 'pm' });
    expect(screen.getByRole('button', { name: T('clients.new') })).toBeInTheDocument();
  });

  it('a developer is told it is not for them: no call, no button, no menu item', async () => {
    const { api } = await open({ role: 'developer' });
    expect(screen.getByText(T('clients.noAccess'))).toBeInTheDocument();
    expect(screen.getByText(T('state.forbiddenCode'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('state.backHome') })).toHaveAttribute('href', '/panel');
    expect(screen.queryByRole('button', { name: T('clients.new') })).not.toBeInTheDocument();
    expect(calls(api, 'GET /clients')).toHaveLength(0);
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).queryByRole('link', { name: T('member.navClients') })).toBeNull();
  });

  it('a failed load shows one alert without the server text', async () => {
    await open({ list: () => apiError(500, 'internal_error') }).catch(() => undefined);
    await waitFor(() => expect(screen.getAllByRole('alert').some((x) => x.textContent?.trim())).toBe(true));
    const alert = screen.getAllByRole('alert').find((x) => x.textContent?.trim())!;
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
  });

  it('creates a client: trims, sends empty optionals as null, shows it in the list with a confirmation', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'POST /clients': () => json({ client: client({ id: 'c-9', name: 'Bora Tekstil', contactEmail: 'b@bora.example' }) }, 201) } });
    await user.click(screen.getByRole('button', { name: T('clients.new') }));
    const dialog = await screen.findByRole('dialog');
    await user.type(field(T('clients.fieldName')), ' Bora Tekstil ');
    await user.type(field(T('clients.fieldEmail')), ' b@bora.example ');
    await user.click(save(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /clients')[0]!.body).toEqual({ name: 'Bora Tekstil', contactName: null, contactEmail: 'b@bora.example', note: null });
    expect(names()).toEqual(['Atlas Mağaza', 'Bora Tekstil', 'Zeta Lojistik']);
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('clients.createdOk').replace('{name}', 'Bora Tekstil'));
  });

  it('checks the form before any call: name required, e-mail shape', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(screen.getByRole('button', { name: T('clients.new') }));
    const dialog = await screen.findByRole('dialog');
    await user.click(save(dialog));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(field(T('clients.fieldName'))).toHaveFocus();
    await user.type(field(T('clients.fieldName')), 'X');
    await user.type(field(T('clients.fieldEmail')), 'nonsense');
    await user.click(save(dialog));
    expect(await within(dialog).findByText(T('auth.errors.invalidEmail'))).toBeInTheDocument();
    expect(calls(api, 'POST /clients')).toHaveLength(0);
  });

  it('a name already used is explained at the name field; the form keeps what was typed', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /clients': () => apiError(400, 'validation_failed', { fields: [{ field: 'name', code: 'name_taken' }] }) } });
    await user.click(screen.getByRole('button', { name: T('clients.new') }));
    const dialog = await screen.findByRole('dialog');
    await user.type(field(T('clients.fieldName')), 'atlas mağaza');
    await user.click(save(dialog));
    expect(await within(dialog).findByText(T('clients.errNameTaken'))).toBeInTheDocument();
    expect(field(T('clients.fieldName'))).toHaveValue('atlas mağaza');
    expect(field(T('clients.fieldName'))).toHaveFocus();
  });

  it('edits a client: prefilled, sends only what changed, null to clear, updates the row', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'PATCH /clients/c-1': () => json({ client: client({ id: 'c-1', name: 'Atlas Mağazacılık', contactName: null, contactEmail: 'ali@atlas.example', note: 'Önemli', projectCount: 3 }) }) } });
    await user.click(screen.getByRole('button', { name: T('clients.editFor').replace('{name}', 'Atlas Mağaza') }));
    const dialog = await screen.findByRole('dialog');
    expect(field(T('clients.fieldName'))).toHaveValue('Atlas Mağaza');
    expect(field(T('clients.fieldContact'))).toHaveValue('Ali Veli');
    await user.clear(field(T('clients.fieldName')));
    await user.type(field(T('clients.fieldName')), 'Atlas Mağazacılık');
    await user.clear(field(T('clients.fieldContact')));
    await user.click(save(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /clients/c-1')[0]!.body).toEqual({ name: 'Atlas Mağazacılık', contactName: null });
    expect(names()).toEqual(['Atlas Mağazacılık', 'Zeta Lojistik']);
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('clients.updatedOk').replace('{name}', 'Atlas Mağazacılık'));
  });

  it('saving an edit with nothing changed closes without a call', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(screen.getByRole('button', { name: T('clients.editFor').replace('{name}', 'Zeta Lojistik') }));
    const dialog = await screen.findByRole('dialog');
    await user.click(save(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /clients/c-2')).toHaveLength(0);
  });

  it('an unexpected failure is one general alert in the form; the form stays open and can be sent again', async () => {
    const user = userEvent.setup();
    let n = 0;
    await open({ extra: { 'POST /clients': () => (++n === 1 ? apiError(500, 'internal_error') : json({ client: client({ id: 'c-9', name: 'Yeni' }) }, 201)) } });
    await user.click(screen.getByRole('button', { name: T('clients.new') }));
    const dialog = await screen.findByRole('dialog');
    await user.type(field(T('clients.fieldName')), 'Yeni');
    await user.click(save(dialog));
    const alert = await within(dialog).findAllByRole('alert').then((list) => list.find((a) => a.textContent?.trim())!);
    expect(alert).not.toHaveTextContent(/internal|server says/);
    await user.click(save(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(names()).toContain('Yeni');
  });
});
