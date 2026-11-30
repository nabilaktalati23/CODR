import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClientSummary, Member, Person, ProjectDetail, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', role } } : COMPANY_OWNER);
const person = (id: string, name: string, role: Role): Person => ({ id, name, email: `${id}@atlas.example`, role });
const MERT = person('u-2', 'Mert Aydın', 'pm');
const SELIN = person('u-3', 'Selin Demir', 'developer');
const base = (over: Partial<ProjectDetail> = {}): ProjectDetail => ({
  id: 'p-1',
  key: 'ATL',
  name: 'Atlas E-Ticaret',
  status: 'active',
  client: { id: 'c-1', name: 'Atlas Mağaza' },
  manager: { id: 'u-2', name: 'Mert Aydın' },
  teamSize: 2,
  dueDate: '2027-03-15',
  publishedAt: '2026-11-02T09:00:00.000Z',
  archivedAt: null,
  createdAt: '2026-11-01T09:00:00.000Z',
  description: 'Mağaza yenileme\nikinci satır',
  createdBy: { id: 'u-1', name: 'Ayşe Tan' },
  team: { manager: MERT, members: [SELIN] },
  canManage: true,
  ...over,
});
const CLIENTS: ClientSummary[] = [
  { id: 'c-1', name: 'Atlas Mağaza', contactName: null, contactEmail: null, note: null, projectCount: 1, createdAt: '2026-11-01T09:00:00.000Z' },
  { id: 'c-2', name: 'Zeta Lojistik', contactName: null, contactEmail: null, note: null, projectCount: 0, createdAt: '2026-11-02T09:00:00.000Z' },
];
const member = (id: string, name: string, role: Role, state: Member['state'] = 'active'): Member => ({ id, name, email: `${id}@atlas.example`, role, state, lastLoginAt: null, createdAt: '2026-11-01T09:00:00.000Z' });
const MEMBERS = { members: [member('u-1', 'Ayşe Tan', 'owner'), member('u-2', 'Mert Aydın', 'pm'), member('u-4', 'Elif Kaya', 'pm', 'disabled'), member('u-3', 'Selin Demir', 'developer'), member('u-6', 'Can Yıldız', 'developer')], seats: { used: 4, cap: 15 } };

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; project?: ProjectDetail | (() => Response | Promise<Response>); extra?: Handlers; tab?: string } = {}) {
  const { role = 'owner', project = base(), extra = {}, tab = '' } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /projects/p-1': typeof project === 'function' ? project : () => json({ project }),
    'GET /projects/p-1/plan': () => json({ plan: { modules: [], taskCount: 0, version: null } }),
    'GET /clients': () => json({ clients: CLIENTS }),
    'GET /members': () => json(MEMBERS),
    ...extra,
  });
  const view = renderApp(`/panel/projeler/p-1${tab}`);
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));
const button = (name: string) => screen.queryByRole('button', { name });
const teamRows = () => within(screen.getByRole('region', { name: T('projectPage.teamTitle') })).getAllByRole('rowheader').map((c) => c.textContent);
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the project page — details (PR-05)', () => {
  it('shows the name, key, status, client, manager, due date, creator and the description with its line breaks', async () => {
    await open();
    expect(await heading('Atlas E-Ticaret')).toBeInTheDocument();
    expect(screen.getByText(T('projects.statusActive'), { selector: 'span' })).toBeInTheDocument();
    const details = screen.getByRole('region', { name: T('projectPage.detailsTitle') });
    expect(within(details).getByText('ATL')).toBeInTheDocument();
    expect(within(details).getByText('Atlas Mağaza')).toBeInTheDocument();
    expect(within(details).getByText('Mert Aydın')).toBeInTheDocument();
    expect(within(details).getByText('Ayşe Tan')).toBeInTheDocument();
    expect(details.querySelector('time[datetime="2027-03-15"]')).not.toBeNull();
    expect(within(details).getByText(/Mağaza yenileme/).textContent).toBe('Mağaza yenileme\nikinci satır');
    expect(document.title).toBe('Atlas E-Ticaret — CODR');
  });

  it('says plainly when there is no client, no date and no description', async () => {
    await open({ project: base({ client: null, dueDate: null, description: null }) });
    await heading('Atlas E-Ticaret');
    expect(screen.getByText(T('projects.noClient'))).toBeInTheDocument();
    expect(screen.getByText(T('projects.noDue'))).toBeInTheDocument();
    expect(screen.getByText(T('projectPage.noDescription'))).toBeInTheDocument();
  });

  it('is inside the workspace: «Projeler» is current in the menu and the breadcrumb ends «Projeler › Proje ayrıntısı»; back goes to the list', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'GET /projects': () => json({ projects: [] }) } });
    await heading('Atlas E-Ticaret');
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getByRole('link', { name: T('member.navProjects') })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: T('shell.breadcrumb') })).toHaveTextContent(`Atlas›${T('projects.title')}›${T('projectPage.crumb')}`);
    await user.click(screen.getByRole('link', { name: T('projectPage.back') }));
    await heading(T('projects.title'));
  });

  it('a project that does not exist (or is not yours) shows «not found» without an error alert; a server failure shows an alert without the server text', async () => {
    await open({ project: () => apiError(404, 'not_found') });
    await heading(T('projectPage.notFoundTitle'));
    expect(screen.getByText(T('projectPage.notFoundBody'))).toBeInTheDocument();
    expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(false);
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ project: () => apiError(500, 'internal_error') });
    const alert = await alertText();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
  });

  it('a session that ended (401) sends the person to sign in', async () => {
    installFakeApi({ 'GET /auth/session': () => json(withToken(asRole('owner'))), 'GET /projects/p-1': () => apiError(401, 'unauthenticated') });
    const { router } = renderApp('/panel/projeler/p-1');
    await screen.findByRole('heading', { level: 1, name: T('auth.signInTitle') });
    expect(router.state.location.pathname).toBe('/giris');
  });

  it('a person who may NOT manage the project (canManage false) sees no edit, archive, add or remove controls, and never asks for the people list', async () => {
    const { api } = await open({ role: 'developer', project: base({ canManage: false }) });
    await heading('Atlas E-Ticaret');
    expect(button(T('projectPage.edit'))).toBeNull();
    expect(button(T('projectPage.archive'))).toBeNull();
    expect(button(T('projectPage.reopen'))).toBeNull();
    expect(button(T('projectPage.add'))).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(T('projectPage.remove')) })).toBeNull();
    expect(screen.getByText(T('projectPage.onlyManager'))).toBeInTheDocument();
    expect(calls(api, 'GET /members')).toHaveLength(0);
  });
});

