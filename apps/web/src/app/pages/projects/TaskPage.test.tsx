import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BoardTask, ProjectDetail, Session, TaskAttachmentView, TaskDetail, TaskEventView } from '../../../api';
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
const TASK: BoardTask = {
  id: 't-1', title: 'Giriş ekranı', description: 'Kullanıcı girişi.\nİkinci satır', priority: 'high', area: 'fe', acceptanceCriteria: 'Hatalar açıklanıyor.', status: 'in_progress', statusChangedAt: '2026-11-07T11:00:00.000Z',
  returnedReason: 'Test eksik', approvedAt: null, approvedBy: null, module: { id: 'm-1', name: 'Çekirdek' }, assignee: { id: 'u-3', name: 'Selin Demir' },
  dependsOn: [{ id: 't-0', title: 'Veri modeli', status: 'done' }, { id: 't-9', title: 'API', status: 'in_progress' }], moves: [{ to: 'in_review', reasonRequired: false }, { to: 'todo', reasonRequired: false }],
};
const ev = (id: string, over: Partial<TaskEventView>): TaskEventView => ({ id, kind: 'comment', actor: { id: 'u-3', name: 'Selin Demir' }, createdAt: '2026-11-07T11:00:00.000Z', body: null, from: null, to: null, fileName: null, fileAdded: null, ...over });
const file = (id: string, name: string, over: Partial<TaskAttachmentView> = {}): TaskAttachmentView => ({ id, fileName: name, contentType: 'image/png', sizeBytes: 2048, uploadedBy: { id: 'u-3', name: 'Selin Demir' }, createdAt: '2026-11-07T11:30:00.000Z', canDelete: true, ...over });
const detail = (over: Partial<TaskDetail> = {}): TaskDetail => ({
  project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'active' },
  task: TASK,
  events: [],
  attachments: [],
  can: { comment: true, attach: true },
  ...over,
});

