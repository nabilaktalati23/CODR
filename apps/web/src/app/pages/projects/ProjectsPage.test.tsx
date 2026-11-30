import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClientSummary, Member, ProjectSummary, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';
import { PROJECT_KEY, suggestKey } from './projectKey';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', role } } : COMPANY_OWNER);
const project = (over: Partial<ProjectSummary> & { id: string; key: string; name: string }): ProjectSummary => ({
  status: 'draft',
  client: null,
  manager: { id: 'u-1', name: 'Ayşe Tan' },
  teamSize: 1,
  dueDate: null,
  publishedAt: null,
  archivedAt: null,
  createdAt: '2026-11-07T09:00:00.000Z',
  ...over,
});
const LIST: ProjectSummary[] = [
  project({ id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'active', client: { id: 'c-1', name: 'Atlas Mağaza' }, teamSize: 4, dueDate: '2027-03-15', publishedAt: '2026-11-02T09:00:00.000Z' }),
  project({ id: 'p-2', key: 'BRA', name: 'Bora Mobil', manager: { id: 'u-2', name: 'Mert Aydın' } }),
  project({ id: 'p-3', key: 'OLD', name: 'Eski Portal', status: 'archived', archivedAt: '2026-10-01T09:00:00.000Z' }),
];
const CLIENTS: ClientSummary[] = [
  { id: 'c-1', name: 'Atlas Mağaza', contactName: null, contactEmail: null, note: null, projectCount: 1, createdAt: '2026-11-01T09:00:00.000Z' },
  { id: 'c-2', name: 'Zeta Lojistik', contactName: null, contactEmail: null, note: null, projectCount: 0, createdAt: '2026-11-02T09:00:00.000Z' },
];
const member = (id: string, name: string, role: Role, state: Member['state'] = 'active'): Member => ({ id, name, email: `${id}@atlas.example`, role, state, lastLoginAt: null, createdAt: '2026-11-01T09:00:00.000Z' });
const MEMBERS = { members: [member('u-1', 'Ayşe Tan', 'owner'), member('u-2', 'Mert Aydın', 'pm'), member('u-5', 'Elif Kaya', 'pm', 'disabled'), member('u-3', 'Selin Demir', 'developer')], seats: { used: 3, cap: 15 } };

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; list?: ProjectSummary[] | (() => Response | Promise<Response>); extra?: Handlers } = {}) {
  const { role = 'owner', list = LIST, extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /projects': typeof list === 'function' ? list : () => json({ projects: list }),
    'GET /clients': () => json({ clients: CLIENTS }),
    'GET /members': () => json(MEMBERS),
    ...extra,
  });
  const view = renderApp('/panel/projeler');
  await screen.findByRole('heading', { level: 1, name: T('projects.title') });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const names = () => within(screen.getByRole('table')).getAllByRole('rowheader').map((c) => c.textContent);
const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr')!;
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const openForm = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: T('projects.new') }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(within(dialog).getByLabelText(new RegExp(`^${T('projects.fieldClient')}`))).toBeEnabled());
  return dialog;
};
const submit = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: T('projects.create') });

