import type { ComponentProps } from 'react';
import { useControlProps } from '../FormField/fieldContext';
import inputStyles from '../Input/Input.module.css';
import styles from './Select.module.css';

export type SelectProps = Omit<ComponentProps<'select'>, 'className'> & {
  /** Overrides the error state inherited from the surrounding <FormField>. */
  invalid?: boolean;
};

/* The NATIVE <select>: the browser's own list, keyboard, mobile picker and type-ahead, so it is the right choice for short, fixed lists
   (use <Combobox> when the list is long or searchable). Pass <option>s as children; an option with value="" works as the placeholder.
   Inside a <FormField> it gets its id, description and invalid state automatically. */
export default function Select({ invalid, required, id, 'aria-describedby': describedBy, children, ...rest }: SelectProps) {
  const control = useControlProps({ id, invalid, required, 'aria-describedby': describedBy });
  return (
    <select {...rest} {...control} className={`${inputStyles.control} ${styles.select}`}>
      {children}
    </select>
  );
}
