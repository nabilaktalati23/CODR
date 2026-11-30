import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeliveryView, ProjectDetail, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string, values: Record<string, string | number> = {}) => Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), MESSAGES.tr[key] ?? key);
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', role } } : COMPANY_OWNER);
const MERT = { id: 'u-2', name: 'Mert Aydın', email: 'm@atlas.example', role: 'pm' as const };
const project = (over: Partial<ProjectDetail> = {}): ProjectDetail => ({
  id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'active', client: null, manager: { id: 'u-2', name: 'Mert Aydın' }, teamSize: 1, dueDate: null, publishedAt: '2026-11-07T10:00:00.000Z', archivedAt: null,
  createdAt: '2026-11-01T09:00:00.000Z', description: null, createdBy: { id: 'u-1', name: 'Ayşe Tan' }, team: { manager: MERT, members: [] }, canManage: true, ...over,
});
const MODULES = [{ id: 'm-1', name: 'Ödeme' }, { id: 'm-2', name: 'Katalog' }];
const item = (id: string, title: string, over: Partial<DeliveryView['items'][number]> = {}): DeliveryView['items'][number] => ({
  id, kind: 'test', title, required: true, done: false, module: null, doneBy: null, doneAt: null, createdAt: '2026-11-08T08:00:00.000Z', ...over,
});
const view = (over: Partial<DeliveryView> = {}): DeliveryView => ({
  project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'active' },
  modules: MODULES,
  items: [],
  readiness: { ready: false, reasons: [], tasks: { total: 0, done: 0 }, requirements: { required: 0, requiredDone: 0 } },
  can: { edit: true },
  ...over,
});
/** 4 of 4 tasks approved, and a missing required item: «100 % of the tasks» but still not ready. */
const ALL_DONE_ONE_MISSING = view({
  items: [item('i-1', 'Test raporu', { done: true, doneBy: { id: 'u-2', name: 'Mert Aydın' }, doneAt: '2026-11-08T09:30:00.000Z', module: MODULES[0]! }), item('i-2', 'Devir belgesi', { kind: 'document' }), item('i-3', 'Logo dosyaları', { kind: 'file', required: false })],
  readiness: {
    ready: false,
    reasons: [{ code: 'item_missing', itemId: 'i-2', kind: 'document', title: 'Devir belgesi', moduleId: null }],
    tasks: { total: 4, done: 4 },
    requirements: { required: 2, requiredDone: 1 },
  },
});

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; delivery?: DeliveryView | (() => Response | Promise<Response>); project?: ProjectDetail; extra?: Handlers } = {}) {
  const { role = 'pm', delivery = ALL_DONE_ONE_MISSING, project: p = project(), extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /projects/p-1': () => json({ project: p }),
    'GET /projects/p-1/delivery': typeof delivery === 'function' ? delivery : () => json(delivery),
    ...extra,
  });
  const rendered = renderApp('/panel/projeler/p-1/teslimat');
  await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
  await screen.findByRole('heading', { level: 2, name: T('delivery.title') });
  return { api, ...rendered };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const statuses = () => screen.getAllByRole('status').map((e) => e.textContent);
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};