describe('«Projeler» — the list (PR-03)', () => {
  it('shows the open projects by default (draft + active), with key, client, manager, status, team size and due date', async () => {
    await open();
    expect(names()).toEqual(['Atlas E-Ticaret', 'Bora Mobil']);
    const atlas = rowOf('Atlas E-Ticaret');
    expect(within(atlas).getByText('ATL')).toBeInTheDocument();
    expect(within(atlas).getByText('Atlas Mağaza')).toBeInTheDocument();
    expect(within(atlas).getByText('Ayşe Tan')).toBeInTheDocument();
    expect(within(atlas).getByText(T('projects.statusActive'))).toBeInTheDocument();
    expect(within(atlas).getByText('4')).toBeInTheDocument();
    expect(atlas.querySelector('time')).toHaveAttribute('datetime', '2027-03-15');
    const bora = rowOf('Bora Mobil');
    expect(within(bora).getByText(T('projects.statusDraft'))).toBeInTheDocument();
    expect(within(bora).getByText(T('projects.noClient'))).toBeInTheDocument();
    expect(within(bora).getByText(T('projects.noDue'))).toBeInTheDocument();
    expect(document.title).toBe(`${T('projects.title')} — CODR`);
  });

  it('the top-bar search narrows the list by key, name or client (case-insensitive) and keeps the status filter', async () => {
    const user = userEvent.setup();
    await open();
    const box = screen.getByRole('searchbox', { name: T('shell.search') });
    await user.type(box, 'BORA{Enter}');
    await waitFor(() => expect(names()).toEqual(['Bora Mobil']));
    await user.clear(box);
    await user.type(box, 'atlas mağaza{Enter}');
    await waitFor(() => expect(names()).toEqual(['Atlas E-Ticaret']));
    await user.clear(box);
    await user.type(box, 'eski{Enter}'); // archived: hidden by the default «open» filter, so nothing matches
    await waitFor(() => expect(screen.getByText(T('projects.emptyFiltered'))).toBeInTheDocument());
  });

  it('asks the server once, for every status, and filters on the page', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    expect(calls(api, 'GET /projects')).toHaveLength(1);
    expect(calls(api, 'GET /projects')[0]!.query.get('status')).toBe('all');
    const filter = screen.getByLabelText(T('projects.filterLabel'));
    await user.selectOptions(filter, T('projects.filterArchived'));
    expect(names()).toEqual(['Eski Portal']);
    expect(within(rowOf('Eski Portal')).getByText(T('projects.statusArchived'))).toBeInTheDocument();
    await user.selectOptions(filter, T('projects.filterAll'));
    expect(names()).toEqual(['Atlas E-Ticaret', 'Bora Mobil', 'Eski Portal']);
    await user.selectOptions(filter, T('projects.filterDraft'));
    expect(names()).toEqual(['Bora Mobil']);
    await user.selectOptions(filter, T('projects.filterActive'));
    expect(names()).toEqual(['Atlas E-Ticaret']);
    expect(calls(api, 'GET /projects')).toHaveLength(1);
  });

  it('each project name opens its own page', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'GET /projects/p-2': () => json({ project: { ...LIST[1], description: null, createdBy: { id: 'u-1', name: 'Ayşe Tan' }, team: { manager: { id: 'u-2', name: 'Mert Aydın', email: 'm@atlas.example', role: 'pm' }, members: [] }, canManage: false } }) } });
    await user.click(screen.getByRole('link', { name: 'Bora Mobil' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Bora Mobil' })).toBeInTheDocument();
  });

  it('is a page of the workspace: «Projeler» is current in the menu and the breadcrumb ends with it', async () => {
    await open();
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getByRole('link', { name: T('member.navProjects') })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: T('shell.breadcrumb') })).toHaveTextContent(`Atlas›${T('projects.title')}`);
  });

  it('says so when there is nothing: the Owner/Admin is invited to create one, a developer is told they are in no project', async () => {
    await open({ list: [] });
    expect(screen.getByText(T('projects.emptyCanCreate'))).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: T('projects.emptyTitle') })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: T('projects.new') })).toHaveLength(1); // only the page's own button; the empty state does not repeat it
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ role: 'developer', list: [] });
    expect(screen.getByText(T('projects.emptyMember'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('projects.new') })).not.toBeInTheDocument(); // no action the person may not take
  });

  it('says so when the filter hides everything', async () => {
    const user = userEvent.setup();
    await open({ list: [LIST[2]!] });
    expect(screen.getByText(T('projects.emptyFiltered'))).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(T('projects.filterLabel')), T('projects.filterAll'));
    expect(names()).toEqual(['Eski Portal']);
  });

  it('tells a PM and a developer that they only see their own projects; the Owner/Admin gets no such note', async () => {
    await open({ role: 'pm' });
    expect(screen.getByText(T('projects.seeOwn'))).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ role: 'developer' });
    expect(screen.getByText(T('projects.seeOwnDev'))).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ role: 'owner' });
    expect(screen.queryByText(T('projects.seeOwn'))).not.toBeInTheDocument();
    expect(screen.queryByText(T('projects.seeOwnDev'))).not.toBeInTheDocument();
  });

  it('a developer has no «new project» button and never asks for the client list (the server would refuse it)', async () => {
    const { api } = await open({ role: 'developer' });
    expect(screen.queryByRole('button', { name: T('projects.new') })).not.toBeInTheDocument();
    expect(calls(api, 'GET /clients')).toHaveLength(0);
    expect(calls(api, 'GET /members')).toHaveLength(0);
  });

  it('a failed load shows one alert (never the server text)', async () => {
    await open({ list: () => apiError(500, 'internal_error') }).catch(() => undefined);
    const alert = await alertText();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
  });

  it('a session that ended (401) sends the person to sign in', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(asRole('owner'))), 'GET /projects': () => apiError(401, 'unauthenticated') });
    const { router } = renderApp('/panel/projeler');
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });
});

