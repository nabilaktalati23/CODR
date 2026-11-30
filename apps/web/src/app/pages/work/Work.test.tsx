import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MyTask, ReviewItem, Session, TaskMove } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string, values: Record<string, string | number> = {}) => Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), MESSAGES.tr[key] ?? key);
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', role } } : COMPANY_OWNER);
const move = (to: TaskMove['to'], reasonRequired = false): TaskMove => ({ to, reasonRequired });
const mine = (id: string, title: string, over: Partial<MyTask> = {}): MyTask => ({
  id, title, status: 'todo', priority: 'medium', area: 'fe', statusChangedAt: '2026-11-07T10:00:00.000Z', returnedReason: null, module: { id: 'm-1', name: 'Çekirdek' },
  project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret' }, waitingFor: [], moves: [], ...over,
});
const MINE: MyTask[] = [
  mine('t-1', 'Giriş ekranı', { status: 'in_progress', priority: 'high', returnedReason: 'Test eksik', moves: [move('in_review'), move('todo')] }),
  mine('t-2', 'Parola sıfırlama', { waitingFor: ['Giriş ekranı'] }),
  mine('t-3', 'Ödeme', { project: { id: 'p-2', key: 'BRA', name: 'Bora Mobil' }, area: 'be', moves: [move('in_progress')] }),
  mine('t-4', 'Eski iş', { status: 'done' }),
];
const item = (id: string, title: string, over: Partial<ReviewItem> = {}): ReviewItem => ({
  id, title, acceptanceCriteria: `${title} kabul`, statusChangedAt: '2026-11-07T10:00:00.000Z', area: 'fe', priority: 'medium', module: { id: 'm-1', name: 'Çekirdek' },
  project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret' }, assignee: { id: 'u-3', name: 'Selin Demir' }, moves: [move('done'), move('in_progress', true)], ...over,
});
const QUEUE: ReviewItem[] = [item('t-1', 'Giriş ekranı'), item('t-2', 'Ödeme', { project: { id: 'p-2', key: 'BRA', name: 'Bora Mobil' }, assignee: null, statusChangedAt: '2026-11-07T12:00:00.000Z' })];

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function openAt(path: string, heading: string, role: Role, extra: Handlers) {
  const api = installFakeApi({ 'GET /auth/session': () => json(withToken(asRole(role))), ...extra });
  const view = renderApp(path);
  await screen.findByRole('heading', { level: 1, name: heading });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const act = (label: string, title: string) => screen.getByRole('button', { name: T('tasks.actionFor', { action: T(label), name: title }) });

describe('«Görevlerim» (TA-09)', () => {
  const open = (tasks: MyTask[] | (() => Response | Promise<Response>) = MINE, extra: Handlers = {}, role: Role = 'developer') =>
    openAt('/panel/gorevlerim', T('myTasks.title'), role, { 'GET /my/tasks': typeof tasks === 'function' ? tasks : () => json({ tasks }), ...extra });
  const names = () => within(screen.getByRole('table')).getAllByRole('rowheader').map((c) => c.textContent?.slice(0, 8));

  it('lists the tasks given to me across projects, with project, area, priority, state, why one came back and what one waits for', async () => {
    await open();
    expect(names()).toEqual(['Giriş ek', 'Parola s', 'Ödeme', 'Eski iş']);
    const first = screen.getByRole('rowheader', { name: /^Giriş ekranı/ }).closest('tr')!;
    expect(within(first).getByText(/ATL · Atlas E-Ticaret/)).toBeInTheDocument();
    expect(within(first).getByText(T('tasks.returned', { reason: 'Test eksik' }))).toBeInTheDocument();
    expect(within(first).getByText(T('status.inProgress'))).toBeInTheDocument();
    expect(within(screen.getByRole('rowheader', { name: /^Parola/ }).closest('tr')!).getByText(T('editor.needs', { names: 'Giriş ekranı' }))).toBeInTheDocument();
    expect(document.title).toBe(`${T('myTasks.title')} — CODR`);
  });

  it('every title opens the task\'s own page in its project', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Ödeme' })).toHaveAttribute('href', '/panel/projeler/p-2/gorevler/t-3');
  });

  it('shows exactly the moves the server listed: a task that waits for another, and a finished one, have none', async () => {
    await open();
    const row = (title: RegExp) => screen.getByRole('rowheader', { name: title }).closest('tr')!;
    expect(within(row(/^Giriş/)).getAllByRole('button').map((b) => b.textContent)).toEqual([T('tasks.submit'), T('tasks.putBack')]);
    expect(within(row(/^Ödeme/)).getAllByRole('button').map((b) => b.textContent)).toEqual([T('tasks.start')]);
    expect(within(row(/^Parola/)).queryAllByRole('button')).toEqual([]);
    expect(within(row(/^Eski/)).queryAllByRole('button')).toEqual([]);
  });

  it('a move is sent to the right project, then the list is read again and shows the new state', async () => {
    const user = userEvent.setup();
    let n = 0;
    const after = MINE.map((x) => (x.id === 't-3' ? { ...x, status: 'in_progress' as const, moves: [move('in_review'), move('todo')] } : x));
    const { api } = await open(() => json({ tasks: ++n === 1 ? MINE : after }), { 'POST /projects/p-2/tasks/t-3/status': () => json({ board: { state: 'open', tasks: [] } }) });
    await user.click(act('tasks.start', 'Ödeme'));
    await waitFor(() => expect(within(screen.getByRole('rowheader', { name: /^Ödeme/ }).closest('tr')!).getByText(T('status.inProgress'))).toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-2/tasks/t-3/status')[0]!.body).toEqual({ to: 'in_progress' });
    expect(calls(api, 'GET /my/tasks')).toHaveLength(2);
    expect(screen.getByText(T('tasks.moved', { name: 'Ödeme', status: T('status.inProgress') }))).toBeInTheDocument();
  });

  it('filters by status and by project', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText(T('tasks.filterStatus')), T('status.done'));
    expect(names()).toEqual(['Eski iş']);
    await user.selectOptions(screen.getByLabelText(T('tasks.filterStatus')), T('tasks.filterAll'));
    await user.selectOptions(screen.getByLabelText(T('myTasks.filterProject')), 'BRA · Bora Mobil');
    expect(names()).toEqual(['Ödeme']);
    await user.selectOptions(screen.getByLabelText(T('tasks.filterStatus')), T('status.inReview'));
    expect(screen.getByText(T('myTasks.emptyFiltered'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says so when no task is given to me; a failed load is one alert without the server text', async () => {
    await open([]);
    expect(screen.getByText(T('myTasks.empty'))).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open(() => apiError(500, 'internal_error')).catch(() => undefined);
    const alert = await alertText();
    expect(alert).toHaveTextContent(T('overview.loadFailed'));
    expect(alert).not.toHaveTextContent(/internal|server says/);
  });

  it('a refused move is explained and the list stays as it was', async () => {
    const user = userEvent.setup();
    await open(MINE, { 'POST /projects/p-2/tasks/t-3/status': () => apiError(400, 'validation_failed', { fields: [{ field: 'to', code: 'dependency_not_done' }] }) });
    await user.click(act('tasks.start', 'Ödeme'));
    expect(await alertText()).toHaveTextContent(T('tasks.errDependency'));
    expect(within(screen.getByRole('rowheader', { name: /^Ödeme/ }).closest('tr')!).getByText(T('status.todo'))).toBeInTheDocument();
  });
});

describe('«İnceleme» — the manager\'s review queue (TA-10, TA-11)', () => {
  const open = (items: ReviewItem[] | (() => Response | Promise<Response>) = QUEUE, extra: Handlers = {}, role: Role = 'pm') =>
    openAt('/panel/inceleme', T('review.title'), role, { 'GET /review-queue': typeof items === 'function' ? items : () => json({ items }), ...extra });
  const titles = () => within(screen.getByRole('region', { name: T('review.caption') })).getAllByRole('listitem').map((li) => li.querySelector('a')?.textContent);

  it('lists what waits, in the order the server sends (oldest first), with project, module, who, since when and the criteria on demand', async () => {
    await open();
    expect(titles()).toEqual(['Giriş ekranı', 'Ödeme']);
    const queue = within(screen.getByRole('region', { name: T('review.caption') })).getAllByRole('listitem');
    const first = queue[0]!;
    expect(first).toHaveTextContent('ATL · Atlas E-Ticaret · Çekirdek');
    expect(first).toHaveTextContent(T('review.by', { name: 'Selin Demir' }));
    expect(within(first).getByText('Giriş ekranı kabul')).not.toBeVisible();
    expect(queue[1]).toHaveTextContent(T('editor.unassigned'));
    expect(document.title).toBe(`${T('review.title')} — CODR`);
  });

  it('each item opens the task\'s own page', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Ödeme' })).toHaveAttribute('href', '/panel/projeler/p-2/gorevler/t-2');
  });

  it('approving asks first; confirming sends «done» to the right project and the item leaves the queue', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { api } = await open(() => json({ items: ++n === 1 ? QUEUE : [QUEUE[1]!] }), { 'POST /projects/p-1/tasks/t-1/status': () => json({ board: { state: 'open', tasks: [] } }) });
    await user.click(act('tasks.approve', 'Giriş ekranı'));
    const dialog = await screen.findByRole('alertdialog');
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/status')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: T('tasks.approve') }));
    await waitFor(() => expect(titles()).toEqual(['Ödeme']));
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/status')[0]!.body).toEqual({ to: 'done' });
  });

  it('sending back needs a reason; with one it is sent and the item leaves the queue', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { api } = await open(() => json({ items: ++n === 1 ? QUEUE : [QUEUE[0]!] }), { 'POST /projects/p-2/tasks/t-2/status': () => json({ board: { state: 'open', tasks: [] } }) });
    await user.click(act('tasks.sendBack', 'Ödeme'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: T('tasks.sendBack') }));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(calls(api, 'POST /projects/p-2/tasks/t-2/status')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(new RegExp(`^${T('tasks.fieldReason')}`)), 'Eksik');
    await user.click(within(dialog).getByRole('button', { name: T('tasks.sendBack') }));
    await waitFor(() => expect(titles()).toEqual(['Giriş ekranı']));
    expect(calls(api, 'POST /projects/p-2/tasks/t-2/status')[0]!.body).toEqual({ to: 'in_progress', reason: 'Eksik' });
  });

  it('an empty queue says so', async () => {
    await open([]);
    expect(screen.getByText(T('review.empty'))).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: T('review.emptyTitle') })).toBeInTheDocument();
  });

  it('a person who may not review (the server answers 403) gets one plain sentence, not an error', async () => {
    await open(() => apiError(403, 'forbidden'), {}, 'developer');
    expect(screen.getByRole('heading', { level: 1, name: T('state.forbiddenTitle') })).toBeInTheDocument();
    expect(screen.getByText(T('state.forbiddenCode'))).toBeInTheDocument();
    expect(screen.getByText(T('review.noAccess'))).toBeInTheDocument();
    expect(screen.queryAllByRole('alert').some((a) => a.textContent?.trim())).toBe(false);
  });

  it('a failed load is one alert without the server text', async () => {
    await open(() => apiError(500, 'internal_error')).catch(() => undefined);
    const alert = await alertText();
    expect(alert).not.toHaveTextContent(/internal|server says/);
  });
});

