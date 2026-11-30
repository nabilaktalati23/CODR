import Choice, { type ChoiceProps } from '../Choice/Choice';

export type CheckboxProps = Omit<ChoiceProps, 'kind'>;

/* A checkbox with its own visible label (use it for a single yes/no or a "select row" box).
   `indeterminate` shows the mixed state. Native keyboard: Space toggles. */
export default function Checkbox(props: CheckboxProps) {
  return <Choice {...props} kind="checkbox" />;
}
