import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Board, BoardTask, ProjectDetail, Session, TaskMove, TaskStatus } from '../../../api';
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
  id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'active', client: null, manager: { id: 'u-2', name: 'Mert Aydın' }, teamSize: 2, dueDate: null, publishedAt: '2026-11-07T10:00:00.000Z', archivedAt: null,
  createdAt: '2026-11-01T09:00:00.000Z', description: null, createdBy: { id: 'u-1', name: 'Ayşe Tan' }, team: { manager: MERT, members: [SELIN] }, canManage: true, ...over,
});
const move = (to: TaskStatus, reasonRequired = false): TaskMove => ({ to, reasonRequired });
const task = (id: string, title: string, over: Partial<BoardTask> = {}): BoardTask => ({
  id, title, description: null, priority: 'medium', area: 'fe', acceptanceCriteria: null, status: 'todo', statusChangedAt: '2026-11-07T10:00:00.000Z', returnedReason: null, approvedAt: null, approvedBy: null,
  module: { id: 'm-1', name: 'Çekirdek' }, assignee: { id: 'u-3', name: 'Selin Demir' }, dependsOn: [], moves: [], ...over,
});
const BOARD: Board = {
  state: 'open',
  tasks: [
    task('t-a', 'Görev A', { moves: [move('in_progress')], acceptanceCriteria: 'A kabul' }),
    task('t-b', 'Görev B', { area: 'be', priority: 'high', status: 'in_progress', moves: [move('in_review'), move('todo')], returnedReason: 'Test eksik' }),
    task('t-c', 'Görev C', { status: 'in_review', module: { id: 'm-2', name: 'Kimlik' }, assignee: { id: 'u-2', name: 'Mert Aydın' }, moves: [move('done'), move('in_progress', true)] }),
    task('t-d', 'Görev D', { status: 'done', area: 'db', approvedAt: '2026-11-07T12:00:00.000Z', approvedBy: { id: 'u-2', name: 'Mert Aydın' }, assignee: null, module: { id: 'm-2', name: 'Kimlik' } }),
    task('t-e', 'Görev E', { dependsOn: [{ id: 't-a', title: 'Görev A', status: 'todo' }, { id: 't-d', title: 'Görev D', status: 'done' }] }),
  ],
};
const withBoard = (board: Board, change: (tasks: BoardTask[]) => BoardTask[]): Board => ({ ...board, tasks: change(structuredClone(board.tasks)) });

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; tab?: 'gorevler' | 'pano' | ''; board?: Board | (() => Response | Promise<Response>); project?: ProjectDetail; extra?: Handlers } = {}) {
  const { role = 'pm', tab = 'gorevler', board = BOARD, project: p = project(), extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /projects/p-1': () => json({ project: p }),
    'GET /projects/p-1/tasks': typeof board === 'function' ? board : () => json({ board }),
    ...extra,
  });
  const view = renderApp(`/panel/projeler/p-1${tab ? `/${tab}` : ''}`);
  await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const rowOf = (title: string) => screen.getByRole('rowheader', { name: new RegExp(`^${title}`) }).closest('tr')!;
const names = () => within(screen.getByRole('table')).getAllByRole('rowheader').map((c) => c.textContent?.slice(0, 7));
const column = (status: string) => screen.getByRole('region', { name: new RegExp(`^${T(status)}`) });
const cardTitles = (status: string) => within(column(status)).queryAllByRole('listitem').map((li) => li.querySelector('p')?.textContent);
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const act = (label: string, title: string) => screen.getByRole('button', { name: T('tasks.actionFor', { action: T(label), name: title }) });

