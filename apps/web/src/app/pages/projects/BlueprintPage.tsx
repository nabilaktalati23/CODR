import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { applyBlueprint, getBlueprint, getProject, getProjectPlan, listBlueprints, type BlueprintDetail, type BlueprintSummary, type Plan, type ProjectDetail } from '../../../api';
import { Button } from '../../../components/Button';
import { Checkbox } from '../../../components/Checkbox';
import { useT, type MessageKey } from '../../../i18n';
import { formatNumber } from '../../../i18n/format';
import { PageHead, Panel } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { useRemote } from '../../useRemote';
import { describe, type Problem } from '../company/problems';
import ModuleList from './ModuleList';
import styles from './BlueprintPage.module.css';

type Loaded = { project: ProjectDetail; plan: Plan; catalogue: BlueprintSummary[] };
type Preview = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; blueprint: BlueprintDetail };

/** Why a Blueprint cannot be applied to this project right now, or null when it can (the server checks all of it again). */
function blocker(project: ProjectDetail, plan: Plan): MessageKey | null {
  if (!project.canManage) return 'blueprint.blockedNotManager';
  if (project.status === 'archived') return 'blueprint.blockedArchived';
  if (project.status !== 'draft') return 'blueprint.blockedNotDraft';
  if (plan.modules.length > 0) return 'blueprint.blockedNotEmpty';
  return null;
}

/* PR-08: choose a ready-made template for a project, PREVIEW what it would copy, approve explicitly, apply. Applying copies the
   template's modules and tasks into the project's empty draft plan; the template itself never changes (docs/decisions.md D-21, D-22). */
export default function BlueprintPage() {
  const { id = '' } = useParams();
  return <Chooser key={id} id={id} />;
}

function Chooser({ id }: { id: string }) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const load = useCallback(async (): Promise<Loaded> => {
    const project = await getProject(id);
    // a person who may not apply never needs the catalogue (a developer would be refused it anyway)
    const [plan, catalogue] = await Promise.all([getProjectPlan(id), project.canManage ? listBlueprints() : Promise.resolve([])]);
    return { project, plan, catalogue };
  }, [id]);
  const { state } = useRemote(load);
  const [chosen, setChosen] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, Preview>>({});
  const [approved, setApproved] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  useEffect(() => {
    document.title = `${t('blueprint.title')} — CODR`;
  }, [t]);

  // the preview of the chosen template is fetched once and kept
  useEffect(() => {
    if (!chosen || previews[chosen]) return;
    let alive = true;
    getBlueprint(chosen).then(
      (blueprint) => alive && setPreviews((p) => ({ ...p, [chosen]: { status: 'ready', blueprint } })),
      () => alive && setPreviews((p) => ({ ...p, [chosen]: { status: 'failed' } })),
    );
    return () => {
      alive = false;
    };
  }, [chosen, previews]);

  const head = <PageHead title={t('blueprint.title')} lead={t('blueprint.lead')} />;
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
  if (state.status === 'failed') {
    return (
      <>
        {head}
        <div role="alert" className={styles.failure}>
          <p>{state.http === 404 ? t('projectPage.notFoundBody') : `${t('overview.loadFailed')} ${t(state.message)}`}</p>
        </div>
        <RouterButtonLink href="/panel/projeler" variant="outline">
          {t('projectPage.back')}
        </RouterButtonLink>
      </>
    );
  }

  const { project, plan, catalogue } = state.data;
  const back = `/panel/projeler/${project.id}`;
  const why = blocker(project, plan);
  const preview = chosen ? previews[chosen] : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!chosen || !approved || pending || why) return;
    setPending(true);
    setProblem(null);
    try {
      const applied = await applyBlueprint(project.id, chosen);
      navigate(`${back}/plan`, { state: { appliedPlan: { modules: applied.modules.length, tasks: applied.taskCount } } });
    } catch (error) {
      setProblem(describe(error));
      setPending(false);
    }
  }

  if (why) {
    return (
      <>
        {head}
        <p className={styles.note}>{t(why)}</p>
        <RouterButtonLink href={back} variant="outline">
          {t('blueprint.back')}
        </RouterButtonLink>
      </>
    );
  }

  return (
    <>
      {head}
      <p className={styles.forProject}>{t('blueprint.forProject', { name: project.name })}</p>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>
      <form onSubmit={submit} noValidate>
        <fieldset className={styles.choices} disabled={pending}>
          <legend className={styles.legend}>{t('blueprint.legend')}</legend>
          {catalogue.map((b) => (
            <label key={b.key} className={styles.choice} data-chosen={chosen === b.key ? 'true' : undefined}>
              <input
                type="radio"
                name="blueprint"
                value={b.key}
                checked={chosen === b.key}
                onChange={() => {
                  setChosen(b.key);
                  setApproved(false);
                }}
              />
              <span className={styles.choiceText}>
                <span className={styles.choiceName}>{b.name}</span>
                <span className={styles.choiceDescription}>{b.description}</span>
                <span className={styles.choiceCounts}>{t('blueprint.counts', { modules: formatNumber(locale, b.moduleCount), tasks: formatNumber(locale, b.taskCount) })}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <Panel title={t('blueprint.previewTitle')} icon="file">
          {!preview && !chosen ? <p className={styles.muted}>{t('blueprint.pickFirst')}</p> : null}
          {preview?.status === 'loading' || (chosen && !preview) ? (
            <p role="status" className={styles.muted}>
              {t('common.loading')}
            </p>
          ) : null}
          {preview?.status === 'failed' ? <p className={styles.muted}>{t('blueprint.previewFailed')}</p> : null}
          {preview?.status === 'ready' ? (
            <ModuleList modules={preview.blueprint.modules.map((m) => ({ id: m.key, name: m.name, description: m.description, tasks: m.tasks.map((task) => ({ id: task.key, title: task.title, area: task.area, priority: task.priority, criteria: task.acceptanceCriteria })) }))} />
          ) : null}
        </Panel>

        <div className={styles.approval}>
          <Checkbox label={t('blueprint.approve')} checked={approved} disabled={preview?.status !== 'ready' || pending} onChange={(e) => setApproved(e.target.checked)} />
          <div className={styles.buttons}>
            <RouterButtonLink href={back} variant="outline">
              {t('company.cancel')}
            </RouterButtonLink>
            <Button type="submit" disabled={!approved || preview?.status !== 'ready'} loading={pending}>
              {pending ? t('blueprint.applying') : t('blueprint.apply')}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
