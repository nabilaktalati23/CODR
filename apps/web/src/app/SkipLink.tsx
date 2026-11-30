import { useT } from '../i18n';
import styles from './SkipLink.module.css';

/* First tab stop of every page: jumps over the header to <main id="main">. */
export default function SkipLink() {
  const { t } = useT();
  return (
    <a className={styles.link} href="#main">
      {t('common.skipToContent')}
    </a>
  );
}
