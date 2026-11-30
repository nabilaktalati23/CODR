import type { ComponentProps, ReactNode } from 'react';
import styles from './Table.module.css';

export type TableProps = Omit<ComponentProps<'table'>, 'className' | 'children'> & {
  /** Names the table for assistive technology. Required. Visible by default; `hideCaption` keeps it for screen readers only. */
  caption: ReactNode;
  hideCaption?: boolean;
  children: ReactNode;
};

/* A semantic table (use real <thead>/<tbody>/<th scope="col|row">/<td> inside). It sits in a scroll container, so a wide table scrolls
   sideways on a phone instead of breaking the page; the container is focusable so keyboard users can scroll it. */
export default function Table({ caption, hideCaption = false, children, ...rest }: TableProps) {
  return (
    <div className={styles.scroll} role="region" aria-label={typeof caption === 'string' ? caption : undefined} tabIndex={0}>
      <table {...rest} className={styles.table}>
        <caption className={hideCaption ? styles.srOnly : styles.caption}>{caption}</caption>
        {children}
      </table>
    </div>
  );
}
