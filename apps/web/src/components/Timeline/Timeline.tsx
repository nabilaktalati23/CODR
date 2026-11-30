import type { ComponentProps, ReactNode } from 'react';
import { useT } from '../../i18n';
import type { MessageKey } from '../../i18n';
import styles from './Timeline.module.css';

export type TimelineState = 'done' | 'current' | 'upcoming';

export type TimelineEvent = {
  id: string;
  title: ReactNode;
  /** Already formatted for display («12.11.2026 14:30»). */
  time?: string;
  /** Machine-readable value for <time dateTime>. */
  dateTime?: string;
  description?: ReactNode;
  /** Default `done`. */
  state?: TimelineState;
};

export type TimelineProps = Omit<ComponentProps<'ol'>, 'className' | 'children'> & {
  events: TimelineEvent[];
};

const STATE_LABEL: Record<TimelineState, MessageKey> = {
  done: 'timeline.done',
  current: 'timeline.current',
  upcoming: 'timeline.upcoming',
};
const GLYPH: Record<TimelineState, string> = { done: '✓', current: '●', upcoming: '' };

/* A vertical, ordered history (task transitions, release steps, change requests). Order is the DOM order (an <ol>), the state of each
   step is written out as a word AND drawn as a different marker (✓ filled · ● ringed · empty), and the current step carries
   aria-current="step", so nothing relies on colour. */
export default function Timeline({ events, ...rest }: TimelineProps) {
  const { t } = useT();
  return (
    <ol {...rest} className={styles.list}>
      {events.map((event) => {
        const state = event.state ?? 'done';
        return (
          <li key={event.id} className={styles.item} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            <span className={styles.marker} aria-hidden="true">
              {GLYPH[state]}
            </span>
            <div className={styles.body}>
              <div className={styles.head}>
                <span className={styles.title}>{event.title}</span>
                <span className={styles.state}>{t(STATE_LABEL[state])}</span>
              </div>
              {event.time ? (
                <time className={styles.time} dateTime={event.dateTime}>
                  {event.time}
                </time>
              ) : null}
              {event.description ? <div className={styles.description}>{event.description}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
