import { useContext, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { useT } from '../../i18n';
import { FieldContext, useControlProps } from '../FormField/fieldContext';
import inputStyles from '../Input/Input.module.css';
import styles from './Combobox.module.css';
import { fold } from './fold';

export interface ComboboxOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/** `data-*` attributes (test ids, analytics hooks) are forwarded to the input. */
export type DataAttributes = { [name: `data-${string}`]: string | undefined };

export interface ComboboxPropsBase {
  options: readonly ComboboxOption[];
  /** Controlled value (an option's `value`, or null for "nothing selected"). Omit to let the component keep it. */
  value?: string | null;
  defaultValue?: string | null;
  /** Called with the chosen option's value, or null when the user clears the text. */
  onChange?: (value: string | null) => void;
  placeholder?: string;
  /** Submitted with a form as a hidden input holding the selected value. */
  name?: string;
  disabled?: boolean;
  id?: string;
  invalid?: boolean;
  required?: boolean;
  'aria-describedby'?: string;
  /** Accessible name when used without a <FormField>; also names the list. */
  'aria-label'?: string;
}

export type ComboboxProps = ComboboxPropsBase & DataAttributes;

/* An editable combobox with a filtered list (ARIA 1.2 "list autocomplete", single choice):
   role="combobox" input · aria-expanded · aria-controls → role="listbox" · aria-activedescendant → role="option" · aria-selected.
   Keys: ↓/↑ open and move (wrapping, skipping disabled options) · Home/End jump · Enter chooses · Esc closes and cancels the edit · Tab leaves without choosing.
   Typing filters (Turkish/Arabic aware); emptying the text clears the choice. Mouse: pressing an option never steals focus from the input.
   The result count / "no results" is announced through a polite live region. Not built yet: flipping above the field when there is no room below. */
export default function Combobox({
  options,
  value,
  defaultValue = null,
  onChange,
  placeholder,
  name,
  disabled = false,
  id,
  invalid,
  required,
  'aria-describedby': describedBy,
  'aria-label': ariaLabel,
  ...dataAttributes
}: ComboboxProps) {
  const { t } = useT();
  const field = useContext(FieldContext);
  const control = useControlProps({ id, invalid, required, 'aria-describedby': describedBy });
  const base = useId();
  const listboxId = `${base}-listbox`;
  const optionId = (index: number) => `${base}-option-${index}`;

  const [own, setOwn] = useState<string | null>(defaultValue);
  const selected = value !== undefined ? value : own;
  const selectedOption = options.find((option) => option.value === selected) ?? null;

  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);

  const shownText = typing ? text : (selectedOption?.label ?? '');
  const visible = useMemo(() => {
    const needle = typing ? fold(text.trim()) : '';
    return needle ? options.filter((option) => fold(option.label).includes(needle)) : options;
  }, [options, text, typing]);
  const activeIndex = open && active >= 0 && active < visible.length ? active : -1;
  const enabled = useMemo(() => visible.flatMap((option, index) => (option.disabled ? [] : [index])), [visible]);

  // keep the keyboard-active option visible inside the scrolling list
  useEffect(() => {
    if (activeIndex >= 0) document.getElementById(`${base}-option-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, base]);

  const commit = (next: string | null) => {
    if (value === undefined) setOwn(next);
    onChange?.(next);
  };
  const choose = (option: ComboboxOption) => {
    if (option.disabled) return;
    commit(option.value);
    setTyping(false);
    setOpen(false);
    setActive(-1);
  };
  const openList = (preferLast = false) => {
    setOpen(true);
    const selectedIndex = visible.findIndex((option) => option.value === selected && !option.disabled);
    setActive(selectedIndex >= 0 ? selectedIndex : (enabled[preferLast ? enabled.length - 1 : 0] ?? -1));
  };
  const step = (direction: 1 | -1) => {
    if (!enabled.length) return;
    const at = enabled.indexOf(activeIndex);
    const next = at === -1 ? (direction === 1 ? 0 : enabled.length - 1) : (at + direction + enabled.length) % enabled.length;
    setActive(enabled[next] ?? -1);
  };

  const onInput = (event: ChangeEvent<HTMLInputElement>) => {
    setText(event.target.value);
    setTyping(true);
    setOpen(true);
    setActive(-1);
    if (event.target.value === '') commit(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) openList();
        else step(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) openList(true);
        else step(-1);
        break;
      case 'Home':
        if (open) {
          event.preventDefault();
          setActive(enabled[0] ?? -1);
        }
        break;
      case 'End':
        if (open) {
          event.preventDefault();
          setActive(enabled[enabled.length - 1] ?? -1);
        }
        break;
      case 'Enter': {
        const option = visible[activeIndex];
        if (open && option) {
          event.preventDefault(); // choosing, not submitting
          choose(option);
        }
        break;
      }
      case 'Escape':
        if (open) {
          event.preventDefault();
          setOpen(false);
          setActive(-1);
          setTyping(false); // cancel the edit: the text goes back to the chosen label
        }
        break;
      default:
    }
  };

  const status = open ? (visible.length ? t('combobox.results', { n: visible.length }) : t('combobox.empty')) : '';
  const listLabel = field ? { 'aria-labelledby': field.labelId } : ariaLabel ? { 'aria-label': ariaLabel } : {};

  return (
    <div className={styles.root}>
      <input
        {...dataAttributes}
        {...control}
        ref={input}
        type="text"
        role="combobox"
        aria-label={field ? undefined : ariaLabel}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
        autoComplete="off"
        className={`${inputStyles.control} ${styles.input}`}
        placeholder={placeholder}
        disabled={disabled}
        value={shownText}
        onChange={onInput}
        onKeyDown={onKeyDown}
        onClick={() => {
          if (!open) openList();
        }}
        onBlur={() => {
          setOpen(false);
          setTyping(false);
          setActive(-1);
        }}
      />
      {name ? <input type="hidden" name={name} value={selected ?? ''} /> : null}
      <button
        type="button"
        tabIndex={-1}
        className={styles.toggle}
        aria-label={t('combobox.toggle')}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()} // keep the focus in the input
        onClick={() => {
          if (open) {
            setOpen(false);
            setActive(-1);
          } else {
            input.current?.focus();
            openList();
          }
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      <span role="status" className="sr-only">
        {status}
      </span>

      {open ? (
        <div className={styles.popup}>
          <ul id={listboxId} role="listbox" className={styles.list} {...listLabel}>
            {visible.map((option, index) => (
              <li
                key={option.value}
                id={optionId(index)}
                role="option"
                aria-selected={option.value === selected}
                aria-disabled={option.disabled || undefined}
                data-active={index === activeIndex}
                className={styles.option}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => {
                  if (!option.disabled) setActive(index);
                }}
                onClick={() => choose(option)}
              >
                <span>{option.label}</span>
                {option.value === selected ? (
                  <svg className={styles.check} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                ) : null}
              </li>
            ))}
          </ul>
          {visible.length === 0 ? <p className={styles.empty}>{t('combobox.empty')}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
