import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectDetail, ReleaseDetail, ReleaseList, ReleaseSnapshot, ReleaseSummary, Session } from '../../../api';
import { MESSAGES } from '../../../i18n/messages';
import { COMPANY_OWNER, apiError, installFakeApi, json, removeFakeApi, withToken, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/renderApp';

const T = (key: string, values: Record<string, string | number> = {}) => Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), MESSAGES.tr[key] ?? key);
beforeEach(() => localStorage.clear());
afterEach(() => removeFakeApi());

/* RV-02 / RV-05: the «Sürümler» tab, the draft (live gate, file choice, publish) and the passport (exactly the frozen snapshot). */

type Role = 'owner' | 'pm' | 'developer';
const asRole = (role: Role): Session => (COMPANY_OWNER.kind === 'user' ? { ...COMPANY_OWNER, user: { ...COMPANY_OWNER.user, id: role === 'owner' ? 'u-1' : role === 'pm' ? 'u-2' : 'u-3', role } } : COMPANY_OWNER);
const MERT = { id: 'u-2', name: 'Mert Aydın', email: 'm@atlas.example', role: 'pm' as const };
const project: ProjectDetail = {
  id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'active', client: null, manager: { id: 'u-2', name: 'Mert Aydın' }, teamSize: 1, dueDate: null, publishedAt: '2026-11-07T10:00:00.000Z', archivedAt: null,
  createdAt: '2026-11-01T09:00:00.000Z', description: null, createdBy: { id: 'u-1', name: 'Ayşe Tan' }, team: { manager: MERT, members: [] }, canManage: true,
};
const PROJECT = { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'active' as const };
const who = { id: 'u-2', name: 'Mert Aydın' };
const summary = (over: Partial<ReleaseSummary> = {}): ReleaseSummary => ({ id: 'r-1', state: 'draft', label: null, title: 'İlk teslim', notes: null, createdAt: '2026-11-09T08:00:00.000Z', createdBy: who, publishedAt: null, publishedBy: null, ...over });
const SNAPSHOT: ReleaseSnapshot = {
  version: 1, capturedAt: '2026-11-09T10:00:00.000Z', project: { key: 'ATL', name: 'Atlas E-Ticaret' }, release: { title: 'İlk teslim', notes: 'Birinci sürüm notları' },
  readiness: { tasks: { total: 2, done: 2 }, requirements: { required: 1, requiredDone: 1 } },
  modules: [{ name: 'Ödeme', tasks: [{ title: 'Kart formu', area: 'fe', approvedAt: '2026-11-08T09:00:00.000Z' }, { title: 'Sanal pos', area: 'be', approvedAt: '2026-11-08T11:00:00.000Z' }] }],
  requirements: [{ kind: 'test', title: 'Test raporu', required: true, done: true, doneAt: '2026-11-08T12:00:00.000Z', module: null }],
  files: [{ task: 'Kart formu', name: 'teslim-raporu.pdf', contentType: 'application/pdf', sizeBytes: 4 }],
};
const READY = { ready: true, reasons: [], tasks: { total: 2, done: 2 }, requirements: { required: 1, requiredDone: 1 } };
const NOT_READY = { ready: false, reasons: [{ code: 'item_missing' as const, itemId: 'i-2', kind: 'document' as const, title: 'Devir belgesi', moduleId: null }], tasks: { total: 2, done: 2 }, requirements: { required: 2, requiredDone: 1 } };
const FILES = [{ id: 'f-1', task: 'Kart formu', name: 'teslim-raporu.pdf', contentType: 'application/pdf', sizeBytes: 4 }, { id: 'f-2', task: 'Sanal pos', name: 'ic-notlar.pdf', contentType: 'application/pdf', sizeBytes: 4 }];
const CAN = { create: false, edit: true, publish: true };
const draftDetail = (over: Partial<ReleaseDetail> = {}): ReleaseDetail => ({ project: PROJECT, release: summary(), snapshot: SNAPSHOT, draft: { readiness: READY, files: FILES }, can: CAN, ...over });
const publishedDetail = (over: Partial<ReleaseDetail> = {}): ReleaseDetail => ({
  project: PROJECT, release: summary({ state: 'published', label: 'v1.0', publishedAt: '2026-11-09T10:00:00.000Z', publishedBy: who }), snapshot: SNAPSHOT, draft: null, can: { create: false, edit: false, publish: false }, ...over,
});
const list = (releases: ReleaseSummary[], can = { create: true, edit: true, publish: true }): ReleaseList => ({ project: PROJECT, releases, can });

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(path: string, opts: { role?: Role; extra?: Handlers } = {}) {
  const { role = 'pm', extra = {} } = opts;
  const api = installFakeApi({ 'GET /auth/session': () => json(withToken(asRole(role))), 'GET /projects/p-1': () => json({ project }), ...extra });
  const rendered = renderApp(`/panel/projeler/p-1/surumler${path}`);
  await screen.findByRole('heading', { level: 1, name: 'Atlas E-Ticaret' });
  return { api, ...rendered };
}
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!.textContent;
};

