import type { ComponentProps } from 'react';
import { useControlProps } from '../FormField/fieldContext';
import styles from './Input.module.css';

export type InputProps = Omit<ComponentProps<'input'>, 'className' | 'size'> & {
  /** Overrides the error state inherited from the surrounding <FormField>. */
  invalid?: boolean;
};

/* A single-line text control (text, email, password, search, number…). Inside a <FormField> it gets its id (the field's), description and
   invalid state automatically. `required` sets aria-required only (custom validation, no native bubbles). */
export default function Input({ invalid, required, id, 'aria-describedby': describedBy, ...rest }: InputProps) {
  const control = useControlProps({ id, invalid, required, 'aria-describedby': describedBy });
  return <input {...rest} {...control} className={styles.control} />;
}
