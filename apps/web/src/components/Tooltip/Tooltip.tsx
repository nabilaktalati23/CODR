import { cloneElement, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import styles from './Tooltip.module.css';

export type TooltipProps = {
  /** Short, plain text. It only DESCRIBES the control; anything essential must also be visible without it. */
  content: ReactNode;
  /** Exactly one focusable element (button, link, input…): keyboard focus is what makes the tooltip reachable without a mouse. */
  children: ReactElement<{ 'aria-describedby'?: string }>;
  placement?: 'top' | 'bottom';
};

const HOVER_DELAY = 400;

/* WCAG 1.4.13 (content on hover or focus): it appears on keyboard focus at once and on hover after a short delay, can be dismissed
   with Esc without moving focus, and stays while the pointer is over the tooltip itself. It is linked with aria-describedby only
   while visible. Touch devices have no hover, so they get it on focus only. */
export default function Tooltip({ content, children, placement = 'top' }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const timer = useRef(0);

  const clear = () => window.clearTimeout(timer.current);
  useEffect(() => clear, []);

  const show = (delay: number) => {
    clear();
    timer.current = window.setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    clear();
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation(); // dismiss the tooltip only, not an enclosing Dialog
      hide();
    }
  };

  return (
    <span
      className={styles.root}
      onMouseEnter={() => show(HOVER_DELAY)}
      onMouseLeave={hide}
      onFocus={() => show(0)}
      onBlur={hide}
      onKeyDown={onKeyDown}
    >
      {cloneElement(children, { 'aria-describedby': open ? id : children.props['aria-describedby'] })}
      {open ? (
        <span id={id} role="tooltip" className={styles.tip} data-placement={placement}>
          {content}
        </span>
      ) : null}
    </span>
  );
}
