import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { FormField } from '../FormField';
import { Combobox, type ComboboxOption } from '.';

const CITIES: ComboboxOption[] = [
  { value: 'ist', label: 'İstanbul' },
  { value: 'ank', label: 'Ankara' },
  { value: 'izm', label: 'İzmir' },
  { value: 'bur', label: 'Bursa', disabled: true },
  { value: 'mug', label: 'Muğla' },
  { value: 'sis', label: 'Şişli' },
];

const field = (props: Partial<React.ComponentProps<typeof Combobox>> = {}, fieldProps: Partial<React.ComponentProps<typeof FormField>> = {}) => (
  <FormField label="Şehir" {...fieldProps}>
    <Combobox options={CITIES} {...props} />
  </FormField>
);
const box = () => screen.getByRole('combobox', { name: 'Şehir' });
const labels = () => screen.getAllByRole('option').map((o) => o.textContent);

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Combobox — structure (ARIA 1.2 list autocomplete)', () => {
  it('is a role=combobox text input named by its FormField, closed at first', () => {
    renderWithI18n(field());

    expect(box().tagName).toBe('INPUT');
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(box()).toHaveAttribute('aria-autocomplete', 'list');
    expect(box()).toHaveAttribute('autocomplete', 'off');
    expect(box()).not.toHaveAttribute('aria-activedescendant');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('opens a listbox that the input controls, named by the same label, with real options', async () => {
    const user = userEvent.setup();
    renderWithI18n(field());

    await user.click(box());
    const list = screen.getByRole('listbox', { name: 'Şehir' });

    expect(box()).toHaveAttribute('aria-expanded', 'true');
    expect(box()).toHaveAttribute('aria-controls', list.id);
    expect(labels()).toEqual(['İstanbul', 'Ankara', 'İzmir', 'Bursa', 'Muğla', 'Şişli']);
    expect(screen.getByRole('option', { name: 'Bursa' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getAllByRole('option').every((o) => o.getAttribute('aria-selected') === 'false')).toBe(true);
  });

  it('is described by the hint and error of its FormField and marked invalid', () => {
    renderWithI18n(field({}, { hint: 'Fatura şehri', error: 'Bir şehir seçin.' }));

    expect(box()).toHaveAccessibleDescription('Fatura şehri Bir şehir seçin.');
    expect(box()).toHaveAttribute('aria-invalid', 'true');
  });

  it('works without a FormField when given aria-label (the list gets the name too)', async () => {
    const user = userEvent.setup();
    renderWithI18n(<Combobox options={CITIES} aria-label="Şehir ara" />);

    await user.click(screen.getByRole('combobox', { name: 'Şehir ara' }));
    expect(screen.getByRole('listbox', { name: 'Şehir ara' })).toBeInTheDocument();
  });

  it('has a mouse-only chevron button (out of the tab order) with a translated name', () => {
    renderWithI18n(field());
    const toggle = screen.getByRole('button', { name: 'Seçenekleri göster' });
    expect(toggle).toHaveAttribute('tabindex', '-1');
  });
});

describe('Combobox — keyboard', () => {
  it('ArrowDown opens the list and moves aria-activedescendant, skipping disabled options and wrapping', async () => {
    const user = userEvent.setup();
    renderWithI18n(field());
    await user.tab();
    expect(box()).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    const active = () => document.getElementById(box().getAttribute('aria-activedescendant') ?? '')?.textContent;
    expect(active()).toBe('İstanbul');
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('Ankara');
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('İzmir');
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('Muğla'); // Bursa is disabled → skipped
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(active()).toBe('İstanbul'); // wrapped
    await user.keyboard('{ArrowUp}');
    expect(active()).toBe('Şişli'); // wrapped backwards
  });

  it('ArrowUp on a closed list opens it on the LAST enabled option; Home and End jump', async () => {
    const user = userEvent.setup();
    renderWithI18n(field());
    await user.tab();

    await user.keyboard('{ArrowUp}');
    const active = () => document.getElementById(box().getAttribute('aria-activedescendant') ?? '')?.textContent;
    expect(active()).toBe('Şişli');
    await user.keyboard('{Home}');
    expect(active()).toBe('İstanbul');
    await user.keyboard('{End}');
    expect(active()).toBe('Şişli');
  });

  it('Enter chooses the active option: the text becomes its label, the list closes, onChange gets the value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(field({ onChange }));
    await user.tab();

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(box()).toHaveValue('Ankara');
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(onChange).toHaveBeenCalledWith('ank');
    expect(box()).toHaveFocus();
  });

  it('Enter with nothing active does not choose anything and does not break an enclosing form', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    renderWithI18n(
      <form onSubmit={onSubmit}>
        {field()}
        <button type="submit">Gönder</button>
      </form>,
    );
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1); // closed list: Enter is the browser's normal submit

    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1); // open list: Enter chose an option instead of submitting
    expect(box()).toHaveValue('İstanbul');
  });

  it('Escape closes the list and cancels the edit; the previous choice returns', async () => {
    const user = userEvent.setup();
    renderWithI18n(field({ defaultValue: 'mug' }));
    expect(box()).toHaveValue('Muğla');
    await user.type(box(), 'xyz');
    expect(box()).toHaveValue('Muğlaxyz');

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(box()).toHaveValue('Muğla');
  });

  it('Tab leaves without choosing, closes the list and restores the chosen label', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(
      <>
        {field({ onChange })}
        <button type="button">Sonraki</button>
      </>,
    );
    await user.tab();
    await user.keyboard('ank{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.tab();

    expect(screen.getByRole('button', { name: 'Sonraki' })).toHaveFocus();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(box()).toHaveValue('');
  });

  it('keeps the active option scrolled into view', async () => {
    const user = userEvent.setup();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderWithI18n(field());
    await user.tab();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    // @ts-expect-error restoring jsdom's missing implementation
    delete Element.prototype.scrollIntoView;
  });
});