describe('editing (PR-05)', () => {
  const edit = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: T('projectPage.edit') }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText(new RegExp(`^${T('projects.fieldClient')}`))).toBeEnabled());
    return dialog;
  };
  const save = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: T('projectPage.save') });

  it('starts from the current values and sends ONLY what changed; the page shows the result', async () => {
    const user = userEvent.setup();
    const { api } = await open({ role: 'pm', extra: { 'PATCH /projects/p-1': () => json({ project: base({ name: 'Yeni Ad', client: { id: 'c-2', name: 'Zeta Lojistik' }, dueDate: null, description: null }) }) } });
    const dialog = await edit(user);
    expect(field(T('projects.fieldName'))).toHaveValue('Atlas E-Ticaret');
    expect(field(T('projects.fieldClient'))).toHaveValue('c-1');
    expect(field(T('projects.fieldDue'))).toHaveValue('2027-03-15');
    expect(within(dialog).queryByLabelText(new RegExp(`^${T('projects.fieldManager')}`))).not.toBeInTheDocument(); // only the Owner/Admin hands a project over
    await user.clear(field(T('projects.fieldName')));
    await user.type(field(T('projects.fieldName')), ' Yeni Ad ');
    await user.selectOptions(field(T('projects.fieldClient')), 'Zeta Lojistik');
    await user.clear(field(T('projects.fieldDue')));
    await user.clear(field(T('projects.fieldDescription')));
    await user.click(save(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /projects/p-1')[0]!.body).toEqual({ name: 'Yeni Ad', clientId: 'c-2', dueDate: null, description: null });
    expect(await heading('Yeni Ad')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('projectPage.saved'));
  });

  it('saving with nothing changed sends nothing and says so', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    const dialog = await edit(user);
    await user.click(save(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /projects/p-1')).toHaveLength(0);
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('projectPage.nothingChanged'));
  });

  it('the Owner/Admin may change the manager (PMs and the Owner offered, never a developer or a disabled person)', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'PATCH /projects/p-1': () => json({ project: base({ manager: { id: 'u-1', name: 'Ayşe Tan' }, team: { manager: person('u-1', 'Ayşe Tan', 'owner'), members: [SELIN] } }) }) } });
    const dialog = await edit(user);
    const manager = within(dialog).getByLabelText(new RegExp(`^${T('projects.fieldManager')}`));
    await waitFor(() => expect(within(manager).getAllByRole('option').map((o) => o.textContent)).toEqual(['Ayşe Tan', 'Mert Aydın']));
    expect(manager).toHaveValue('u-2');
    await user.selectOptions(manager, 'Ayşe Tan');
    await user.click(save(dialog));
    await waitFor(() => expect(calls(api, 'PATCH /projects/p-1')).toHaveLength(1));
    expect(calls(api, 'PATCH /projects/p-1')[0]!.body).toEqual({ managerId: 'u-1' });
    await waitFor(() => expect(within(screen.getByRole('region', { name: T('projectPage.detailsTitle') })).getAllByText('Ayşe Tan', { selector: 'dd' })).toHaveLength(2)); // manager and creator
  });

  it('checks the name before any call and focuses it', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    const dialog = await edit(user);
    await user.clear(field(T('projects.fieldName')));
    await user.click(save(dialog));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(field(T('projects.fieldName'))).toHaveFocus();
    expect(calls(api, 'PATCH /projects/p-1')).toHaveLength(0);
  });

  it('a server refusal about the client is explained under that field and the form keeps what was typed', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'PATCH /projects/p-1': () => apiError(400, 'validation_failed', { fields: [{ field: 'clientId', code: 'unknown_client' }] }) } });
    const dialog = await edit(user);
    await user.clear(field(T('projects.fieldName')));
    await user.type(field(T('projects.fieldName')), 'Başka');
    await user.click(save(dialog));
    expect(await within(dialog).findByText(T('projects.errClient'))).toBeInTheDocument();
    expect(field(T('projects.fieldName'))).toHaveValue('Başka');
  });

  it('an unexpected failure is one general alert in the form (never the server text) and the form stays open', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'PATCH /projects/p-1': () => apiError(500, 'internal_error') } });
    const dialog = await edit(user);
    await user.type(field(T('projects.fieldName')), ' 2');
    await user.click(save(dialog));
    const alert = await within(dialog).findAllByRole('alert').then((list) => list.find((a) => a.textContent?.trim())!);
    expect(alert).not.toHaveTextContent(/internal|server says/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('cancelling sends nothing', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    const dialog = await edit(user);
    await user.click(within(dialog).getByRole('button', { name: T('company.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /projects/p-1')).toHaveLength(0);
  });
});

