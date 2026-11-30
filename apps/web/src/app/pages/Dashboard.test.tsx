import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MyTask, Period, ReviewItem, Session, WorkOverview } from '../../api';
import { MESSAGES } from '../../i18n/messages';
import { translate } from '../../i18n/translate';
import { COMPANY_OWNER, EMPTY_OVERVIEW, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/renderApp';

const T = (key: string, values: Record<string, string | number> = {}) => Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), MESSAGES.tr[key] ?? key);
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', name: role === 'developer' ? 'Selin Demir' : 'Elif Kaya', role } } : COMPANY_OWNER);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const OVERVIEW: WorkOverview = {
  ...EMPTY_OVERVIEW,
  projects: { active: 3, overdue: 1 },
  tasks: { total: 48, todo: 20, inProgress: 8, inReview: 5, done: 15, percent: 31 },
  areas: [
    { area: 'fe', total: 20, done: 10, percent: 50 },
    { area: 'be', total: 20, done: 5, percent: 25 },
    { area: 'db', total: 8, done: 0, percent: 0 },
    { area: 'ts', total: 0, done: 0, percent: null },
  ],
  review: { waiting: 7, oldestSince: ago(2 * 24 * 60) },
  overdue: [{ id: 'p-2', key: 'LAL', name: 'Lale Mobilya', dueDate: '2026-10-01', openTasks: 3 }],
  health: [
    { id: 'p-2', key: 'LAL', name: 'Lale Mobilya', client: 'Lale A.Ş.', done: 3, total: 10, percent: 30, dueDate: '2026-10-01', overdue: true },
    { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', client: null, done: 12, total: 30, percent: 40, dueDate: null, overdue: false },
  ],
  activity: [
    { id: 'e-1', kind: 'status', at: ago(30), actor: { id: 'u-3', name: 'Selin Demir' }, task: { id: 't-1', title: 'Giriş ekranı' }, project: { id: 'p-1', key: 'ATL' }, from: 'in_progress', to: 'in_review', fileAdded: null },
    { id: 'e-2', kind: 'comment', at: ago(120), actor: { id: 'u-2', name: 'Mert Aydın' }, task: { id: 't-2', title: 'Ödeme' }, project: { id: 'p-1', key: 'ATL' }, from: null, to: null, fileAdded: null },
    { id: 'e-3', kind: 'attachment', at: ago(300), actor: { id: 'u-3', name: 'Selin Demir' }, task: { id: 't-1', title: 'Giriş ekranı' }, project: { id: 'p-1', key: 'ATL' }, from: null, to: null, fileAdded: true },
    { id: 'e-4', kind: 'attachment', at: ago(2000), actor: { id: 'u-2', name: 'Mert Aydın' }, task: { id: 't-1', title: 'Giriş ekranı' }, project: { id: 'p-1', key: 'ATL' }, from: null, to: null, fileAdded: false },
  ],
  mine: { open: 4, inReview: 1, returned: 1 },
};
const item = (id: string, title: string, over: Partial<ReviewItem> = {}): ReviewItem => ({
  id, title, acceptanceCriteria: null, statusChangedAt: ago(26 * 60), area: 'fe', priority: 'medium', module: { id: 'm-1', name: 'Çekirdek' },
  project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret' }, assignee: { id: 'u-3', name: 'Selin Demir' }, moves: [], ...over,
});
const mine = (id: string, title: string, over: Partial<MyTask> = {}): MyTask => ({
  id, title, status: 'todo', priority: 'medium', area: 'be', statusChangedAt: ago(60), returnedReason: null, module: { id: 'm-1', name: 'Çekirdek' },
  project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret' }, waitingFor: [], moves: [], ...over,
});

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
const SIZE = { day: 24, week: 7, month: 30 } as const;
/** the server's answer for a period: `counts` fill the newest buckets (oldest first), the rest are 0 */
const buckets = (period: Period, counts: number[]) => {
  const rows = Array.from({ length: SIZE[period] }, (_, i) => ({ at: new Date(Date.UTC(2026, 10, 8, 12) - (SIZE[period] - 1 - i) * (period === 'day' ? 3_600_000 : 86_400_000)).toISOString(), approved: 0 }));
  counts.forEach((n, i) => (rows[rows.length - counts.length + i]!.approved = n));
  return { period, total: counts.reduce((a, b) => a + b, 0), buckets: rows };
};
async function open(role: Role, extra: Handlers = {}) {
  const api = installFakeApi({ 'GET /auth/session': () => json(withToken(asRole(role))), 'GET /overview': () => json(OVERVIEW), 'GET /overview/approvals': (r) => json(buckets(r.query.get('period') as Period, [])), ...extra });
  const view = renderApp('/panel');
  await screen.findByRole('heading', { level: 1, name: /^Merhaba / });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const card = (label: string) => screen.getByRole('heading', { level: 2, name: T(label) }).closest('section, article, div') as HTMLElement;

describe('«Genel Bakış» of the Owner/Admin and the PM (the approved walkthrough\'s manager page)', () => {
  const queue = [item('t-1', 'Giriş ekranı'), item('t-2', 'Ödeme', { project: { id: 'p-2', key: 'LAL', name: 'Lale Mobilya' }, assignee: null, statusChangedAt: ago(5 * 60) })];

  it.each(['owner', 'pm'] as const)('%s: the greeting counts what waits for review, the date line names the company', async (role) => {
    await open(role, { 'GET /review-queue': () => json({ items: queue }) });
    expect(screen.getByRole('heading', { level: 1, name: T('dash.greetReview', { name: 'Elif Kaya', count: 7 }) })).toBeInTheDocument();
    expect(screen.getByText(/· Atlas/)).toBeInTheDocument();
    expect(document.title).toBe(`${T('shell.overview')} — CODR`);
  });

  it('shows the four key figures with their notes, all from the server', async () => {
    await open('owner', { 'GET /review-queue': () => json({ items: queue }) });
    expect(within(card('dash.kpiProjects')).getByText('3')).toBeInTheDocument();
    expect(within(card('dash.kpiProjects')).getByText(T('dash.kpiProjectsNote', { count: 1 }))).toBeInTheDocument();
    expect(within(card('dash.kpiReview')).getByText('7')).toBeInTheDocument();
    expect(within(card('dash.kpiReview')).getByText('en eskisi 2 gün bekliyor')).toBeInTheDocument();
    expect(within(card('dash.kpiProgress')).getByText('%31')).toBeInTheDocument();
    expect(within(card('dash.kpiProgress')).getByText(T('dash.kpiProgressNote', { done: 15, total: 48 }))).toBeInTheDocument();
    expect(within(card('dash.kpiOverdue')).getByText('1')).toBeInTheDocument();
    expect(within(card('dash.kpiOverdue')).getByText(T('dash.kpiOverdueNote'))).toBeInTheDocument();
  });

  it('says plainly when nothing is late and nothing waits', async () => {
    await open('pm', { 'GET /overview': () => json({ ...OVERVIEW, projects: { active: 2, overdue: 0 }, review: { waiting: 0, oldestSince: null } }) });
    expect(screen.getByRole('heading', { level: 1, name: T('dash.greetReviewNone', { name: 'Elif Kaya' }) })).toBeInTheDocument();
    expect(within(card('dash.kpiProjects')).getByText(T('dash.kpiProjectsNoteOk'))).toBeInTheDocument();
    expect(within(card('dash.kpiReview')).getByText(T('dash.kpiReviewNoteNone'))).toBeInTheDocument();
    expect(within(card('dash.kpiOverdue')).getByText(T('dash.kpiOverdueNone'))).toBeInTheDocument();
  });

  it('the review queue lists the oldest first as the server sends it, each with a link and an «İncele» button for that task', async () => {
    await open('owner', { 'GET /review-queue': () => json({ items: queue }) });
    const table = screen.getByRole('table', { name: T('dash.queueTitle') });
    expect(within(table).getAllByRole('rowheader').map((c) => c.querySelector('a')?.textContent)).toEqual(['Giriş ekranı', 'Ödeme']);
    expect(within(table).getByRole('link', { name: 'Ödeme' })).toHaveAttribute('href', '/panel/projeler/p-2/gorevler/t-2');
    expect(within(table).getByRole('link', { name: T('dash.openFor', { name: 'Giriş ekranı' }) })).toHaveAttribute('href', '/panel/projeler/p-1/gorevler/t-1');
    expect(within(table).getByText('Selin Demir')).toBeInTheDocument();
    expect(within(table).getByText(T('editor.unassigned'))).toBeInTheDocument();
    expect(within(table).getByText('1 gün')).toBeInTheDocument();
    expect(within(table).getByText('5 sa.')).toBeInTheDocument();
  });

  it('when more than the shown five wait, a link leads to the whole queue', async () => {
    await open('owner', { 'GET /review-queue': () => json({ items: Array.from({ length: 9 }, (_, i) => item(`t-${i}`, `Görev ${i}`)) }) });
    expect(within(screen.getByRole('table', { name: T('dash.queueTitle') })).getAllByRole('rowheader')).toHaveLength(5);
    expect(screen.getByRole('link', { name: `${T('dash.viewAll')} (7)` })).toHaveAttribute('href', '/panel/inceleme');
  });

  it('project health: each project with its own progress bar and approved count; a late one is marked in words', async () => {
    await open('owner', { 'GET /review-queue': () => json({ items: [] }) });
    const table = screen.getByRole('table', { name: T('dash.healthTitle') });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole('link', { name: 'Lale Mobilya' })).toHaveAttribute('href', '/panel/projeler/p-2');
    expect(within(rows[0]!).getByText('Lale A.Ş.')).toBeInTheDocument();
    expect(within(rows[0]!).getByRole('progressbar', { name: T('dash.progressFor', { name: 'Lale Mobilya' }) })).toHaveAttribute('aria-valuenow', '30');
    expect(within(rows[0]!).getByText('3/10')).toBeInTheDocument();
    expect(within(rows[0]!).getByText(T('dash.late'))).toBeInTheDocument();
    expect(within(rows[1]!).getByText(T('dash.noDue'))).toBeInTheDocument();
    expect(within(rows[1]!).getByText('ATL')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText(T('dash.late'))).toBeNull();
  });

  it('technical progress: the four areas with their own approved counts; an area with no task says so instead of showing a bar', async () => {
    await open('owner', { 'GET /review-queue': () => json({ items: [] }) });
    const panel = screen.getByRole('region', { name: T('dash.areasTitle') });
    expect(within(panel).getByText(T('dash.areaLine', { done: 10, total: 20, percent: '%50' }))).toBeInTheDocument();
    expect(within(panel).getByRole('progressbar', { name: T('area.be') })).toHaveAttribute('aria-valuenow', '25');
    expect(within(panel).getByRole('progressbar', { name: T('area.db') })).toHaveAttribute('aria-valuenow', '0');
    expect(within(panel).queryByRole('progressbar', { name: T('area.ts') })).toBeNull();
    expect(within(panel).getByText(T('dash.areaNone'))).toBeInTheDocument();
    expect(within(panel).getByText(T('dash.areasNote'))).toBeInTheDocument();
  });

  it('recent activity: a move, a comment, a file added and a file removed, each a sentence linking to its task', async () => {
    await open('owner', { 'GET /review-queue': () => json({ items: [] }) });
    const panel = screen.getByRole('region', { name: T('dash.activityTitle') });
    expect(within(panel).getByRole('link', { name: T('dash.actMove', { name: 'Selin Demir', task: 'Giriş ekranı', to: T('status.inReview') }) })).toHaveAttribute('href', '/panel/projeler/p-1/gorevler/t-1');
    expect(within(panel).getByText(T('dash.actComment', { name: 'Mert Aydın', task: 'Ödeme' }))).toBeInTheDocument();
    expect(within(panel).getByText(T('dash.actAdded', { name: 'Selin Demir', task: 'Giriş ekranı' }))).toBeInTheDocument();
    expect(within(panel).getByText(T('dash.actRemoved', { name: 'Mert Aydın', task: 'Giriş ekranı' }))).toBeInTheDocument();
  });

  it('«Yeni Proje» opens the creation dialog of the projects list', async () => {
    await open('pm', { 'GET /review-queue': () => json({ items: [] }) });
    expect(screen.getByRole('link', { name: T('projects.new') })).toHaveAttribute('href', '/panel/projeler?yeni=1');
  });

  it('a failed figures request is one honest alert (never the server\'s words); a failed queue does not hide the rest', async () => {
    await open('owner', { 'GET /review-queue': () => apiError(500, 'internal_error') });
    expect(await screen.findByText(T('overview.loadFailed'))).toBeInTheDocument();
    expect(screen.getByRole('table', { name: T('dash.healthTitle') })).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    installFakeApi({ 'GET /auth/session': () => json(withToken(asRole('owner'))), 'GET /overview': () => apiError(500, 'internal_error') });
    renderApp('/panel');
    const alert = (await screen.findByText(T('overview.loadFailed'))).closest('[role=alert]');
    expect(alert).not.toBeNull();
    expect(alert).not.toHaveTextContent(/internal/);
  });
});

