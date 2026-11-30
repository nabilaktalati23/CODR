import type { ComponentProps } from 'react';
import { useT } from '../../i18n';
import { formatPercent } from '../../i18n/format';
import { TONE_VAR, type SegmentTone } from '../Chart/breakdown';
import styles from './Progress.module.css';

export type ProgressProps = Omit<ComponentProps<'div'>, 'className' | 'children' | 'role'> & {
  /** Current value. Leave it out for an indeterminate bar («working, unknown length»). */
  value?: number;
  max?: number;
  tone?: SegmentTone;
  /** Write the percentage next to the bar (recommended: the number is the real information). Ignored when indeterminate. */
  showValue?: boolean;
};

/* A single progress bar: role="progressbar" with aria-valuenow/min/max. It needs a name — pass `aria-label` or `aria-labelledby`.
   Out-of-range values are clamped to 0…max so the bar can never overflow its track. */
export default function Progress({ value, max = 100, tone = 'petrol', showValue = true, ...rest }: ProgressProps) {
  const { locale } = useT();
  const determinate = value !== undefined && Number.isFinite(value);
  const safeMax = max > 0 ? max : 100;
  const now = determinate ? Math.min(Math.max(value, 0), safeMax) : undefined;
  const fraction = now === undefined ? 0 : now / safeMax;

  return (
    <div className={styles.root}>
      <div
        {...rest}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={now}
        aria-valuetext={now === undefined ? undefined : formatPercent(locale, fraction)}
        className={styles.track}
        data-indeterminate={now === undefined || undefined}
      >
        <span className={styles.fill} style={{ width: now === undefined ? undefined : `${fraction * 100}%`, background: TONE_VAR[tone] }} />
      </div>
      {showValue && now !== undefined ? <span className={styles.value}>{formatPercent(locale, fraction)}</span> : null}
    </div>
  );
}