describe('archiving and reopening (PR-05)', () => {
  it('asks first; cancelling changes nothing; confirming archives and the page turns read-only with a «reopen» button', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'POST /projects/p-1/archive': () => json({ project: base({ status: 'archived', archivedAt: '2026-11-07T09:00:00.000Z' }) }) } });
    await heading('Atlas E-Ticaret');
    await user.click(screen.getByRole('button', { name: T('projectPage.archive') }));
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(T('projectPage.archiveBody').replace('{name}', 'Atlas E-Ticaret'));
    await user.click(within(dialog).getByRole('button', { name: T('company.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/archive')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: T('projectPage.archive') }));
    dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.confirmArchive') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/archive')).toHaveLength(1);
    expect(screen.getByText(T('projectPage.archivedNote'))).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('projectPage.archivedOk'));
    expect(button(T('projectPage.edit'))).toBeNull();
    expect(button(T('projectPage.archive'))).toBeNull();
    expect(button(T('projectPage.add'))).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(T('projectPage.remove')) })).toBeNull();
    expect(screen.getByRole('button', { name: T('projectPage.reopen') })).toBeInTheDocument();
  });

  it('reopening brings the controls back', async () => {
    const user = userEvent.setup();
    const { api } = await open({
      project: base({ status: 'archived', archivedAt: '2026-11-07T09:00:00.000Z' }),
      extra: { 'POST /projects/p-1/reopen': () => json({ project: base({ status: 'active' }) }) },
    });
    await heading('Atlas E-Ticaret');
    expect(screen.getByText(T('projectPage.archivedNote'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: T('projectPage.reopen') }));
    await screen.findByRole('button', { name: T('projectPage.edit') });
    expect(calls(api, 'POST /projects/p-1/reopen')).toHaveLength(1);
    expect(screen.queryByText(T('projectPage.archivedNote'))).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('projectPage.reopenedOk'));
  });

  it('a person who may not manage sees no archive / reopen button even for an archived project', async () => {
    await open({ role: 'developer', project: base({ status: 'archived', canManage: false }) });
    await heading('Atlas E-Ticaret');
    expect(button(T('projectPage.reopen'))).toBeNull();
  });
});

