import { useId, useMemo, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { FieldContext, type FieldContextValue } from './fieldContext';
import styles from './FormField.module.css';

export interface FormFieldProps {
  /** Always visible (placeholders are not labels). */
  label: ReactNode;
  /** The control: <Input> or <Textarea>. It reads its id / description / invalid state from this field. */
  children: ReactNode;
  /** Help text under the label; linked to the control with aria-describedby. */
  hint?: ReactNode;
  /** Error text under the control; sets aria-invalid on it and is linked with aria-describedby. */
  error?: ReactNode;
  /** The product marks OPTIONAL fields with «(isteğe bağlı)» instead of starring required ones. */
  optional?: boolean;
  /** aria-required on the control (no visual star). */
  required?: boolean;
  /** Fixed id for the control (e.g. for end-to-end tests); generated when omitted. */
  id?: string;
}

/* Layout order: label → hint → control → error. The error is plain text with an icon (never colour alone).
   It is not a live region: on submit, move focus to the first invalid control and its description is read. */
export default function FormField({ label, children, hint, error, optional = false, required = false, id: fixedId }: FormFieldProps) {
  const { t } = useT();
  const base = useId();
  const id = fixedId ?? `${base}-control`;
  const labelId = `${base}-label`;
  const hintId = hint ? `${base}-hint` : undefined;
  const errorId = error ? `${base}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  const value = useMemo<FieldContextValue>(
    () => ({ id, labelId, describedBy, invalid: Boolean(error), required }),
    [id, labelId, describedBy, error, required],
  );

  return (
    <div className={styles.root}>
      <label id={labelId} htmlFor={id} className={styles.label}>
        {label}
        {optional ? <span className={styles.optional}> ({t('form.optional')})</span> : null}
      </label>
      {hint ? (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      ) : null}
      <FieldContext value={value}>{children}</FieldContext>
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