describe('Combobox — filtering', () => {
  it('filters as you type, ignoring case, Turkish İ/ı and diacritics', async () => {
    const user = userEvent.setup();
    renderWithI18n(field());
    await user.click(box());

    await user.type(box(), 'izm');
    expect(labels()).toEqual(['İzmir']);

    await user.clear(box());
    await user.type(box(), 'sisli');
    expect(labels()).toEqual(['Şişli']);

    await user.clear(box());
    await user.type(box(), 'mugla');
    expect(labels()).toEqual(['Muğla']);

    await user.clear(box());
    await user.type(box(), 'AN');
    expect(labels()).toEqual(['İstanbul', 'Ankara']); // "AN" is in "İstANbul" and "ANkara"
  });

  it('announces the result count through a polite status region, and "no results" when nothing matches', async () => {
    const user = userEvent.setup();
    renderWithI18n(field());
    await user.click(box());
    expect(screen.getByRole('status')).toHaveTextContent('Sonuç: 6');

    await user.type(box(), 'iz');
    expect(screen.getByRole('status')).toHaveTextContent('Sonuç: 1');

    await user.type(box(), 'zzz');
    expect(screen.getByRole('status')).toHaveTextContent('Sonuç bulunamadı');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getAllByText('Sonuç bulunamadı').length).toBeGreaterThanOrEqual(1); // also visible in the popup
  });

  it('clears the choice when the user empties the text', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(field({ defaultValue: 'ank', onChange }));
    expect(box()).toHaveValue('Ankara');

    await user.click(box());
    await user.clear(box());

    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(box()).toHaveValue('');
  });

  it('marks the chosen option (aria-selected + bold + check) when the list is opened again', async () => {
    const user = userEvent.setup();
    renderWithI18n(field({ defaultValue: 'izm' }));

    await user.click(box());

    const selected = screen.getByRole('option', { selected: true });
    expect(selected).toHaveTextContent('İzmir');
    expect(selected.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(document.getElementById(box().getAttribute('aria-activedescendant') ?? '')).toBe(selected); // opens ON the chosen option
  });
});

