import type { ComponentProps } from 'react';
import { useControlProps } from '../../../components/FormField/fieldContext';
import inputStyles from '../../../components/Input/Input.module.css';
import styles from './TextArea.module.css';

/* The same look as <Input>, for several lines (the design system has no textarea yet). Inside a <FormField> it gets its id,
   description and invalid state. */
export function TextArea({ id, 'aria-describedby': describedBy, ...rest }: ComponentProps<'textarea'>) {
  const control = useControlProps({ id, invalid: undefined, required: undefined, 'aria-describedby': describedBy });
  return <textarea {...rest} {...control} className={`${inputStyles.control} ${styles.textarea}`} />;
}
