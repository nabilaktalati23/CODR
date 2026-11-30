import { useT } from '../../i18n';
import styles from './Pagination.module.css';

export type PaginationProps = {
  /** Current page, 1-based. */
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
};

/* 1 … 4 5 [6] 7 8 … 20: always the first and last page, the current page and one neighbour on each side, ellipses for the gaps. */
export function pageItems(page: number, count: number): Array<number | 'gap'> {
  const wanted = new Set([1, count, page - 1, page, page + 1].filter((n) => n >= 1 && n <= count));
  const sorted = [...wanted].sort((a, b) => a - b);
  const items: Array<number | 'gap'> = [];
  sorted.forEach((n, i) => {
    const before = sorted[i - 1];
    if (before !== undefined && n - before === 2) items.push(before + 1);
    else if (before !== undefined && n - before > 2) items.push('gap');
    items.push(n);
  });
  return items;
}

export default function Pagination({ page, pageCount, onPageChange }: PaginationProps) {
  const { t } = useT();
  if (pageCount <= 1) return null;
  const current = Math.min(Math.max(1, page), pageCount);
  return (
    <nav aria-label={t('pagination.label')}>
      <ul className={styles.list}>
        <li>
          <button type="button" className={styles.item} disabled={current === 1} aria-label={t('pagination.prev')} onClick={() => onPageChange(current - 1)}>
            <span aria-hidden="true">←</span>
          </button>
        </li>
        {pageItems(current, pageCount).map((item, index) =>
          item === 'gap' ? (
            <li key={`gap-${index}`} aria-hidden="true" className={styles.gap}>
              …
            </li>
          ) : (
            <li key={item}>
              <button
                type="button"
                className={styles.item}
                aria-label={t('pagination.page', { n: item })}
                aria-current={item === current ? 'page' : undefined}
                onClick={() => item !== current && onPageChange(item)}
              >
                {item}
              </button>
            </li>
          ),
        )}
        <li>
          <button type="button" className={styles.item} disabled={current === pageCount} aria-label={t('pagination.next')} onClick={() => onPageChange(current + 1)}>
            <span aria-hidden="true">→</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
