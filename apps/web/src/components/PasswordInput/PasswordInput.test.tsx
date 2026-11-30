import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { FormField } from '../FormField';
import { PasswordInput } from '.';

beforeEach(() => localStorage.clear());

const field = (props: Partial<React.ComponentProps<typeof PasswordInput>> = {}) => (
  <FormField label="Şifre" error={props['aria-invalid'] ? 'Hata' : undefined}>
    <PasswordInput autoComplete="current-password" {...props} />
  </FormField>
);

describe('PasswordInput', () => {
  it('is hidden by default, labelled by its FormField, and the browser may not «fix» it', () => {
    renderWithI18n(field());
    const input = screen.getByLabelText('Şifre');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'current-password');
    expect(input).toHaveAttribute('autocapitalize', 'none');
    expect(input).toHaveAttribute('autocorrect', 'off');
    expect(input).toHaveAttribute('spellcheck', 'false');
  });

  it('shows and hides the text with a button that says what it will do and reports its state', async () => {
    renderWithI18n(field());
    const button = screen.getByRole('button', { name: 'Şifreyi göster' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await userEvent.type(screen.getByLabelText('Şifre'), 'gizli-metin');

    await userEvent.click(button);
    expect(screen.getByLabelText('Şifre')).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText('Şifre')).toHaveValue('gizli-metin'); // the typed text survives the switch
    const hide = screen.getByRole('button', { name: 'Şifreyi gizle' });
    expect(hide).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(hide);
    expect(screen.getByLabelText('Şifre')).toHaveAttribute('type', 'password');
  });

  it('never puts the typed password into the button\'s name or anywhere in the page text', async () => {
    renderWithI18n(field());
    await userEvent.type(screen.getByLabelText('Şifre'), 'cok-gizli-parola');
    expect(document.body.textContent).not.toContain('cok-gizli-parola');
    expect(screen.getByRole('button', { name: 'Şifreyi göster' }).getAttribute('aria-label')).not.toContain('cok-gizli');
  });

  it('can be reached and used by keyboard: Tab goes input → toggle, Space toggles', async () => {
    renderWithI18n(field());
    await userEvent.tab();
    expect(screen.getByLabelText('Şifre')).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Şifreyi göster' })).toHaveFocus();
    await userEvent.keyboard(' ');
    expect(screen.getByLabelText('Şifre')).toHaveAttribute('type', 'text');
  });

  it('supports «new-password» and a disabled state that also disables the toggle', () => {
    renderWithI18n(field({ autoComplete: 'new-password', disabled: true }));
    expect(screen.getByLabelText('Şifre')).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText('Şifre')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Şifreyi göster' })).toBeDisabled();
  });

  it('names the toggle in the active language', async () => {
    renderWithI18n(field(), 'en');
    expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show password' }).tagName).toBe('BUTTON');
  });

  it('is announced as invalid through the FormField when it has an error', () => {
    renderWithI18n(field({ 'aria-invalid': true, invalid: true }));
    expect(screen.getByLabelText('Şifre')).toHaveAttribute('aria-invalid', 'true');
  });
});