describe('«Sürümler» list (RV-02)', () => {
  it('is a tab of the project and lists the draft first, then the published releases newest first', async () => {
    await open('', { extra: { 'GET /projects/p-1/releases': () => json(list([summary({ id: 'r-3' }), summary({ id: 'r-2', state: 'published', label: 'v1.1', title: 'İkinci', publishedBy: who, publishedAt: '2026-11-10T10:00:00.000Z' }), summary({ id: 'r-1', state: 'published', label: 'v1.0', title: 'Birinci', publishedBy: who, publishedAt: '2026-11-09T10:00:00.000Z' })], { create: false, edit: true, publish: true })) } });
    await screen.findByRole('heading', { level: 2, name: T('release.title') });
    const nav = screen.getByRole('navigation', { name: T('hub.tabsLabel') });
    expect(within(nav).getByRole('link', { name: T('hub.tabReleases') })).toHaveAttribute('aria-current', 'page');
    const rows = screen.getAllByRole('link', { name: new RegExp(`^${T('release.open')}:`) }).map((a) => a.closest('li')!);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText(T('release.draftBadge'))).toBeInTheDocument();
    expect(within(rows[1]!).getByText('v1.1')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('v1.0')).toBeInTheDocument();
    expect(screen.getByText(T('release.noteDraftExists'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.create') })).not.toBeInTheDocument();
  });

  it('shows an empty state, and only the manager gets the form; others are told why', async () => {
    await open('', { role: 'developer', extra: { 'GET /projects/p-1/releases': () => json(list([], { create: false, edit: false, publish: false })) } });
    expect(await screen.findByText(T('release.empty'))).toBeInTheDocument();
    expect(screen.getByText(T('release.noteManagerOnly'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.create') })).not.toBeInTheDocument();
  });

  it('creates a draft (title required) and opens it', async () => {
    const user = userEvent.setup();
    let sent: unknown = null;
    const { api } = await open('', {
      extra: {
        'GET /projects/p-1/releases': () => json(list([])),
        'POST /projects/p-1/releases': (r) => {
          sent = r.body;
          return json(draftDetail(), 201);
        },
        'GET /projects/p-1/releases/r-1': () => json(draftDetail()),
      },
    });
    await screen.findByRole('button', { name: T('release.create') });
    await user.click(screen.getByRole('button', { name: T('release.create') }));
    expect(await screen.findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
    await user.type(screen.getByLabelText(new RegExp(T('release.fieldTitle'))), '  İlk teslim ');
    await user.type(screen.getByLabelText(T('release.fieldNotes')), 'not');
    await user.click(screen.getByRole('button', { name: T('release.create') }));
    await screen.findByRole('heading', { level: 2, name: T('release.draftHeading') });
    expect(sent).toEqual({ title: 'İlk teslim', notes: 'not' });
  });

  it('says so when the server refuses a second draft', async () => {
    const user = userEvent.setup();
    await open('', { extra: { 'GET /projects/p-1/releases': () => json(list([])), 'POST /projects/p-1/releases': () => apiError(400, 'validation_failed', { fields: [{ field: 'release', code: 'draft_exists' }] }) } });
    await user.type(await screen.findByLabelText(new RegExp(T('release.fieldTitle'))), 'x');
    await user.click(screen.getByRole('button', { name: T('release.create') }));
    expect(await alertText()).toBe(T('release.errDraftExists'));
  });
});

describe('release draft (RV-02, RV-03)', () => {
  it('while the project is not ready the gate names every reason and publishing is impossible', async () => {
    await open('/r-1', { extra: { 'GET /projects/p-1/releases/r-1': () => json(draftDetail({ draft: { readiness: NOT_READY, files: FILES } })) } });
    await screen.findByRole('heading', { level: 2, name: T('release.gateTitle') });
    expect(screen.getByText(T('release.gateNotReady'))).toBeInTheDocument();
    expect(screen.getByText(T('delivery.reasonMissing', { title: 'Devir belgesi', kind: T('delivery.kindDocument') }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: T('release.publish') })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: T('release.confirm') })).toBeDisabled();
    expect(screen.getByText(T('release.gateAction'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('release.gateLink') })).toHaveAttribute('href', '/panel/projeler/p-1/teslimat');
  });

  it('publishing needs the confirmation; no file is chosen unless ticked; the chosen files are sent; the passport then shows the number', async () => {
    const user = userEvent.setup();
    let sent: unknown = null;
    await open('/r-1', {
      extra: {
        'GET /projects/p-1/releases/r-1': () => json(draftDetail()),
        'POST /projects/p-1/releases/r-1/publish': (r) => {
          sent = r.body;
          return json(publishedDetail());
        },
      },
    });
    const publish = await screen.findByRole('button', { name: T('release.publish') });
    expect(publish).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /teslim-raporu\.pdf/ })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: /teslim-raporu\.pdf/ }));
    await user.click(screen.getByRole('checkbox', { name: T('release.confirm') }));
    expect(publish).toBeEnabled();
    await user.click(publish);
    await screen.findByRole('heading', { level: 2, name: T('release.passportHeading') });
    expect(sent).toEqual({ fileIds: ['f-1'] });
    expect(screen.getByText('v1.0')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.publish') })).not.toBeInTheDocument();
  });

  it('a refused publication shows the reason and keeps the draft', async () => {
    const user = userEvent.setup();
    await open('/r-1', { extra: { 'GET /projects/p-1/releases/r-1': () => json(draftDetail()), 'POST /projects/p-1/releases/r-1/publish': () => apiError(400, 'validation_failed', { fields: [{ field: 'project', code: 'not_ready' }] }) } });
    await user.click(await screen.findByRole('checkbox', { name: T('release.confirm') }));
    await user.click(screen.getByRole('button', { name: T('release.publish') }));
    expect(await alertText()).toBe(T('release.errNotReady'));
    expect(screen.getByRole('heading', { level: 2, name: T('release.draftHeading') })).toBeInTheDocument();
  });

  it('the Owner may edit the draft but is told that only the project manager publishes', async () => {
    await open('/r-1', { role: 'owner', extra: { 'GET /projects/p-1/releases/r-1': () => json(draftDetail({ can: { create: false, edit: true, publish: false } })) } });
    expect(await screen.findByText(T('release.onlyManager'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.publish') })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: T('release.save') })).toBeInTheDocument();
  });

  it('a developer sees the draft read-only', async () => {
    await open('/r-1', { role: 'developer', extra: { 'GET /projects/p-1/releases/r-1': () => json(draftDetail({ can: { create: false, edit: false, publish: false } })) } });
    await screen.findByRole('heading', { level: 2, name: T('release.draftHeading') });
    expect(screen.queryByRole('button', { name: T('release.save') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.discard') })).not.toBeInTheDocument();
  });

  it('saves title and notes, and discarding returns to the list', async () => {
    const user = userEvent.setup();
    let patch: unknown = null;
    await open('/r-1', {
      extra: {
        'GET /projects/p-1/releases/r-1': () => json(draftDetail()),
        'PATCH /projects/p-1/releases/r-1': (r) => {
          patch = r.body;
          return json(draftDetail({ release: summary({ title: 'Yeni ad' }) }));
        },
        'DELETE /projects/p-1/releases/r-1': () => json(list([])),
        'GET /projects/p-1/releases': () => json(list([])),
      },
    });
    const title = await screen.findByLabelText(new RegExp(T('release.fieldTitle')));
    await user.clear(title);
    await user.type(title, 'Yeni ad');
    await user.click(screen.getByRole('button', { name: T('release.save') }));
    await waitFor(() => expect(patch).toEqual({ title: 'Yeni ad', notes: null }));
    expect(await screen.findByText(T('release.saved'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: T('release.discard') }));
    expect(await screen.findByText(T('release.empty'))).toBeInTheDocument();
  });
});

describe('release passport (RV-05)', () => {
  it('shows exactly the frozen snapshot: number, who and when, tasks, requirements, chosen file names — and no controls', async () => {
    await open('/r-1', { role: 'developer', extra: { 'GET /projects/p-1/releases/r-1': () => json(publishedDetail()) } });
    await screen.findByRole('heading', { level: 2, name: T('release.passportHeading') });
    expect(screen.getByText('v1.0')).toBeInTheDocument();
    expect(screen.getByText(T('release.frozen'))).toBeInTheDocument();
    const facts = within(screen.getByRole('article', { name: T('release.passportHeading') }));
    expect(facts.getByText('Mert Aydın')).toBeInTheDocument();
    expect(facts.getByText('Atlas E-Ticaret · ATL')).toBeInTheDocument();
    expect(facts.getByText(T('release.statTasks')).previousElementSibling).toHaveTextContent('2');
    expect(facts.getByText(T('release.statFiles')).previousElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Birinci sürüm notları')).toBeInTheDocument();
    expect(screen.getByText(/Kart formu · Onay:/)).toBeInTheDocument();
    expect(screen.getByText(/Test raporu · Tüm proje/)).toBeInTheDocument();
    expect(screen.getByText(/teslim-raporu\.pdf — Kart formu/)).toBeInTheDocument();
    expect(screen.queryByText(/ic-notlar/)).not.toBeInTheDocument();
    expect(screen.getByText(T('release.filesNote'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.save') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.discard') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('release.publish') })).not.toBeInTheDocument();
  });

  it('prints the same sheet: a print copy exists only while the browser prints, and the print button opens the print window', async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    await open('/r-1', { extra: { 'GET /projects/p-1/releases/r-1': () => json(publishedDetail()) } });
    await screen.findByRole('heading', { level: 2, name: T('release.passportHeading') });
    expect(document.querySelector('[data-print-host]')).toBeNull();
    await user.click(screen.getByRole('button', { name: T('release.printAction') }));
    expect(print).toHaveBeenCalledOnce();
    act(() => window.dispatchEvent(new Event('beforeprint')));
    act(() => window.dispatchEvent(new Event('beforeprint'))); // announced twice: still ONE copy
    expect(document.querySelectorAll('[data-print-host]')).toHaveLength(1);
    const host = document.querySelector('[data-print-host]')!;
    expect(within(host as HTMLElement).getByText('v1.0')).toBeInTheDocument();
    expect(within(host as HTMLElement).getByText(/teslim-raporu\.pdf/)).toBeInTheDocument();
    act(() => window.dispatchEvent(new Event('afterprint')));
    expect(document.querySelector('[data-print-host]')).toBeNull();
    print.mockRestore();
  });

  it('shows the project name and key as they were when the release was published, not the live ones', async () => {
    await open('/r-1', { extra: { 'GET /projects/p-1/releases/r-1': () => json(publishedDetail({ snapshot: { ...SNAPSHOT, project: { key: 'OLD', name: 'Eski ad' } } })) } });
    const sheet = within(await screen.findByRole('article', { name: T('release.passportHeading') }));
    expect(sheet.getByText('Eski ad · OLD')).toBeInTheDocument();
    expect(sheet.queryByText(/Atlas E-Ticaret/)).not.toBeInTheDocument();
  });

  it('says so when no file was added, and when the release does not exist', async () => {
    await open('/r-1', { extra: { 'GET /projects/p-1/releases/r-1': () => json(publishedDetail({ snapshot: { ...SNAPSHOT, files: [] } })) } });
    expect(await screen.findByText(T('release.noFiles'))).toBeInTheDocument();
  });

  it('a missing release is «not found»', async () => {
    await open('/r-9', { extra: { 'GET /projects/p-1/releases/r-9': () => apiError(404, 'not_found') } });
    expect(await screen.findByText(T('release.notFound'))).toBeInTheDocument();
  });
});
