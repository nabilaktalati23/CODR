import { useId, type ReactNode } from 'react';
import { useT } from '../../i18n';
import Overlay from './Overlay';
import styles from './Sheet.module.css';

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  /** Required: it names the modal for assistive technology. */
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons row, pinned to the bottom (e.g. Cancel + Confirm). */
  footer?: ReactNode;
  variant: 'dialog' | 'drawer';
  alert?: boolean;
};

/* Header (title + close button), scrolling body, optional footer — the layout both Dialog and Drawer share. */
export default function Sheet({ open, onClose, title, description, children, footer, variant, alert = false }: SheetProps) {
  const { t } = useT();
  const uid = useId();
  const titleId = `${uid}-title`;
  const descriptionId = description ? `${uid}-desc` : undefined;
  return (
    <Overlay open={open} onClose={onClose} variant={variant} role={alert ? 'alertdialog' : 'dialog'} labelledBy={titleId} describedBy={descriptionId}>
      <header className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        <button type="button" className={styles.close} aria-label={t('dialog.close')} onClick={onClose}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <div className={styles.body}>
        {description ? (
          <p id={descriptionId} className={styles.description}>
            {description}
          </p>
        ) : null}
        {children}
      </div>
      {footer ? <footer className={styles.footer}>{footer}</footer> : null}
    </Overlay>
  );
}
