import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { NavLink, Outlet, useLocation, useParams } from 'react-router';
import {
  addProjectMember,
  archiveProject,
  getProject,
  listClients,
  listMembers,
  removeProjectMember,
  reopenProject,
  updateProject,
  type ClientSummary,
  type Member,
  type Person,
  type ProjectDetail,
  type ProjectPatch,
  type ProjectStatus,
} from '../../../api';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Select } from '../../../components/Select';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatDate, formatDateTime } from '../../../i18n/format';
import { useAuth } from '../../auth';
import { PageHead, Panel } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { useRemote } from '../../useRemote';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { useHub, type HubContext } from './hub';
import PlanPanel from './PlanPanel';
import { TextArea } from './TextArea';
import styles from './ProjectDetailPage.module.css';

const STATUS_LABEL: Record<ProjectStatus, MessageKey> = { draft: 'projects.statusDraft', active: 'projects.statusActive', archived: 'projects.statusArchived' };
const STATUS_TONE: Record<ProjectStatus, BadgeTone> = { draft: 'info', active: 'ok', archived: 'neutral' };
const ROLE_LABEL: Record<Person['role'], MessageKey> = { owner: 'member.roleOwner', pm: 'member.rolePm', developer: 'member.roleDeveloper' };
const FIELDS = ['name', 'description', 'clientId', 'dueDate', 'managerId'] as const;
type Field = (typeof FIELDS)[number];

/* One project: its details, its team, and — for the Owner/Admin and the project's own manager (`canManage`, decided by the server) —
   editing, archiving / reopening, and adding / removing people. A project this person may not see is «not found»: the server answers
   the same for «does not exist» and «not yours». Nothing here is ever deleted. */
export default function ProjectDetailPage() {
  const { id = '' } = useParams();
  // keyed by id so that moving from one project to another starts clean
  return <ProjectView key={id} id={id} />;
}

function ProjectView({ id }: { id: string }) {
  const { t } = useT();
  const { state: auth } = useAuth();
  const load = useCallback(() => getProject(id), [id]);
  const { state } = useRemote(load);
  const [local, setLocal] = useState<{ base: ProjectDetail; project: ProjectDetail } | null>(null);
  const { pathname, state: routeState } = useLocation();
  const applied = (routeState as { appliedPlan?: { modules: number; tasks: number } } | null)?.appliedPlan;
  const [message, setMessage] = useState(() => (applied ? t('plan.applied', { modules: applied.modules, tasks: applied.tasks }) : ''));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const me = auth.status === 'signed-in' && auth.session.kind === 'user' ? auth.session.user : null;
  const isOwner = me?.role === 'owner';

  const loaded = state.status === 'ready' ? state.data : null;
  const project = loaded ? (local && local.base === loaded ? local.project : loaded) : null;

  useEffect(() => {
    document.title = `${project ? project.name : t('projectPage.crumb')} — CODR`;
  }, [t, project]);

  if (state.status === 'loading') {
    return (
      <p role="status" className={styles.muted}>
        {t('common.loading')}
      </p>
    );
  }
  if (state.status === 'failed') {
    const missing = state.http === 404;
    return (
      <>
        <PageHead title={missing ? t('projectPage.notFoundTitle') : t('projects.title')} lead={missing ? t('projectPage.notFoundBody') : undefined} actions={<RouterButtonLink href="/panel/projeler" variant="outline">{t('projectPage.back')}</RouterButtonLink>} />
        {missing ? null : (
          <div role="alert" className={styles.failure}>
            <p>
              {t('overview.loadFailed')} {t(state.message)}
            </p>
          </div>
        )}
      </>
    );
  }
  if (!project || !loaded) return null;

  const archived = project.status === 'archived';
  const canEdit = project.canManage && !archived;
  const replace = (next: ProjectDetail) => setLocal({ base: loaded, project: next });

  async function act(run: () => Promise<string>) {
    setBusy(true);
    setProblem(null);
    setMessage('');
    try {
      setMessage(await run());
    } catch (error) {
      setProblem(describe(error));
    } finally {
      setBusy(false);
    }
  }
  const reopen = () =>
    act(async () => {
      replace(await reopenProject(project.id));
      return t('projectPage.reopenedOk');
    });
  const archive = async () => {
    await act(async () => {
      replace(await archiveProject(project.id));
      return t('projectPage.archivedOk');
    });
    setConfirmingArchive(false);
  };
  const remove = (person: Person) =>
    act(async () => {
      replace(await removeProjectMember(project.id, person.id));
      return t('projectPage.memberRemoved', { name: person.name });
    });

  const hub: HubContext = {
    project,
    canEdit,
    busy,
    replace,
    notify: setMessage,
    fail: setProblem,
    removeMember: (person) => void remove(person),
    published: (next) => replace({ ...project, status: 'active', publishedAt: next.version?.publishedAt ?? null }),
  };

  return (
    <>
      <PageHead
        title={project.name}
        lead={`${project.key}${project.client ? ` · ${project.client.name}` : ''}`}
        badge={<Badge tone={STATUS_TONE[project.status]}>{t(STATUS_LABEL[project.status])}</Badge>}
        actions={
          <>
            <RouterButtonLink href="/panel/projeler" variant="outline">
              {t('projectPage.back')}
            </RouterButtonLink>
            {canEdit ? <Button variant="outline" onClick={() => setEditing(true)} disabled={busy}>{t('projectPage.edit')}</Button> : null}
            {project.canManage && !archived ? (
              <Button variant="outline" onClick={() => setConfirmingArchive(true)} disabled={busy}>
                {t('projectPage.archive')}
              </Button>
            ) : null}
            {project.canManage && archived ? (
              <Button onClick={() => void reopen()} loading={busy}>
                {t('projectPage.reopen')}
              </Button>
            ) : null}
          </>
        }
      />
      {archived ? <p className={styles.note}>{t('projectPage.archivedNote')}</p> : null}
      <p role="status" className={styles.message}>
        {message}
      </p>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>

      <HubTabs project={project} />
      <div key={pathname} className={styles.pane}>
        <Outlet context={hub} />
      </div>

      {editing ? (
        <EditDialog
          project={project}
          isOwner={isOwner === true}
          onClose={() => setEditing(false)}
          onSaved={(next, changed) => {
            replace(next);
            setProblem(null);
            setMessage(changed ? t('projectPage.saved') : t('projectPage.nothingChanged'));
            setEditing(false);
          }}
        />
      ) : null}

      <Dialog
        open={confirmingArchive}
        onClose={() => !busy && setConfirmingArchive(false)}
        alert
        title={t('projectPage.archiveTitle')}
        description={t('projectPage.archiveBody', { name: project.name })}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmingArchive(false)} disabled={busy} data-autofocus>
              {t('company.cancel')}
            </Button>
            <Button onClick={() => void archive()} loading={busy}>
              {t('projectPage.confirmArchive')}
            </Button>
          </>
        }
      />
    </>
  );
}

