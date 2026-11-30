import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { createProject, listClients, listMembers, listProjects, type ClientSummary, type Member, type NewProjectInput, type ProjectStatus, type ProjectSummary } from '../../../api';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Select } from '../../../components/Select';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatDate, formatNumber } from '../../../i18n/format';
import { useAuth } from '../../auth';
import { PageHead, Panel, StateBlock } from '../../ui/blocks';
import { useRemote } from '../../useRemote';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { PROJECT_KEY, suggestKey } from './projectKey';
import { TextArea } from './TextArea';
import styles from './ProjectsPage.module.css';

const STATUS_LABEL: Record<ProjectStatus, MessageKey> = { draft: 'projects.statusDraft', active: 'projects.statusActive', archived: 'projects.statusArchived' };
const STATUS_TONE: Record<ProjectStatus, BadgeTone> = { draft: 'info', active: 'ok', archived: 'neutral' };
const FILTERS = ['open', 'all', 'draft', 'active', 'archived'] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABEL: Record<Filter, MessageKey> = { open: 'projects.filterOpen', all: 'projects.filterAll', draft: 'projects.filterDraft', active: 'projects.filterActive', archived: 'projects.filterArchived' };
const matches = (project: ProjectSummary, filter: Filter) => (filter === 'all' ? true : filter === 'open' ? project.status !== 'archived' : project.status === filter);

const FIELDS = ['key', 'name', 'description', 'clientId', 'managerId', 'dueDate'] as const;
type Field = (typeof FIELDS)[number];

/* «Projeler»: the projects THIS person may see (the server decides: the Owner/Admin all, a PM those they manage or belong to, a developer
   those they belong to) and the «new project» form for the people who may create one (Owner/Admin and PM). The server checks again. */