describe('the team (PR-06)', () => {
  it('lists the manager first (marked) and then the members with their roles', async () => {
    await open();
    await heading('Atlas E-Ticaret');
    expect(teamRows()).toEqual(['Mert Aydın', 'Selin Demir']);
    const team = screen.getByRole('region', { name: T('projectPage.teamTitle') });
    expect(within(team).getByText(T('projectPage.teamManager'))).toBeInTheDocument();
    expect(within(team).getByText(T('member.roleDeveloper'))).toBeInTheDocument();
  });

  it('offers only people who can still be added: not the manager, not a member, not a disabled person', async () => {
    await open();
    const select = await screen.findByLabelText(T('projectPage.addLabel'));
    await waitFor(() => expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([T('projectPage.addPick'), `Ayşe Tan — ${T('member.roleOwner')}`, `Can Yıldız — ${T('member.roleDeveloper')}`]));
  });

  it('adds the chosen person: one call, the person appears in the team with a confirmation, and leaves the list of choices', async () => {
    const user = userEvent.setup();
    const added = base({ teamSize: 3, team: { manager: MERT, members: [SELIN, person('u-6', 'Can Yıldız', 'developer')] } });
    const { api } = await open({ extra: { 'POST /projects/p-1/members': () => json({ project: added }, 201) } });
    const select = await screen.findByLabelText(T('projectPage.addLabel'));
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(3));
    expect(screen.getByRole('button', { name: T('projectPage.add') })).toBeDisabled(); // nothing chosen yet
    await user.selectOptions(select, 'u-6');
    await user.click(screen.getByRole('button', { name: T('projectPage.add') }));
    await waitFor(() => expect(teamRows()).toEqual(['Mert Aydın', 'Selin Demir', 'Can Yıldız']));
    expect(calls(api, 'POST /projects/p-1/members')[0]!.body).toEqual({ userId: 'u-6' });
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('projectPage.memberAdded').replace('{name}', 'Can Yıldız'));
    expect(within(screen.getByLabelText(T('projectPage.addLabel'))).queryByRole('option', { name: /Can Yıldız/ })).toBeNull();
  });

  it('a refusal from the server (already a member, the manager, disabled) is one explained alert and the team is unchanged', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects/p-1/members': () => apiError(400, 'validation_failed', { fields: [{ field: 'userId', code: 'already_member' }] }) } });
    const select = await screen.findByLabelText(T('projectPage.addLabel'));
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(3));
    await user.selectOptions(select, 'u-6');
    await user.click(screen.getByRole('button', { name: T('projectPage.add') }));
    expect(await alertText()).toHaveTextContent(T('projectPage.errMember'));
    expect(teamRows()).toEqual(['Mert Aydın', 'Selin Demir']);
  });

  it('removes a member: one call, the person leaves the team; the manager has no remove button', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'DELETE /projects/p-1/members/u-3': () => json({ project: base({ teamSize: 1, team: { manager: MERT, members: [] } }) }) } });
    await heading('Atlas E-Ticaret');
    expect(screen.queryByRole('button', { name: T('projectPage.removeFor').replace('{name}', 'Mert Aydın') })).toBeNull();
    await user.click(screen.getByRole('button', { name: T('projectPage.removeFor').replace('{name}', 'Selin Demir') }));
    await waitFor(() => expect(teamRows()).toEqual(['Mert Aydın']));
    expect(calls(api, 'DELETE /projects/p-1/members/u-3')).toHaveLength(1);
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(T('projectPage.memberRemoved').replace('{name}', 'Selin Demir'));
    expect(screen.getByText(T('projectPage.teamEmpty'))).toBeInTheDocument();
  });

  it('says so when nobody else can be added; and shows a quiet message when the people list cannot be loaded', async () => {
    await open({ extra: { 'GET /members': () => json({ members: [member('u-2', 'Mert Aydın', 'pm'), member('u-3', 'Selin Demir', 'developer')], seats: { used: 2, cap: 15 } }) } });
    expect(await screen.findByText(T('projectPage.addNone'))).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ extra: { 'GET /members': () => apiError(500, 'internal_error') } });
    await heading('Atlas E-Ticaret');
    expect(await screen.findByText(T('overview.loadFailed'))).toBeInTheDocument();
  });
});

