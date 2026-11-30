import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogueModule, Plan, PlanTask, ProjectDetail, PublishCheck, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string, values: Record<string, string | number> = {}) => Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), MESSAGES.tr[key] ?? key);
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', role } } : COMPANY_OWNER);

const MERT = { id: 'u-2', name: 'Mert Aydın', email: 'm@atlas.example', role: 'pm' as const };
const SELIN = { id: 'u-3', name: 'Selin Demir', email: 's@atlas.example', role: 'developer' as const };
const project = (over: Partial<ProjectDetail> = {}): ProjectDetail => ({
  id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'draft', client: null, manager: { id: 'u-2', name: 'Mert Aydın' }, teamSize: 2, dueDate: null, publishedAt: null, archivedAt: null,
  createdAt: '2026-11-01T09:00:00.000Z', description: null, createdBy: { id: 'u-1', name: 'Ayşe Tan' }, team: { manager: MERT, members: [SELIN] }, canManage: true, ...over,
});
const task = (id: string, title: string, over: Partial<PlanTask> = {}): PlanTask => ({ id, title, description: null, priority: 'medium', area: 'fe', acceptanceCriteria: null, position: 0, assignee: null, dependsOn: [], ...over });
const PLAN: Plan = {
  modules: [
    { id: 'm-1', key: null, name: 'Çekirdek', description: null, position: 0, tasks: [task('t-a', 'Görev A', { acceptanceCriteria: 'A kabul' }), task('t-b', 'Görev B', { position: 1, area: 'be', priority: 'high' }), task('t-c', 'Görev C', { position: 2, dependsOn: ['t-a'] })] },
    { id: 'm-2', key: 'extra/auth', name: 'Kimlik', description: 'Giriş', position: 1, tasks: [task('t-d', 'Görev D')] },
  ],
  taskCount: 4,
  version: null,
};
const CATALOGUE: CatalogueModule[] = [
  { key: 'website/design', group: 'Kurumsal web sitesi', name: 'Tasarım ve içerik', description: 'Tasarım.', taskCount: 3, tasks: [{ title: 'Sayfa yapısı', area: 'fe', priority: 'high' }, { title: 'Tasarım sistemi', area: 'fe', priority: 'medium' }, { title: 'İçerik', area: 'fe', priority: 'medium' }] },
  { key: 'extra/uploads', group: 'Ek modüller', name: 'Dosya yükleme', description: 'Dosyalar.', taskCount: 1, tasks: [{ title: 'Yükleme', area: 'be', priority: 'high' }] },
];
const READY: PublishCheck = { ready: true, problems: [], modules: 2, tasks: 4 };
const MISSING: PublishCheck = { ready: false, modules: 2, tasks: 4, problems: [{ code: 'empty_module', moduleId: 'm-3' }, { code: 'task_no_criteria', taskId: 't-b' }, { code: 'task_no_criteria', taskId: 't-d' }, { code: 'task_no_assignee', taskId: 't-a' }] };

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; project?: ProjectDetail; plan?: Plan; check?: PublishCheck; extra?: Handlers } = {}) {
  const { role = 'pm', project: p = project(), plan = PLAN, check = MISSING, extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /projects/p-1': () => json({ project: p }),
    'GET /projects/p-1/plan': () => json({ plan }),
    'GET /projects/p-1/publish-check': () => json({ check }),
    'GET /modules': () => json({ modules: CATALOGUE }),
    ...extra,
  });
  const view = renderApp('/panel/projeler/p-1/plan');
  await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const moduleRegion = (name: string) => screen.getByRole('region', { name: new RegExp(`^${name}`) });
const taskRow = (title: string) => screen.getByRole('rowheader', { name: new RegExp(`^${title}`) }).closest('tr')!;
const btn = (name: string) => screen.getByRole('button', { name });
const withTasks = (plan: Plan, change: (modules: Plan['modules']) => Plan['modules']): Plan => {
  const modules = change(structuredClone(plan.modules));
  return { ...plan, modules, taskCount: modules.reduce((n, m) => n + m.tasks.length, 0) };
};
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));