describe('the project hub: tabs of ONE project (PR-15)', () => {
  it('six sections, each a link; the open one is marked; the address says which one is open', async () => {
    const { router } = await open({ tab: 'pano' });
    const nav = screen.getByRole('navigation', { name: T('hub.tabsLabel') });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([T('hub.tabOverview'), T('hub.tabPlan'), T('hub.tabTasks'), T('hub.tabBoard'), T('hub.tabDelivery'), T('hub.tabReleases')]);
    expect(within(nav).getByRole('link', { name: T('hub.tabBoard') })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: T('hub.tabOverview') })).not.toHaveAttribute('aria-current');
    expect(router.state.location.pathname).toBe('/panel/projeler/p-1/pano');
  });

  it('moving between tabs keeps the same project: it is loaded ONCE, and the header does not blink', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'GET /projects/p-1/plan': () => json({ plan: { modules: [], taskCount: 0, version: null } }) } });
    const nav = () => screen.getByRole('navigation', { name: T('hub.tabsLabel') });
    for (const tab of ['hub.tabBoard', 'hub.tabPlan', 'hub.tabOverview', 'hub.tabTasks']) {
      await user.click(within(nav()).getByRole('link', { name: T(tab) }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' })).toBeInTheDocument();
      await waitFor(() => expect(within(nav()).getByRole('link', { name: T(tab) })).toHaveAttribute('aria-current', 'page'));
    }
    expect(calls(api, 'GET /projects/p-1')).toHaveLength(1);
  });

  it('the overview tab keeps the project\'s facts and its team; a deep link opens the right tab', async () => {
    await open({ tab: '' });
    expect(screen.getByRole('region', { name: T('projectPage.detailsTitle') })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: T('projectPage.teamTitle') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('hub.tabOverview') })).toHaveAttribute('aria-current', 'page');
  });

  it('a tab change replaces only the panel under the tabs: the sidebar, the title and the tab bar stay the very same elements', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'GET /projects/p-1/plan': () => json({ plan: { modules: [], taskCount: 0, version: null } }) } });
    const tabs = screen.getByRole('navigation', { name: T('hub.tabsLabel') });
    const sidebar = screen.getAllByRole('navigation').find((n) => n !== tabs)!;
    const title = screen.getByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
    const pane = () => tabs.nextElementSibling;
    for (const tab of ['hub.tabBoard', 'hub.tabDelivery', 'hub.tabPlan']) {
      const before = pane();
      await user.click(within(tabs).getByRole('link', { name: T(tab) }));
      await waitFor(() => expect(within(tabs).getByRole('link', { name: T(tab) })).toHaveAttribute('aria-current', 'page'));
      expect(pane()).not.toBe(before); // a new panel (it fades in) ...
      expect(screen.getByRole('heading', { level: 1, name: 'Atlas E-Ticaret' })).toBe(title); // ... under the same title,
      expect(screen.getByRole('navigation', { name: T('hub.tabsLabel') })).toBe(tabs); // the same tab bar
      expect(sidebar.isConnected).toBe(true); // and the same sidebar
    }
  });

  it('the header actions (edit, archive) belong to the hub, so they are there on every tab', async () => {
    await open({ tab: 'pano' });
    expect(screen.getByRole('button', { name: T('projectPage.edit') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: T('projectPage.archive') })).toBeInTheDocument();
  });
});

