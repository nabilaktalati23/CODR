import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { Checkbox } from '.';
import { Toggle } from '../Toggle';

describe('Checkbox', () => {
  it('is a native checkbox named by its visible label; clicking the TEXT toggles it', async () => {
    const user = userEvent.setup();
    renderWithI18n(<Checkbox label="Şartları okudum" />);
    const box = screen.getByRole('checkbox', { name: 'Şartları okudum' });

    expect(box).not.toBeChecked();
    await user.click(screen.getByText('Şartları okudum'));
    expect(box).toBeChecked();
    await user.click(screen.getByText('Şartları okudum'));
    expect(box).not.toBeChecked();
  });

  it('is operated with Tab and Space, like any checkbox', async () => {
    const user = userEvent.setup();
    renderWithI18n(<Checkbox label="Bildirimler" />);

    await user.tab();
    expect(screen.getByRole('checkbox', { name: 'Bildirimler' })).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByRole('checkbox', { name: 'Bildirimler' })).toBeChecked();
  });

  it('supports controlled use and reports the new value', async () => {
    const user = userEvent.setup();
    const seen: boolean[] = [];
    function Controlled() {
      const [on, setOn] = useState(true);
      return (
        <Checkbox
          label="Kontrollü"
          checked={on}
          onChange={(e) => {
            seen.push(e.target.checked);
            setOn(e.target.checked);
          }}
        />
      );
    }
    renderWithI18n(<Controlled />);

    expect(screen.getByRole('checkbox')).toBeChecked();
    await user.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(seen).toEqual([false]);
  });

  it('shows the mixed state when indeterminate, and a click resolves it', async () => {
    const user = userEvent.setup();
    renderWithI18n(<Checkbox label="Tümü" indeterminate />);
    const box = screen.getByRole('checkbox', { name: 'Tümü' });

    expect(box).toBePartiallyChecked();
    await user.click(box);
    expect(box).toBeChecked();
    expect(box).not.toBePartiallyChecked();
  });

  it('cannot be toggled when disabled and is skipped by Tab', async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <>
        <Checkbox label="Kapalı" disabled />
        <Checkbox label="Açık" />
      </>,
    );

    await user.click(screen.getByText('Kapalı'));
    expect(screen.getByRole('checkbox', { name: 'Kapalı' })).not.toBeChecked();
    await user.tab();
    expect(screen.getByRole('checkbox', { name: 'Açık' })).toHaveFocus();
  });

  it('links hint and error with aria-describedby and marks the control invalid', () => {
    renderWithI18n(<Checkbox label="Kabul ediyorum" hint="Zorunludur" error="Devam etmek için işaretleyin." />);
    const box = screen.getByRole('checkbox', { name: 'Kabul ediyorum' });

    expect(box).toHaveAccessibleDescription('Zorunludur Devam etmek için işaretleyin.');
    expect(box).toHaveAttribute('aria-invalid', 'true');
  });

  it('merges its own aria-describedby with hint and error', () => {
    renderWithI18n(
      <>
        <p id="extra">Ek bilgi</p>
        <Checkbox label="Alan" hint="ipucu" aria-describedby="extra" />
      </>,
    );
    expect(screen.getByRole('checkbox', { name: 'Alan' })).toHaveAccessibleDescription('Ek bilgi ipucu');
  });

  it('takes part in a form: name/value are submitted only when checked', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: { preventDefault: () => void; currentTarget: HTMLFormElement }) => {
      event.preventDefault();
      return new FormData(event.currentTarget).getAll('rol');
    });
    renderWithI18n(
      <form onSubmit={onSubmit}>
        <Checkbox label="Sahip" name="rol" value="owner" />
        <Checkbox label="Geliştirici" name="rol" value="dev" defaultChecked />
        <button type="submit">Gönder</button>
      </form>,
    );

    await user.click(screen.getByText('Sahip'));
    await user.click(screen.getByRole('button', { name: 'Gönder' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.results[0]?.value).toEqual(['owner', 'dev']);
  });

  it('draws the box and its marks as decoration only (hidden from assistive technology)', () => {
    const { container } = renderWithI18n(<Checkbox label="Süs" />);
    const visual = container.querySelector('[aria-hidden="true"]');
    expect(visual).not.toBeNull();
    expect(visual?.querySelectorAll('svg').length).toBe(2); // check + dash
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });
});

describe('Toggle', () => {
  it('is a switch (role="switch") named by its label, off at first', () => {
    renderWithI18n(<Toggle label="E-posta bildirimleri" />);
    const sw = screen.getByRole('switch', { name: 'E-posta bildirimleri' });

    expect(sw).toHaveAttribute('type', 'checkbox');
    expect(sw).not.toBeChecked();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('flips with a click on the label and with Space, and reports the state', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<Toggle label="Karanlık" onChange={(e) => onChange(e.target.checked)} />);

    await user.click(screen.getByText('Karanlık'));
    expect(screen.getByRole('switch')).toBeChecked();
    await user.keyboard(' ');
    expect(screen.getByRole('switch')).not.toBeChecked();
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([true, false]);
  });

  it('supports defaultChecked, disabled, hint and error like the Checkbox', async () => {
    const user = userEvent.setup();
    renderWithI18n(<Toggle label="Otomatik kayıt" defaultChecked disabled hint="Her 5 dakikada" error="Şu an kullanılamıyor" />);
    const sw = screen.getByRole('switch', { name: 'Otomatik kayıt' });

    expect(sw).toBeChecked();
    expect(sw).toBeDisabled();
    expect(sw).toHaveAccessibleDescription('Her 5 dakikada Şu an kullanılamıyor');
    expect(sw).toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByText('Otomatik kayıt'));
    expect(sw).toBeChecked();
  });
});