describe('who sees the editor', () => {
  it('the manager of a DRAFT project sees every control of the editor and the publish panel', async () => {
    await open();
    expect(btn(T('editor.addModule'))).toBeInTheDocument();
    const core = moduleRegion('Çekirdek');
    expect(within(core).getAllByRole('rowheader').map((c) => c.textContent?.slice(0, 7))).toEqual(['Görev A', 'Görev B', 'Görev C']);
    expect(within(core).getByRole('combobox', { name: T('editor.assigneeFor', { name: 'Görev A' }) })).toHaveValue('');
    expect(screen.getByRole('region', { name: T('publish.title') })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: T('plan.choose') })).toBeNull(); // «Blueprint seç» is only for an EMPTY plan
  });

  it('the first module cannot move up, the last cannot move down; likewise tasks inside a module', async () => {
    await open();
    expect(btn(T('editor.moveModuleUp', { name: 'Çekirdek' }))).toBeDisabled();
    expect(btn(T('editor.moveModuleDown', { name: 'Çekirdek' }))).toBeEnabled();
    expect(btn(T('editor.moveModuleDown', { name: 'Kimlik' }))).toBeDisabled();
    expect(btn(T('editor.moveTaskUp', { name: 'Görev A' }))).toBeDisabled();
    expect(btn(T('editor.moveTaskDown', { name: 'Görev C' }))).toBeDisabled();
    expect(btn(T('editor.moveTaskUp', { name: 'Görev D' }))).toBeDisabled(); // alone in its module
    expect(btn(T('editor.moveTaskDown', { name: 'Görev D' }))).toBeDisabled();
  });

  it('a person who may not manage sees the plan read-only — assignee and «needs first» included — with no editor and no publish panel', async () => {
    const { api } = await open({ role: 'developer', project: project({ canManage: false }), plan: withTasks(PLAN, (m) => { m[0]!.tasks[0]!.assignee = { id: 'u-3', name: 'Selin Demir' }; return m; }) });
    expect(screen.queryByRole('button', { name: T('editor.addModule') })).toBeNull();
    expect(screen.queryByRole('combobox', { name: T('editor.assigneeFor', { name: 'Görev A' }) })).toBeNull();
    expect(screen.queryByRole('region', { name: T('publish.title') })).toBeNull();
    expect(within(taskRow('Görev A')).getByText('Selin Demir')).toBeInTheDocument();
    expect(within(taskRow('Görev C')).getByText(T('editor.needs', { names: 'Görev A' }))).toBeInTheDocument();
    expect(within(taskRow('Görev B')).getByText(T('editor.unassigned'))).toBeInTheDocument();
    expect(calls(api, 'GET /publish-check')).toHaveLength(0);
    expect(calls(api, 'GET /projects/p-1/publish-check')).toHaveLength(0);
  });

  it('a PUBLISHED plan is read-only even for its manager: the version, who published it, and «locked» are shown', async () => {
    const published: Plan = { ...PLAN, version: { number: 1, publishedAt: '2026-11-07T10:00:00.000Z', publishedBy: { id: 'u-2', name: 'Mert Aydın' } } };
    await open({ project: project({ status: 'active', publishedAt: '2026-11-07T10:00:00.000Z' }), plan: published });
    const note = screen.getByText(new RegExp(T('publish.version', { number: 1 })));
    expect(note).toHaveTextContent(T('publish.by', { name: 'Mert Aydın' }));
    expect(note).toHaveTextContent(T('publish.locked'));
    expect(screen.queryByRole('button', { name: T('editor.addModule') })).toBeNull();
    expect(screen.queryByRole('region', { name: T('publish.title') })).toBeNull();
  });
});