describe('Combobox — mouse', () => {
  it('chooses on click and the input keeps the focus (pressing an option never blurs it)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(field({ onChange }));
    await user.click(box());

    await user.click(screen.getByRole('option', { name: 'Muğla' }));

    expect(box()).toHaveValue('Muğla');
    expect(onChange).toHaveBeenCalledWith('mug');
    expect(box()).toHaveFocus();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('ignores clicks on a disabled option', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(field({ onChange }));
    await user.click(box());

    await user.click(screen.getByRole('option', { name: 'Bursa' }));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('the chevron opens and closes the list and moves the focus into the input', async () => {
    const user = userEvent.setup();
    renderWithI18n(field());
    const toggle = screen.getByRole('button', { name: 'Seçenekleri göster' });

    await user.click(toggle);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(box()).toHaveFocus();

    await user.click(toggle);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('closes when the user clicks elsewhere', async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <>
        {field()}
        <p>boş alan</p>
      </>,
    );
    await user.click(box());
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.click(screen.getByText('boş alan'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});

describe('Combobox — value handling', () => {
  it('supports controlled use: it shows the label of `value` and follows the parent', async () => {
    const user = userEvent.setup();
    function Controlled() {
      const [value, setValue] = useState<string | null>('ist');
      return (
        <>
          {field({ value, onChange: setValue })}
          <button type="button" onClick={() => setValue('ank')}>
            Ankara yap
          </button>
        </>
      );
    }
    renderWithI18n(<Controlled />);
    expect(box()).toHaveValue('İstanbul');

    await user.click(screen.getByRole('button', { name: 'Ankara yap' }));
    expect(box()).toHaveValue('Ankara');

    await user.click(box());
    await user.click(screen.getByRole('option', { name: 'Muğla' }));
    expect(box()).toHaveValue('Muğla');
  });

  it('submits the chosen value with a form through a hidden input', async () => {
    const user = userEvent.setup();
    let submitted: FormDataEntryValue | null = null;
    renderWithI18n(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted = new FormData(event.currentTarget).get('sehir');
        }}
      >
        {field({ name: 'sehir' })}
        <button type="submit">Gönder</button>
      </form>,
    );

    await user.click(box());
    await user.click(screen.getByRole('option', { name: 'İzmir' }));
    await user.click(screen.getByRole('button', { name: 'Gönder' }));

    expect(submitted).toBe('izm');
  });

  it('can be disabled: no list, no focus, chevron disabled', async () => {
    const user = userEvent.setup();
    renderWithI18n(field({ disabled: true }));

    expect(box()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Seçenekleri göster' })).toBeDisabled();
    await user.click(box());
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});

describe('Combobox — languages', () => {
  it.each([
    ['en', 'Show options', 'No results', 'Results: 6'],
    ['tr', 'Seçenekleri göster', 'Sonuç bulunamadı', 'Sonuç: 6'],
  ] as const)('speaks %s: chevron label, count and empty text', async (locale, toggle, empty, count) => {
    const user = userEvent.setup();
    renderWithI18n(<Combobox options={CITIES} aria-label="x" />, locale);

    expect(screen.getByRole('button', { name: toggle })).toBeInTheDocument();
    await user.click(screen.getByRole('combobox'));
    expect(screen.getByRole('status')).toHaveTextContent(count);
    await user.type(screen.getByRole('combobox'), 'zzz');
    expect(within(screen.getByRole('status')).getByText(empty)).toBeInTheDocument();
  });

  it('speaks Arabic and finds Arabic options without tashkeel or alef variants', async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <Combobox
        aria-label="x"
        options={[
          { value: 'a', label: 'أحمد' },
          { value: 'b', label: 'مُشْرِف' },
        ]}
      />,
      'ar',
    );
    await user.click(screen.getByRole('combobox'));
    expect(screen.getByRole('status').textContent).toContain('2');
    await user.type(screen.getByRole('combobox'), 'احمد');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['أحمد']);
  });
});

describe('Combobox — options that change', () => {
  it('re-filters when the options prop changes while open, without a stale active option', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithI18n(field());
    await user.click(box());
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');

    rerender(<FormField label="Şehir"><Combobox options={CITIES.slice(0, 2)} /></FormField>);

    expect(labels()).toEqual(['İstanbul', 'Ankara']);
    expect(box()).not.toHaveAttribute('aria-activedescendant'); // never points at an option that no longer exists
  });
});