/** PR-15: the sections of one project. The address says which one is open, so a link, a reload and the back button all land on the same
    tab, and every tab talks about the SAME project (it is loaded once, by the hub). */
function HubTabs({ project }: { project: ProjectDetail }) {
  const { t } = useT();
  const base = `/panel/projeler/${project.id}`;
  const tabs: Array<{ to: string; label: MessageKey; end?: boolean }> = [
    { to: base, label: 'hub.tabOverview', end: true },
    { to: `${base}/plan`, label: 'hub.tabPlan' },
    { to: `${base}/gorevler`, label: 'hub.tabTasks' },
    { to: `${base}/pano`, label: 'hub.tabBoard' },
    { to: `${base}/teslimat`, label: 'hub.tabDelivery' },
    { to: `${base}/surumler`, label: 'hub.tabReleases' },
  ];
  return (
    <nav aria-label={t('hub.tabsLabel')} className={styles.tabs}>
      {tabs.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end} className={styles.tab}>
          {t(tab.label)}
        </NavLink>
      ))}
    </nav>
  );
}

/** «Genel»: the project's facts and its team. */
export function OverviewTab() {
  const { t, locale } = useT();
  const { project, canEdit, busy, replace, notify, fail, removeMember } = useHub();
  return (
    <div className={styles.grid}>
        <Panel title={t('projectPage.detailsTitle')} icon="folder">
          <dl className={styles.facts}>
            <div>
              <dt>{t('projectPage.labelKey')}</dt>
              <dd className={styles.mono}>{project.key}</dd>
            </div>
            <div>
              <dt>{t('projectPage.labelStatus')}</dt>
              <dd>{t(STATUS_LABEL[project.status])}</dd>
            </div>
            <div>
              <dt>{t('projectPage.labelClient')}</dt>
              <dd>{project.client ? project.client.name : <span className={styles.muted}>{t('projects.noClient')}</span>}</dd>
            </div>
            <div>
              <dt>{t('projectPage.labelManager')}</dt>
              <dd>{project.manager.name}</dd>
            </div>
            <div>
              <dt>{t('projectPage.labelDue')}</dt>
              <dd>{project.dueDate ? <time dateTime={project.dueDate}>{formatDate(locale, project.dueDate)}</time> : <span className={styles.muted}>{t('projects.noDue')}</span>}</dd>
            </div>
            <div>
              <dt>{t('projectPage.labelCreatedBy')}</dt>
              <dd>{project.createdBy.name}</dd>
            </div>
            <div>
              <dt>{t('projectPage.labelCreated')}</dt>
              <dd>
                <time dateTime={project.createdAt}>{formatDateTime(locale, project.createdAt)}</time>
              </dd>
            </div>
          </dl>
          <h3 className={styles.sub}>{t('projectPage.labelDescription')}</h3>
          <p className={styles.description} dir="auto">{project.description ??<span className={styles.muted}>{t('projectPage.noDescription')}</span>}</p>
        </Panel>

      <TeamPanel
        project={project}
        canEdit={canEdit}
        busy={busy}
        onRemove={removeMember}
        onChanged={(next, text) => {
          replace(next);
          fail(null);
          notify(text);
        }}
        onProblem={(p) => {
          notify('');
          fail(p);
        }}
      />
    </div>
  );
}

