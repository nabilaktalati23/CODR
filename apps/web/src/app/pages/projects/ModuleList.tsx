import { useId } from 'react';
import AreaTag from '../../../components/AreaTag/AreaTag';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatNumber } from '../../../i18n/format';
import type { PlanArea, TaskPriority } from '../../../api';
import styles from './ModuleList.module.css';

const PRIORITY_LABEL: Record<TaskPriority, MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const PRIORITY_TONE: Record<TaskPriority, BadgeTone> = { low: 'neutral', medium: 'info', high: 'orange' };

export type ListedModule = { id: string; name: string; description?: string | null; tasks: Array<{ id: string; title: string; area: PlanArea; priority: TaskPriority; criteria?: string | null; assignee?: { id: string; name: string } | null; needs?: string[] }> };

/* Modules with their tasks, read-only: the same list shows a project's plan and a Blueprint's preview. Each module is a named region
   (its heading) holding one table; a task's acceptance criteria sit quietly under its title. */
export default function ModuleList({ modules, showAssignee = false }: { modules: ListedModule[]; showAssignee?: boolean }) {
  return (
    <div className={styles.list}>
      {modules.map((module) => (
        <ModuleSection key={module.id} module={module} showAssignee={showAssignee} />
      ))}
    </div>
  );
}

function ModuleSection({ module, showAssignee }: { module: ListedModule; showAssignee: boolean }) {
  const { t, locale } = useT();
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.module}>
      <h3 id={id} className={styles.name}>
        {module.name}
        <span className={styles.count}>{formatNumber(locale, module.tasks.length)}</span>
      </h3>
      {module.description ? <p className={styles.description}>{module.description}</p> : null}
      <Table caption={`${t('plan.moduleLabel')}: ${module.name}`} hideCaption>
        <thead>
          <tr>
            <th scope="col">{t('plan.colTask')}</th>
            <th scope="col">{t('plan.colArea')}</th>
            <th scope="col">{t('plan.colPriority')}</th>
            {showAssignee ? <th scope="col">{t('editor.colAssignee')}</th> : null}
          </tr>
        </thead>
        <tbody>
          {module.tasks.map((task) => (
            <tr key={task.id}>
              <th scope="row">
                {task.title}
                {task.criteria ? <span className={styles.criteria}>{task.criteria}</span> : null}
                {task.needs && task.needs.length > 0 ? <span className={styles.criteria}>{t('editor.needs', { names: task.needs.join(', ') })}</span> : null}
              </th>
              <td>
                <AreaTag area={task.area} />
              </td>
              <td>
                <Badge tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Badge>
              </td>
              {showAssignee ? <td>{task.assignee ? task.assignee.name : <span className={styles.criteria}>{t('editor.unassigned')}</span>}</td> : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}