describe('«Genel Bakış» of a developer', () => {
  const open_ = (tasks: MyTask[]) => open('developer', { 'GET /my/tasks': () => json({ tasks }) });

  it('greets with the number of open tasks and shows his three figures', async () => {
    await open_([]);
    expect(screen.getByRole('heading', { level: 1, name: T('dash.greetDev', { name: 'Selin Demir', count: 4 }) })).toBeInTheDocument();
    expect(within(card('dash.kpiOpen')).getByText('4')).toBeInTheDocument();
    expect(within(card('dash.kpiMyReview')).getByText('1')).toBeInTheDocument();
    expect(within(card('dash.kpiReturned')).getByText('1')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: T('dash.kpiProjects') })).toBeNull(); // no manager's figures
    expect(screen.queryByText(T('dash.queueTitle'))).toBeNull();
  });

  it('what came back is shown first with the manager\'s reason, then the other open tasks; finished ones are not listed', async () => {
    await open_([
      mine('t-1', 'Parola sıfırlama'),
      mine('t-2', 'Giriş ekranı', { status: 'in_progress', returnedReason: 'Test eksik' }),
      mine('t-3', 'Eski iş', { status: 'done' }),
    ]);
    const returned = screen.getByRole('region', { name: T('dash.returnedTitle') });
    expect(within(returned).getByRole('link', { name: 'Giriş ekranı' })).toHaveAttribute('href', '/panel/projeler/p-1/gorevler/t-2');
    expect(within(returned).getByText(T('tasks.returned', { reason: 'Test eksik' }))).toBeInTheDocument();
    const list = within(screen.getByRole('table', { name: T('dash.myTitle') })).getAllByRole('rowheader').map((c) => c.querySelector('a')?.textContent);
    expect(list).toEqual(['Giriş ekranı', 'Parola sıfırlama']);
    expect(screen.getByRole('link', { name: T('dash.viewMine') })).toHaveAttribute('href', '/panel/gorevlerim');
  });

  it('with nothing sent back there is no «sent back» panel; with no open task it says so', async () => {
    await open_([]);
    expect(screen.queryByRole('region', { name: T('dash.returnedTitle') })).toBeNull();
    expect(screen.getByText(T('dash.myNone'))).toBeInTheDocument();
  });

  it('shows the recent activity too', async () => {
    await open_([]);
    expect(within(screen.getByRole('region', { name: T('dash.activityTitle') })).getAllByRole('listitem')).toHaveLength(4);
  });
});

