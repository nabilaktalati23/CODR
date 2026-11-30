import { useEffect, useState } from 'react';
import { getPublishCheck, publishPlan, type Plan, type ProjectDetail, type PublishCheck } from '../../../api';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { useT } from '../../../i18n';
import { Panel } from '../../ui/blocks';
import { describe, type Problem } from '../company/problems';
import styles from './PlanEditor.module.css';

/* PR-14: what is still missing before the plan can be published (the same rule the server applies), and the publish button with its
   confirmation. Publishing locks the plan for good, makes the project active and stores numbered version 1 — so it asks first. */
export default function PublishPanel({ project, plan, onPublished }: { project: ProjectDetail; plan: Plan; onPublished: (plan: Plan) => void }) {
  const { t } = useT();
  const [check, setCheck] = useState<PublishCheck | 'failed' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  // asked again after every change to the plan (the `plan` object is replaced by each answer of the server)
  useEffect(() => {
    let alive = true;
    getPublishCheck(project.id).then(
      (result) => alive && setCheck(result),
      () => alive && setCheck('failed'),
    );
    return () => {
      alive = false;
    };
  }, [project.id, plan]);

  const count = (code: string) => (check && check !== 'failed' ? check.problems.filter((p) => p.code === code).length : 0);

  async function publish() {
    setPending(true);
    setProblem(null);
    try {
      onPublished(await publishPlan(project.id));
      setConfirming(false);
    } catch (error) {
      setProblem(describe(error));
      setConfirming(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.publish}>
      <Panel title={t('publish.title')} icon="lock">
        {check === null ? <p className={styles.muted}>{t('publish.checking')}</p> : null}
        {check === 'failed' ? <p className={styles.muted}>{t('publish.checkFailed')}</p> : null}
        {check && check !== 'failed' && check.ready ? <p className={styles.ready}>{t('publish.ready')}</p> : null}
        {check && check !== 'failed' && !check.ready ? (
          <>
            <p className={styles.muted}>{t('publish.notReady')}</p>
            <ul className={styles.problems}>
              {count('no_modules') > 0 ? <li>{t('publish.pNoModules')}</li> : null}
              {count('empty_module') > 0 ? <li>{t('publish.pEmptyModules', { count: count('empty_module') })}</li> : null}
              {count('task_no_criteria') > 0 ? <li>{t('publish.pNoCriteria', { count: count('task_no_criteria') })}</li> : null}
              {count('task_no_assignee') > 0 ? <li>{t('publish.pNoAssignee', { count: count('task_no_assignee') })}</li> : null}
            </ul>
          </>
        ) : null}
        <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        <Button onClick={() => setConfirming(true)} disabled={!check || check === 'failed' || !check.ready || pending}>
          {t('publish.publish')}
        </Button>
      </Panel>

      <Dialog
        open={confirming}
        onClose={() => !pending && setConfirming(false)}
        alert
        title={t('publish.confirmTitle')}
        description={t('publish.confirmBody')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={pending} data-autofocus>
              {t('company.cancel')}
            </Button>
            <Button onClick={() => void publish()} loading={pending}>
              {pending ? t('publish.publishing') : t('publish.confirm')}
            </Button>
          </>
        }
      />
    </div>
  );
}
