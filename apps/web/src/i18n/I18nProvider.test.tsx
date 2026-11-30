import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, STORAGE_KEY, useT, type Locale } from '.';
import { MESSAGES } from './messages';
import { renderWithI18n } from '../test/renderWithI18n';

function Probe() {
  const { t, locale, setLocale, isDraft } = useT();
  return (
    <>
      <p data-testid="text">{t('common.loading')}</p>
      <p data-testid="locale">{locale}</p>
      <p data-testid="draft">{String(isDraft)}</p>
      <button type="button" onClick={() => setLocale('en')}>
        en
      </button>
      <button type="button" onClick={() => setLocale('ar')}>
        ar
      </button>
    </>
  );
}

const text = () => screen.getByTestId('text').textContent;

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('dir');
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('I18nProvider + useT', () => {
  it('starts in Turkish and sets <html lang="tr" dir="ltr">', () => {
    render(<Probe />, { wrapper: I18nProvider });
    expect(screen.getByTestId('locale')).toHaveTextContent('tr');
    expect(text()).toBe(MESSAGES.tr['common.loading']);
    expect(document.documentElement.lang).toBe('tr');
    expect(document.documentElement.dir).toBe('ltr');
    expect(screen.getByTestId('draft')).toHaveTextContent('false');
  });

  it('switches to English: text, <html lang>, draft flag and the stored choice follow', () => {
    render(<Probe />, { wrapper: I18nProvider });
    act(() => screen.getByRole('button', { name: 'en' }).click());
    expect(text()).toBe('Loading…');
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('en');
    expect(screen.getByTestId('draft')).toHaveTextContent('true');
  });

  it('switches to Arabic and turns the direction RTL (back to LTR for the others)', () => {
    render(<Probe />, { wrapper: I18nProvider });
    act(() => screen.getByRole('button', { name: 'ar' }).click());
    expect(text()).toBe(MESSAGES.ar['common.loading']);
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    act(() => screen.getByRole('button', { name: 'en' }).click());
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('restores the language saved by the landing page or an earlier visit (same key "codr.lang")', () => {
    localStorage.setItem(STORAGE_KEY, 'ar');
    render(<Probe />, { wrapper: I18nProvider });
    expect(screen.getByTestId('locale')).toHaveTextContent('ar');
    expect(document.documentElement.lang).toBe('ar');
  });

  it('ignores an unknown stored value and falls back to Turkish', () => {
    localStorage.setItem(STORAGE_KEY, 'klingon');
    render(<Probe />, { wrapper: I18nProvider });
    expect(screen.getByTestId('locale')).toHaveTextContent('tr');
  });

  it('lets an explicit initialLocale win over storage', () => {
    localStorage.setItem(STORAGE_KEY, 'ar');
    renderWithI18n(<Probe />, 'en' satisfies Locale);
    expect(screen.getByTestId('locale')).toHaveTextContent('en');
  });

  it('keeps working when localStorage is blocked (reads and writes throw)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<Probe />, { wrapper: I18nProvider });
    expect(screen.getByTestId('locale')).toHaveTextContent('tr');
    act(() => screen.getByRole('button', { name: 'en' }).click());
    expect(text()).toBe('Loading…');
  });

  it('throws a clear error when useT() is used outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow('useT() must be used inside <I18nProvider>');
  });
});
