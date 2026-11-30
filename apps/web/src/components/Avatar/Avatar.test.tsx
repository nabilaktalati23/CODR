import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { AVATAR_TOKENS, Avatar } from '.';

beforeEach(() => {
  localStorage.clear();
});

describe('Avatar', () => {
  it('is an image named after the person, showing their initials as decoration', () => {
    renderWithI18n(<Avatar name="Ayşe Tan" />);
    const avatar = screen.getByRole('img', { name: 'Ayşe Tan' });

    expect(avatar).toHaveTextContent('AT');
    expect(avatar.querySelector('[aria-hidden="true"]')).toHaveTextContent('AT'); // the letters are not read out as text
    expect(avatar).toHaveAttribute('data-size', 'md');
  });

  it('can be decorative: hidden from assistive technology, so a name written beside it is not read twice', () => {
    renderWithI18n(
      <p>
        <Avatar name="Cem Yıldız" decorative /> Cem Yıldız
      </p>,
    );

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(document.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByText(/Cem Yıldız/)).toBeInTheDocument();
  });

  it('upper-cases the initials with the active language', () => {
    renderWithI18n(<Avatar name="ilker ışık" />, 'tr');
    expect(screen.getByRole('img', { name: 'ilker ışık' })).toHaveTextContent('İI');
  });

  it('shows a question mark when the name is empty (never an empty square) and hides it from assistive technology', () => {
    const { container } = renderWithI18n(<Avatar name="" />);
    expect(container.firstElementChild).toHaveTextContent('?');
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('gives the same person the same colour every time, taken from the dark token palette', () => {
    renderWithI18n(
      <>
        <Avatar name="Ayşe Tan" />
        <Avatar name="ayşe tan" />
      </>,
    );
    const [a, b] = screen.getAllByRole('img');
    const colour = (el: HTMLElement | undefined) => el?.getAttribute('style');
    expect(colour(a)).toBe(colour(b));
    expect(AVATAR_TOKENS.some((token) => colour(a)?.includes(`var(${token})`))).toBe(true);
  });

  it('spreads different people over more than one colour', () => {
    const names = ['Ayşe Tan', 'Cem Yıldız', 'Nur Bal', 'Mehmet Kaya', 'Selin Demir', 'Okan Aydın', 'Zeynep Arslan', 'Burak Çelik'];
    renderWithI18n(
      <>
        {names.map((name) => (
          <Avatar key={name} name={name} />
        ))}
      </>,
    );
    const used = new Set(screen.getAllByRole('img').map((el) => el.getAttribute('style')));
    expect(used.size).toBeGreaterThan(2);
  });

  it('supports the three sizes', () => {
    renderWithI18n(
      <>
        <Avatar name="A B" size="sm" />
        <Avatar name="C D" size="lg" />
      </>,
    );
    expect(screen.getByRole('img', { name: 'A B' })).toHaveAttribute('data-size', 'sm');
    expect(screen.getByRole('img', { name: 'C D' })).toHaveAttribute('data-size', 'lg');
  });

  describe('photo', () => {
    it('shows the image (decorative alt) instead of the initials', () => {
      const { container } = renderWithI18n(<Avatar name="Ayşe Tan" src="/foto.png" />);
      const image = container.querySelector('img');

      expect(image).toHaveAttribute('src', '/foto.png');
      expect(image).toHaveAttribute('alt', '');
      expect(screen.getByRole('img', { name: 'Ayşe Tan' })).toBeInTheDocument();
      expect(container.textContent).not.toContain('AT');
    });

    it('falls back to the initials when the image fails, and tries again when the src changes', () => {
      const { container, rerender } = renderWithI18n(<Avatar name="Ayşe Tan" src="/yok.png" />);

      fireEvent.error(container.querySelector('img') as HTMLImageElement);
      expect(container.querySelector('img')).toBeNull();
      expect(screen.getByRole('img', { name: 'Ayşe Tan' })).toHaveTextContent('AT');

      rerender(<Avatar name="Ayşe Tan" src="/var.png" />);
      expect(container.querySelector('img')).toHaveAttribute('src', '/var.png');
    });
  });
});
