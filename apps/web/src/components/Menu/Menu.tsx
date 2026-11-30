import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { fold } from '../Combobox/fold';
import styles from './Menu.module.css';

export type MenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Destructive action (delete, remove member): shown in the error colour AND listed last by convention. */
  danger?: boolean;
};

export type MenuProps = {
  /** Content of the trigger button; it is the menu's accessible name. */
  label: ReactNode;
  items: MenuItem[];
  /** Which edge of the trigger the list lines up with. */
  align?: 'start' | 'end';
};

/* WAI-ARIA "menu button": the trigger has aria-haspopup="menu" / aria-expanded / aria-controls; the list is role="menu" of
   role="menuitem" buttons with a roving focus. Keys: ↓/↑ (also open from the trigger), Home/End, type-ahead, Enter/Space choose,
   Esc closes and returns to the trigger, Tab closes. Disabled items are skipped. Use it for ACTIONS; for choosing a value use Select. */
export default function Menu({ label, items, align = 'start' }: MenuProps) {
  const uid = useId();
  const menuId = `${uid}-menu`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const buffer = useRef({ text: '', timer: 0 });

  const enabled = items.map((item, index) => (item.disabled ? -1 : index)).filter((index) => index >= 0);

  const openAt = (where: 'first' | 'last') => {
    window.clearTimeout(buffer.current.timer);
    buffer.current.text = ''; // type-ahead starts fresh on every opening
    setActive((where === 'first' ? enabled[0] : enabled[enabled.length - 1]) ?? 0);
    setOpen(true);
  };
  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (open) refs.current[active]?.focus();
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => () => window.clearTimeout(buffer.current.timer), []);

  const move = (to: number) => setActive(enabled[((to % enabled.length) + enabled.length) % enabled.length] ?? 0);
  const position = enabled.indexOf(active);

  const onTriggerKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openAt('first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openAt('last');
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(position + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(position - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      move(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      move(enabled.length - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      close(true); // no preventDefault: Tab then moves on from the trigger
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== ' ') {
      window.clearTimeout(buffer.current.timer);
      buffer.current.text += event.key;
      buffer.current.timer = window.setTimeout(() => (buffer.current.text = ''), 600);
      const typed = fold(buffer.current.text);
      const from = buffer.current.text.length === 1 ? position + 1 : position; // a repeated letter cycles; a longer prefix stays
      for (let step = 0; step < enabled.length; step++) {
        const index = enabled[(from + step) % enabled.length] ?? 0;
        if (fold(items[index]?.label ?? '').startsWith(typed)) {
          setActive(index);
          break;
        }
      }
    }
  };

  return (
    <div ref={root} className={styles.root}>
      <button
        ref={trigger}
        type="button"
        className={styles.trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : openAt('first'))}
        onKeyDown={onTriggerKeyDown}
      >
        {label}
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div id={menuId} role="menu" className={styles.menu} data-align={align} onKeyDown={onMenuKeyDown}>
          {items.map((item, index) => (
            <button
              key={item.id}
              ref={(el) => {
                refs.current[index] = el;
              }}
              type="button"
              role="menuitem"
              className={styles.item}
              data-danger={item.danger || undefined}
              aria-disabled={item.disabled || undefined}
              tabIndex={index === active ? 0 : -1}
              onClick={() => {
                if (item.disabled) return;
                close(true);
                item.onSelect();
              }}
              onMouseMove={() => !item.disabled && index !== active && setActive(index)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
