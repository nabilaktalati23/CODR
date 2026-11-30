import type { ComponentProps } from 'react';
import { useControlProps } from '../FormField/fieldContext';
import styles from './Input.module.css';

export type TextareaProps = Omit<ComponentProps<'textarea'>, 'className'> & {
  /** Overrides the error state inherited from the surrounding <FormField>. */
  invalid?: boolean;
};

/* A multi-line text control; same wiring and look as Input, grows vertically only. */
export default function Textarea({ invalid, required, id, rows = 5, 'aria-describedby': describedBy, ...rest }: TextareaProps) {
  const control = useControlProps({ id, invalid, required, 'aria-describedby': describedBy });
  return <textarea {...rest} {...control} rows={rows} className={`${styles.control} ${styles.area}`} />;
}