describe('giving a task to somebody', () => {
  it('offers the manager and the members; choosing one sends the id and shows the new plan with a confirmation', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m[0]!.tasks[1]!.assignee = { id: 'u-3', name: 'Selin Demir' }; return m; });
    const { api } = await open({ extra: { 'PATCH /projects/p-1/tasks/t-b': () => json({ plan: next }) } });
    const select = within(taskRow('Görev B')).getByRole('combobox');
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([T('editor.unassigned'), 'Mert Aydın', 'Selin Demir']);
    await user.selectOptions(select, 'Selin Demir');
    await waitFor(() => expect(within(taskRow('Görev B')).getByRole('combobox')).toHaveValue('u-3'));
    expect(calls(api, 'PATCH /projects/p-1/tasks/t-b')[0]!.body).toEqual({ assigneeId: 'u-3' });
    expect(screen.getByText(T('editor.assigned', { task: 'Görev B', name: 'Selin Demir' }))).toBeInTheDocument();
  });

  it('choosing «not assigned» sends null', async () => {
    const user = userEvent.setup();
    const plan = withTasks(PLAN, (m) => { m[0]!.tasks[1]!.assignee = { id: 'u-3', name: 'Selin Demir' }; return m; });
    const { api } = await open({ plan, extra: { 'PATCH /projects/p-1/tasks/t-b': () => json({ plan: PLAN }) } });
    await user.selectOptions(within(taskRow('Görev B')).getByRole('combobox'), T('editor.unassigned'));
    await waitFor(() => expect(calls(api, 'PATCH /projects/p-1/tasks/t-b')).toHaveLength(1));
    expect(calls(api, 'PATCH /projects/p-1/tasks/t-b')[0]!.body).toEqual({ assigneeId: null });
  });

  it('a refusal (not on the team) is one explained alert and the plan is unchanged', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'PATCH /projects/p-1/tasks/t-b': () => apiError(400, 'validation_failed', { fields: [{ field: 'assigneeId', code: 'assignee_not_on_team' }] }) } });
    await user.selectOptions(within(taskRow('Görev B')).getByRole('combobox'), 'Selin Demir');
    expect(await alertText()).toHaveTextContent(T('editor.errNotOnTeam'));
    expect(within(taskRow('Görev B')).getByRole('combobox')).toHaveValue('');
  });
});

