import { useEffect, useId, type ReactNode } from 'react';
import { Card } from '../../../components/Card';
import LanguageSwitcher from '../../../components/LanguageSwitcher';
import SkipLink from '../../SkipLink';
import Logo from '../../ui/Logo';
import styles from '../PlatformLoginPage.module.css';

/* The page around every account step reached from an e-mail or the sign-in page: grid-paper, logo + language switch, one notch card.
   Same frame as the platform sign-in page (it shares its stylesheet), so the whole entrance of the product looks like one place. */
export default function AccountFrame({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  const titleId = useId();
  useEffect(() => {
    document.title = `${title} — CODR`;
  }, [title]);

  return (
    <div className={styles.page}>
      <SkipLink />
      <header className={styles.header}>
        <Logo size="lg" />
        <LanguageSwitcher />
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        <div className={styles.card}>
          <Card aria-labelledby={titleId}>
            <h1 id={titleId} className={styles.title}>
              {title}
            </h1>
            {lead ? <p className={styles.lead}>{lead}</p> : null}
            {children}
          </Card>
        </div>
      </main>
    </div>
  );
}