describe('«Teslimat Merkezi» (ST-09)', () => {
  it('is a tab of the project, reached by its address', async () => {
    await open();
    const nav = screen.getByRole('navigation', { name: T('hub.tabsLabel') });
    expect(within(nav).getByRole('link', { name: T('hub.tabDelivery') })).toHaveAttribute('aria-current', 'page');
  });

  it('every task approved is still «not ready» while a required item is missing, and the page names the missing item', async () => {
    await open();
    expect(screen.getByText(T('delivery.notReady'))).toBeInTheDocument();
    expect(screen.queryByText(T('delivery.ready'))).not.toBeInTheDocument();
    expect(screen.getByText(T('delivery.tasksSummary', { done: 4, total: 4 }))).toBeInTheDocument();
    expect(screen.getByText(T('delivery.reqSummary', { done: 1, total: 2 }))).toBeInTheDocument();
    expect(screen.getByText(T('delivery.notReadyNote'))).toBeInTheDocument();
    expect(screen.getByText(T('delivery.reasonMissing', { title: 'Devir belgesi', kind: T('delivery.kindDocument') }))).toBeInTheDocument();
  });

  it('names each unfinished module and says when no checklist exists', async () => {
    await open({
      delivery: view({
        readiness: {
          ready: false,
          reasons: [{ code: 'tasks_open', moduleId: 'm-1', moduleName: 'Ödeme', open: 2, total: 5 }, { code: 'no_checklist' }],
          tasks: { total: 5, done: 3 },
          requirements: { required: 0, requiredDone: 0 },
        },
      }),
    });
    expect(screen.getByText(T('delivery.reasonTasksOpen', { module: 'Ödeme', open: 2, total: 5 }))).toBeInTheDocument();
    expect(screen.getByText(T('delivery.reasonNoChecklist'))).toBeInTheDocument();
    expect(screen.getByText(T('delivery.empty'))).toBeInTheDocument();
  });

  it('shows «ready» with no list of reasons only when the server says so', async () => {
    await open({ delivery: view({ items: [item('i-1', 'Test raporu', { done: true, doneBy: { id: 'u-2', name: 'Mert Aydın' }, doneAt: '2026-11-08T09:30:00.000Z' })], readiness: { ready: true, reasons: [], tasks: { total: 4, done: 4 }, requirements: { required: 1, requiredDone: 1 } } }) });
    expect(screen.getByText(T('delivery.ready'))).toBeInTheDocument();
    expect(screen.getByText(T('delivery.readyNote'))).toBeInTheDocument();
    expect(screen.queryByText(T('delivery.reasonsTitle'))).not.toBeInTheDocument();
  });

  it('lists every item with its kind, whether it is required, its module, and who ticked it and when', async () => {
    await open();
    const rows = screen.getAllByRole('listitem').filter((li) => li.querySelector('input[type="checkbox"]'));
    const first = rows.find((li) => within(li).queryByText('Test raporu'))!;
    expect(within(first).getByRole('checkbox', { name: 'Test raporu' })).toBeChecked();
    expect(within(first).getByText('Ödeme')).toBeInTheDocument();
    expect(within(first).getByText(T('delivery.required'))).toBeInTheDocument();
    expect(within(first).getByText(/Mert Aydın/)).toBeInTheDocument();
    const optional = rows.find((li) => within(li).queryByText('Logo dosyaları'))!;
    expect(within(optional).getByText(T('delivery.optional'))).toBeInTheDocument();
    expect(within(optional).getByText(T('delivery.wholeProject'))).toBeInTheDocument();
    expect(within(optional).getByRole('checkbox', { name: 'Logo dosyaları' })).not.toBeChecked();
  });

  it('the manager ticks an item: one PATCH, and the page shows the server’s new answer', async () => {
    const user = userEvent.setup();
    const ticked = view({
      items: [item('i-1', 'Test raporu', { done: true, doneBy: { id: 'u-2', name: 'Mert Aydın' }, doneAt: '2026-11-08T09:30:00.000Z' }), item('i-2', 'Devir belgesi', { kind: 'document', done: true, doneBy: { id: 'u-2', name: 'Mert Aydın' }, doneAt: '2026-11-08T10:00:00.000Z' })],
      readiness: { ready: true, reasons: [], tasks: { total: 4, done: 4 }, requirements: { required: 2, requiredDone: 2 } },
    });
    const { api } = await open({ extra: { 'PATCH /projects/p-1/delivery/items/i-2': () => json(ticked) } });
    await user.click(screen.getByRole('checkbox', { name: 'Devir belgesi' }));
    await waitFor(() => expect(screen.getByText(T('delivery.ready'))).toBeInTheDocument());
    expect(calls(api, 'PATCH /projects/p-1/delivery/items/i-2')[0]!.body).toEqual({ done: true });
    expect(statuses()).toContain(T('delivery.tickedMsg', { title: 'Devir belgesi' }));
    expect(screen.getByRole('checkbox', { name: 'Devir belgesi' })).toBeChecked();
  });

  it('adds an item (trimmed, with its kind, module and «required»), clears the form, and refuses an empty title without asking the server', async () => {
    const user = userEvent.setup();
    const after = view({ items: [item('i-9', 'Yük testi', { kind: 'test', module: MODULES[1]! })], readiness: { ready: false, reasons: [{ code: 'item_missing', itemId: 'i-9', kind: 'test', title: 'Yük testi', moduleId: 'm-2' }], tasks: { total: 1, done: 1 }, requirements: { required: 1, requiredDone: 0 } } });
    const { api } = await open({ delivery: view(), extra: { 'POST /projects/p-1/delivery/items': () => json(after, 201) } });
    const form = screen.getByRole('form', { name: T('delivery.addTitle') });
    await user.click(within(form).getByRole('button', { name: T('delivery.add') }));
    expect(calls(api, 'POST /projects/p-1/delivery/items')).toHaveLength(0);
    expect(within(form).getByText(T('auth.errors.required'))).toBeInTheDocument();
    await user.type(within(form).getByLabelText(new RegExp(`^${T('delivery.fieldTitle')}`)), '  Yük testi ');
    await user.selectOptions(within(form).getByLabelText(T('delivery.fieldModule')), 'Katalog');
    await user.click(within(form).getByRole('button', { name: T('delivery.add') }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Yük testi' })).toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/delivery/items')[0]!.body).toEqual({ kind: 'test', title: 'Yük testi', required: true, moduleId: 'm-2' });
    expect(statuses()).toContain(T('delivery.added'));
    expect(within(form).getByLabelText(new RegExp(`^${T('delivery.fieldTitle')}`))).toHaveValue('');
  });

  it('removes an item with its own button, named after the item', async () => {
    const user = userEvent.setup();
    const { api } = await open({ extra: { 'DELETE /projects/p-1/delivery/items/i-3': () => json(view({ items: ALL_DONE_ONE_MISSING.items.slice(0, 2), readiness: ALL_DONE_ONE_MISSING.readiness })) } });
    await user.click(screen.getByRole('button', { name: T('delivery.removeItem', { title: 'Logo dosyaları' }) }));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Logo dosyaları' })).not.toBeInTheDocument());
    expect(calls(api, 'DELETE /projects/p-1/delivery/items/i-3')).toHaveLength(1);
  });

  it('a developer reads the list but cannot change it: boxes disabled, no form, no delete, and the page says why', async () => {
    await open({ role: 'developer', delivery: { ...ALL_DONE_ONE_MISSING, can: { edit: false } } as DeliveryView });
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
    expect(screen.queryByRole('form', { name: T('delivery.addTitle') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('delivery.remove') })).not.toBeInTheDocument();
    expect(screen.getByText(T('delivery.noteManagerOnly'))).toBeInTheDocument();
  });

  it('an archived project is read-only with its own explanation', async () => {
    await open({ delivery: { ...ALL_DONE_ONE_MISSING, project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'archived' }, can: { edit: false } } as DeliveryView });
    expect(screen.getByText(T('delivery.noteClosed'))).toBeInTheDocument();
    expect(screen.queryByText(T('delivery.noteManagerOnly'))).not.toBeInTheDocument();
  });

  it('tells the person, in words, what the server refused', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'PATCH /projects/p-1/delivery/items/i-2': () => apiError(400, 'validation_failed', { fields: [{ field: 'project', code: 'checklist_closed' }] }) } });
    await user.click(screen.getByRole('checkbox', { name: 'Devir belgesi' }));
    expect(await alertText()).toHaveTextContent(T('delivery.errClosed'));
    expect(screen.getByRole('checkbox', { name: 'Devir belgesi' })).not.toBeChecked(); // nothing changed on the page
  });

  it('says so when the page cannot be loaded', async () => {
    installFakeApi({
      'GET /auth/session': () => json(withToken(asRole('pm'))),
      'GET /projects/p-1': () => json({ project: project() }),
      'GET /projects/p-1/delivery': () => apiError(500, 'internal'),
    });
    renderApp('/panel/projeler/p-1/teslimat');
    await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
    expect(await alertText()).toHaveTextContent(T('overview.loadFailed'));
  });
});
