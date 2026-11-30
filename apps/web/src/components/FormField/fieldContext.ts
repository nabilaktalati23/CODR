import { createContext, useContext } from 'react';

/* What a <FormField> tells the control inside it, so label, hint and error are wired for assistive technology
   without the consumer passing ids around. */
export interface FieldContextValue {
  id: string;
  /** id of the <label>, for widgets that need a second reference to it (e.g. a Combobox's listbox). */
  labelId: string;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
}

export const FieldContext = createContext<FieldContextValue | null>(null);

/** Props every text-like control (Input, Textarea) needs, merging its own props with the surrounding FormField (if any). */
export function useControlProps(own: {
  id?: string | undefined;
  invalid?: boolean | undefined;
  required?: boolean | undefined;
  'aria-describedby'?: string | undefined;
}) {
  const field = useContext(FieldContext);
  const describedBy = [own['aria-describedby'], field?.describedBy].filter(Boolean).join(' ') || undefined;
  const invalid = own.invalid ?? field?.invalid ?? false;
  const required = own.required ?? field?.required ?? false;
  return {
    // inside a <FormField> the field's id always wins: the <label for> points at it (pass `id` to the FormField to choose it)
    id: field ? field.id : own.id,
    'aria-describedby': describedBy,
    'aria-invalid': invalid || undefined,
    // aria-required only: the product's forms use custom validation (novalidate), so no native browser bubbles
    'aria-required': required || undefined,
  };
}