export default function ProjectsPage() {
  const { t, locale } = useT();
  const { state: auth } = useAuth();
  const { state } = useRemote(listProjects);
  const [added, setAdded] = useState<{ base: ProjectSummary[]; projects: ProjectSummary[] } | null>(null);
  const [filter, setFilter] = useState<Filter>('open');
  const [params] = useSearchParams();
  const [creating, setCreating] = useState(params.get('yeni') === '1');
  const [message, setMessage] = useState('');
  const me = auth.status === 'signed-in' && auth.session.kind === 'user' ? auth.session.user : null;
  const canCreate = me !== null && me.role !== 'developer';

  useEffect(() => {
    document.title = `${t('projects.title')} — CODR`;
  }, [t]);

  if (state.status === 'loading') {
    return (
      <>
        <PageHead title={t('projects.title')} lead={t('projects.lead')} />
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (state.status === 'failed') {
    return (
      <>
        <PageHead title={t('projects.title')} lead={t('projects.lead')} />
        <div role="alert" className={styles.failure}>
          <p>
            {t('overview.loadFailed')} {t(state.message)}
          </p>
        </div>
      </>
    );
  }

  const base = state.data;
  const projects = added && added.base === base ? added.projects : base;
  // the top-bar search (?q=): matches the project key, name or client, ignoring case
  const q = (params.get('q') ?? '').trim().toLocaleLowerCase(locale);
  const found = (p: ProjectSummary) => !q || [p.key, p.name, p.client?.name ?? ''].some((v) => v.toLocaleLowerCase(locale).includes(q));
  const shown = projects.filter((p) => matches(p, filter) && found(p));
  const empty = projects.length === 0 ? (canCreate ? t('projects.emptyCanCreate') : t('projects.emptyMember')) : t('projects.emptyFiltered');

  return (
    <>
      <PageHead
        title={t('projects.title')}
        lead={t('projects.lead')}
        actions={
          canCreate ? (
            <Button onClick={() => setCreating(true)}>{t('projects.new')}</Button>
          ) : undefined
        }
      />
      {me && me.role !== 'owner' ? <p className={styles.note}>{me.role === 'pm' ? t('projects.seeOwn') : t('projects.seeOwnDev')}</p> : null}
      <p role="status" className={styles.message}>
        {message}
      </p>

      <Panel title={t('projects.caption')} icon="folder" aside={formatNumber(locale, shown.length)}>
        <div className={styles.filter}>
          <label htmlFor="project-filter">{t('projects.filterLabel')}</label>
          <Select id="project-filter" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            {FILTERS.map((f) => (
              <option key={f} value={f}>
                {t(FILTER_LABEL[f])}
              </option>
            ))}
          </Select>
        </div>
        {shown.length === 0 ? (
          projects.length === 0 ? (
            <StateBlock
              kind="empty"
              icon="folder"
              title={t('projects.emptyTitle')}
              reason={empty}
            />
          ) : (
            <p className={styles.muted}>{empty}</p>
          )
        ) : (
          <Table caption={t('projects.caption')} hideCaption>
            <thead>
              <tr>
                <th scope="col">{t('projects.colKey')}</th>
                <th scope="col">{t('projects.colName')}</th>
                <th scope="col">{t('projects.colClient')}</th>
                <th scope="col">{t('projects.colManager')}</th>
                <th scope="col">{t('projects.colStatus')}</th>
                <th scope="col">{t('projects.colTeam')}</th>
                <th scope="col">{t('projects.colDue')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((project) => (
                <tr key={project.id}>
                  <td className={styles.key}>{project.key}</td>
                  <th scope="row">
                    <Link to={`/panel/projeler/${project.id}`} className={styles.link}>
                      {project.name}
                    </Link>
                  </th>
                  <td>{project.client ? project.client.name : <span className={styles.muted}>{t('projects.noClient')}</span>}</td>
                  <td>{project.manager.name}</td>
                  <td>
                    <Badge tone={STATUS_TONE[project.status]}>{t(STATUS_LABEL[project.status])}</Badge>
                  </td>
                  <td className={styles.num}>{formatNumber(locale, project.teamSize)}</td>
                  <td className={styles.time}>{project.dueDate ? <time dateTime={project.dueDate}>{formatDate(locale, project.dueDate)}</time> : <span className={styles.muted}>{t('projects.noDue')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>

      {canCreate && me ? (
        <NewProjectDialog
          open={creating}
          me={me}
          onClose={() => setCreating(false)}
          onCreated={(project) => {
            setAdded({ base, projects: [project, ...projects] });
            setFilter('open');
            setMessage(t('projects.createdOk', { name: project.name }));
            setCreating(false);
          }}
        />
      ) : null}
    </>
  );
}

type Options = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; clients: ClientSummary[]; managers: Member[] };

/* Mounted only while the form is open: every opening starts empty and fetches fresh clients. */
function NewProjectDialog({ open, me, onClose, onCreated }: { open: boolean; me: { id: string; role: 'owner' | 'pm' | 'developer' }; onClose: () => void; onCreated: (project: ProjectSummary) => void }) {
  return open ? <NewProjectForm me={me} onClose={onClose} onCreated={onCreated} /> : null;
}

function NewProjectForm({ me, onClose, onCreated }: { me: { id: string; role: 'owner' | 'pm' | 'developer' }; onClose: () => void; onCreated: (project: ProjectSummary) => void }) {
  const { t } = useT();
  const isOwner = me.role === 'owner';
  const keyRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState<Options>({ status: 'loading' });
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [clientId, setClientId] = useState('');
  const [managerId, setManagerId] = useState(me.id);
  const [dueDate, setDueDate] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, MessageKey>>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const afterServer = useRef<Partial<Record<Field, MessageKey>> | null>(null);

  // the clients and (for the Owner/Admin) the possible managers are fetched when the form opens, so the page itself stays light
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

  const focusFirst = (bad: Partial<Record<Field, MessageKey>>) => {
    if (bad.key) keyRef.current?.focus();
    else if (bad.name) nameRef.current?.focus();
  };
  useEffect(() => {
    if (!pending && afterServer.current) {
      focusFirst(afterServer.current);
      afterServer.current = null;
    }
  });

  const reset = () => {
    setKey('');
    setKeyTouched(false);
    setName('');
    setDescription('');
    setClientId('');
    setManagerId(me.id);
    setDueDate('');
    setErrors({});
    setProblem(null);
  };
  const close = () => {
    if (pending) return;
    reset();
    onClose();
  };

  function changeName(value: string) {
    setName(value);
    if (!keyTouched) setKey(suggestKey(value)); // a suggestion until the person types their own key
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const input: NewProjectInput = { key: key.trim().toLocaleUpperCase('en'), name: name.trim() };
    if (description.trim()) input.description = description.trim();
    if (clientId) input.clientId = clientId;
    if (isOwner && managerId !== me.id) input.managerId = managerId;
    if (dueDate) input.dueDate = dueDate;

    const found: typeof errors = {};
    if (input.key === '') found.key = 'auth.errors.required';
    else if (!PROJECT_KEY.test(input.key)) found.key = 'projects.errKey';
    if (input.name === '') found.name = 'auth.errors.required';
    else if (input.name.length > 120) found.name = 'company.errTooLong';
    if ((input.description?.length ?? 0) > 2000) found.description = 'company.errTooLong';
    setErrors(found);
    if (Object.keys(found).length > 0) return void focusFirst(found);

    setPending(true);
    try {
      const project = await createProject(input);
      reset();
      onCreated(project);
    } catch (error) {
      const own = fieldProblems(error, FIELDS);
      if (Object.keys(own).length > 0) {
        setErrors(own);
        afterServer.current = own;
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
      onClose={close}
      title={t('projects.newTitle')}
      description={t('projects.newLead')}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={pending}>
            {t('company.cancel')}
          </Button>
          <Button type="submit" form="new-project-form" loading={pending} disabled={ready === null}>
            {pending ? t('projects.creating') : t('projects.create')}
          </Button>
        </>
      }
    >
      <form id="new-project-form" noValidate onSubmit={submit} className={styles.form}>
        <div role="alert" className={styles.alert} data-visible={problem || options.status === 'failed' ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : options.status === 'failed' ? t('projects.optionsFailed') : null}
        </div>
        <FormField label={t('projects.fieldName')} required error={err('name')}>
          <Input ref={nameRef} name="name" autoComplete="off" value={name} disabled={pending} onChange={(e) => changeName(e.target.value)} />
        </FormField>
        <FormField label={t('projects.fieldKey')} required hint={t('projects.fieldKeyHint')} error={err('key')}>
          <Input
            ref={keyRef}
            name="key"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={6}
            value={key}
            disabled={pending}
            onChange={(e) => {
              setKeyTouched(true);
              setKey(e.target.value.toLocaleUpperCase('en'));
            }}
          />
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
              {(ready?.managers ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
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
