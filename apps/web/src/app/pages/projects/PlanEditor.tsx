import { useState } from 'react';
import { moveModule, moveTask, removeModule, removeTask, updateTask, type Plan, type PlanModule, type PlanTask, type ProjectDetail } from '../../../api';
import AreaTag from '../../../components/AreaTag/AreaTag';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { Select } from '../../../components/Select';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatNumber } from '../../../i18n/format';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { describe, type Problem } from '../company/problems';
import { AddModuleDialog, ModuleDialog, TaskDialog } from './PlanDialogs';
import styles from './PlanEditor.module.css';

const PRIORITY_LABEL: Record<PlanTask['priority'], MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const PRIORITY_TONE: Record<PlanTask['priority'], BadgeTone> = { low: 'neutral', medium: 'info', high: 'orange' };

type Dialogs =
  | { kind: 'addModule' }
  | { kind: 'editModule'; module: PlanModule }
  | { kind: 'addTask'; module: PlanModule }
  | { kind: 'editTask'; module: PlanModule; task: PlanTask }
  | { kind: 'removeModule'; module: PlanModule }
  | { kind: 'removeTask'; task: PlanTask };

/* The plan EDITOR (PR-11…PR-13): modules and tasks of a draft project — add, rename, move, delete; give each task to somebody on the team by
   hand; edit title, area, priority, criteria and dependencies. Shown only to the project's manager and the Owner/Admin while the project is
   a draft (the server decides again for every call). Every call answers with the whole plan, which replaces what is shown. */
