import Sheet, { type SheetProps } from '../Overlay/Sheet';

export type DrawerProps = Omit<SheetProps, 'variant' | 'alert'>;

/* A full-height panel on the right (CODR is always left-to-right), for task details, filters and forms that need the page behind
   them to stay in context. Same behaviour as Dialog: focus trap, Esc, scrim click, focus returns to the opener. */
export default function Drawer(props: DrawerProps) {
  return <Sheet {...props} variant="drawer" />;
}