describe('the same page in English and Arabic', () => {
  it('speaks English (greeting, figures) and turns the layout right-to-left in Arabic', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    await open('owner', { 'GET /review-queue': () => json({ items: [] }) });
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: translate('en', 'dash.greetReview', { name: 'Elif Kaya', count: 7 }) })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: MESSAGES.en['dash.kpiProgress'] })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('heading', { level: 2, name: MESSAGES.ar['dash.kpiProgress'] })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});

describe('the two charts (drawn only from the counts the server sends)', () => {
  const panel = (key: string) => document.querySelector(`[aria-labelledby="${screen.getByRole('heading', { level: 2, name: T(key) }).id}"]`) as HTMLElement;

  it('the status ring names every status with its real count and the total', async () => {
    await open('owner'); // OVERVIEW: 20 todo, 8 in progress, 5 in review, 15 done of 48
    const donut = panel('dash.chartStatusTitle');
    expect(within(donut).getByRole('img', { name: T('dash.chartStatusAlt', { count: 48 }) })).toBeInTheDocument();
    for (const [label, n] of [['status.todo', '20'], ['status.inProgress', '8'], ['status.inReview', '5'], ['status.done', '15']] as const) {
      expect(within(within(donut).getByText(T(label)).closest('li') as HTMLElement).getByText(n)).toBeInTheDocument();
    }
  });

  it('the status ring says so when there are no tasks, instead of drawing an empty ring', async () => {
    await open('owner', { 'GET /overview': () => json({ ...OVERVIEW, tasks: { total: 0, todo: 0, inProgress: 0, inReview: 0, done: 0, percent: null } }) });
    expect(within(panel('dash.chartStatusTitle')).getByText(T('dash.chartStatusNone'))).toBeInTheDocument();
    expect(within(panel('dash.chartStatusTitle')).queryByRole('img')).not.toBeInTheDocument();
  });

  it('the approvals area starts on «Hafta», is labelled with the real total and keeps every bucket in a table for screen readers', async () => {
    await open('owner', { 'GET /overview/approvals': (r) => json(buckets(r.query.get('period') as Period, [1, 0, 2, 3])) });
    const area = panel('dash.chartApprovalsTitle');
    expect(within(area).getByRole('button', { name: T('dash.periodWeek') })).toHaveAttribute('aria-pressed', 'true');
    expect(await within(area).findByRole('img', { name: T('dash.chartApprovalsAlt', { range: T('dash.rangeWeek'), count: 6 }) })).toBeInTheDocument();
    expect(within(area).getAllByRole('row')).toHaveLength(7);
    expect(within(area).getByText(T('dash.chartPeak', { count: 3 }))).toBeInTheDocument();
  });

  it('says so when nothing was approved in the period', async () => {
    await open('owner');
    const area = panel('dash.chartApprovalsTitle');
    expect(await within(area).findByText(T('dash.chartApprovalsNone', { range: T('dash.rangeWeek') }))).toBeInTheDocument();
    expect(within(area).queryByRole('img')).not.toBeInTheDocument();
  });

  it('the filter asks the server for the chosen period and redraws only that panel (day = 24 hourly buckets, month = 30)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    const { api } = await open('owner', { 'GET /overview/approvals': (r) => json(buckets(r.query.get('period') as Period, [2, 5])) });
    const area = panel('dash.chartApprovalsTitle');
    await within(area).findByRole('img');
    const overviewCalls = api.count('GET /overview');

    await user.click(within(area).getByRole('button', { name: T('dash.periodDay') }));
    expect(await within(area).findByRole('img', { name: T('dash.chartApprovalsAlt', { range: T('dash.rangeDay'), count: 7 }) })).toBeInTheDocument();
    expect(within(area).getAllByRole('row')).toHaveLength(24);
    expect(within(area).getByRole('button', { name: T('dash.periodDay') })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(area).getByRole('button', { name: T('dash.periodMonth') }));
    expect(await within(area).findByRole('img', { name: T('dash.chartApprovalsAlt', { range: T('dash.rangeMonth'), count: 7 }) })).toBeInTheDocument();
    expect(within(area).getAllByRole('row')).toHaveLength(30);

    expect(api.calls.filter((c) => c.path === '/overview/approvals').map((c) => c.query.get('period'))).toEqual(['week', 'day', 'month']);
    expect(api.count('GET /overview')).toBe(overviewCalls); // the rest of the page was not reloaded
  });

  it('a failed load shows a message instead of a chart', async () => {
    await open('owner', { 'GET /overview/approvals': () => apiError(500, 'internal_error') });
    expect(await within(panel('dash.chartApprovalsTitle')).findByRole('alert')).toHaveTextContent(T('dash.chartApprovalsFailed'));
  });
});

