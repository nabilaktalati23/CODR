import { useId } from 'react';
import { Link } from 'react-router';
import AreaTag from '../../../components/AreaTag/AreaTag';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { useT, type MessageKey } from '../../../i18n';
import { formatNumber } from '../../../i18n/format';
import type { BoardTask, TaskStatus } from '../../../api';
import { useHub } from './hub';
import { BoardGate, TaskNotes } from './TasksTab';
import { STATUS_LABEL, useBoard } from './useBoard';
import styles from './Tasks.module.css';

const COLUMNS: TaskStatus[] = ['todo', 'in_progress', 'in_review', 'done'];
const PRIORITY_LABEL: Record<BoardTask['priority'], MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const PRIORITY_TONE: Record<BoardTask['priority'], BadgeTone> = { low: 'neutral', medium: 'info', high: 'orange' };

/* «Pano»: the Kanban. Four columns on a wide screen, stacked on a phone (each with its count) — D-31. A card moves with the buttons the
   server allows for THIS person (no drag and drop yet): the assignee starts and submits, the manager approves or sends back with a reason. */
export function BoardTab() {
  const { t, locale } = useT();
  const { project } = useHub();
  const { state, board, message, problem, buttons, dialogs } = useBoard(project.id);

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

  return (
    <>
      <BoardGate state={board.state} count={board.tasks.length} projectId={project.id} />
      {board.state === 'closed' ? <p className={styles.closed}>{t('tasks.closedNote')}</p> : null}
      <p role="status" className={styles.message}>
        {message}
      </p>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>
      {board.tasks.length > 0 ? (
        <div className={styles.board}>
          {COLUMNS.map((status) => (
            <Column key={status} projectId={project.id} status={status} tasks={board.tasks.filter((x) => x.status === status)} buttons={buttons} locale={locale} />
          ))}
        </div>
      ) : null}
      {dialogs}
    </>
  );
}

function Column({ projectId, status, tasks, buttons, locale }: { projectId: string; status: TaskStatus; tasks: BoardTask[]; buttons: (task: BoardTask) => React.ReactNode; locale: 'tr' | 'en' | 'ar' }) {
  const { t } = useT();
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.column} data-status={status}>
      <h3 id={id} className={styles.columnHead}>
        {t(STATUS_LABEL[status])}
        <span className={styles.columnCount}>{formatNumber(locale, tasks.length)}</span>
      </h3>
      {tasks.length === 0 ? <p className={styles.muted}>{t('tasks.columnEmpty')}</p> : null}
      <ul className={styles.cards}>
        {tasks.map((task) => (
          <li key={task.id} className={styles.card}>
            <p className={styles.cardTitle}>
              <Link to={`/panel/projeler/${projectId}/gorevler/${task.id}`} className={styles.link}>
                {task.title}
              </Link>
            </p>
            <div className={styles.cardMeta}>
              <AreaTag area={task.area} />
              <Badge tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Badge>
            </div>
            <p className={styles.note}>
              {task.module.name} · {task.assignee ? task.assignee.name : t('editor.unassigned')}
            </p>
            <TaskNotes task={task} />
            {task.acceptanceCriteria ? (
              <details className={styles.criteria}>
                <summary>{t('tasks.criteria')}</summary>
                <p dir="auto">{task.acceptanceCriteria}</p>
              </details>
            ) : null}
            {buttons(task)}
          </li>
        ))}
      </ul>
    </section>
  );
}
