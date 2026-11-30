import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { FormField } from '../FormField';
import { Select } from '.';

beforeEach(() => {
  localStorage.clear();
});

const roles = (
  <>
    <option value="">Seçin</option>
    <option value="owner">Şirket sahibi</option>
    <option value="pm">Proje yöneticisi</option>
    <option value="dev">Geliştirici</option>
  </>
);

describe('Select (native)', () => {
  it('is a native combobox-style <select> labelled by its FormField, with the placeholder option first', () => {
    renderWithI18n(
      <FormField label="Rol">
        <Select>{roles}</Select>
      </FormField>,
    );
    const select = screen.getByLabelText('Rol');

    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveValue('');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Seçin', 'Şirket sahibi', 'Proje yöneticisi', 'Geliştirici']);
  });

  it('changes value with the keyboard-equivalent API and reports it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(
      <FormField label="Rol">
        <Select onChange={(e) => onChange(e.target.value)}>{roles}</Select>
      </FormField>,
    );

    await user.selectOptions(screen.getByLabelText('Rol'), 'pm');

    expect(screen.getByLabelText('Rol')).toHaveValue('pm');
    expect(onChange).toHaveBeenCalledWith('pm');
  });

  it('is wired like an Input: hint + error description, aria-invalid, aria-required (no native required)', () => {
    renderWithI18n(
      <FormField label="Rol" hint="Yetkileri belirler" error="Bir rol seçin." required>
        <Select>{roles}</Select>
      </FormField>,
    );
    const select = screen.getByLabelText('Rol');

    expect(select).toHaveAccessibleDescription('Yetkileri belirler Bir rol seçin.');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAttribute('aria-required', 'true');
    expect((select as HTMLSelectElement).required).toBe(false);
  });

  it('can be disabled and keeps a defaultValue', () => {
    renderWithI18n(
      <FormField label="Rol">
        <Select defaultValue="dev" disabled>
          {roles}
        </Select>
      </FormField>,
    );
    expect(screen.getByLabelText('Rol')).toBeDisabled();
    expect(screen.getByLabelText('Rol')).toHaveValue('dev');
  });

  it('works on its own with aria-label and invalid', () => {
    renderWithI18n(
      <Select aria-label="Tek başına" invalid>
        {roles}
      </Select>,
    );
    expect(screen.getByLabelText('Tek başına')).toHaveAttribute('aria-invalid', 'true');
  });
});
