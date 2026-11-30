import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { Menu, type MenuItem } from '.';

function setup(align?: 'start' | 'end') {
  const spies = { edit: vi.fn(), move: vi.fn(), del: vi.fn(), archive: vi.fn() };
  const items: MenuItem[] = [
    { id: 'edit', label: 'Düzenle', onSelect: spies.edit },
    { id: 'move', label: 'Taşı', onSelect: spies.move },
    { id: 'archive', label: 'Arşivle', onSelect: spies.archive, disabled: true },
    { id: 'del', label: 'Sil', onSelect: spies.del, danger: true },
  ];
  renderWithI18n(
    <>
      <Menu label="İşlemler" items={items} align={align} />
      <button>sonraki</button>
    </>,
  );
  return { ...spies, trigger: screen.getByRole('button', { name: 'İşlemler' }) };
}

describe('Menu', () => {
  it('is a closed menu button until activated', () => {
    const { trigger } = setup();
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens on click: expanded, controls the menu, focus on the first item', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', screen.getByRole('menu').id);
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);
    expect(screen.getByRole('menuitem', { name: 'Düzenle' })).toHaveFocus();
  });

  it('opens with ArrowDown on the first item and ArrowUp on the last enabled one', async () => {
    const { trigger } = setup();
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Düzenle' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Sil' })).toHaveFocus();
  });

  it('moves with the arrows (wrapping, skipping the disabled item) and Home / End', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Sil' })).toHaveFocus(); // skipped «Arşivle»
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Düzenle' })).toHaveFocus(); // wrapped
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Sil' })).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('menuitem', { name: 'Düzenle' })).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: 'Sil' })).toHaveFocus();
  });

  it('uses a roving tabindex (only the active item is tabbable)', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);
    const tabbable = screen.getAllByRole('menuitem').filter((el) => el.getAttribute('tabindex') === '0');
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]).toHaveFocus();
  });

  it('type-ahead jumps to the item that starts with the typed text, skipping disabled ones', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);
    await userEvent.keyboard('t');
    expect(screen.getByRole('menuitem', { name: 'Taşı' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(trigger);
    await userEvent.keyboard('s');
    expect(screen.getByRole('menuitem', { name: 'Sil' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(trigger);
    await userEvent.keyboard('a'); // «Arşivle» is disabled: focus stays where it was
    expect(screen.getByRole('menuitem', { name: 'Düzenle' })).toHaveFocus();
  });

  it('chooses with Enter and with Space: runs the action once, closes, returns focus to the trigger', async () => {
    const { trigger, move, edit } = setup();
    await userEvent.click(trigger);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(move).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await userEvent.keyboard('{ArrowDown} ');
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it('chooses with a click', async () => {
    const { trigger, del } = setup();
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Sil' }));
    expect(del).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('never runs a disabled item and keeps the menu open', async () => {
    const { trigger, archive } = setup();
    await userEvent.click(trigger);
    const item = screen.getByRole('menuitem', { name: 'Arşivle' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(item);
    expect(archive).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on Tab and focus continues to the next control after the trigger', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);
    await userEvent.tab();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'sonraki' })).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on a click outside, without stealing the focus from what was clicked', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'sonraki' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'sonraki' })).toHaveFocus();
  });

  it('toggles closed when the trigger is clicked again', async () => {
    const { trigger } = setup();
    await userEvent.click(trigger);
    await userEvent.click(trigger);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('marks the destructive item and supports start / end alignment', async () => {
    const { trigger } = setup('end');
    await userEvent.click(trigger);
    expect(screen.getByRole('menuitem', { name: 'Sil' })).toHaveAttribute('data-danger', 'true');
    expect(screen.getByRole('menu')).toHaveAttribute('data-align', 'end');
  });
});