describe('«Görevler» — the list (TA-03)', () => {
  it('every task of the published plan, in plan order, with module, area, priority, assignee and status', async () => {
    await open();
    expect(names()).toEqual(['Görev A', 'Görev B', 'Görev C', 'Görev D', 'Görev E']);
    const b = rowOf('Görev B');
    expect(within(b).getByText('Çekirdek')).toBeInTheDocument();
    expect(within(b).getByText(T('area.be'))).toBeInTheDocument();
    expect(within(b).getByText(T('plan.priorityHigh'))).toBeInTheDocument();
    expect(within(b).getByText('Selin Demir')).toBeInTheDocument();
    expect(within(b).getByText(T('status.inProgress'))).toBeInTheDocument();
    expect(within(rowOf('Görev D')).getByText(T('editor.unassigned'))).toBeInTheDocument();
    expect(screen.getByRole('region', { name: T('hub.tabTasks') })).toHaveTextContent(T('tasks.count', { count: 5 }));
  });

  it('says why a task came back, what it still waits for (only the unfinished), and who approved it', async () => {
    await open();
    expect(within(rowOf('Görev B')).getByText(T('tasks.returned', { reason: 'Test eksik' }))).toBeInTheDocument();
    const e = rowOf('Görev E');
    expect(within(e).getByText(T('editor.needs', { names: 'Görev A' }))).toBeInTheDocument(); // D is done: not listed
    expect(within(rowOf('Görev D')).getByText(T('tasks.approvedBy', { name: 'Mert Aydın' }))).toBeInTheDocument();
  });

  it('filters by status, by assignee (me / not assigned / a person), by module and by area — alone or together', async () => {
    const user = userEvent.setup();
    await open({ role: 'developer' });
    const filter = (label: string) => screen.getByLabelText(T(label));
    await user.selectOptions(filter('tasks.filterStatus'), T('status.inReview'));
    expect(names()).toEqual(['Görev C']);
    await user.selectOptions(filter('tasks.filterStatus'), T('tasks.filterAll'));
    await user.selectOptions(filter('tasks.filterAssignee'), T('tasks.filterMine')); // the signed-in developer is u-3 (Selin)
    expect(names()).toEqual(['Görev A', 'Görev B', 'Görev E']);
    await user.selectOptions(filter('tasks.filterAssignee'), T('tasks.filterUnassigned'));
    expect(names()).toEqual(['Görev D']);
    await user.selectOptions(filter('tasks.filterAssignee'), 'Mert Aydın');
    expect(names()).toEqual(['Görev C']);
    await user.selectOptions(filter('tasks.filterAssignee'), T('tasks.filterAll'));
    await user.selectOptions(filter('tasks.filterModule'), 'Kimlik');
    expect(names()).toEqual(['Görev C', 'Görev D']);
    await user.selectOptions(filter('tasks.filterArea'), T('area.db'));
    expect(names()).toEqual(['Görev D']);
    await user.selectOptions(filter('tasks.filterArea'), T('area.be')); // no back-end task in «Kimlik»
    expect(screen.getByText(T('tasks.emptyFiltered'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('a plan that is not published has no tasks yet: a sentence and a way to the plan', async () => {
    await open({ board: { state: 'not_published', tasks: [] }, project: project({ status: 'draft', publishedAt: null }) });
    expect(screen.getByText(T('tasks.notPublished'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('tasks.goPlan') })).toHaveAttribute('href', '/panel/projeler/p-1/plan');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('a published plan with no task says so; a closed board is view-only with a note', async () => {
    await open({ board: { state: 'open', tasks: [] } });
    expect(screen.getByText(T('tasks.emptyAll'))).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ board: withBoard({ ...BOARD, state: 'closed' }, (tasks) => tasks.map((x) => ({ ...x, moves: [] }))), project: project({ status: 'archived' }) });
    expect(screen.getByText(T('tasks.closedNote'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(`^${T('tasks.start')}`) })).toBeNull();
  });

  it('a failed load shows one alert without the server text', async () => {
    await open({ board: () => apiError(500, 'internal_error') });
    const alert = await alertText();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
  });
});

describe('moving a task (TA-05, D-28) — only the buttons the server allows', () => {
  it('shows exactly the moves the server listed for each task, nothing else', async () => {
    await open();
    expect(within(rowOf('Görev A')).getAllByRole('button').map((b) => b.textContent)).toEqual([T('tasks.start')]);
    expect(within(rowOf('Görev B')).getAllByRole('button').map((b) => b.textContent)).toEqual([T('tasks.submit'), T('tasks.putBack')]);
    expect(within(rowOf('Görev C')).getAllByRole('button').map((b) => b.textContent)).toEqual([T('tasks.approve'), T('tasks.sendBack')]);
    expect(within(rowOf('Görev D')).queryAllByRole('button')).toEqual([]);
    expect(within(rowOf('Görev E')).queryAllByRole('button')).toEqual([]); // blocked by an unfinished dependency: the server lists no move
  });

  it('a one-click move sends the target only, replaces the board with the answer and says what happened', async () => {
    const user = userEvent.setup();
    const next = withBoard(BOARD, (tasks) => { tasks[0]!.status = 'in_progress'; tasks[0]!.moves = [move('in_review'), move('todo')]; return tasks; });
    const { api } = await open({ extra: { 'POST /projects/p-1/tasks/t-a/status': () => json({ board: next }) } });
    await user.click(act('tasks.start', 'Görev A'));
    await waitFor(() => expect(within(rowOf('Görev A')).getByText(T('status.inProgress'))).toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/tasks/t-a/status')[0]!.body).toEqual({ to: 'in_progress' });
    expect(screen.getByText(T('tasks.moved', { name: 'Görev A', status: T('status.inProgress') }))).toBeInTheDocument();
    expect(within(rowOf('Görev A')).getAllByRole('button').map((b) => b.textContent)).toEqual([T('tasks.submit'), T('tasks.putBack')]);
  });

  it('approving asks first (it is final); cancel sends nothing; confirming sends «done»', async () => {
    const user = userEvent.setup();
    const next = withBoard(BOARD, (tasks) => { tasks[2]!.status = 'done'; tasks[2]!.moves = []; tasks[2]!.approvedBy = { id: 'u-2', name: 'Mert Aydın' }; return tasks; });
    const { api } = await open({ extra: { 'POST /projects/p-1/tasks/t-c/status': () => json({ board: next }) } });
    await user.click(act('tasks.approve', 'Görev C'));
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(T('tasks.approveBody', { name: 'Görev C' }));
    await user.click(within(dialog).getByRole('button', { name: T('company.cancel') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/tasks/t-c/status')).toHaveLength(0);
    await user.click(act('tasks.approve', 'Görev C'));
    dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: T('tasks.approve') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/tasks/t-c/status')[0]!.body).toEqual({ to: 'done' });
    expect(within(rowOf('Görev C')).getByText(T('status.done'))).toBeInTheDocument();
  });

  it('sending back needs a reason: empty is refused before any call, then the reason travels with the move', async () => {
    const user = userEvent.setup();
    const next = withBoard(BOARD, (tasks) => { tasks[2]!.status = 'in_progress'; tasks[2]!.returnedReason = 'Testler eksik'; tasks[2]!.moves = []; return tasks; });
    const { api } = await open({ extra: { 'POST /projects/p-1/tasks/t-c/status': () => json({ board: next }) } });
    await user.click(act('tasks.sendBack', 'Görev C'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: T('tasks.sendBack') }));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(calls(api, 'POST /projects/p-1/tasks/t-c/status')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(new RegExp(`^${T('tasks.fieldReason')}`)), '  Testler eksik ');
    await user.click(within(dialog).getByRole('button', { name: T('tasks.sendBack') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/tasks/t-c/status')[0]!.body).toEqual({ to: 'in_progress', reason: 'Testler eksik' });
    expect(within(rowOf('Görev C')).getByText(T('tasks.returned', { reason: 'Testler eksik' }))).toBeInTheDocument();
  });

  it('a reason over 500 characters is refused before any call', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await user.click(act('tasks.sendBack', 'Görev C'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText(new RegExp(`^${T('tasks.fieldReason')}`)));
    await user.paste('x'.repeat(501));
    await user.click(within(dialog).getByRole('button', { name: T('tasks.sendBack') }));
    expect(await within(dialog).findByText(T('company.errTooLong'))).toBeInTheDocument();
    expect(calls(api, 'POST /projects/p-1/tasks/t-c/status')).toHaveLength(0);
  });

  it.each([
    ['invalid_transition', 'to', 'tasks.errInvalidTransition'],
    ['dependency_not_done', 'to', 'tasks.errDependency'],
    ['board_closed', 'project', 'tasks.errBoardClosed'],
  ])('a refusal «%s» is explained in one alert and the board stays as it was', async (code, field, message) => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects/p-1/tasks/t-a/status': () => apiError(400, 'validation_failed', { fields: [{ field, code }] }) } });
    await user.click(act('tasks.start', 'Görev A'));
    expect(await alertText()).toHaveTextContent(T(message));
    expect(within(rowOf('Görev A')).getByText(T('status.todo'))).toBeInTheDocument();
  });

  it('a 403 and an unexpected failure are one general alert (never the server text)', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects/p-1/tasks/t-a/status': () => apiError(500, 'internal_error') } });
    await user.click(act('tasks.start', 'Görev A'));
    const alert = await alertText();
    expect(alert).not.toHaveTextContent(/internal|server says/);
  });

  it('if the task changed under us (already_changed) the board is refreshed to what is true now', async () => {
    const user = userEvent.setup();
    let n = 0;
    const fresh = withBoard(BOARD, (tasks) => { tasks[0]!.status = 'in_progress'; tasks[0]!.moves = []; return tasks; });
    const { api } = await open({
      board: () => json({ board: ++n === 1 ? BOARD : fresh }),
      extra: { 'POST /projects/p-1/tasks/t-a/status': () => apiError(400, 'validation_failed', { fields: [{ field: 'task', code: 'already_changed' }] }) },
    });
    await user.click(act('tasks.start', 'Görev A'));
    expect(await alertText()).toHaveTextContent(T('tasks.errAlreadyChanged'));
    await waitFor(() => expect(within(rowOf('Görev A')).getByText(T('status.inProgress'))).toBeInTheDocument());
    expect(calls(api, 'GET /projects/p-1/tasks')).toHaveLength(2);
  });
});

describe('«Pano» — the Kanban (TA-04)', () => {
  it('four columns in workflow order, each with its count and its cards', async () => {
    await open({ tab: 'pano' });
    const heads = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(heads).toEqual([`${T('status.todo')}2`, `${T('status.inProgress')}1`, `${T('status.inReview')}1`, `${T('status.done')}1`]);
    expect(cardTitles('status.todo')).toEqual(['Görev A', 'Görev E']);
    expect(cardTitles('status.inProgress')).toEqual(['Görev B']);
    expect(cardTitles('status.inReview')).toEqual(['Görev C']);
    expect(cardTitles('status.done')).toEqual(['Görev D']);
  });

  it('a card shows area, priority, module, assignee, why it came back, what it waits for, and its criteria on demand', async () => {
    await open({ tab: 'pano' });
    const b = within(column('status.inProgress')).getByRole('listitem');
    expect(within(b).getByText(T('area.be'))).toBeInTheDocument();
    expect(within(b).getByText(T('plan.priorityHigh'))).toBeInTheDocument();
    expect(b).toHaveTextContent('Çekirdek · Selin Demir');
    expect(within(b).getByText(T('tasks.returned', { reason: 'Test eksik' }))).toBeInTheDocument();
    const a = within(column('status.todo')).getAllByRole('listitem')[0]!;
    expect(within(a).getByText(T('tasks.criteria'))).toBeInTheDocument();
    expect(within(a).getByText('A kabul')).not.toBeVisible(); // collapsed until asked for
    expect(within(within(column('status.todo')).getAllByRole('listitem')[1]!).getByText(T('editor.needs', { names: 'Görev A' }))).toBeInTheDocument();
  });

  it('a card moves with its buttons: after the answer it stands in the next column and the counts follow', async () => {
    const user = userEvent.setup();
    const next = withBoard(BOARD, (tasks) => { tasks[0]!.status = 'in_progress'; tasks[0]!.moves = [move('in_review'), move('todo')]; return tasks; });
    const { api } = await open({ tab: 'pano', extra: { 'POST /projects/p-1/tasks/t-a/status': () => json({ board: next }) } });
    await user.click(act('tasks.start', 'Görev A'));
    await waitFor(() => expect(cardTitles('status.inProgress')).toEqual(['Görev A', 'Görev B']));
    expect(cardTitles('status.todo')).toEqual(['Görev E']);
    expect(within(column('status.todo')).getByRole('heading', { level: 3 })).toHaveTextContent(`${T('status.todo')}1`);
    expect(calls(api, 'POST /projects/p-1/tasks/t-a/status')[0]!.body).toEqual({ to: 'in_progress' });
  });

  it('an empty column says so; a plan that is not published shows the gate instead of columns', async () => {
    await open({ tab: 'pano', board: withBoard(BOARD, (tasks) => tasks.filter((x) => x.status === 'todo')) });
    expect(within(column('status.done')).getByText(T('tasks.columnEmpty'))).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ tab: 'pano', board: { state: 'not_published', tasks: [] }, project: project({ status: 'draft', publishedAt: null }) });
    expect(screen.getByText(T('tasks.notPublished'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('an unpublished plan: only someone who may edit it gets the way to the plan; everybody else is told why', async () => {
    await open({ tab: 'pano', board: { state: 'not_published', tasks: [] }, project: project({ status: 'draft', publishedAt: null }) });
    expect(screen.getByRole('link', { name: T('tasks.goPlan') })).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ tab: 'pano', board: { state: 'not_published', tasks: [] }, project: project({ status: 'draft', publishedAt: null, canManage: false }) });
    expect(screen.getByText(T('tasks.notPublishedMember'))).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: T('tasks.goPlan') })).toBeNull();
  });

  it('a closed board (archived project) shows the cards without any button', async () => {
    await open({ tab: 'pano', board: withBoard({ ...BOARD, state: 'closed' }, (tasks) => tasks.map((x) => ({ ...x, moves: [] }))), project: project({ status: 'archived' }) });
    expect(screen.getByText(T('tasks.closedNote'))).toBeInTheDocument();
    expect(within(column('status.todo')).queryAllByRole('button')).toEqual([]);
  });
});