describe('order, rename, delete', () => {
  it('moves a module and a task: one call each, the order of the answer is shown', async () => {
    const user = userEvent.setup();
    const swapped = withTasks(PLAN, (m) => [m[1]!, m[0]!]);
    const { api } = await open({ extra: { 'POST /projects/p-1/modules/m-2/move': () => json({ plan: swapped }) } });
    await user.click(btn(T('editor.moveModuleUp', { name: 'Kimlik' })));
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 3 }).filter((h) => h.id.startsWith('module-')).map((h) => h.textContent)).toEqual(['Kimlik1', 'Çekirdek3']));
    expect(calls(api, 'POST /projects/p-1/modules/m-2/move')[0]!.body).toEqual({ direction: 'up' });
  });

  it('moves a task down', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m[0]!.tasks = [m[0]!.tasks[1]!, m[0]!.tasks[0]!, m[0]!.tasks[2]!]; return m; });
    const { api } = await open({ extra: { 'POST /projects/p-1/tasks/t-a/move': () => json({ plan: next }) } });
    await user.click(btn(T('editor.moveTaskDown', { name: 'Görev A' })));
    await waitFor(() => expect(within(moduleRegion('Çekirdek')).getAllByRole('rowheader')[0]).toHaveTextContent('Görev B'));
    expect(calls(api, 'POST /projects/p-1/tasks/t-a/move')[0]!.body).toEqual({ direction: 'down' });
  });

  it('renames a module: prefilled, sends only what changed, no change = no call, a blank name is refused before any call', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m[0]!.name = 'Yeni ad'; return m; });
    const { api } = await open({ extra: { 'PATCH /projects/p-1/modules/m-1': () => json({ plan: next }) } });
    await user.click(btn(T('editor.renameModule', { name: 'Çekirdek' })));
    let dialog = await screen.findByRole('dialog');
    expect(field(T('editor.fieldModuleName'))).toHaveValue('Çekirdek');
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /projects/p-1/modules/m-1')).toHaveLength(0);

    await user.click(btn(T('editor.renameModule', { name: 'Çekirdek' })));
    dialog = await screen.findByRole('dialog');
    await user.clear(field(T('editor.fieldModuleName')));
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(calls(api, 'PATCH /projects/p-1/modules/m-1')).toHaveLength(0);
    await user.type(field(T('editor.fieldModuleName')), ' Yeni ad ');
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /projects/p-1/modules/m-1')[0]!.body).toEqual({ name: 'Yeni ad' });
    expect(moduleRegion('Yeni ad')).toBeInTheDocument();
  });

  it('deleting a module asks first (it says how many tasks go with it); cancel changes nothing; confirming removes it', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => [m[1]!]);
    const { api } = await open({ extra: { 'DELETE /projects/p-1/modules/m-1': () => json({ plan: next }) } });
    await user.click(btn(T('editor.removeModule', { name: 'Çekirdek' })));
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(T('editor.removeModuleBody', { name: 'Çekirdek', count: 3 }));
    await user.click(within(dialog).getByRole('button', { name: T('company.cancel') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(calls(api, 'DELETE /projects/p-1/modules/m-1')).toHaveLength(0);

    await user.click(btn(T('editor.removeModule', { name: 'Çekirdek' })));
    dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: T('editor.confirmRemove') }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /^Çekirdek/ })).not.toBeInTheDocument());
    expect(screen.getByText(T('editor.moduleRemoved'))).toBeInTheDocument();
  });

  it('deleting a task asks first and removes only that task', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m[0]!.tasks = m[0]!.tasks.filter((t) => t.id !== 't-b'); return m; });
    const { api } = await open({ extra: { 'DELETE /projects/p-1/tasks/t-b': () => json({ plan: next }) } });
    await user.click(btn(T('editor.removeTask', { name: 'Görev B' })));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(T('editor.removeTaskBody', { name: 'Görev B' }));
    await user.click(within(dialog).getByRole('button', { name: T('editor.confirmRemove') }));
    await waitFor(() => expect(screen.queryByRole('rowheader', { name: /Görev B/ })).not.toBeInTheDocument());
    expect(calls(api, 'DELETE /projects/p-1/tasks/t-b')).toHaveLength(1);
    expect(screen.getByRole('rowheader', { name: /^Görev A/ })).toBeInTheDocument();
  });

  it('a failed deletion shows one alert and keeps the dialog\'s subject in the plan', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'DELETE /projects/p-1/tasks/t-b': () => apiError(400, 'validation_failed', { fields: [{ field: 'project', code: 'plan_locked' }] }) } });
    await user.click(btn(T('editor.removeTask', { name: 'Görev B' })));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: T('editor.confirmRemove') }));
    expect(await alertText()).toHaveTextContent(T('blueprint.blockedNotDraft'));
    expect(screen.getByRole('rowheader', { name: /Görev B/ })).toBeInTheDocument();
  });
});