type Handlers = Record<string, (r: FakeRequest) => Response | Promise<Response>>;
async function open(opts: { role?: Role; detail?: TaskDetail | (() => Response | Promise<Response>); extra?: Handlers } = {}) {
  const { role = 'developer', detail: d = detail(), extra = {} } = opts;
  const api = installFakeApi({
    'GET /auth/session': () => json(withToken(asRole(role))),
    'GET /projects/p-1': () => json({ project: project() }),
    'GET /projects/p-1/tasks/t-1': typeof d === 'function' ? d : () => json(d),
    ...extra,
  });
  const view = renderApp('/panel/projeler/p-1/gorevler/t-1');
  await waitFor(() => expect(screen.queryByText(T('common.loading'))).not.toBeInTheDocument());
  return { api, ...view };
}
const calls = (api: FakeApi, route: string) => api.calls.filter((c) => `${c.method} ${c.path}` === route);
const alertText = async () => {
  await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.trim())).toBe(true));
  return screen.getAllByRole('alert').find((a) => a.textContent?.trim())!;
};
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`));
const png = (name = 'şema.png', size = 3000) => new File([new Uint8Array(size)], name, { type: 'image/png' });

describe('a task in full (TA-06)', () => {
  it('shows its facts, criteria, description with line breaks, what it waits for, and why it came back', async () => {
    await open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' })).toBeInTheDocument();
    expect(document.title).toBe('Giriş ekranı — CODR');
    const facts = screen.getByRole('region', { name: T('taskPage.factsTitle') });
    expect(within(facts).getByText(T('area.fe'))).toBeInTheDocument();
    expect(within(facts).getByText(T('plan.priorityHigh'))).toBeInTheDocument();
    expect(within(facts).getByText('Selin Demir')).toBeInTheDocument();
    expect(within(facts).getByText('Hatalar açıklanıyor.')).toBeInTheDocument();
    expect(within(facts).getByText(/Kullanıcı girişi\./).textContent).toBe('Kullanıcı girişi.\nİkinci satır');
    expect(within(facts).getByText(T('tasks.returned', { reason: 'Test eksik' }))).toBeInTheDocument();
    const deps = within(facts).getAllByRole('listitem');
    expect(deps.map((d) => d.textContent)).toEqual([`Veri modeli — ${T('status.done')}`, `API — ${T('status.inProgress')}`]);
    expect(within(deps[0]!).getByRole('link', { name: 'Veri modeli' })).toHaveAttribute('href', '/panel/projeler/p-1/gorevler/t-0');
  });

  it('says plainly when there is no criteria, no description and no dependency', async () => {
    await open({ detail: detail({ task: { ...TASK, acceptanceCriteria: null, description: null, dependsOn: [], returnedReason: null, moves: [] } }) });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.getByText(T('taskPage.noCriteria'))).toBeInTheDocument();
    expect(screen.getByText(T('taskPage.noDescription'))).toBeInTheDocument();
    expect(screen.getByText(T('taskPage.noDeps'))).toBeInTheDocument();
  });

  it('shows who approved a finished task', async () => {
    await open({ detail: detail({ task: { ...TASK, status: 'done', returnedReason: null, moves: [], approvedAt: '2026-11-07T12:00:00.000Z', approvedBy: { id: 'u-2', name: 'Mert Aydın' } } }) });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.getByText(T('tasks.approvedBy', { name: 'Mert Aydın' }))).toBeInTheDocument();
  });

  it('is a place of the hub: «Görevler» stays the current tab; «back» returns to the list', async () => {
    const user = userEvent.setup();
    const { router } = await open({ extra: { 'GET /projects/p-1/tasks': () => json({ board: { state: 'open', tasks: [] } }) } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.getByRole('link', { name: T('hub.tabTasks') })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('link', { name: T('taskPage.back') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel/projeler/p-1/gorevler'));
  });

  it('a task that does not exist, or that this person may not see, says so with a way back; a failure is a quiet line', async () => {
    await open({ detail: () => apiError(404, 'not_found') });
    expect(await screen.findByText(T('taskPage.notFound'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('taskPage.back') })).toBeInTheDocument();
    removeFakeApi();
    document.body.innerHTML = '';
    await open({ detail: () => apiError(500, 'internal_error') });
    expect(await screen.findByText(T('overview.loadFailed'))).toBeInTheDocument();
  });

  it('a closed board (archived project) says comments and files cannot be added', async () => {
    await open({ detail: detail({ project: { id: 'p-1', key: 'ATL', name: 'Atlas E-Ticaret', status: 'archived' }, can: { comment: false, attach: false }, task: { ...TASK, moves: [] } }) });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.getByText(T('taskPage.closedNote'))).toBeInTheDocument();
    expect(screen.queryByLabelText(new RegExp(`^${T('taskPage.commentLabel')}`))).toBeNull();
    expect(screen.queryByLabelText(T('taskPage.filesChoose'))).toBeNull();
  });
});

describe('moving the task from its own page', () => {
  it('shows only the moves the server lists; one click sends the target, then the page shows what the server now says', async () => {
    const user = userEvent.setup();
    let n = 0;
    const moved = detail({ task: { ...TASK, status: 'in_review', returnedReason: null, moves: [] }, events: [ev('e-1', { kind: 'status', from: 'in_progress', to: 'in_review' })] });
    const { api } = await open({ detail: () => json(++n === 1 ? detail() : moved), extra: { 'POST /projects/p-1/tasks/t-1/status': () => json({ board: { state: 'open', tasks: [] } }) } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.getAllByRole('button').filter((b) => /İncelemeye|Yapılacaklara/.test(b.getAttribute('aria-label') ?? '')).map((b) => b.textContent)).toEqual([T('tasks.submit'), T('tasks.putBack')]);
    await user.click(screen.getByRole('button', { name: T('tasks.actionFor', { action: T('tasks.submit'), name: 'Giriş ekranı' }) }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: T('taskPage.factsTitle') })).getByText(T('status.inReview'))).toBeInTheDocument());
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/status')[0]!.body).toEqual({ to: 'in_review' });
    expect(screen.getByText(T('tasks.moved', { name: 'Giriş ekranı', status: T('status.inReview') }))).toBeInTheDocument();
  });

  it('sending a task back asks for a reason from the page too', async () => {
    const user = userEvent.setup();
    const review = detail({ task: { ...TASK, status: 'in_review', returnedReason: null, moves: [{ to: 'done', reasonRequired: false }, { to: 'in_progress', reasonRequired: true }] } });
    const { api } = await open({ role: 'pm', detail: review, extra: { 'POST /projects/p-1/tasks/t-1/status': () => json({ board: { state: 'open', tasks: [] } }) } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.click(screen.getByRole('button', { name: T('tasks.actionFor', { action: T('tasks.sendBack'), name: 'Giriş ekranı' }) }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: T('tasks.sendBack') }));
    expect(await within(dialog).findByText(T('auth.errors.required'))).toBeInTheDocument();
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/status')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(new RegExp(`^${T('tasks.fieldReason')}`)), 'Eksik test');
    await user.click(within(dialog).getByRole('button', { name: T('tasks.sendBack') }));
    await waitFor(() => expect(calls(api, 'POST /projects/p-1/tasks/t-1/status')).toHaveLength(1));
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/status')[0]!.body).toEqual({ to: 'in_progress', reason: 'Eksik test' });
  });
});

describe('the timeline (TA-07)', () => {
  it('lists every kind of entry in order: moves (with the reason), comments, files added and removed', async () => {
    await open({
      detail: detail({
        events: [
          ev('e-1', { kind: 'status', from: 'todo', to: 'in_progress' }),
          ev('e-2', { kind: 'comment', body: 'Başladım\nİkinci satır', actor: { id: 'u-3', name: 'Selin Demir' } }),
          ev('e-3', { kind: 'status', from: 'in_review', to: 'in_progress', body: 'Test eksik', actor: { id: 'u-2', name: 'Mert Aydın' } }),
          ev('e-4', { kind: 'attachment', fileName: 'şema.png', fileAdded: true }),
          ev('e-5', { kind: 'attachment', fileName: 'eski.pdf', fileAdded: false, actor: { id: 'u-2', name: 'Mert Aydın' } }),
        ],
      }),
    });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    const items = within(screen.getByRole('region', { name: T('taskPage.timelineTitle') })).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent(T('taskPage.eventStatus', { name: 'Selin Demir', from: T('status.todo'), to: T('status.inProgress') }));
    expect(items[1]).toHaveTextContent(T('taskPage.eventComment', { name: 'Selin Demir' }));
    expect(within(items[1]!).getByText(/Başladım/).textContent).toBe('Başladım\nİkinci satır');
    expect(items[2]).toHaveTextContent(T('taskPage.eventReason', { reason: 'Test eksik' }));
    expect(items[3]).toHaveTextContent(T('taskPage.eventAdded', { name: 'Selin Demir', file: 'şema.png' }));
    expect(items[4]).toHaveTextContent(T('taskPage.eventRemoved', { name: 'Mert Aydın', file: 'eski.pdf' }));
  });

  it('an empty timeline says so', async () => {
    await open();
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.getByText(T('taskPage.timelineEmpty'))).toBeInTheDocument();
  });

  it('a comment: refused empty or over 2000 before any call; a good one is sent trimmed, appears, and the box is cleared', async () => {
    const user = userEvent.setup();
    const after = detail({ events: [ev('e-1', { kind: 'comment', body: 'Merhaba' })] });
    const { api } = await open({ extra: { 'POST /projects/p-1/tasks/t-1/comments': () => json(after, 201) } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.click(screen.getByRole('button', { name: T('taskPage.commentSend') }));
    expect(await screen.findByText(T('auth.errors.required'))).toBeInTheDocument();
    await user.click(field(T('taskPage.commentLabel')));
    await user.paste('x'.repeat(2001));
    await user.click(screen.getByRole('button', { name: T('taskPage.commentSend') }));
    expect(await screen.findByText(T('company.errTooLong'))).toBeInTheDocument();
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/comments')).toHaveLength(0);
    await user.clear(field(T('taskPage.commentLabel')));
    await user.type(field(T('taskPage.commentLabel')), '  Merhaba  ');
    await user.click(screen.getByRole('button', { name: T('taskPage.commentSend') }));
    await waitFor(() => expect(field(T('taskPage.commentLabel'))).toHaveValue(''));
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/comments')[0]!.body).toEqual({ body: 'Merhaba' });
    expect(within(screen.getByRole('region', { name: T('taskPage.timelineTitle') })).getByText('Merhaba')).toBeInTheDocument();
    expect(screen.getByText(T('taskPage.commentPosted'))).toBeInTheDocument();
  });

  it('an unexpected failure keeps what was typed and shows one general alert (never the server text)', async () => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects/p-1/tasks/t-1/comments': () => apiError(500, 'internal_error') } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.type(field(T('taskPage.commentLabel')), 'Yazdım');
    await user.click(screen.getByRole('button', { name: T('taskPage.commentSend') }));
    const alert = await alertText();
    expect(alert).not.toHaveTextContent(/internal|server says/);
    expect(field(T('taskPage.commentLabel'))).toHaveValue('Yazdım');
  });
});

describe('files (TA-08)', () => {
  it('lists each file with who added it and its size, as a plain download link; only the files this person may remove have a button', async () => {
    await open({ detail: detail({ attachments: [file('f-1', 'şema.png'), file('f-2', 'rapor.pdf', { uploadedBy: { id: 'u-2', name: 'Mert Aydın' }, canDelete: false, sizeBytes: 3 * 1024 * 1024 })] }) });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    const files = within(screen.getByRole('region', { name: T('taskPage.filesTitle') }));
    expect(files.getByRole('link', { name: T('taskPage.downloadFor', { file: 'şema.png' }) })).toHaveAttribute('href', '/api/projects/p-1/tasks/t-1/attachments/f-1');
    expect(files.getByRole('link', { name: T('taskPage.downloadFor', { file: 'şema.png' }) })).toHaveAttribute('download');
    expect(files.getByText(T('taskPage.fileBy', { name: 'Selin Demir', size: T('taskPage.sizeKb', { n: 2 }) }))).toBeInTheDocument();
    expect(files.getByText(T('taskPage.fileBy', { name: 'Mert Aydın', size: T('taskPage.sizeMb', { n: 3 }) }))).toBeInTheDocument();
    expect(files.getByRole('button', { name: T('taskPage.removeFileFor', { file: 'şema.png' }) })).toBeInTheDocument();
    expect(files.queryByRole('button', { name: T('taskPage.removeFileFor', { file: 'rapor.pdf' }) })).toBeNull();
  });

  it('a person who may not attach sees the files but no upload control', async () => {
    await open({ detail: detail({ can: { comment: true, attach: false }, attachments: [file('f-1', 'a.png', { canDelete: false })] }) });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.queryByLabelText(T('taskPage.filesChoose'))).toBeNull();
    expect(screen.getByRole('link', { name: T('taskPage.downloadFor', { file: 'a.png' }) })).toBeInTheDocument();
  });

  it('says so when there is no file yet', async () => {
    await open();
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    expect(screen.getByText(T('taskPage.filesEmpty'))).toBeInTheDocument();
    expect(screen.getByText(T('taskPage.filesHint'))).toBeInTheDocument();
  });

  it('uploads the chosen file as it is: raw bytes, its name in a header; the list shows it with a confirmation', async () => {
    const user = userEvent.setup();
    const after = detail({ attachments: [file('f-1', 'şema (1).png')], events: [ev('e-1', { kind: 'attachment', fileName: 'şema (1).png', fileAdded: true })] });
    const { api } = await open({ extra: { 'POST /projects/p-1/tasks/t-1/attachments': () => json(after, 201) } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.upload(screen.getByLabelText(T('taskPage.filesChoose')), png('şema (1).png'));
    await waitFor(() => expect(screen.getByRole('link', { name: T('taskPage.downloadFor', { file: 'şema (1).png' }) })).toBeInTheDocument());
    const sent = calls(api, 'POST /projects/p-1/tasks/t-1/attachments')[0]!;
    expect(sent.headers.get('content-type')).toBe('application/octet-stream');
    expect(decodeURIComponent(sent.headers.get('x-file-name') ?? '')).toBe('şema (1).png');
    expect(screen.getByText(T('taskPage.fileUploaded', { file: 'şema (1).png' }))).toBeInTheDocument();
  });

  it.each([
    ['one over 5 MB', () => new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'buyuk.txt'), 'taskPage.errTooLarge'],
    ['an empty one', () => new File([], 'bos.txt'), 'taskPage.errEmpty'],
    ['a program', () => new File([new Uint8Array(10)], 'program.exe'), 'taskPage.errType'],
    ['a web page', () => new File([new Uint8Array(10)], 'sayfa.html'), 'taskPage.errType'],
    ['one without an extension', () => new File([new Uint8Array(10)], 'README'), 'taskPage.errType'],
  ])('refuses %s before sending anything', async (_label, make, message) => {
    const user = userEvent.setup({ applyAccept: false });
    const { api } = await open();
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.upload(screen.getByLabelText(T('taskPage.filesChoose')), make());
    expect(await screen.findByText(T(message))).toBeInTheDocument();
    expect(calls(api, 'POST /projects/p-1/tasks/t-1/attachments')).toHaveLength(0);
  });

  it.each([
    ['content_mismatch', 'taskPage.errMismatch'],
    ['type_not_allowed', 'taskPage.errType'],
    ['invalid_name', 'taskPage.errName'],
    ['too_many_files', 'taskPage.errTooMany'],
    ['too_large', 'taskPage.errTooLarge'],
  ])('the server\'s refusal «%s» is explained next to the upload', async (code, message) => {
    const user = userEvent.setup();
    await open({ extra: { 'POST /projects/p-1/tasks/t-1/attachments': () => apiError(400, 'validation_failed', { fields: [{ field: 'file', code }] }) } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.upload(screen.getByLabelText(T('taskPage.filesChoose')), png());
    expect(await screen.findByText(T(message))).toBeInTheDocument();
  });

  it('removing a file sends one call, the list drops it, and a confirmation says which', async () => {
    const user = userEvent.setup();
    const after = detail({ attachments: [file('f-2', 'kalan.pdf')], events: [ev('e-9', { kind: 'attachment', fileName: 'şema.png', fileAdded: false })] });
    const { api } = await open({ detail: detail({ attachments: [file('f-1', 'şema.png'), file('f-2', 'kalan.pdf')] }), extra: { 'DELETE /projects/p-1/tasks/t-1/attachments/f-1': () => json(after) } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.click(screen.getByRole('button', { name: T('taskPage.removeFileFor', { file: 'şema.png' }) }));
    await waitFor(() => expect(screen.queryByRole('link', { name: T('taskPage.downloadFor', { file: 'şema.png' }) })).toBeNull());
    expect(calls(api, 'DELETE /projects/p-1/tasks/t-1/attachments/f-1')).toHaveLength(1);
    expect(screen.getByText(T('taskPage.fileRemoved', { file: 'şema.png' }))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: T('taskPage.downloadFor', { file: 'kalan.pdf' }) })).toBeInTheDocument();
  });

  it('a failed removal is one general alert and the file stays', async () => {
    const user = userEvent.setup();
    await open({ detail: detail({ attachments: [file('f-1', 'şema.png')] }), extra: { 'DELETE /projects/p-1/tasks/t-1/attachments/f-1': () => apiError(500, 'internal_error') } });
    await screen.findByRole('heading', { level: 1, name: 'Giriş ekranı' });
    await user.click(screen.getByRole('button', { name: T('taskPage.removeFileFor', { file: 'şema.png' }) }));
    expect(await alertText()).not.toHaveTextContent(/internal|server says/);
    expect(screen.getByRole('link', { name: T('taskPage.downloadFor', { file: 'şema.png' }) })).toBeInTheDocument();
  });
});
