import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, ButtonLink } from '.';

describe('Button', () => {
  it('is a real <button type="button"> by default (never submits a form by accident), primary and medium', () => {
    render(<Button>Kaydet</Button>);
    const button = screen.getByRole('button', { name: 'Kaydet' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('data-variant', 'primary');
    expect(button).toHaveAttribute('data-size', 'md');
    expect(button).toHaveAttribute('data-loading', 'false');
    expect(button).not.toHaveAttribute('aria-busy');
  });

  it('exposes the three variants and two sizes as data attributes (what the stylesheet keys on)', () => {
    render(
      <>
        <Button variant="outline">a</Button>
        <Button variant="ghost" size="lg">
          b
        </Button>
        <Button fullWidth>c</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'a' })).toHaveAttribute('data-variant', 'outline');
    expect(screen.getByRole('button', { name: 'b' })).toHaveAttribute('data-variant', 'ghost');
    expect(screen.getByRole('button', { name: 'b' })).toHaveAttribute('data-size', 'lg');
    expect(screen.getByRole('button', { name: 'c' })).toHaveAttribute('data-full-width', 'true');
  });

  it('calls onClick on click, Enter and Space', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Git</Button>);

    await user.click(screen.getByRole('button', { name: 'Git' })); // a click also focuses the button
    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it('does nothing when disabled and is skipped by Tab', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <Button disabled onClick={onClick}>
          Pasif
        </Button>
        <Button>Sonraki</Button>
      </>,
    );

    await user.click(screen.getByRole('button', { name: 'Pasif' }));
    await user.tab();

    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Pasif' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sonraki' })).toHaveFocus();
  });

  describe('loading', () => {
    it('is announced as busy, ignores clicks, and stays focusable (no focus loss)', async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(
        <Button loading onClick={onClick}>
          Gönderiliyor…
        </Button>,
      );
      const button = screen.getByRole('button', { name: 'Gönderiliyor…' });

      expect(button).toHaveAttribute('aria-busy', 'true');
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('data-loading', 'true');
      expect(button).toBeEnabled();

      await user.tab();
      expect(button).toHaveFocus();
      await user.click(button);
      await user.keyboard('{Enter}');
      expect(onClick).not.toHaveBeenCalled();
      expect(button).toHaveFocus();
    });

    it('blocks a form submit while busy, and allows it again afterwards', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
      const { rerender } = render(
        <form onSubmit={onSubmit}>
          <Button type="submit" loading>
            Gönder
          </Button>
        </form>,
      );

      await user.click(screen.getByRole('button', { name: 'Gönder' }));
      expect(onSubmit).not.toHaveBeenCalled();

      rerender(
        <form onSubmit={onSubmit}>
          <Button type="submit">Gönder</Button>
        </form>,
      );
      await user.click(screen.getByRole('button', { name: 'Gönder' }));
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  });

  it('hides the decorative icon from assistive technology (the label carries the meaning)', () => {
    render(<Button iconEnd={<svg data-testid="icon" />}>Devam</Button>);
    expect(screen.getByRole('button', { name: 'Devam' })).toBeInTheDocument();
    expect(screen.getByTestId('icon').parentElement).toHaveAttribute('aria-hidden', 'true');
  });

  it('forwards a ref and native attributes (name, form, aria-*)', () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Button ref={ref} name="save" aria-label="Kaydet">
        x
      </Button>,
    );
    expect(ref.current).toBeInstanceOf(HTMLButtonElement);
    expect(screen.getByRole('button', { name: 'Kaydet' })).toHaveAttribute('name', 'save');
  });
});

describe('ButtonLink', () => {
  it('is a real link with an href and the same look attributes', () => {
    render(
      <ButtonLink href="/projeler" variant="outline" size="lg">
        Projeler
      </ButtonLink>,
    );
    const link = screen.getByRole('link', { name: 'Projeler' });
    expect(link).toHaveAttribute('href', '/projeler');
    expect(link).toHaveAttribute('data-variant', 'outline');
    expect(link).toHaveAttribute('data-size', 'lg');
  });

  it('when disabled: aria-disabled, out of the tab order, and the click does not follow the link', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <ButtonLink href="/x" disabled onClick={onClick}>
          Pasif bağlantı
        </ButtonLink>
        <Button>Sonraki</Button>
      </>,
    );
    const link = screen.getByRole('link', { name: 'Pasif bağlantı' });

    expect(link).toHaveAttribute('aria-disabled', 'true');
    expect(link).toHaveAttribute('tabindex', '-1');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Sonraki' })).toHaveFocus();

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('an enabled link calls onClick and keeps the default navigation', () => {
    const onClick = vi.fn();
    render(
      <ButtonLink href="/y" onClick={onClick}>
        Git
      </ButtonLink>,
    );
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    screen.getByRole('link', { name: 'Git' }).dispatchEvent(event);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
  });
});
