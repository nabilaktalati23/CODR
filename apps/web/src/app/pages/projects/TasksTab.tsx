import { useState } from 'react';
import AreaTag from '../../../components/AreaTag/AreaTag';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Select } from '../../../components/Select';
import StatusBadge, { type TaskStatus as BadgeStatus } from '../../../components/StatusBadge/StatusBadge';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatNumber } from '../../../i18n/format';
import { Link } from 'react-router';
import type { BoardTask, TaskStatus } from '../../../api';
import { useAuth } from '../../auth';
import { Panel, StateBlock } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { useHub } from './hub';
import { useBoard } from './useBoard';
import styles from './Tasks.module.css';

const BADGE: Record<TaskStatus, BadgeStatus> = { todo: 'todo', in_progress: 'inProgress', in_review: 'inReview', done: 'done' };
const PRIORITY_LABEL: Record<BoardTask['priority'], MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const PRIORITY_TONE: Record<BoardTask['priority'], BadgeTone> = { low: 'neutral', medium: 'info', high: 'orange' };
const STATUSES: TaskStatus[] = ['todo', 'in_progress', 'in_review', 'done'];
const AREAS: BoardTask['area'][] = ['fe', 'be', 'db', 'ts'];

/** What a card or a row says besides the title: what it waits for, why it came back, who approved it. */
export function TaskNotes({ task }: { task: BoardTask }) {
  const { t } = useT();
  const waiting = task.dependsOn.filter((d) => d.status !== 'done');
  return (
    <>
      {task.returnedReason ? <span className={styles.returned}>{t('tasks.returned', { reason: task.returnedReason })}</span> : null}
      {waiting.length > 0 ? <span className={styles.note}>{t('editor.needs', { names: waiting.map((d) => d.title).join(', ') })}</span> : null}
      {task.status === 'done' && task.approvedBy ? <span className={styles.note}>{t('tasks.approvedBy', { name: task.approvedBy.name })}</span> : null}
    </>
  );
}

/** What to show instead of the tasks when there are none to show (not published yet, or nothing at all). */
export function BoardGate({ state, count, projectId }: { state: 'not_published' | 'open' | 'closed'; count: number; projectId: string }) {
  const { t } = useT();
  const { canEdit } = useHub();
  if (state === 'not_published') {
    // only someone who may edit the plan gets the way to it; everybody else is told why the list is empty
    return (
      <StateBlock
        kind="empty"
        level={2}
        icon="clock"
        title={t('tasks.notPublishedTitle')}
        reason={canEdit ? t('tasks.notPublished') : t('tasks.notPublishedMember')}
        action={
          canEdit ? (
            <RouterButtonLink href={`/panel/projeler/${projectId}/plan`} variant="outline">
              {t('tasks.goPlan')}
            </RouterButtonLink>
          ) : undefined
        }
      />
    );
  }
  if (count === 0) return <p className={styles.muted}>{t('tasks.emptyAll')}</p>;
  return null;
}

/** «Görevler»: every task of the published plan as a list, with filters by status, assignee, module and area. */
export function TasksTab() {
  const { t, locale } = useT();
  const { project } = useHub();
  const { state: auth } = useAuth();
  const me = auth.status === 'signed-in' && auth.session.kind === 'user' ? auth.session.user.id : null;
  const { state, board, message, problem, buttons, dialogs } = useBoard(project.id);
  const [status, setStatus] = useState('');
  const [assignee, setAssignee] = useState('');
  const [module, setModule] = useState('');
  const [area, setArea] = useState('');

  if (state.status === 'loading') {
    return (
      <p role="status" className={`${styles.muted} ${styles.loading}`}>
        {t('common.loading')}
      </p>
    );
  }
  if (state.status === 'failed' || !board) {
    return (
      <div role="alert" className={styles.failure}>
        {t('overview.loadFailed')}
      </div>
    );
  }

  const people = [...new Map(board.tasks.filter((x) => x.assignee).map((x) => [x.assignee!.id, x.assignee!.name])).entries()];
  const modules = [...new Map(board.tasks.map((x) => [x.module.id, x.module.name])).entries()];
  const shown = board.tasks.filter(
    (x) =>
      (status === '' || x.status === status) &&
      (assignee === '' || (assignee === 'none' ? x.assignee === null : assignee === 'me' ? x.assignee?.id === me : x.assignee?.id === assignee)) &&
      (module === '' || x.module.id === module) &&
      (area === '' || x.area === area),
  );

  return (
    <Panel title={t('hub.tabTasks')} icon="file" aside={t('tasks.count', { count: formatNumber(locale, shown.length) })}>
      <BoardGate state={board.state} count={board.tasks.length} projectId={project.id} />
      {board.state === 'closed' ? <p className={styles.closed}>{t('tasks.closedNote')}</p> : null}
      <p role="status" className={styles.message}>
        {message}
      </p>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>
      {board.tasks.length > 0 ? (
        <>
          <div className={styles.filters}>
            <label>
              {t('tasks.filterStatus')}
              <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">{t('tasks.filterAll')}</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s === 'in_progress' ? 'inProgress' : s === 'in_review' ? 'inReview' : s}` as MessageKey)}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              {t('tasks.filterAssignee')}
              <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">{t('tasks.filterAll')}</option>
                <option value="me">{t('tasks.filterMine')}</option>
                <option value="none">{t('tasks.filterUnassigned')}</option>
                {people.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              {t('tasks.filterModule')}
              <Select value={module} onChange={(e) => setModule(e.target.value)}>
                <option value="">{t('tasks.filterAll')}</option>
                {modules.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              {t('tasks.filterArea')}
              <Select value={area} onChange={(e) => setArea(e.target.value)}>
                <option value="">{t('tasks.filterAll')}</option>
                {AREAS.map((a) => (
                  <option key={a} value={a}>
                    {t(`area.${a}` as MessageKey)}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          {shown.length === 0 ? (
            <p className={styles.muted}>{t('tasks.emptyFiltered')}</p>
          ) : (
            <Table caption={t('tasks.count', { count: formatNumber(locale, shown.length) })} hideCaption>
              <thead>
                <tr>
                  <th scope="col">{t('plan.colTask')}</th>
                  <th scope="col">{t('tasks.colModule')}</th>
                  <th scope="col">{t('plan.colArea')}</th>
                  <th scope="col">{t('plan.colPriority')}</th>
                  <th scope="col">{t('editor.colAssignee')}</th>
                  <th scope="col">{t('projectPage.labelStatus')}</th>
                  <th scope="col">{t('tasks.colMove')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((task) => (
                  <tr key={task.id}>
                    <th scope="row">
                      <Link to={`/panel/projeler/${project.id}/gorevler/${task.id}`} className={styles.link}>
                        {task.title}
                      </Link>
                      <TaskNotes task={task} />
                    </th>
                    <td>{task.module.name}</td>
                    <td>
                      <AreaTag area={task.area} />
                    </td>
                    <td>
                      <Badge tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Badge>
                    </td>
                    <td>{task.assignee ? task.assignee.name : <span className={styles.note}>{t('editor.unassigned')}</span>}</td>
                    <td>
                      <StatusBadge status={BADGE[task.status]} />
                    </td>
                    <td>{buttons(task)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </>
      ) : null}
      {dialogs}
    </Panel>
  );
}