describe('the weekly trend on «Genel ilerleme» (real counts only)', () => {
  const week = (approved: number, approvedBefore: number) => ({ 'GET /overview': () => json({ ...OVERVIEW, week: { approved, approvedBefore } }) });
  const trend = (text: string) => within(card('dash.kpiProgress')).getByText((_, el) => el?.tagName === 'P' && (el.textContent ?? '').includes(text));

  it('an increase shows ▲ with the signed difference, a drop ▼, equal weeks say so', async () => {
    await open('owner', week(5, 2));
    expect(trend('+3').textContent).toContain('▲');
    expect(trend('+3').textContent).toContain(T('dash.kpiWeek', { count: 5, delta: '+3' }));
    expect(trend('+3')).toHaveAttribute('data-direction', 'up');
  });

  it('in Arabic the signed figure is isolated left-to-right (LRI…PDI), so «+3» keeps its sign in front instead of showing as «3+»', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    await open('owner', week(5, 2));
    await user.click(screen.getByRole('button', { name: 'العربية' }));
    await waitFor(() => expect(document.querySelector('p[data-direction="up"]')?.textContent).toContain('⁦+3⁩'));
    await user.click(screen.getByRole('button', { name: 'English' }));
    await waitFor(() => expect(document.querySelector('p[data-direction="up"]')?.textContent).toContain('+3'));
    expect(document.querySelector('p[data-direction="up"]')?.textContent).not.toMatch(/[⁦⁩]/); // English and Turkish are left as they were
  });

  it('a drop', async () => {
    await open('owner', week(1, 4));
    expect(trend('−3').textContent).toContain('▼');
    expect(trend('−3')).toHaveAttribute('data-direction', 'down');
  });

  it('the same count', async () => {
    await open('owner', week(2, 2));
    expect(trend(T('dash.kpiWeekSame'))).toHaveAttribute('data-direction', 'flat');
  });

  it('shows no trend at all when neither week had an approval (nothing to compare)', async () => {
    await open('owner', week(0, 0));
    expect(within(card('dash.kpiProgress')).queryByText(/▲|▼|■/)).not.toBeInTheDocument();
  });
});
