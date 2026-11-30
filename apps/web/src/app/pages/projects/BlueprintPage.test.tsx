import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BlueprintDetail, BlueprintSummary, Plan, ProjectDetail, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeApi, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string) => MESSAGES.tr[key] ?? key;
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', role } } : COMPANY_OWNER);
const PROJECT: ProjectDetail = {
  id: 'p-1',
  key: 'ATL',
  name: 'Atlas E-Ticaret',
  status: 'draft',
  client: null,
  manager: { id: 'u-2', name: 'Mert Aydın' },
  teamSize: 1,
  dueDate: null,
  publishedAt: null,
  archivedAt: null,
  createdAt: '2026-11-01T09:00:00.000Z',
  description: null,
  createdBy: { id: 'u-1', name: 'Ayşe Tan' },
  team: { manager: { id: 'u-2', name: 'Mert Aydın', email: 'm@atlas.example', role: 'pm' }, members: [] },
  canManage: true,
};
const EMPTY: Plan = { modules: [], taskCount: 0, version: null };
const CATALOGUE: BlueprintSummary[] = [
  { key: 'website', name: 'Kurumsal web sitesi', description: 'Tanıtım sitesi.', moduleCount: 4, taskCount: 12, modules: [] },
  { key: 'ecommerce', name: 'E-ticaret sitesi', description: 'Online mağaza.', moduleCount: 5, taskCount: 15, modules: [] },
  { key: 'dashboard', name: 'Yönetim paneli', description: 'İç panel.', moduleCount: 4, taskCount: 12, modules: [] },
];
const DETAIL: BlueprintDetail = {
  key: 'ecommerce',
  name: 'E-ticaret sitesi',
  description: 'Online mağaza.',
  moduleCount: 2,
  taskCount: 3,
  modules: [
    { key: 'catalog', name: 'Ürün kataloğu', description: 'Ürünler.', tasks: [{ key: 'model', title: 'Ürün veri modeli', area: 'db', priority: 'high', acceptanceCriteria: 'Geçiş betiği çalışıyor.' }, { key: 'list', title: 'Ürün listesi', area: 'fe', priority: 'medium', acceptanceCriteria: 'Liste tasarıma uygun.' }] },
    { key: 'checkout', name: 'Sepet ve ödeme', description: 'Ödeme.', tasks: [{ key: 'pay', title: 'Ödeme entegrasyonu', area: 'be', priority: 'low', acceptanceCriteria: 'Test ödemesi geçiyor.' }] },
  ],
};
const APPLIED: Plan = {
  modules: [
    { id: 'm-1', key: 'ecommerce/catalog', name: 'Ürün kataloğu', description: null, position: 0, tasks: [{ id: 't-1', title: 'Ürün veri modeli', description: null, priority: 'high', area: 'db', acceptanceCriteria: 'x', position: 0, assignee: null, dependsOn: [] }] },
  ],
  taskCount: 1,
  version: null,
};

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; project?: ProjectDetail | (() => Response | Promise<Response>); plan?: Plan; extra?: Handlers } = {}) {
  const { role = 'pm', project = PROJECT, plan = EMPTY, extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /projects/p-1': typeof project === 'function' ? project : () => json({ project }),
    'GET /projects/p-1/plan': () => json({ plan }),
    'GET /blueprints': () => json({ blueprints: CATALOGUE }),
    'GET /blueprints/ecommerce': () => json({ blueprint: DETAIL }),
    ...extra,
  });
  const view = renderApp('/panel/projeler/p-1/blueprint');
  await screen.findByRole('heading', { level: 1, name: T('blueprint.title') });
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const applyButton = () => screen.getByRole('button', { name: T('blueprint.apply') });
const approve = () => screen.getByRole('checkbox', { name: T('blueprint.approve') });
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('radio', { name: new RegExp(name) }));
  await screen.findByRole('heading', { level: 3, name: /Ürün kataloğu/ });
};

