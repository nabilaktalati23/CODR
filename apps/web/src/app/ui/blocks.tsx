import { useId, type ReactNode } from 'react';
import { Card } from '../../components/Card';
import Icon, { type IconName } from './Icon';
import styles from './blocks.module.css';

/* The page frame shared by every screen of the platform area: big display heading, quiet line under it, actions on the right
   (reference: stage-b0 «.ph»). */
export function PageHead({ title, lead, actions, badge }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; badge?: ReactNode }) {
  return (
    <div className={styles.head}>
      <div className={styles.headText}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>{title}</h1>
          {badge}
        </div>
        {lead ? <p className={styles.lead}>{lead}</p> : null}
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </div>
  );
}

/* A section of the page: Şantiye card (corner notch + flat shadow) with a mono, upper-case header bar — icon, title, and an optional
   figure on the right. A named region (its heading is its name). */
export function Panel({ title, icon, aside, children }: { title: ReactNode; icon?: IconName; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <Card aria-labelledby={id} style={{ padding: 0 }}>
      <div className={styles.panelHead}>
        <h2 id={id} className={styles.panelTitle}>
          {icon ? <Icon name={icon} size={17} /> : null}
          {title}
        </h2>
        {aside ? <span className={styles.panelAside}>{aside}</span> : null}
      </div>
      <div className={styles.panelBody}>{children}</div>
    </Card>
  );
}

/* One key figure: mono eyebrow, a big display number, a quiet line under it (reference: stage-b0 «.kpi»). */
export type Trend = { direction: 'up' | 'down' | 'flat'; text: ReactNode };
const ARROW = { up: '▲', down: '▼', flat: '■' } as const;

/* A trend is always an arrow AND words («▲ +2 …»), never colour alone. It only exists when the server gave two real counts to compare. */
export function StatCard({ label, value, unit, note, trend, children }: { label: ReactNode; value: ReactNode; unit?: ReactNode; note?: ReactNode; trend?: Trend; children?: ReactNode }) {
  const id = useId();
  return (
    <Card aria-labelledby={id}>
      <h2 id={id} className={styles.eyebrow}>
        {label}
      </h2>
      <p className={styles.value}>
        {value}
        {unit ? <span className={styles.unit}>{unit}</span> : null}
      </p>
      {note ? <p className={styles.note}>{note}</p> : null}
      {trend ? (
        <p className={styles.trend} data-direction={trend.direction}>
          <span aria-hidden="true">{ARROW[trend.direction]}</span> {trend.text}
        </p>
      ) : null}
      {children}
    </Card>
  );
}

/* «Nothing here» in one voice (the walkthrough's 403 screen and the empty lists): an icon, what happened, WHY, and — only when this person may
   do something about it — one action. `forbidden` is a whole page (its own h1, the 403 code); `empty` sits inside a Panel (h3). The caller
   decides the action from the person's role; this block never shows one by itself. `level` is the heading level of an `empty` block (3 inside a Panel, 2 on its own). */
export function StateBlock({ kind, icon, title, reason, code, action, level = 3 }: { kind: 'forbidden' | 'empty'; icon: IconName; title: ReactNode; reason: ReactNode; code?: ReactNode; action?: ReactNode; level?: 2 | 3 }) {
  const Heading = kind === 'forbidden' ? 'h1' : level === 2 ? 'h2' : 'h3';
  return (
    <div className={styles.state} data-kind={kind}>
      <span className={styles.stateIcon}>
        <Icon name={icon} size={kind === 'forbidden' ? 30 : 22} />
      </span>
      <Heading className={styles.stateTitle}>{title}</Heading>
      <p className={styles.stateReason}>{reason}</p>
      {code ? (
        <p className={styles.stateCode}>
          <bdi>{code}</bdi>
        </p>
      ) : null}
      {action ? <div className={styles.stateAction}>{action}</div> : null}
    </div>
  );
}
