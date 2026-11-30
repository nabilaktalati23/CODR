import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { Drawer } from '../Drawer';
import { Dialog } from '.';

beforeEach(() => {
  localStorage.clear();
  document.body.removeAttribute('style');
});

type HarnessProps = { kind?: 'dialog' | 'drawer'; alert?: boolean; closeOnScrim?: boolean; children?: ReactNode; onClose?: () => void };

function Harness({ kind = 'dialog', alert, children, onClose }: HarnessProps) {
  const [open, setOpen] = useState(false);
  const close = () => {
    onClose?.();
    setOpen(false);
  };
  const Modal = kind === 'dialog' ? Dialog : Drawer;
  const extra = kind === 'dialog' ? { alert } : {};
  return (
    <>
      <button onClick={() => setOpen(true)}>Aç</button>
      <input aria-label="Arka plan alanı" />
      <Modal
        {...extra}
        open={open}
        onClose={close}
        title="Sürümü onayla"
        description="Bu işlem geri alınamaz."
        footer={
          <>
            <button data-autofocus onClick={close}>
              Vazgeç
            </button>
            <button>Onayla</button>
          </>
        }
      >
        {children ?? <input aria-label="Not" />}
      </Modal>
    </>
  );
}

describe('Dialog', () => {
  it('renders nothing while closed', () => {
    renderWithI18n(<Harness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens as a named, described, modal dialog', async () => {
    renderWithI18n(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    const dialog = screen.getByRole('dialog', { name: 'Sürümü onayla' });

    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('Bu işlem geri alınamaz.');
    expect(screen.getByRole('heading', { level: 2, name: 'Sürümü onayla' })).toBeInTheDocument();
  });

  it('is rendered in a portal on <body>, not inside the page content', async () => {
    const { container } = renderWithI18n(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    expect(container).not.toContainElement(screen.getByRole('dialog'));
  });

  it('moves focus to the [data-autofocus] control (the safe choice), else the first control', async () => {
    renderWithI18n(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    expect(screen.getByRole('button', { name: 'Vazgeç' })).toHaveFocus();
  });

  it('focuses the first control when nothing asks for focus, and the panel when it has no control', async () => {
    const Plain = ({ withControl }: { withControl: boolean }) => (
      <Dialog open onClose={() => {}} title="T">
        {withControl ? <input aria-label="ilk" /> : <p>sadece metin</p>}
      </Dialog>
    );
    const first = renderWithI18n(<Plain withControl />);
    expect(screen.getByRole('button', { name: 'Kapat' })).toHaveFocus(); // the close button is the first control in the header
    first.unmount();
    // a dialog whose only control is the close button still gets focus inside
    renderWithI18n(<Plain withControl={false} />);
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
  });

  it('makes the rest of the page inert and locks scrolling while open, and undoes both on close', async () => {
    const { container } = renderWithI18n(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    expect(container).toHaveAttribute('inert');
    expect(document.body.style.overflow).toBe('hidden');

    await userEvent.keyboard('{Escape}');
    expect(container).not.toHaveAttribute('inert');
    expect(document.body.style.overflow).toBe('');
  });

  it('closes on Escape and gives the focus back to the button that opened it', async () => {
    const onClose = vi.fn();
    renderWithI18n(<Harness onClose={onClose} />);
    const opener = screen.getByRole('button', { name: 'Aç' });
    await userEvent.click(opener);
    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('keeps Tab and Shift+Tab inside the panel (wrapping both ways)', async () => {
    renderWithI18n(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    const order = ['Kapat', 'Not', 'Vazgeç', 'Onayla'];
    // focus starts on «Vazgeç»; go forward through the end and around
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Onayla' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: order[0] ?? '' })).toHaveFocus(); // wrapped to the first
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Onayla' })).toHaveFocus(); // wrapped to the last
    expect(screen.getByRole('textbox', { name: 'Arka plan alanı', hidden: true })).not.toHaveFocus();
  });

  it('pulls Tab back inside when focus was lost (e.g. after clicking the scrim of an alert dialog)', async () => {
    renderWithI18n(<Harness alert />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    await userEvent.click(screen.getByRole('alertdialog').parentElement as HTMLElement);
    expect(screen.getByRole('alertdialog')).not.toContainElement(document.activeElement as HTMLElement);
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Kapat' })).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Onayla' })).toHaveFocus();
  });

  it('closes with the close button, which is named in the active language', async () => {
    const onClose = vi.fn();
    renderWithI18n(<Harness onClose={onClose} />, 'en');
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on a scrim click, but not on a click inside the panel', async () => {
    const onClose = vi.fn();
    renderWithI18n(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    const dialog = screen.getByRole('dialog');

    await userEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(dialog.parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close when a drag that began inside the panel ends on the scrim', async () => {
    const onClose = vi.fn();
    renderWithI18n(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    const dialog = screen.getByRole('dialog');
    const scrim = dialog.parentElement as HTMLElement;

    fireEvent.mouseDown(dialog);
    fireEvent.mouseUp(scrim);
    fireEvent.click(scrim);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('as an alert dialog: role alertdialog, ignores the scrim, still closes with Escape', async () => {
    const onClose = vi.fn();
    renderWithI18n(<Harness alert onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Sürümü onayla' });

    await userEvent.click(dialog.parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('works in Arabic (close button label)', async () => {
    renderWithI18n(<Harness />, 'ar');
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeInTheDocument();
  });

  it('cleans up when it is removed while open (page is usable again)', async () => {
    const { container, rerender } = renderWithI18n(
      <Dialog open onClose={() => {}} title="T">
        x
      </Dialog>,
    );
    expect(container).toHaveAttribute('inert');
    rerender(<p>başka sayfa</p>);
    expect(container).not.toHaveAttribute('inert');
    expect(document.body.style.overflow).toBe('');
  });
});

describe('Drawer', () => {
  it('has the same modal behaviour: named dialog, focus inside, Escape closes, focus returns', async () => {
    renderWithI18n(<Harness kind="drawer" />);
    const opener = screen.getByRole('button', { name: 'Aç' });
    await userEvent.click(opener);

    const drawer = screen.getByRole('dialog', { name: 'Sürümü onayla' });
    expect(drawer).toHaveAttribute('data-variant', 'drawer');
    expect(screen.getByRole('button', { name: 'Vazgeç' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('traps Tab and closes on a scrim click', async () => {
    const onClose = vi.fn();
    renderWithI18n(<Harness kind="drawer" onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Aç' }));
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Kapat' })).toHaveFocus();
    await userEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