describe('adding and editing tasks', () => {
  it('adds a task: title is required, area and priority are chosen, the answer shows it', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m[1]!.tasks.push(task('t-e', 'Yeni görev', { area: 'db', priority: 'high', position: 1 })); return m; });
    const { api } = await open({ extra: { 'POST /projects/p-1/modules/m-2/tasks': () => json({ plan: next }, 201) } });
    await user.click(btn(T('editor.addTaskTo', { name: 'Kimlik' })));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: T('editor.add') }));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(field(T('editor.fieldTitle'))).toHaveFocus();
    expect(calls(api, 'POST /projects/p-1/modules/m-2/tasks')).toHaveLength(0);
    await user.type(field(T('editor.fieldTitle')), ' Yeni görev ');
    await user.selectOptions(field(T('editor.fieldArea')), T('area.db'));
    await user.selectOptions(field(T('editor.fieldPriority')), T('plan.priorityHigh'));
    await user.click(within(dialog).getByRole('button', { name: T('editor.add') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/modules/m-2/tasks')[0]!.body).toEqual({ title: 'Yeni görev', description: null, priority: 'high', area: 'db', acceptanceCriteria: null });
    expect(screen.getByRole('rowheader', { name: /Yeni görev/ })).toBeInTheDocument();
    expect(screen.getByText(T('editor.taskAdded'))).toBeInTheDocument();
  });

  it('a new task has no dependency section (it is set after the task exists)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(btn(T('editor.addTaskTo', { name: 'Kimlik' })));
    await screen.findByRole('dialog');
    expect(screen.queryByText(T('editor.fieldDeps'))).toBeNull();
  });

  it('edits a task: prefilled, only what changed is sent; clearing the criteria sends null', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m[0]!.tasks[0]!.title = 'Görev A2'; m[0]!.tasks[0]!.acceptanceCriteria = null; return m; });
    const { api } = await open({ extra: { 'PATCH /projects/p-1/tasks/t-a': () => json({ plan: next }) } });
    await user.click(btn(T('editor.editTask', { name: 'Görev A' })));
    const dialog = await screen.findByRole('dialog');
    expect(field(T('editor.fieldTitle'))).toHaveValue('Görev A');
    expect(field(T('editor.fieldCriteria'))).toHaveValue('A kabul');
    await user.type(field(T('editor.fieldTitle')), '2');
    await user.clear(field(T('editor.fieldCriteria')));
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PATCH /projects/p-1/tasks/t-a')[0]!.body).toEqual({ title: 'Görev A2', acceptanceCriteria: null });
    expect(calls(api, 'PUT /projects/p-1/tasks/t-a/dependencies')).toHaveLength(0);
  });

  it('dependencies: the other tasks are offered (not itself), the current ones are checked; saving them is one PUT with the full list; a loop is explained', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m[0]!.tasks[2]!.dependsOn = ['t-a', 't-b']; return m; });
    let refuse = true;
    const { api } = await open({
      extra: {
        'PUT /projects/p-1/tasks/t-c/dependencies': () => (refuse ? apiError(400, 'validation_failed', { fields: [{ field: 'dependsOn', code: 'dependency_cycle' }] }) : json({ plan: next })),
      },
    });
    await user.click(btn(T('editor.editTask', { name: 'Görev C' })));
    const dialog = await screen.findByRole('dialog');
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false, false]); // A (yes), B, D
    expect(within(dialog).queryByRole('checkbox', { name: /Görev C/ })).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: /Görev B/ }));
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    expect(await within(dialog).findByText(T('editor.errCycle'))).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    refuse = false;
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'PUT /projects/p-1/tasks/t-c/dependencies').at(-1)!.body).toEqual({ dependsOn: ['t-a', 't-b'] });
    expect(within(taskRow('Görev C')).getByText(T('editor.needs', { names: 'Görev A, Görev B' }))).toBeInTheDocument();
  });

  it('changing the fields AND the dependencies makes the two calls in that order', async () => {
    const user = userEvent.setup();
    const { api } = await open({
      extra: {
        'PATCH /projects/p-1/tasks/t-d': () => json({ plan: PLAN }),
        'PUT /projects/p-1/tasks/t-d/dependencies': () => json({ plan: PLAN }),
      },
    });
    await user.click(btn(T('editor.editTask', { name: 'Görev D' })));
    const dialog = await screen.findByRole('dialog');
    await user.type(field(T('editor.fieldTitle')), '!');
    await user.click(within(dialog).getByRole('checkbox', { name: /Görev A/ }));
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const order = api.calls.filter((c) => c.path.startsWith('/projects/p-1/tasks/t-d')).map((c) => c.method);
    expect(order).toEqual(['PATCH', 'PUT']);
  });

  it('saving with nothing changed makes no call', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(btn(T('editor.editTask', { name: 'Görev A' })));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  });

  it('an unexpected failure is one general alert in the dialog (never the server text) and the form stays open', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'PATCH /projects/p-1/tasks/t-a': () => apiError(500, 'internal_error') } });
    await user.click(btn(T('editor.editTask', { name: 'Görev A' })));
    const dialog = await screen.findByRole('dialog');
    await user.type(field(T('editor.fieldTitle')), 'x');
    await user.click(within(dialog).getByRole('button', { name: T('projectPage.save') }));
    const alert = await within(dialog).findAllByRole('alert').then((list) => list.find((a) => a.textContent?.trim())!);
    expect(alert).not.toHaveTextContent(/internal|server says/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('adding a module', () => {
  it('a ready-made module: the catalogue is grouped, choosing shows what will be added, adding sends the key', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m.push({ id: 'm-3', key: 'website/design', name: 'Tasarım ve içerik', description: null, position: 2, tasks: [task('t-x', 'Sayfa yapısı')] }); return m; });
    const { api } = await open({ extra: { 'POST /projects/p-1/modules': () => json({ plan: next }, 201) } });
    await user.click(btn(T('editor.addModule')));
    const dialog = await screen.findByRole('dialog');
    const select = await within(dialog).findByLabelText(new RegExp(`^${T('editor.fieldCatalogue')}`));
    await waitFor(() => expect(select).toBeEnabled());
    expect(within(select).getAllByRole('group').map((g) => g.getAttribute('label'))).toEqual(['Kurumsal web sitesi', 'Ek modüller']);
    await user.click(within(dialog).getByRole('button', { name: T('editor.add') }));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument(); // nothing chosen yet
    expect(calls(api, 'POST /projects/p-1/modules')).toHaveLength(0);
    await user.selectOptions(select, 'Tasarım ve içerik');
    expect(within(dialog).getByText(T('editor.catalogueTasks', { count: 3 }))).toBeInTheDocument();
    expect(within(dialog).getByText('Sayfa yapısı')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: T('editor.add') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/modules')[0]!.body).toEqual({ catalogueKey: 'website/design' });
    expect(moduleRegion('Tasarım ve içerik')).toBeInTheDocument();
  });

  it('an empty custom module: the name is required; the body carries the name and a null description', async () => {
    const user = userEvent.setup();
    const next = withTasks(PLAN, (m) => { m.push({ id: 'm-3', key: null, name: 'Ödemeler', description: null, position: 2, tasks: [] }); return m; });
    const { api } = await open({ extra: { 'POST /projects/p-1/modules': () => json({ plan: next }, 201) } });
    await user.click(btn(T('editor.addModule')));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: T('editor.modeCustom') }));
    await user.click(within(dialog).getByRole('button', { name: T('editor.add') }));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(field(T('editor.fieldModuleName'))).toHaveFocus();
    await user.type(field(T('editor.fieldModuleName')), ' Ödemeler ');
    await user.click(within(dialog).getByRole('button', { name: T('editor.add') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/modules')[0]!.body).toEqual({ name: 'Ödemeler', description: null });
    expect(within(moduleRegion('Ödemeler')).getByText(T('editor.noTasks'))).toBeInTheDocument();
  });

  it('the 40-module limit is explained', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects/p-1/modules': () => apiError(400, 'validation_failed', { fields: [{ field: 'project', code: 'too_many_modules' }] }) } });
    await user.click(btn(T('editor.addModule')));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: T('editor.modeCustom') }));
    await user.type(field(T('editor.fieldModuleName')), 'Bir tane daha');
    await user.click(within(dialog).getByRole('button', { name: T('editor.add') }));
    expect(await within(dialog).findByText(T('editor.errTooManyModules'))).toBeInTheDocument();
  });
});