describe('the menu (D-35, D-36)', () => {
  const links = (role: Role) =>
    openAt('/panel/gorevlerim', T('myTasks.title'), role, { 'GET /my/tasks': () => json({ tasks: [] }) }).then(() => within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getAllByRole('link').map((a) => a.textContent).filter((text) => text !== 'CODR'));

  it('everybody has «Görevlerim»; only the Owner/Admin and PMs have «İnceleme» (and «Müşteriler»)', async () => {
    // Phase 1 (walkthrough sidebar): a developer's menu is Work only (no «Ekip»/«Ayarlar» links); managers get a «Kayıtlar» group
    expect(await links('developer')).toEqual([T('shell.overview'), T('member.navMyTasks'), T('member.navProjects')]);
    removeFakeApi();
    document.body.innerHTML = '';
    expect(await links('pm')).toEqual([T('shell.overview'), T('member.navProjects'), T('member.navMyTasks'), T('member.navReview'), T('member.navClients'), T('member.navTeam')]);
    removeFakeApi();
    document.body.innerHTML = '';
    expect(await links('owner')).toEqual([T('shell.overview'), T('member.navProjects'), T('member.navMyTasks'), T('member.navReview'), T('member.navClients'), T('member.navTeam')]);
  });

  it('the current place is marked and named in the breadcrumb', async () => {
    await openAt('/panel/inceleme', T('review.title'), 'owner', { 'GET /review-queue': () => json({ items: [] }) });
    expect(within(screen.getByRole('navigation', { name: T('shell.mainNav') })).getByRole('link', { name: T('member.navReview') })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: T('shell.breadcrumb') })).toHaveTextContent(`Atlas›${T('review.title')}`);
  });
});