describe('choosing a Blueprint (PR-08)', () => {
  it('offers the three templates with what each contains, and asks to pick one before anything can be applied', async () => {
    await open();
    const group = screen.getByRole('group', { name: T('blueprint.legend') });
    expect(within(group).getAllByRole('radio')).toHaveLength(3);
    expect(within(group).getByRole('radio', { name: /E-ticaret sitesi/ })).not.toBeChecked();
    expect(group).toHaveTextContent('5 modül · 15 görev');
    expect(screen.getByText(T('blueprint.forProject').replace('{name}', 'Atlas E-Ticaret'))).toBeInTheDocument();
    expect(screen.getByText(T('blueprint.pickFirst'))).toBeInTheDocument();
    expect(approve()).toBeDisabled();
    expect(applyButton()).toBeDisabled();
    expect(document.title).toBe(`${T('blueprint.title')} — CODR`);
  });

  it('is inside the workspace: the breadcrumb ends «Projeler › Blueprint seç»', async () => {
    await open();
    expect(screen.getByRole('navigation', { name: T('shell.breadcrumb') })).toHaveTextContent(`Atlas›${T('projects.title')}›${T('blueprint.title')}`);
  });

  it('choosing a template previews every module and task with area, priority and acceptance criteria; the preview is fetched once', async () => {
    const user = userEvent.setup();
    const { api } = await open();
    await pick(user, 'E-ticaret sitesi');
    const preview = screen.getByRole('region', { name: T('blueprint.previewTitle') });
    expect(within(preview).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Ürün kataloğu2', 'Sepet ve ödeme1']);
    const row = within(preview).getByRole('rowheader', { name: /Ürün veri modeli/ }).closest('tr')!;
    expect(row).toHaveTextContent('Geçiş betiği çalışıyor.');
    expect(within(row).getByText(T('area.db'))).toBeInTheDocument();
    expect(within(row).getByText(T('plan.priorityHigh'))).toBeInTheDocument();
    expect(within(preview).getByText(T('plan.priorityLow'))).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Kurumsal/ })); // another choice…
    await user.click(screen.getByRole('radio', { name: /E-ticaret/ })); // …and back
    expect(calls(api, 'GET /blueprints/ecommerce')).toHaveLength(1);
  });

  it('applying needs an explicit approval, and changing the choice takes the approval back', async () => {
    const user = userEvent.setup();
    await open();
    await pick(user, 'E-ticaret sitesi');
    expect(approve()).toBeEnabled();
    expect(applyButton()).toBeDisabled();
    await user.click(approve());
    expect(applyButton()).toBeEnabled();
    await user.click(screen.getByRole('radio', { name: /Kurumsal/ }));
    expect(approve()).not.toBeChecked();
    expect(applyButton()).toBeDisabled();
  });

  it('applies exactly the chosen template (one call, only its key), then returns to the project page with a confirmation and the new plan', async () => {
    const user = userEvent.setup();
    const { api, router } = await open({
      extra: {
        'POST /projects/p-1/blueprint': () => json({ plan: APPLIED }, 201),
        'GET /projects/p-1/plan': (() => {
          let n = 0;
          return () => json({ plan: ++n === 1 ? EMPTY : APPLIED });
        })(),
      },
    });
    await pick(user, 'E-ticaret sitesi');
    await user.click(approve());
    await user.click(applyButton());
    await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
    expect(router.state.location.pathname).toBe('/panel/projeler/p-1/plan'); // back on the project, at its Plan tab
    expect(calls(api, 'POST /projects/p-1/blueprint')).toHaveLength(1);
    expect(calls(api, 'POST /projects/p-1/blueprint')[0]!.body).toEqual({ blueprintKey: 'ecommerce' });
    expect(await screen.findByText(T('plan.applied').replace('{modules}', '1').replace('{tasks}', '1'))).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 3, name: /Ürün kataloğu/ })).toBeInTheDocument();
  });

  it('cancelling goes back to the project without any call', async () => {
    const user = userEvent.setup();
    const { api, router } = await open();
    await pick(user, 'E-ticaret sitesi');
    await user.click(screen.getByRole('link', { name: T('company.cancel') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel/projeler/p-1'));
    expect(calls(api, 'POST /projects/p-1/blueprint')).toHaveLength(0);
  });

  it('if somebody else filled the plan meanwhile, the server\'s refusal is explained and nothing else happens', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects/p-1/blueprint': () => apiError(400, 'validation_failed', { fields: [{ field: 'project', code: 'plan_not_empty' }] }) } });
    await pick(user, 'E-ticaret sitesi');
    await user.click(approve());
    await user.click(applyButton());
    expect(await alertText()).toHaveTextContent(T('blueprint.blockedNotEmpty'));
    expect(screen.getByRole('heading', { level: 1, name: T('blueprint.title') })).toBeInTheDocument();
  });

  it('an unexpected failure is one general alert (never the server text) and the form can be sent again', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { api } = await open({ extra: { 'POST /projects/p-1/blueprint': () => (++n === 1 ? apiError(500, 'internal_error') : json({ plan: APPLIED }, 201)) } });
    await pick(user, 'E-ticaret sitesi');
    await user.click(approve());
    await user.click(applyButton());
    const alert = await alertText();
    expect(alert).not.toHaveTextContent(/internal|server says/);
    await waitFor(() => expect(applyButton()).toBeEnabled());
    await user.click(applyButton());
    await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
    expect(calls(api, 'POST /projects/p-1/blueprint')).toHaveLength(2);
  });

  it('a preview that cannot be loaded says so and keeps the approval and the apply button off', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'GET /blueprints/ecommerce': () => apiError(500, 'internal_error') } });
    await user.click(screen.getByRole('radio', { name: /E-ticaret/ }));
    expect(await screen.findByText(T('blueprint.previewFailed'))).toBeInTheDocument();
    expect(approve()).toBeDisabled();
    expect(applyButton()).toBeDisabled();
  });
});

describe('when a Blueprint cannot be applied', () => {
  it.each([
    ['the person may not manage the project', { project: { ...PROJECT, canManage: false } }, 'blueprint.blockedNotManager'],
    ['the project is archived', { project: { ...PROJECT, status: 'archived' as const } }, 'blueprint.blockedArchived'],
    ['the project is published', { project: { ...PROJECT, status: 'active' as const, publishedAt: '2026-11-02T09:00:00.000Z' } }, 'blueprint.blockedNotDraft'],
    ['the plan already has modules', { plan: APPLIED }, 'blueprint.blockedNotEmpty'],
  ])('says why and offers no choice when %s', async (_label, opts, message) => {
    const { api } = await open(opts);
    expect(screen.getByText(T(message))).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('blueprint.apply') })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('blueprint.back') })).toHaveAttribute('href', '/panel/projeler/p-1');
    if (message === 'blueprint.blockedNotManager') expect(calls(api, 'GET /blueprints')).toHaveLength(0); // no catalogue request for someone who may not apply
  });

  it('a developer (who may not even read the catalogue) gets the same plain message, with no catalogue call', async () => {
    const { api } = await open({ role: 'developer', project: { ...PROJECT, canManage: false } });
    expect(screen.getByText(T('blueprint.blockedNotManager'))).toBeInTheDocument();
    expect(calls(api, 'GET /blueprints')).toHaveLength(0);
  });

  it('a project that does not exist (or is not yours) shows one message and a way back', async () => {
    await open({ project: () => apiError(404, 'not_found') }).catch(() => undefined);
    expect(await screen.findByText(T('projectPage.notFoundBody'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('projectPage.back') })).toBeInTheDocument();
  });
});
