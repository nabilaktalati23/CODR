import type { ComponentProps } from 'react';
import styles from './Badge.module.css';

export type BadgeTone = 'neutral' | 'orange' | 'ok' | 'warn' | 'bad' | 'info';

export type BadgeProps = Omit<ComponentProps<'span'>, 'className'> & {
  /** Colour family. Every tone pairs a soft background with a dark text colour (all ≥ 4.5:1, checked by a test). */
  tone?: BadgeTone;
};

/* A small status label: mono, upper case (Turkish-aware via the page's lang), a square marker, and ALWAYS text — the colour never carries
   the meaning alone. It is not interactive. For task states use <StatusBadge>, for technical areas <AreaTag>. */
export default function Badge({ tone = 'neutral', children, ...rest }: BadgeProps) {
  return (
    <span {...rest} className={styles.root} data-tone={tone}>
      {children}
    </span>
  );
}