describe('publishing (PR-14)', () => {
  it('says what is missing — counted, never a wall of ids — and keeps the button off', async () => {
    await open();
    const panel = await screen.findByRole('region', { name: T('publish.title') });
    await within(panel).findByText(T('publish.notReady'));
    expect(within(panel).getByText(T('publish.pEmptyModules', { count: 1 }))).toBeInTheDocument();
    expect(within(panel).getByText(T('publish.pNoCriteria', { count: 2 }))).toBeInTheDocument();
    expect(within(panel).getByText(T('publish.pNoAssignee', { count: 1 }))).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: T('publish.publish') })).toBeDisabled();
  });

  it('an empty plan asks for a module', async () => {
    await open({ plan: { modules: [], taskCount: 0, version: null }, check: { ready: false, problems: [{ code: 'no_modules' }], modules: 0, tasks: 0 } });
    expect(await screen.findByText(T('publish.pNoModules'))).toBeInTheDocument();
    expect(screen.getByText(T('editor.emptyPlan'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('plan.choose') })).toHaveAttribute('href', '/panel/projeler/p-1/blueprint');
  });

  it('the check is asked again after every change to the plan', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'PATCH /projects/p-1/tasks/t-b': () => json({ plan: withTasks(PLAN, (m) => m) }) } });
    await screen.findByText(T('publish.notReady'));
    const before = calls(api, 'GET /projects/p-1/publish-check').length;
    await user.selectOptions(within(taskRow('Görev B')).getByRole('combobox'), 'Selin Demir');
    await waitFor(() => expect(calls(api, 'GET /projects/p-1/publish-check').length).toBeGreaterThan(before));
  });

  it('ready: asks to confirm (cancel changes nothing); confirming publishes, shows the project as active, and the plan turns read-only with its version', async () => {
    const user = userEvent.setup();
    const published: Plan = { ...PLAN, version: { number: 1, publishedAt: '2026-11-07T10:00:00.000Z', publishedBy: { id: 'u-2', name: 'Mert Aydın' } } };
    const { api } = await open({ check: READY, extra: { 'POST /projects/p-1/publish': () => json({ plan: published }) } });
    const panel = await screen.findByRole('region', { name: T('publish.title') });
    await within(panel).findByText(T('publish.ready'));
    await user.click(within(panel).getByRole('button', { name: T('publish.publish') }));
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(T('publish.confirmBody'));
    await user.click(within(dialog).getByRole('button', { name: T('company.cancel') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/publish')).toHaveLength(0);

    await user.click(within(panel).getByRole('button', { name: T('publish.publish') }));
    dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: T('publish.confirm') }));
    expect(await screen.findByText(new RegExp(T('publish.version', { number: 1 })))).toBeInTheDocument();
    expect(calls(api, 'POST /projects/p-1/publish')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: T('editor.addModule') })).toBeNull();
    expect(screen.queryByRole('region', { name: T('publish.title') })).toBeNull();
    expect(screen.getAllByText(T('projects.statusActive')).length).toBeGreaterThan(0);
  });

  it('if the server still finds the plan incomplete, it says so and nothing changes', async () => {
    const user = userEvent.setup();
    await open({ check: READY, extra: { 'POST /projects/p-1/publish': () => apiError(400, 'validation_failed', { fields: [{ field: 'plan', code: 'incomplete' }] }) } });
    const panel = await screen.findByRole('region', { name: T('publish.title') });
    await within(panel).findByText(T('publish.ready'));
    await user.click(within(panel).getByRole('button', { name: T('publish.publish') }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: T('publish.confirm') }));
    expect(await alertText()).toHaveTextContent(T('editor.errIncomplete'));
    expect(screen.getByRole('button', { name: T('editor.addModule') })).toBeInTheDocument();
  });

  it('if the publish check cannot be loaded it says so and offers no publish', async () => {
    await open({ extra: { 'GET /projects/p-1/publish-check': () => apiError(500, 'internal_error') } });
    expect(await screen.findByText(T('publish.checkFailed'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: T('publish.publish') })).toBeDisabled();
  });
});
