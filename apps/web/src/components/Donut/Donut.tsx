import { useId, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { formatNumber } from '../../i18n/format';
import { toParts, TONE_VAR, type Segment } from '../Chart/breakdown';
import Legend from '../Chart/Legend';
import styles from './Donut.module.css';

export type DonutProps = {
  title: ReactNode;
  segments: Segment[];
  /** Text in the middle. Default: the total. */
  center?: ReactNode;
  hideLegend?: boolean;
};

const RADIUS = 15.9155; // circumference = 100, so a part's length in the dasharray is simply its percentage
const GAP = 0.8;

/* A ring chart. The ring is decoration (aria-hidden); the legend lists every part with name, count and share, and the centre
   shows the total, so the figure is fully readable without colour or sight. */
export default function Donut({ title, segments, center, hideLegend = false }: DonutProps) {
  const { t, locale } = useT();
  const { parts, total } = toParts(segments);
  const captionId = useId();
  const visible = parts.filter((part) => part.value > 0);
  const starts = visible.map((_, i) => visible.slice(0, i).reduce((sum, p) => sum + p.fraction * 100, 0)); // where each arc begins, in percent

  return (
    <figure className={styles.root} aria-labelledby={captionId}>
      <figcaption id={captionId} className={styles.caption}>
        {title}
      </figcaption>
      <div className={styles.ring}>
        <svg viewBox="0 0 36 36" className={styles.svg} aria-hidden="true">
          <circle cx="18" cy="18" r={RADIUS} fill="none" stroke="var(--concrete)" strokeWidth="5" />
          {visible.map((part, index) => {
            const length = part.fraction * 100;
            const gap = visible.length > 1 ? Math.min(GAP, length / 2) : 0;
            return (
              <circle
                key={part.id}
                cx="18"
                cy="18"
                r={RADIUS}
                fill="none"
                stroke={TONE_VAR[part.tone]}
                strokeWidth="5"
                strokeDasharray={`${length - gap} ${100 - length + gap}`}
                strokeDashoffset={-(starts[index] ?? 0)}
                transform="rotate(-90 18 18)"
                data-part={part.id}
              />
            );
          })}
        </svg>
        <div className={styles.center}>
          <span className={styles.total}>{center ?? formatNumber(locale, total)}</span>
          {center === undefined ? <span className={styles.totalLabel}>{t('chart.total')}</span> : null}
        </div>
      </div>
      {total === 0 ? <p className={styles.empty}>{t('chart.empty')}</p> : null}
      {hideLegend ? null : <Legend parts={parts} />}
    </figure>
  );
}
