import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import styles from './Tabs.module.css';

export type TabItem = {
  id: string;
  label: ReactNode;
  panel: ReactNode;
  disabled?: boolean;
};

export type TabsProps = {
  tabs: TabItem[];
  /** Controlled selected tab id. */
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  /** Accessible name of the tab list (required: a tablist without a name is announced as an anonymous group). */
  'aria-label'?: string;
  'aria-labelledby'?: string;
};

/* WAI-ARIA tabs with automatic activation: ←/→ move AND select (wrapping, skipping disabled), Home/End jump, only the selected tab is
   in the Tab order (roving tabindex) and Tab goes on to the panel. The arrows follow what is SEEN: in a right-to-left page (Arabic, D-43) the first tab is
   on the right, so → is "previous" and ← is "next". */
export default function Tabs({ tabs, value, defaultValue, onChange, ...aria }: TabsProps) {
  const base = useId();
  const [own, setOwn] = useState(defaultValue ?? tabs.find((tab) => !tab.disabled)?.id);
  const selected = value ?? own;
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const enabled = tabs.filter((tab) => !tab.disabled);

  const select = (id: string) => {
    if (value === undefined) setOwn(id);
    onChange?.(id);
    refs.current.get(id)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = enabled.findIndex((tab) => tab.id === selected);
    let next: number;
    const rtl = event.currentTarget.closest('[dir]')?.getAttribute('dir') === 'rtl'; // the nearest `dir` wins, <html dir> included
    if (event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) next = (index + 1) % enabled.length;
    else if (event.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) next = (index - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    const target = enabled[next];
    if (target) select(target.id);
  };

  return (
    <div className={styles.root}>
      <div role="tablist" className={styles.list} onKeyDown={onKeyDown} {...aria}>
        {tabs.map((tab) => {
          const active = tab.id === selected;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                if (el) refs.current.set(tab.id, el);
                else refs.current.delete(tab.id);
              }}
              type="button"
              role="tab"
              id={`${base}-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`${base}-panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              disabled={tab.disabled}
              className={styles.tab}
              onClick={() => select(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${base}-panel-${tab.id}`}
          aria-labelledby={`${base}-tab-${tab.id}`}
          hidden={tab.id !== selected}
          tabIndex={0}
          className={styles.panel}
        >
          {tab.id === selected ? tab.panel : null}
        </div>
      ))}
    </div>
  );
}
