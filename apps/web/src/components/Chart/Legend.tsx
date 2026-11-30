import { useT } from '../../i18n';
import { formatNumber, formatPercent } from '../../i18n/format';
import { TONE_VAR, type Part } from './breakdown';
import styles from './Legend.module.css';

/* The text alternative of a chart: every part with its name, count and share. Always visible (not only for screen readers). */
export default function Legend({ parts }: { parts: Part[] }) {
  const { locale } = useT();
  return (
    <ul className={styles.list}>
      {parts.map((part) => (
        <li key={part.id} className={styles.item}>
          <span className={styles.swatch} style={{ background: TONE_VAR[part.tone] }} aria-hidden="true" />
          <span className={styles.label}>{part.label}</span>
          <span className={styles.value}>
            {formatNumber(locale, part.value)} · {formatPercent(locale, part.fraction)}
          </span>
        </li>
      ))}
    </ul>
  );
}
