import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { FormField } from '../FormField';
import { Input, Textarea } from '../Input';

beforeEach(() => {
  localStorage.clear();
});

describe('FormField + Input', () => {
  it('links the visible label to the control (click on the label focuses it)', async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <FormField label="E-posta">
        <Input type="email" autoComplete="email" />
      </FormField>,
    );

    const input = screen.getByLabelText('E-posta');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('autocomplete', 'email');

    await user.click(screen.getByText('E-posta'));
    expect(input).toHaveFocus();
  });

  it('describes the control with the hint and the error, in that order', () => {
    renderWithI18n(
      <FormField label="Şifre" hint="En az 8 karakter" error="Şifre çok kısa">
        <Input type="password" />
      </FormField>,
    );
    const input = screen.getByLabelText('Şifre');

    expect(input).toHaveAccessibleDescription('En az 8 karakter Şifre çok kısa');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('has no description and is not invalid when there is neither hint nor error', () => {
    renderWithI18n(
      <FormField label="Ad soyad">
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText('Ad soyad');

    expect(input).not.toHaveAttribute('aria-describedby');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-required');
  });

  it('shows the error as text with an icon, never colour alone', () => {
    renderWithI18n(
      <FormField label="E-posta" error="Geçerli bir e-posta adresi girin.">
        <Input />
      </FormField>,
    );
    const message = screen.getByText('Geçerli bir e-posta adresi girin.');
    expect(message).toBeVisible();
    expect(message.parentElement?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('turns invalid on and off when the error appears and goes away', () => {
    const { rerender } = renderWithI18n(
      <FormField label="E-posta">
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText('E-posta');
    expect(input).not.toHaveAttribute('aria-invalid');

    rerender(
      <FormField label="E-posta" error="Hata">
        <Input />
      </FormField>,
    );
    expect(screen.getByLabelText('E-posta')).toHaveAttribute('aria-invalid', 'true');

    rerender(
      <FormField label="E-posta">
        <Input />
      </FormField>,
    );
    expect(screen.getByLabelText('E-posta')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText('E-posta')).not.toHaveAttribute('aria-describedby');
  });

  it('marks required with aria-required only (no native validation bubble, no star)', () => {
    renderWithI18n(
      <FormField label="Ad soyad" required>
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText('Ad soyad');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect((input as HTMLInputElement).required).toBe(false); // the native flag stays off: custom validation only
    expect(screen.queryByText('*')).not.toBeInTheDocument();
  });

  it.each([
    ['tr', '(isteğe bağlı)'],
    ['en', '(optional)'],
    ['ar', '(اختياري)'],
  ] as const)('marks OPTIONAL fields with the translated marker in %s', (locale, marker) => {
    renderWithI18n(
      <FormField label="Alan" optional>
        <Input />
      </FormField>,
      locale,
    );
    expect(screen.getByText(marker)).toBeInTheDocument();
    expect(screen.getByLabelText(/Alan/)).toBeInTheDocument();
  });

  it('gives every field its own ids (two fields on one page never clash)', () => {
    renderWithI18n(
      <>
        <FormField label="Bir" hint="ipucu bir">
          <Input />
        </FormField>
        <FormField label="İki" hint="ipucu iki">
          <Input />
        </FormField>
      </>,
    );
    const one = screen.getByLabelText('Bir');
    const two = screen.getByLabelText('İki');
    expect(one.id).not.toBe(two.id);
    expect(one).toHaveAccessibleDescription('ipucu bir');
    expect(two).toHaveAccessibleDescription('ipucu iki');
  });

  it('merges the aria-describedby of the control with the description of the field', () => {
    renderWithI18n(
      <>
        <p id="extra">Ek bilgi</p>
        <FormField label="Alan" hint="ipucu">
          <Input aria-describedby="extra" />
        </FormField>
      </>,
    );
    expect(screen.getByLabelText('Alan')).toHaveAccessibleDescription('Ek bilgi ipucu');
  });

  it('uses the id given to the FormField, and ignores a different id on the control (the label must stay linked)', () => {
    renderWithI18n(
      <>
        <FormField label="Sabit" id="fixed-id">
          <Input />
        </FormField>
        <FormField label="Çakışma">
          <Input id="other-id" />
        </FormField>
      </>,
    );
    expect(screen.getByLabelText('Sabit').id).toBe('fixed-id');
    const clash = screen.getByLabelText('Çakışma');
    expect(clash.id).not.toBe('other-id');
    expect(clash).toBeInTheDocument();
  });

  it('accepts typing and the usual native props (disabled, read-only, placeholder, name, ref)', async () => {
    const user = userEvent.setup();
    const ref = createRef<HTMLInputElement>();
    renderWithI18n(
      <>
        <FormField label="Yaz">
          <Input ref={ref} name="note" placeholder="ör. merhaba" />
        </FormField>
        <FormField label="Kapalı">
          <Input disabled value="x" readOnly />
        </FormField>
      </>,
    );

    await user.type(screen.getByLabelText('Yaz'), 'selam');
    expect(screen.getByLabelText('Yaz')).toHaveValue('selam');
    expect(ref.current).toBe(screen.getByLabelText('Yaz'));
    expect(screen.getByLabelText('Yaz')).toHaveAttribute('name', 'note');
    expect(screen.getByLabelText('Kapalı')).toBeDisabled();
  });
});

describe('Input / Textarea used on their own (no FormField)', () => {
  it('an Input with `invalid` and its own label is announced as invalid', () => {
    renderWithI18n(<Input aria-label="Tek başına" invalid />);
    expect(screen.getByLabelText('Tek başına')).toHaveAttribute('aria-invalid', 'true');
  });

  it('`invalid={false}` overrides an error inherited from the field', () => {
    renderWithI18n(
      <FormField label="Alan" error="Hata">
        <Input invalid={false} />
      </FormField>,
    );
    expect(screen.getByLabelText('Alan')).not.toHaveAttribute('aria-invalid');
  });
});

describe('Textarea', () => {
  it('is wired to the field like an Input, defaults to 5 rows and accepts typing', async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <FormField label="Mesajınız" hint="En az 10 karakter" error="Çok kısa">
        <Textarea />
      </FormField>,
    );
    const area = screen.getByLabelText('Mesajınız');

    expect(area.tagName).toBe('TEXTAREA');
    expect(area).toHaveAttribute('rows', '5');
    expect(area).toHaveAccessibleDescription('En az 10 karakter Çok kısa');
    expect(area).toHaveAttribute('aria-invalid', 'true');

    await user.type(area, 'merhaba dünya');
    expect(area).toHaveValue('merhaba dünya');
  });

  it('honours a custom number of rows', () => {
    renderWithI18n(
      <FormField label="Not">
        <Textarea rows={3} />
      </FormField>,
    );
    expect(screen.getByLabelText('Not')).toHaveAttribute('rows', '3');
  });
});
