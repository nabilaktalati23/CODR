import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { getMyTasks, type MyTask, type TaskStatus } from '../../../api';
import AreaTag from '../../../components/AreaTag/AreaTag';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Select } from '../../../components/Select';
import StatusBadge, { type TaskStatus as BadgeStatus } from '../../../components/StatusBadge/StatusBadge';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatNumber } from '../../../i18n/format';
import { PageHead, Panel, StateBlock } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { PATHS } from '../../paths';
import { useRemote } from '../../useRemote';
import { STATUS_LABEL, useMoves } from '../projects/useBoard';
import styles from './Work.module.css';

const BADGE: Record<TaskStatus, BadgeStatus> = { todo: 'todo', in_progress: 'inProgress', in_review: 'inReview', done: 'done' };
const PRIORITY_LABEL: Record<MyTask['priority'], MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const PRIORITY_TONE: Record<MyTask['priority'], BadgeTone> = { low: 'neutral', medium: 'info', high: 'orange' };
const STATUSES: TaskStatus[] = ['in_progress', 'todo', 'in_review', 'done'];

/* «Görevlerim»: every task given to THIS person, from all the active projects, with the moves they may make (D-35). The server sends
   only their own tasks; a move is the same one the board makes, and the list is read again after it. */
export default function MyTasksPage() {
  const { t, locale } = useT();
  const { state } = useRemote(getMyTasks);
  const [local, setLocal] = useState<{ base: MyTask[]; tasks: MyTask[] } | null>(null);
  const [status, setStatus] = useState('');
  const [project, setProject] = useState('');
  const loaded = state.status === 'ready' ? state.data : null;
  const tasks = loaded ? (local && local.base === loaded ? local.tasks : loaded) : null;
  const refresh = async () => {
    const fresh = await getMyTasks();
    if (loaded) setLocal({ base: loaded, tasks: fresh });
  };
  const moves = useMoves(
    (task) => (tasks ?? []).find((x) => x.id === task.id)?.project.id ?? '',
    () => void refresh().catch(() => undefined),
    refresh,
  );

  useEffect(() => {
    document.title = `${t('myTasks.title')} — CODR`;
  }, [t]);

  const head = <PageHead title={t('myTasks.title')} lead={t('myTasks.lead')} />;
  if (state.status === 'loading') {
    return (
      <>
        {head}
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (state.status === 'failed' || !tasks) {
    return (
      <>
        {head}
        <div role="alert" className={styles.failure}>
          {t('overview.loadFailed')} {state.status === 'failed' ? t(state.message) : ''}
        </div>
      </>
    );
  }

  const projects = [...new Map(tasks.map((x) => [x.project.id, `${x.project.key} · ${x.project.name}`])).entries()];
  const shown = tasks.filter((x) => (status === '' || x.status === status) && (project === '' || x.project.id === project));

  return (
    <>
      {head}
      <p role="status" className={styles.message}>
        {moves.message}
      </p>
      <div role="alert" className={styles.alert} data-visible={moves.problem ? 'true' : undefined}>
        {moves.problem ? t(moves.problem.key, moves.problem.params) : null}
      </div>
      <Panel title={t('myTasks.caption')} icon="file" aside={formatNumber(locale, shown.length)}>
        {tasks.length === 0 ? (
          <StateBlock kind="empty" icon="file" title={t('myTasks.emptyTitle')} reason={t('myTasks.empty')} action={<RouterButtonLink href={`${PATHS.memberHome}/projeler`} variant="outline">{t('member.navProjects')}</RouterButtonLink>} />
        ) : (
          <>
            <div className={styles.filters}>
              <label>
                {t('tasks.filterStatus')}
                <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">{t('tasks.filterAll')}</option>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(STATUS_LABEL[s])}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {t('myTasks.filterProject')}
                <Select value={project} onChange={(e) => setProject(e.target.value)}>
                  <option value="">{t('tasks.filterAll')}</option>
                  {projects.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
            {shown.length === 0 ? (
              <p className={styles.muted}>{t('myTasks.emptyFiltered')}</p>
            ) : (
              <Table caption={t('myTasks.caption')} hideCaption>
                <thead>
                  <tr>
                    <th scope="col">{t('plan.colTask')}</th>
                    <th scope="col">{t('myTasks.colProject')}</th>
                    <th scope="col">{t('plan.colArea')}</th>
                    <th scope="col">{t('plan.colPriority')}</th>
                    <th scope="col">{t('projectPage.labelStatus')}</th>
                    <th scope="col">{t('tasks.colMove')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((task) => (
                    <tr key={task.id}>
                      <th scope="row">
                        <Link to={`/panel/projeler/${task.project.id}/gorevler/${task.id}`} className={styles.link}>
                          {task.title}
                        </Link>
                        {task.returnedReason ? <span className={styles.returned}>{t('tasks.returned', { reason: task.returnedReason })}</span> : null}
                        {task.waitingFor.length > 0 ? <span className={styles.note}>{t('editor.needs', { names: task.waitingFor.join(', ') })}</span> : null}
                      </th>
                      <td>
                        {task.project.key} · {task.project.name}
                        <span className={styles.note}>{task.module.name}</span>
                      </td>
                      <td>
                        <AreaTag area={task.area} />
                      </td>
                      <td>
                        <Badge tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Badge>
                      </td>
                      <td>
                        <StatusBadge status={BADGE[task.status]} />
                      </td>
                      <td>{moves.buttons(task)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </>
        )}
      </Panel>
      {moves.dialogs}
    </>
  );
}
