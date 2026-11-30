import { useEffect, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { ReleaseDetail } from '../../../api';
import { Button } from '../../../components/Button';
import { useT } from '../../../i18n';
import { formatDateTime, formatNumber } from '../../../i18n/format';
import { SnapshotView } from './SnapshotView';
import styles from './Passport.module.css';
import taskStyles from './Tasks.module.css';

/* The release passport (RV-05): a document that shows exactly what was captured when the release was published — the project's name and key
   AS THEY WERE, the tasks, the requirements and the chosen file names — never today's state of the project (docs/decisions.md D-42, D-43).
   The same sheet is shown on screen and printed: printing renders a second copy into its own host that is the only thing the paper
   shows (styles/print.css), so Ctrl+P and the button behave the same. «Save as PDF» is the browser's own print destination. */
export function PassportSheet({ detail }: { detail: ReleaseDetail }) {
  const { t, locale } = useT();
  const { release, snapshot } = detail;
  const fact = (label: string, value: string) => (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const stat = (value: number, label: string) => (
    <div className={styles.stat}>
      <strong>{formatNumber(locale, value)}</strong>
      <span>{label}</span>
    </div>
  );
  return (
    <article className={styles.sheet} aria-label={t('release.passportHeading')}>
      <header className={styles.head}>
        <div>
          <span className={styles.brand}>CODR</span>
          <h2 className={styles.kind}>{t('release.passportHeading')}</h2>
        </div>
        <span className={styles.version}>{release.label}</span>
      </header>
      <p className={styles.title}>{release.title}</p>
      <dl className={styles.facts}>
        {fact(t('release.metaProject'), `${snapshot.project.name} · ${snapshot.project.key}`)}
        {release.publishedBy ? fact(t('release.metaPublisher'), release.publishedBy.name) : null}
        {release.publishedAt ? fact(t('release.metaPublishedAt'), formatDateTime(locale, release.publishedAt)) : null}
        {fact(t('release.metaCaptured'), formatDateTime(locale, snapshot.capturedAt))}
      </dl>
      <div className={styles.stats}>
        {stat(snapshot.readiness.tasks.done, t('release.statTasks'))}
        {stat(snapshot.readiness.requirements.requiredDone, t('release.statRequirements'))}
        {stat(snapshot.files.length, t('release.statFiles'))}
      </div>
      <SnapshotView snapshot={snapshot} bare />
      <footer className={styles.foot}>
        <p className={styles.frozen}>{t('release.frozen')}</p>
        <p className={taskStyles.muted}>{t('release.docFooter', { label: release.label ?? '' })}</p>
      </footer>
    </article>
  );
}

/** Renders `children` into a host that exists only while the browser prints (before/after print events). */
export function PrintCopy({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let current: HTMLElement | null = null;
    const before = () => {
      if (current) return; // the button and Ctrl+P can both announce the same print
      const made = document.createElement('div');
      made.setAttribute('data-print-host', '');
      document.body.append(made);
      current = made;
      flushSync(() => setHost(made));
    };
    const after = () => {
      flushSync(() => setHost(null));
      current?.remove();
      current = null;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      current?.remove();
    };
  }, []);
  return host ? createPortal(children, host) : null;
}

export function PrintButton() {
  const { t } = useT();
  return (
    <div className={styles.print}>
      <Button type="button" variant="outline" onClick={() => window.print()}>
        {t('release.printAction')}
      </Button>
      <span className={taskStyles.muted}>{t('release.printHint')}</span>
    </div>
  );
}
