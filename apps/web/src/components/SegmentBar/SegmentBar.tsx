import { useId, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { toParts, TONE_VAR, type Segment } from '../Chart/breakdown';
import Legend from '../Chart/Legend';
import styles from './SegmentBar.module.css';

export type SegmentBarProps = {
  /** Names the chart (e.g. «Görev durumları»). Required: it is the figure's caption. */
  title: ReactNode;
  segments: Segment[];
  /** Hide the legend only if the same numbers are written elsewhere next to the chart. */
  hideLegend?: boolean;
};

/* One stacked horizontal bar. The bar itself is decoration (aria-hidden); the legend below — name, count, share of every part — is the
   real content, so nothing depends on seeing the colours. */
export default function SegmentBar({ title, segments, hideLegend = false }: SegmentBarProps) {
  const { t } = useT();
  const { parts, total } = toParts(segments);
  const captionId = useId();
  return (
    <figure className={styles.root} aria-labelledby={captionId}>
      <figcaption id={captionId} className={styles.caption}>
        {title}
      </figcaption>
      <div className={styles.bar} aria-hidden="true" data-empty={total === 0 || undefined}>
        {parts
          .filter((part) => part.value > 0)
          .map((part) => (
            <span key={part.id} className={styles.segment} style={{ flexGrow: part.value, background: TONE_VAR[part.tone] }} />
          ))}
      </div>
      {total === 0 ? <p className={styles.empty}>{t('chart.empty')}</p> : null}
      {hideLegend ? null : <Legend parts={parts} />}
    </figure>
  );
}