/** «Plan»: the editor (or the read-only plan) and the publish panel. */
export function PlanTab() {
  const { project, published } = useHub();
  return <PlanPanel project={project} onPublished={published} />;
}

function TeamPanel({ project, canEdit, busy, onRemove, onChanged, onProblem }: { project: ProjectDetail; canEdit: boolean; busy: boolean; onRemove: (person: Person) => void; onChanged: (next: ProjectDetail, message: string) => void; onProblem: (problem: Problem) => void }) {
  const { t } = useT();
  const { manager, members } = project.team;
  return (
    <Panel title={t('projectPage.teamTitle')} icon="users" aside={String(members.length + 1)}>
      <Table caption={t('team.caption')} hideCaption>
        <thead>
          <tr>
            <th scope="col">{t('team.colName')}</th>
            <th scope="col">{t('team.colEmail')}</th>
            <th scope="col">{t('team.colRole')}</th>
            {canEdit ? (
              <th scope="col" className={styles.actionsHead}>
                <span className={styles.srOnly}>{t('team.actions')}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{manager.name}</th>
            <td className={styles.email}>{manager.email}</td>
            <td>
              <Badge tone="orange">{t('projectPage.teamManager')}</Badge>
            </td>
            {canEdit ? <td /> : null}
          </tr>
          {members.map((person) => (
            <tr key={person.id}>
              <th scope="row">{person.name}</th>
              <td className={styles.email}>{person.email}</td>
              <td>
                <Badge tone="neutral">{t(ROLE_LABEL[person.role])}</Badge>
              </td>
              {canEdit ? (
                <td className={styles.actionsCell}>
                  <Button variant="outline" onClick={() => onRemove(person)} disabled={busy} aria-label={t('projectPage.removeFor', { name: person.name })}>
                    {t('projectPage.remove')}
                  </Button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
      {members.length === 0 ? <p className={styles.muted}>{t('projectPage.teamEmpty')}</p> : null}
      {canEdit ? <AddMember project={project} busy={busy} onChanged={onChanged} onProblem={onProblem} /> : <p className={styles.muted}>{t('projectPage.onlyManager')}</p>}
    </Panel>
  );
}

function AddMember({ project, busy, onChanged, onProblem }: { project: ProjectDetail; busy: boolean; onChanged: (next: ProjectDetail, message: string) => void; onProblem: (problem: Problem) => void }) {
  const { t } = useT();
  const [people, setPeople] = useState<Member[] | 'failed' | null>(null);
  const [pick, setPick] = useState('');
  const [pending, setPending] = useState(false);

  // the people of the company are fetched when this panel appears (only for someone who may change the team)
  useEffect(() => {
    let alive = true;
    listMembers().then(
      (list) => alive && setPeople(list.members),
      () => alive && setPeople('failed'),
    );
    return () => {
      alive = false;
    };
  }, []);

  const taken = new Set([project.team.manager.id, ...project.team.members.map((m) => m.id)]);
  const eligible = Array.isArray(people) ? people.filter((p) => p.state !== 'disabled' && !taken.has(p.id)) : [];
  const chosen = eligible.find((p) => p.id === pick);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!chosen || pending) return;
    setPending(true);
    try {
      const next = await addProjectMember(project.id, chosen.id);
      setPick('');
      onChanged(next, t('projectPage.memberAdded', { name: chosen.name }));
    } catch (error) {
      onProblem(describe(error));
    } finally {
      setPending(false);
    }
  }

  if (people === null) return null;
  if (people === 'failed') return <p className={styles.muted}>{t('overview.loadFailed')}</p>;
  if (eligible.length === 0) return <p className={styles.muted}>{t('projectPage.addNone')}</p>;
  return (
    <form onSubmit={add} className={styles.addRow} noValidate>
      <FormField label={t('projectPage.addLabel')}>
        <Select name="userId" value={pick} disabled={pending || busy} onChange={(e) => setPick(e.target.value)}>
          <option value="">{t('projectPage.addPick')}</option>
          {eligible.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} — {t(ROLE_LABEL[p.role])}
            </option>
          ))}
        </Select>
      </FormField>
      <Button type="submit" disabled={!chosen || busy} loading={pending}>
        {t('projectPage.add')}
      </Button>
    </form>
  );
}

type Options = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; clients: ClientSummary[]; managers: Member[] };

function EditDialog({ project, isOwner, onClose, onSaved }: { project: ProjectDetail; isOwner: boolean; onClose: () => void; onSaved: (project: ProjectDetail, changed: boolean) => void }) {
  const { t } = useT();
  const nameRef = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState<Options>({ status: 'loading' });
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [clientId, setClientId] = useState(project.client?.id ?? '');
  const [dueDate, setDueDate] = useState(project.dueDate ?? '');
  const [managerId, setManagerId] = useState(project.manager.id);
  const [errors, setErrors] = useState<Partial<Record<Field, MessageKey>>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const afterServer = useRef(false);

  useEffect(() => {
    let alive = true;
    Promise.all([listClients(), isOwner ? listMembers() : Promise.resolve(null)]).then(
      ([clients, members]) => alive && setOptions({ status: 'ready', clients, managers: (members?.members ?? []).filter((m) => m.role !== 'developer' && m.state !== 'disabled') }),
      () => alive && setOptions({ status: 'failed' }),
    );
    return () => {
      alive = false;
    };
  }, [isOwner]);
  useEffect(() => {
    if (!pending && afterServer.current) {
      afterServer.current = false;
      nameRef.current?.focus();
    }
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const patch: ProjectPatch = {};
    const trimmed = name.trim();
    const found: typeof errors = {};
    if (trimmed === '') found.name = 'auth.errors.required';
    else if (trimmed.length > 120) found.name = 'company.errTooLong';
    if (description.trim().length > 2000) found.description = 'company.errTooLong';
    setErrors(found);
    if (Object.keys(found).length > 0) return void nameRef.current?.focus();

    if (trimmed !== project.name) patch.name = trimmed;
    if ((description.trim() || null) !== project.description) patch.description = description.trim() || null;
    if ((clientId || null) !== (project.client?.id ?? null)) patch.clientId = clientId || null;
    if ((dueDate || null) !== project.dueDate) patch.dueDate = dueDate || null;
    if (isOwner && managerId !== project.manager.id) patch.managerId = managerId;
    if (Object.keys(patch).length === 0) return onSaved(project, false); // nothing changed: no call

    setPending(true);
    try {
      onSaved(await updateProject(project.id, patch), true);
    } catch (error) {
      const own = fieldProblems(error, FIELDS);
      if (Object.keys(own).length > 0) {
        setErrors(own);
        afterServer.current = true;
      } else {
        setProblem(describe(error));
      }
    } finally {
      setPending(false);
    }
  }

  const err = (field: Field) => (errors[field] ? t(errors[field]) : undefined);
  const ready = options.status === 'ready' ? options : null;
  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title={t('projectPage.editTitle')}
      description={t('projectPage.editLead')}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t('company.cancel')}
          </Button>
          <Button type="submit" form="edit-project-form" loading={pending} disabled={ready === null}>
            {pending ? t('projectPage.saving') : t('projectPage.save')}
          </Button>
        </>
      }
    >
      <form id="edit-project-form" noValidate onSubmit={submit} className={styles.form}>
        <div role="alert" className={styles.alert} data-visible={problem || options.status === 'failed' ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : options.status === 'failed' ? t('projects.optionsFailed') : null}
        </div>
        <FormField label={t('projects.fieldName')} required error={err('name')}>
          <Input ref={nameRef} name="name" autoComplete="off" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label={t('projects.fieldDescription')} optional error={err('description')}>
          <TextArea name="description" rows={3} value={description} disabled={pending} onChange={(e) => setDescription(e.target.value)} />
        </FormField>
        <FormField label={t('projects.fieldClient')} optional error={err('clientId')}>
          <Select name="clientId" value={clientId} disabled={pending || ready === null} onChange={(e) => setClientId(e.target.value)}>
            <option value="">{t('projects.fieldClientNone')}</option>
            {(ready?.clients ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </FormField>
        {isOwner ? (
          <FormField label={t('projects.fieldManager')} required error={err('managerId')}>
            <Select name="managerId" value={managerId} disabled={pending || ready === null} onChange={(e) => setManagerId(e.target.value)}>
              {ready ? (
                ready.managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))
              ) : (
                <option value={project.manager.id}>{project.manager.name}</option>
              )}
            </Select>
          </FormField>
        ) : null}
        <FormField label={t('projects.fieldDue')} optional error={err('dueDate')}>
          <Input name="dueDate" type="date" value={dueDate} disabled={pending} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
      </form>
    </Dialog>
  );
}
