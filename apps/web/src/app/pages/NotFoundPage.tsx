import { useEffect } from 'react';
import { Link } from 'react-router';
import { useT } from '../../i18n';
import { PATHS } from '../paths';
import SkipLink from '../SkipLink';
import Logo from '../ui/Logo';
import styles from './PlatformLoginPage.module.css';

/* Minimal until the state screens (F4) are built. */
export default function NotFoundPage() {
  const { t } = useT();
  useEffect(() => {
    document.title = `${t('notFound.title')} — CODR`;
  }, [t]);

  return (
    <div className={styles.page}>
      <SkipLink />
      <header className={styles.header}>
        <Logo size="lg" />
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        <div className={styles.card}>
          <h1 className={styles.title}>{t('notFound.title')}</h1>
          <p className={styles.lead}>
            <Link to={PATHS.home}>{t('notFound.back')}</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
