import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import LanguageSwitcher from './LanguageSwitcher';

beforeEach(() => {
  localStorage.clear();
});

describe('LanguageSwitcher', () => {
  it('is a labelled group of three buttons, TR pressed at first, each with its own lang and full-name label', () => {
    renderWithI18n(<LanguageSwitcher />);

    expect(screen.getByRole('group', { name: 'Dil' })).toBeInTheDocument();
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['TR', 'EN', 'AR']);
    expect(buttons.map((b) => b.getAttribute('lang'))).toEqual(['tr', 'en', 'ar']);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Türkçe', 'English', 'العربية']);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  });

  it('switches the language on click: pressed state, group label and <html lang> all follow', async () => {
    const user = userEvent.setup();
    renderWithI18n(<LanguageSwitcher />);

    await user.click(screen.getByRole('button', { name: 'English' }));

    expect(screen.getByRole('group', { name: 'Language' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Türkçe' })).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');

    await user.click(screen.getByRole('button', { name: 'العربية' }));
    expect(screen.getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('is fully keyboard operable: Tab walks TR → EN → AR, Enter and Space switch', async () => {
    const user = userEvent.setup();
    renderWithI18n(<LanguageSwitcher />);

    await user.tab();
    expect(screen.getByRole('button', { name: 'Türkçe' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'English' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');

    await user.tab();
    expect(screen.getByRole('button', { name: 'العربية' })).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('starts in the language stored by an earlier visit', () => {
    localStorage.setItem('codr.lang', 'ar');
    renderWithI18n(<LanguageSwitcher />);
    expect(screen.getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
  });
});