describe('the plan on the project page (PR-09)', () => {
  const PLAN = {
    modules: [
      { id: 'm-1', key: 'ecommerce/catalog', name: 'Ürün kataloğu', description: null, position: 0, tasks: [
        { id: 't-1', title: 'Ürün veri modeli', description: null, priority: 'high', area: 'db', acceptanceCriteria: 'Geçiş betiği çalışıyor.', position: 0, assignee: null, dependsOn: [] },
        { id: 't-2', title: 'Ürün listesi', description: null, priority: 'low', area: 'fe', acceptanceCriteria: null, position: 1, assignee: null, dependsOn: [] },
      ] },
      { id: 'm-2', key: 'ecommerce/checkout', name: 'Sepet ve ödeme', description: null, position: 1, tasks: [{ id: 't-3', title: 'Ödeme', description: null, priority: 'medium', area: 'be', acceptanceCriteria: null, position: 0, assignee: null, dependsOn: [] }] },
    ],
    taskCount: 3,
    version: null,
  };

  it('a draft project with no plan offers «Blueprint seç» to its manager', async () => {
    await open({ tab: '/plan', project: base({ status: 'draft', publishedAt: null }) });
    await heading('Atlas E-Ticaret');
    expect(await screen.findByText(T('editor.emptyPlan'))).toBeInTheDocument(); // the editor of a draft plan
    expect(screen.getByRole('link', { name: T('plan.choose') })).toHaveAttribute('href', '/panel/projeler/p-1/blueprint');
  });

  it('nobody else is offered it: a person who may not manage, a published project, an archived project', async () => {
    await open({ tab: '/plan', role: 'developer', project: base({ status: 'draft', publishedAt: null, canManage: false }) });
    await heading('Atlas E-Ticaret');
    expect(await screen.findByText(T('plan.emptyNoAccess'))).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: T('plan.choose') })).toBeNull();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ tab: '/plan', project: base() }); // published (active)
    await heading('Atlas E-Ticaret');
    await screen.findByText(T('plan.empty'));
    expect(screen.queryByRole('link', { name: T('plan.choose') })).toBeNull();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ tab: '/plan', project: base({ status: 'archived' }) });
    await heading('Atlas E-Ticaret');
    await screen.findByText(T('plan.empty'));
    expect(screen.queryByRole('link', { name: T('plan.choose') })).toBeNull();
  });

  it('shows the modules in order with their tasks, area and priority, and the totals; no «choose» link once there is a plan', async () => {
    await open({ tab: '/plan', project: base({ status: 'draft', publishedAt: null }), extra: { 'GET /projects/p-1/plan': () => json({ plan: PLAN }) } });
    await heading('Atlas E-Ticaret');
    const plan = await screen.findByRole('region', { name: T('plan.title') });
    expect(within(plan).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Ürün kataloğu2', 'Sepet ve ödeme1']);
    expect(plan).toHaveTextContent('2 modül · 3 görev');
    const row = within(plan).getByRole('rowheader', { name: /Ürün veri modeli/ }).closest('tr')!;
    expect(row).toHaveTextContent('Geçiş betiği çalışıyor.');
    expect(within(row).getByText(T('area.db'))).toBeInTheDocument();
    expect(within(row).getByText(T('plan.priorityHigh'))).toBeInTheDocument();
    expect(within(plan).queryByRole('link', { name: T('plan.choose') })).toBeNull();
  });

  it('a plan that cannot be loaded is a quiet line, not a page failure', async () => {
    await open({ tab: '/plan', extra: { 'GET /projects/p-1/plan': () => apiError(500, 'internal_error') } });
    await heading('Atlas E-Ticaret');
    expect(await screen.findByText(T('overview.loadFailed'))).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Atlas E-Ticaret' })).toBeInTheDocument();
  });
});