describe('«Yeni proje» — the form (PR-04)', () => {
  it('a PM: loads the clients only, suggests a key from the name, creates the project and shows it first', async () => {
    const user = userEvent.setup();
    const created = project({ id: 'p-9', key: 'AET', name: 'Atlas E-Ticaret 2', manager: { id: 'u-2', name: 'Mert Aydın' } });
    const { api } = await open({ role: 'pm', extra: { 'POST /projects': () => json({ project: created }, 201) } });
    const dialog = await openForm(user);
    expect(calls(api, 'GET /clients')).toHaveLength(1);
    expect(calls(api, 'GET /members')).toHaveLength(0);
    expect(within(dialog).queryByLabelText(new RegExp(`^${T('projects.fieldManager')}`))).not.toBeInTheDocument(); // a PM manages what they create

    await user.type(field(T('projects.fieldName')), ' Atlas E-Ticaret 2 ');
    expect(field(T('projects.fieldKey'))).toHaveValue('AET2'.slice(0, 3)); // initials of the words that have letters
    await user.type(field(T('projects.fieldDescription')), ' Mağaza ');
    await user.selectOptions(field(T('projects.fieldClient')), 'Zeta Lojistik');
    await user.type(field(T('projects.fieldDue')), '2027-05-01');
    await user.click(submit(dialog));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const post = calls(api, 'POST /projects')[0]!;
    expect(post.body).toEqual({ key: 'AET', name: 'Atlas E-Ticaret 2', description: 'Mağaza', clientId: 'c-2', dueDate: '2027-05-01' }); // no managerId, no company id
    expect(names()[0]).toBe('Atlas E-Ticaret 2');
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('projects.createdOk').replace('{name}', 'Atlas E-Ticaret 2'));
  });

  it('the Owner/Admin: also loads the people, offers only PMs and the Owner as managers, and names the chosen manager', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'POST /projects': () => json({ project: project({ id: 'p-9', key: 'NEW', name: 'Yeni İş', manager: { id: 'u-2', name: 'Mert Aydın' } }) }, 201) } });
    const dialog = await openForm(user);
    expect(calls(api, 'GET /members')).toHaveLength(1);
    const manager = within(dialog).getByLabelText(new RegExp(`^${T('projects.fieldManager')}`));
    await waitFor(() => expect(within(manager).getAllByRole('option').map((o) => o.textContent)).toEqual(['Ayşe Tan', 'Mert Aydın'])); // no developer, no disabled person
    expect(manager).toHaveValue('u-1'); // themselves by default
    await user.type(field(T('projects.fieldName')), 'Yeni İş');
    await user.selectOptions(manager, 'Mert Aydın');
    await user.click(submit(dialog));
    await waitFor(() => expect(calls(api, 'POST /projects')).toHaveLength(1));
    expect(calls(api, 'POST /projects')[0]!.body).toEqual({ key: 'YI', name: 'Yeni İş', managerId: 'u-2' });
  });

  it('the Owner/Admin who keeps themselves as manager sends no managerId', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'POST /projects': () => json({ project: project({ id: 'p-9', key: 'SELF', name: 'Self' }) }, 201) } });
    const dialog = await openForm(user);
    await user.type(field(T('projects.fieldName')), 'Self');
    await user.click(submit(dialog));
    await waitFor(() => expect(calls(api, 'POST /projects')).toHaveLength(1));
    expect(calls(api, 'POST /projects')[0]!.body).toEqual({ key: 'SEL', name: 'Self' });
  });

  it('a key typed by hand is capitals only and is no longer replaced by the suggestion', async () => {
    const user = userEvent.setup();
    await open();
    await openForm(user);
    await user.type(field(T('projects.fieldKey')), 'shop');
    expect(field(T('projects.fieldKey'))).toHaveValue('SHOP');
    await user.type(field(T('projects.fieldName')), 'Başka Ad');
    expect(field(T('projects.fieldKey'))).toHaveValue('SHOP');
  });

  it('refuses an empty form and a bad key before any call, and puts the focus on the first problem', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    const dialog = await openForm(user);
    await user.click(submit(dialog));
    expect(await within(dialog).findAllByText(T('auth.errors.required'))).toHaveLength(2);
    expect(field(T('projects.fieldKey'))).toHaveFocus();
    await user.type(field(T('projects.fieldKey')), 'A');
    await user.type(field(T('projects.fieldName')), 'Ad');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText(T('projects.errKey'))).toBeInTheDocument();
    expect(calls(api, 'POST /projects')).toHaveLength(0);
  });

  it('a key already used in the company is explained at the key field, and the form keeps what was typed', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects': () => apiError(400, 'validation_failed', { fields: [{ field: 'key', code: 'key_taken' }] }) } });
    const dialog = await openForm(user);
    await user.type(field(T('projects.fieldName')), 'Atlas Yeni');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText(T('projects.errKeyTaken'))).toBeInTheDocument();
    expect(field(T('projects.fieldName'))).toHaveValue('Atlas Yeni');
    expect(field(T('projects.fieldKey'))).toHaveFocus();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it.each([
    ['clientId', 'unknown_client', 'projects.errClient'],
    ['managerId', 'invalid_manager', 'projects.errManager'],
  ])('a refusal about «%s» (%s) is explained under that field', async (fieldName, code, message) => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects': () => apiError(400, 'validation_failed', { fields: [{ field: fieldName, code }] }) } });
    const dialog = await openForm(user);
    await user.type(field(T('projects.fieldName')), 'Ad Soyad');
    await user.click(submit(dialog));
    expect(await within(dialog).findByText(T(message))).toBeInTheDocument();
  });

  it('an unexpected failure shows one general alert inside the form, never the server text, and the form can be sent again', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { api } = await open({ extra: { 'POST /projects': () => (++n === 1 ? apiError(500, 'internal_error') : json({ project: project({ id: 'p-9', key: 'AD', name: 'Ad' }) }, 201)) } });
    const dialog = await openForm(user);
    await user.type(field(T('projects.fieldName')), 'Ad');
    await user.click(submit(dialog));
    const alert = await within(dialog).findAllByRole('alert').then((list) => list.find((a) => a.textContent?.trim())!);
    expect(alert).not.toHaveTextContent(/internal|server says/);
    expect(submit(dialog)).toBeEnabled();
    await user.click(submit(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects')).toHaveLength(2);
  });

  it('cannot be sent while the clients are not loaded, and says when they could not be loaded', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'GET /clients': () => apiError(500, 'internal_error') } });
    await user.click(screen.getByRole('button', { name: T('projects.new') }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(T('projects.optionsFailed'))).toBeInTheDocument();
    expect(submit(dialog)).toBeDisabled();
  });

  it('cancelling closes the form without a call; opening it again starts empty', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    const dialog = await openForm(user);
    await user.type(field(T('projects.fieldName')), 'Yarım kalan');
    await user.click(within(dialog).getByRole('button', { name: T('company.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await openForm(user);
    expect(field(T('projects.fieldName'))).toHaveValue('');
    expect(field(T('projects.fieldKey'))).toHaveValue('');
    expect(calls(api, 'POST /projects')).toHaveLength(0);
  });
});

describe('the project key helpers', () => {
  it('suggests the initials of several words, or the first three letters of one word, folding Turkish letters', () => {
    expect(suggestKey('Atlas E-Ticaret')).toBe('AET');
    expect(suggestKey('Atlas')).toBe('ATL');
    expect(suggestKey('Çağrı Şirketi Ödemeleri')).toBe('CSO');
    expect(suggestKey('ışık')).toBe('ISI');
    expect(suggestKey('Yeni İş')).toBe('YI');
    expect(suggestKey('a')).toBe('');
    expect(suggestKey('123 456')).toBe('');
    expect(suggestKey('')).toBe('');
    expect(suggestKey('Bir İki Üç Dört Beş Altı Yedi Sekiz')).toBe('BIUDBA');
  });

  it('every suggestion is a valid key', () => {
    for (const name of ['Atlas E-Ticaret', 'x y', 'Çok Uzun Bir Proje Adı Burada', 'Şeker Fabrikası']) expect(PROJECT_KEY.test(suggestKey(name)), name).toBe(true);
  });
});
