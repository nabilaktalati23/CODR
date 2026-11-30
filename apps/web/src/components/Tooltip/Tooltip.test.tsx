import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { Tooltip } from '.';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = () => {
  renderWithI18n(
    <Tooltip content="Görevi arşive taşır">
      <button>Arşivle</button>
    </Tooltip>,
  );
  return screen.getByRole('button', { name: 'Arşivle' });
};
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('Tooltip', () => {
  it('is hidden by default and does not describe the control', () => {
    const button = setup();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(button).not.toHaveAttribute('aria-describedby');
  });

  it('shows at once on keyboard focus and describes the control while visible', () => {
    const button = setup();
    fireEvent.focus(button);
    wait(0);

    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('Görevi arşive taşır');
    expect(button).toHaveAttribute('aria-describedby', tip.id);
    expect(button).toHaveAccessibleDescription('Görevi arşive taşır');
  });

  it('shows on hover only after a short delay, so passing the pointer over does not flash it', () => {
    const button = setup();
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    wait(200);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    wait(250);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
  });

  it('cancels a pending hover when the pointer leaves first', () => {
    const button = setup();
    const root = button.parentElement as HTMLElement;
    fireEvent.mouseEnter(root);
    wait(200);
    fireEvent.mouseLeave(root);
    wait(500);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('hides on blur and on mouse leave', () => {
    const button = setup();
    fireEvent.focus(button);
    wait(0);
    fireEvent.blur(button);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(button).not.toHaveAttribute('aria-describedby');

    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    wait(500);
    fireEvent.mouseLeave(button.parentElement as HTMLElement);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('is dismissed with Escape while focus stays on the control (WCAG 1.4.13)', () => {
    const button = setup();
    fireEvent.focus(button);
    wait(0);
    fireEvent.keyDown(button, { key: 'Escape' });

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(button).not.toHaveAttribute('aria-describedby');
  });

  it('keeps the tooltip inside the same wrapper, so moving the pointer from control to tooltip never leaves it (hoverable)', () => {
    const button = setup();
    fireEvent.focus(button);
    wait(0);
    expect(button.parentElement).toContainElement(screen.getByRole('tooltip'));
  });

  it('keeps an aria-describedby the caller already set while hidden', () => {
    renderWithI18n(
      <Tooltip content="x">
        <button aria-describedby="hint">Y</button>
      </Tooltip>,
    );
    expect(screen.getByRole('button', { name: 'Y' })).toHaveAttribute('aria-describedby', 'hint');
  });
});