export default function PlanEditor({ project, plan, onPlan }: { project: ProjectDetail; plan: Plan; onPlan: (plan: Plan) => void }) {
  const { t, locale } = useT();
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const team = [project.team.manager, ...project.team.members];
  const title = (id: string) => plan.modules.flatMap((m) => m.tasks).find((x) => x.id === id)?.title ?? '';

  async function run(work: () => Promise<Plan>, text: (next: Plan) => string): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    setMessage('');
    try {
      const next = await work();
      onPlan(next);
      setMessage(text(next));
      return true;
    } catch (error) {
      setProblem(describe(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const done = (next: Plan, key: MessageKey) => {
    onPlan(next);
    setProblem(null);
    setMessage(t(key));
    setDialog(null);
  };
  const assign = (task: PlanTask, userId: string) =>
    run(
      () => updateTask(project.id, task.id, { assigneeId: userId || null }),
      () => (userId ? t('editor.assigned', { task: task.title, name: team.find((p) => p.id === userId)?.name ?? '' }) : t('editor.unassignedOk', { task: task.title })),
    );

  return (
    <>
      <div className={styles.toolbar}>
        <Button onClick={() => setDialog({ kind: 'addModule' })} disabled={busy}>
          {t('editor.addModule')}
        </Button>
        {plan.modules.length === 0 ? (
          <RouterButtonLink href={`/panel/projeler/${project.id}/blueprint`} variant="outline">
            {t('plan.choose')}
          </RouterButtonLink>
        ) : null}
      </div>
      <p role="status" className={styles.message}>
        {message}
      </p>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>
      {plan.modules.length === 0 ? <p className={styles.muted}>{t('editor.emptyPlan')}</p> : null}

      <div className={styles.list}>
        {plan.modules.map((module, mi) => (
          <section key={module.id} aria-labelledby={`module-${module.id}`} className={styles.module}>
            <div className={styles.moduleHead}>
              <h3 id={`module-${module.id}`} className={styles.moduleName}>
                {module.name}
                <span className={styles.count}>{formatNumber(locale, module.tasks.length)}</span>
              </h3>
              <div className={styles.buttons}>
                <Button variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'addTask', module })} aria-label={t('editor.addTaskTo', { name: module.name })}>
                  {t('editor.addTask')}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'editModule', module })} aria-label={t('editor.renameModule', { name: module.name })}>
                  {t('editor.rename')}
                </Button>
                <Button variant="outline" disabled={busy || mi === 0} onClick={() => void run(() => moveModule(project.id, module.id, 'up'), () => '')} aria-label={t('editor.moveModuleUp', { name: module.name })}>
                  <span aria-hidden="true">↑</span>
                </Button>
                <Button variant="outline" disabled={busy || mi === plan.modules.length - 1} onClick={() => void run(() => moveModule(project.id, module.id, 'down'), () => '')} aria-label={t('editor.moveModuleDown', { name: module.name })}>
                  <span aria-hidden="true">↓</span>
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'removeModule', module })} aria-label={t('editor.removeModule', { name: module.name })}>
                  {t('editor.remove')}
                </Button>
              </div>
            </div>
            {module.description ? <p className={styles.muted}>{module.description}</p> : null}
            {module.tasks.length === 0 ? (
              <p className={styles.muted}>{t('editor.noTasks')}</p>
            ) : (
              <Table caption={`${t('plan.moduleLabel')}: ${module.name}`} hideCaption>
                <thead>
                  <tr>
                    <th scope="col">{t('plan.colTask')}</th>
                    <th scope="col">{t('plan.colArea')}</th>
                    <th scope="col">{t('plan.colPriority')}</th>
                    <th scope="col">{t('editor.colAssignee')}</th>
                    <th scope="col" className={styles.actionsHead}>
                      <span className={styles.srOnly}>{t('editor.colActions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {module.tasks.map((task, ti) => (
                    <tr key={task.id}>
                      <th scope="row">
                        {task.title}
                        {task.acceptanceCriteria ? <span className={styles.criteria}>{task.acceptanceCriteria}</span> : null}
                        {task.dependsOn.length > 0 ? <span className={styles.criteria}>{t('editor.needs', { names: task.dependsOn.map(title).join(', ') })}</span> : null}
                      </th>
                      <td>
                        <AreaTag area={task.area} />
                      </td>
                      <td>
                        <Badge tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Badge>
                      </td>
                      <td className={styles.assigneeCell}>
                        <Select value={task.assignee?.id ?? ''} disabled={busy} aria-label={t('editor.assigneeFor', { name: task.title })} onChange={(e) => void assign(task, e.target.value)}>
                          <option value="">{t('editor.unassigned')}</option>
                          {team.map((person) => (
                            <option key={person.id} value={person.id}>
                              {person.name}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className={styles.actionsCell}>
                        <div className={styles.buttons}>
                          <Button variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'editTask', module, task })} aria-label={t('editor.editTask', { name: task.title })}>
                            {t('editor.edit')}
                          </Button>
                          <Button variant="outline" disabled={busy || ti === 0} onClick={() => void run(() => moveTask(project.id, task.id, 'up'), () => '')} aria-label={t('editor.moveTaskUp', { name: task.title })}>
                            <span aria-hidden="true">↑</span>
                          </Button>
                          <Button variant="outline" disabled={busy || ti === module.tasks.length - 1} onClick={() => void run(() => moveTask(project.id, task.id, 'down'), () => '')} aria-label={t('editor.moveTaskDown', { name: task.title })}>
                            <span aria-hidden="true">↓</span>
                          </Button>
                          <Button variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'removeTask', task })} aria-label={t('editor.removeTask', { name: task.title })}>
                            {t('editor.remove')}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </section>
        ))}
      </div>

      {dialog?.kind === 'addModule' ? <AddModuleDialog projectId={project.id} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog?.kind === 'editModule' ? <ModuleDialog projectId={project.id} module={dialog.module} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog?.kind === 'addTask' ? <TaskDialog projectId={project.id} plan={plan} module={dialog.module} task={null} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog?.kind === 'editTask' ? <TaskDialog projectId={project.id} plan={plan} module={dialog.module} task={dialog.task} onClose={() => setDialog(null)} onDone={done} /> : null}

      <Dialog
        open={dialog?.kind === 'removeModule'}
        onClose={() => !busy && setDialog(null)}
        alert
        title={t('editor.removeModuleTitle')}
        description={dialog?.kind === 'removeModule' ? t('editor.removeModuleBody', { name: dialog.module.name, count: dialog.module.tasks.length }) : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy} data-autofocus>
              {t('company.cancel')}
            </Button>
            <Button
              loading={busy}
              onClick={async () => {
                if (dialog?.kind !== 'removeModule') return;
                const target = dialog.module;
                if (await run(() => removeModule(project.id, target.id), () => t('editor.moduleRemoved'))) setDialog(null);
              }}
            >
              {t('editor.confirmRemove')}
            </Button>
          </>
        }
      />
      <Dialog
        open={dialog?.kind === 'removeTask'}
        onClose={() => !busy && setDialog(null)}
        alert
        title={t('editor.removeTaskTitle')}
        description={dialog?.kind === 'removeTask' ? t('editor.removeTaskBody', { name: dialog.task.title }) : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy} data-autofocus>
              {t('company.cancel')}
            </Button>
            <Button
              loading={busy}
              onClick={async () => {
                if (dialog?.kind !== 'removeTask') return;
                const target = dialog.task;
                if (await run(() => removeTask(project.id, target.id), () => t('editor.taskRemoved'))) setDialog(null);
              }}
            >
              {t('editor.confirmRemove')}
            </Button>
          </>
        }
      />
    </>
  );
}
