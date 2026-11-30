import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './Overlay.module.css';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export type OverlayProps = {
  open: boolean;
  /** Called for Esc and for a click on the scrim (unless `closeOnScrim` is false). The parent decides whether to close. */
  onClose: () => void;
  variant: 'dialog' | 'drawer';
  /** `alertdialog` for interruptions that need an answer (it never closes on a scrim click). */
  role?: 'dialog' | 'alertdialog';
  closeOnScrim?: boolean;
  labelledBy: string;
  describedBy?: string;
  children: ReactNode;
};

/* The shared modal machinery of Dialog and Drawer. Opening: remembers the focused element, makes everything else on the page `inert`
   (so Tab, clicks and screen readers cannot reach it), locks page scroll and moves focus inside — to [data-autofocus] if there is one,
   else the first control, else the panel itself. While open: Tab / Shift+Tab wrap inside the panel, Esc asks to close. Closing:
   everything is undone and focus returns to the element that opened it. One modal at a time (nesting is not supported). */
export default function Overlay({ open, onClose, variant, role = 'dialog', closeOnScrim = true, labelledBy, describedBy, children }: OverlayProps) {
  const panel = useRef<HTMLDivElement>(null);
  const portal = useRef<HTMLDivElement>(null);
  const pressedOnScrim = useRef(false);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const host = portal.current;

    const inerted: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el !== host && !el.hasAttribute('inert') && !el.hasAttribute('data-keep-active')) {
        el.setAttribute('inert', '');
        inerted.push(el);
      }
    }

    const { overflow, paddingRight } = document.body.style;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`; // the page must not jump sideways when the scrollbar disappears

    const target = panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.current;
    target?.focus();

    return () => {
      for (const el of inerted) el.removeAttribute('inert');
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);

  // Keys are handled on the document, not on the panel: clicking the scrim moves focus to <body>, and Esc / Tab must still work then.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const el = panel.current;
      if (!el) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = el.contains(active);
      if (!first || !last) {
        event.preventDefault();
        el.focus();
      } else if (!inside) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (active === first || active === el)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  // A drag that starts inside the panel (selecting text) and ends on the scrim must not close the modal.
  const onScrimDown = (event: MouseEvent) => {
    pressedOnScrim.current = event.target === event.currentTarget;
  };
  const onScrimClick = (event: MouseEvent) => {
    if (closeOnScrim && role !== 'alertdialog' && pressedOnScrim.current && event.target === event.currentTarget) onClose();
    pressedOnScrim.current = false;
  };

  return createPortal(
    <div ref={portal}>
      <div className={styles.scrim} data-variant={variant} onMouseDown={onScrimDown} onClick={onScrimClick}>
        <div
          ref={panel}
          role={role}
          aria-modal="true"
          aria-labelledby={labelledBy}
          aria-describedby={describedBy}
          tabIndex={-1}
          className={styles.panel}
          data-variant={variant}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
