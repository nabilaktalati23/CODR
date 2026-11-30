import Sheet, { type SheetProps } from '../Overlay/Sheet';

export type DialogProps = Omit<SheetProps, 'variant'>;

/* A centred modal. `alert` turns it into an `alertdialog` for confirmations (e.g. «Release» approval): it does not close on a scrim click,
   and the control with `data-autofocus` (the safe choice, usually Cancel) gets the focus first. Controlled: the parent owns `open`. */
export default function Dialog(props: DialogProps) {
  return <Sheet {...props} variant="dialog" />;
}
