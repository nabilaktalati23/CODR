import Choice, { type ChoiceProps } from '../Choice/Choice';

export type ToggleProps = Omit<ChoiceProps, 'kind' | 'indeterminate'>;

/* An on/off switch for a setting that applies immediately (role="switch"). For choices that are submitted with a form, use <Checkbox>.
   The state is shown by the thumb position AND a check mark, never by colour alone. Native keyboard: Space toggles. */
export default function Toggle(props: ToggleProps) {
  return <Choice {...props} kind="switch" />;
}
