import { useEffect, useId, useRef, type ComponentProps, type ReactNode } from 'react';
import styles from './Choice.module.css';

export type ChoiceKind = 'checkbox' | 'switch';

export type ChoiceProps = Omit<ComponentProps<'input'>, 'className' | 'type' | 'size' | 'children' | 'ref'> & {
  kind: ChoiceKind;
  /** The visible text of the control. Clicking it toggles the control. */
  label: ReactNode;
  /** Help text under the label; linked with aria-describedby. */
  hint?: ReactNode;
  /** Error text under the label; sets aria-invalid and is linked with aria-describedby. */
  error?: ReactNode;
  /** Overrides the error state (when there is no error text to show). */
  invalid?: boolean;
  /** Checkbox only: the "mixed" state, shown with a dash and exposed to assistive technology. */
  indeterminate?: boolean;
};

/* Shared by <Checkbox> and <Toggle>. A native <input type="checkbox"> covers the whole 44px row (the real click and focus target),
   and the visible box / track is drawn next to it, so keyboard, form submission and assistive technology are all native.
   A switch is the same input with role="switch". */
export default function Choice({
  kind,
  label,
  hint,
  error,
  invalid,
  indeterminate = false,
  'aria-describedby': describedByProp,
  ...rest
}: ChoiceProps) {
  const base = useId();
  const input = useRef<HTMLInputElement>(null);
  const hintId = hint ? `${base}-hint` : undefined;
  const errorId = error ? `${base}-error` : undefined;
  const describedBy = [describedByProp, hintId, errorId].filter(Boolean).join(' ') || undefined;
  const isInvalid = invalid ?? Boolean(error);

  // `indeterminate` is a DOM property, not an attribute
  useEffect(() => {
    if (input.current) input.current.indeterminate = kind === 'checkbox' && indeterminate;
  }, [kind, indeterminate]);

  return (
    <div className={styles.root}>
      <label className={styles.row}>
        <input
          {...rest}
          ref={input}
          type="checkbox"
          role={kind === 'switch' ? 'switch' : undefined}
          className={styles.input}
          aria-describedby={describedBy}
          aria-invalid={isInvalid || undefined}
        />
        {kind === 'checkbox' ? (
          <span className={styles.box} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" data-mark="check">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" data-mark="dash">
              <path d="M6 12h12" />
            </svg>
          </span>
        ) : (
          <span className={styles.track} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" data-mark="check">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span className={styles.thumb} />
          </span>
        )}
        <span className={styles.text}>{label}</span>
      </label>
      {hint ? (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className={styles.error}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" aria-hidden="true">
            <path d="M12 8v5" />
            <path d="M12 16.5v.5" />
            <path d="M12 3l10 18H2z" />
          </svg>
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
