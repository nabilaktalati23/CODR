import type { ComponentProps } from 'react';
import { useT } from '../../i18n';
import type { MessageKey } from '../../i18n';
import styles from './AreaTag.module.css';

/* The four technical areas of a task / module. The text is ALWAYS shown; the coloured square is only a marker. */
export const AREAS = ['fe', 'be', 'db', 'ts'] as const;
export type Area = (typeof AREAS)[number];

const AREA_LABEL: Record<Area, MessageKey> = {
  fe: 'area.fe',
  be: 'area.be',
  db: 'area.db',
  ts: 'area.ts',
};

export type AreaTagProps = Omit<ComponentProps<'span'>, 'className' | 'children'> & {
  area: Area;
};

export default function AreaTag({ area, ...rest }: AreaTagProps) {
  const { t } = useT();
  return (
    <span {...rest} className={styles.root} data-area={area}>
      <span className={styles.marker} aria-hidden="true" />
      {t(AREA_LABEL[area])}
    </span>
  );
}
