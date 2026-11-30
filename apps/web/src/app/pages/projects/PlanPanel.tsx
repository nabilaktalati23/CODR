import { useCallback, useState } from 'react';
import { getProjectPlan, type Plan, type ProjectDetail } from '../../../api';
import { useT } from '../../../i18n';
import { formatDateTime, formatNumber } from '../../../i18n/format';
import { Panel } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { useRemote } from '../../useRemote';
import ModuleList from './ModuleList';
import PlanEditor from './PlanEditor';
import styles from './PlanEditor.module.css';
import taskStyles from './Tasks.module.css';
import PublishPanel from './PublishPanel';

/* The project's plan on the project page. Three shapes:
   - the project's manager / the Owner/Admin on a DRAFT project: the EDITOR (modules, tasks, assignment, dependencies) and the publish panel;
   - everybody else, or any project that is published / archived: the plan read-only, with the published version when there is one;
   - an empty plan for someone who cannot edit: a plain sentence. The server decides again for every call. */
export default function PlanPanel({ project, onPublished }: { project: ProjectDetail; onPublished: (plan: Plan) => void }) {
  const { t, locale } = useT();
  const load = useCallback(() => getProjectPlan(project.id), [project.id]);
  const { state } = useRemote(load);
  const [local, setLocal] = useState<{ base: Plan; plan: Plan } | null>(null);
  const loaded = state.status === 'ready' ? state.data : null;
  const plan = loaded ? (local && local.base === loaded ? local.plan : loaded) : null;
  const editable = project.canManage && project.status === 'draft' && plan?.version === null;
  const setPlan = (next: Plan) => loaded && setLocal({ base: loaded, plan: next });

  return (
    <div className={styles.publish}>
      <Panel title={t('plan.title')} icon="file" aside={plan ? t('plan.summary', { modules: formatNumber(locale, plan.modules.length), tasks: formatNumber(locale, plan.taskCount) }) : undefined}>
        {state.status === 'loading' ? (
          <p role="status" className={`${styles.muted} ${taskStyles.loading}`}>
            {t('common.loading')}
          </p>
        ) : null}
        {state.status === 'failed' ? <p className={styles.muted}>{t('overview.loadFailed')}</p> : null}
        {plan?.version ? (
          <p className={styles.versionNote}>
            {t('publish.version', { number: plan.version.number })} · {t('publish.by', { name: plan.version.publishedBy.name })} · <time dateTime={plan.version.publishedAt}>{formatDateTime(locale, plan.version.publishedAt)}</time> · {t('publish.locked')}
          </p>
        ) : null}
        {plan && editable ? <PlanEditor project={project} plan={plan} onPlan={setPlan} /> : null}
        {plan && !editable && plan.modules.length === 0 ? (
          <>
            <p className={styles.muted}>{project.canManage ? t('plan.empty') : t('plan.emptyNoAccess')}</p>
            {project.canManage && project.status === 'draft' ? <RouterButtonLink href={`/panel/projeler/${project.id}/blueprint`}>{t('plan.choose')}</RouterButtonLink> : null}
          </>
        ) : null}
        {plan && !editable && plan.modules.length > 0 ? (
          <ModuleList
            showAssignee
            modules={plan.modules.map((m) => ({
              id: m.id,
              name: m.name,
              description: m.description,
              tasks: m.tasks.map((task) => ({ id: task.id, title: task.title, area: task.area, priority: task.priority, criteria: task.acceptanceCriteria, assignee: task.assignee, needs: task.dependsOn.map((id) => plan.modules.flatMap((x) => x.tasks).find((x) => x.id === id)?.title ?? '') })),
            }))}
          />
        ) : null}
      </Panel>
      {plan && editable ? (
        <PublishPanel
          project={project}
          plan={plan}
          onPublished={(next) => {
            setPlan(next);
            onPublished(next);
          }}
        />
      ) : null}
    </div>
  );
}
