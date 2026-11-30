import type { ReleaseSnapshot } from '../../../api';
import { Badge } from '../../../components/Badge';
import { useT } from '../../../i18n';
import { formatDate, formatDateTime, formatNumber } from '../../../i18n/format';
import styles from './Releases.module.css';
import taskStyles from './Tasks.module.css';

/* What a release contains, read from ITS snapshot only (never from the live project): notes, approved tasks per module, requirements and
   the chosen file names. Used by the draft preview, the passport on screen and the printed passport. `bare` leaves out the summary lines
   (the passport shows them as figures of its own). */
export function SnapshotView({ snapshot, bare = false }: { snapshot: ReleaseSnapshot; bare?: boolean }) {
  const { t, locale } = useT();
  const { readiness } = snapshot;
  return (
    <>
      {bare ? null : (
        <>
        <p className={taskStyles.muted}>
          {t('release.summary', {
            done: formatNumber(locale, readiness.tasks.done),
            total: formatNumber(locale, readiness.tasks.total),
            reqDone: formatNumber(locale, readiness.requirements.requiredDone),
            req: formatNumber(locale, readiness.requirements.required),
          })}
        </p>
        <p className={styles.meta}>{t('release.capturedAt', { when: formatDateTime(locale, snapshot.capturedAt) })}</p>
        </>
      )}
      {snapshot.release.notes ? (
        <>
          <h3 className={styles.heading}>{t('release.notesTitle')}</h3>
          <p className={styles.notes}>{snapshot.release.notes}</p>
        </>
      ) : null}

      <h3 className={styles.heading}>{t('release.tasksTitle')}</h3>
      {snapshot.modules.map((module) => (
        <section key={module.name} aria-label={module.name}>
          <strong>{module.name}</strong>
          <ul className={styles.plain}>
            {module.tasks.map((task, index) => (
              <li key={`${task.title}-${index}`}>{task.approvedAt ? t('release.taskLine', { title: task.title, when: formatDate(locale, task.approvedAt.slice(0, 10)) }) : task.title}</li>
            ))}
          </ul>
        </section>
      ))}

      <h3 className={styles.heading}>{t('release.reqTitle')}</h3>
      {snapshot.requirements.length === 0 ? (
        <p className={taskStyles.muted}>{t('release.reqNone')}</p>
      ) : (
        <ul className={styles.plain}>
          {snapshot.requirements.map((req, index) => (
            <li key={`${req.title}-${index}`}>
              <Badge tone={req.done ? 'ok' : 'warn'}>{req.done ? t('release.reqDone') : t('release.reqOpen')}</Badge> {req.title} · {req.module ?? t('release.moduleNone')}
            </li>
          ))}
        </ul>
      )}

      <h3 className={styles.heading}>{t('release.filesTitle')}</h3>
      {snapshot.files.length === 0 ? (
        <p className={taskStyles.muted}>{t('release.noFiles')}</p>
      ) : (
        <ul className={styles.plain}>
          {snapshot.files.map((file, index) => (
            <li key={`${file.name}-${index}`}>
              {file.name} — {file.task}
            </li>
          ))}
        </ul>
      )}
      <p className={taskStyles.muted}>{t('release.filesNote')}</p>
    </>
  );
}
