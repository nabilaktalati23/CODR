import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Tabs, type TabItem } from '.';

const TABS: TabItem[] = [
  { id: 'a', label: 'Genel', panel: <p>Genel içerik</p> },
  { id: 'b', label: 'Görevler', panel: <p>Görev içerik</p> },
  { id: 'c', label: 'Kapalı', panel: <p>Kapalı içerik</p>, disabled: true },
  { id: 'd', label: 'Kasa', panel: <p>Kasa içerik</p> },
];

describe('Tabs', () => {
  it('exposes tablist / tab / tabpanel wired by aria, with the first enabled tab selected', () => {
    render(<Tabs tabs={TABS} aria-label="Proje" />);
    const list = screen.getByRole('tablist', { name: 'Proje' });
    const tabs = screen.getAllByRole('tab');

    expect(list).toBeInTheDocument();
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('Genel içerik');
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0]?.id);
    expect(tabs[0]).toHaveAttribute('aria-controls', panel.id);
  });

  it('uses a roving tabindex: only the selected tab is in the Tab order', () => {
    render(<Tabs tabs={TABS} aria-label="Proje" />);
    const [a, b] = screen.getAllByRole('tab');
    expect(a).toHaveAttribute('tabindex', '0');
    expect(b).toHaveAttribute('tabindex', '-1');
  });

  it('selects on click and reports the id', async () => {
    const onChange = vi.fn();
    render(<Tabs tabs={TABS} aria-label="Proje" onChange={onChange} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Görevler' }));

    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Görev içerik');
  });

  it('moves and selects with the arrows, wrapping and skipping disabled tabs; Home/End jump', async () => {
    render(<Tabs tabs={TABS} aria-label="Proje" />);
    await userEvent.tab();
    expect(screen.getByRole('tab', { name: 'Genel' })).toHaveFocus();

    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Görevler' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}'); // skips the disabled «Kapalı»
    expect(screen.getByRole('tab', { name: 'Kasa' })).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Kasa içerik');
    await userEvent.keyboard('{ArrowRight}'); // wraps
    expect(screen.getByRole('tab', { name: 'Genel' })).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}'); // wraps back
    expect(screen.getByRole('tab', { name: 'Kasa' })).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'Genel' })).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Kasa' })).toHaveFocus();
  });

  it('follows what is seen in a right-to-left page: ← goes to the NEXT tab and → to the previous one (Arabic, D-43)', async () => {
    render(
      <div dir="rtl">
        <Tabs tabs={TABS} aria-label="Proje" />
      </div>,
    );
    await userEvent.tab();
    expect(screen.getByRole('tab', { name: 'Genel' })).toHaveFocus();

    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Görevler' })).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}'); // skips the disabled «Kapalı»
    expect(screen.getByRole('tab', { name: 'Kasa' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}'); // back to the previous one
    expect(screen.getByRole('tab', { name: 'Görevler' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Genel' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}'); // wraps to the last
    expect(screen.getByRole('tab', { name: 'Kasa' })).toHaveFocus();
  });

  it('Tab leaves the strip and lands on the panel', async () => {
    render(<Tabs tabs={TABS} aria-label="Proje" />);
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('tabpanel')).toHaveFocus();
  });

  it('does not select a disabled tab', async () => {
    render(<Tabs tabs={TABS} aria-label="Proje" />);
    await userEvent.click(screen.getByRole('tab', { name: 'Kapalı' }));
    expect(screen.getByRole('tab', { name: 'Genel' })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps hidden panels out of the DOM content and the accessibility tree', () => {
    render(<Tabs tabs={TABS} aria-label="Proje" />);
    expect(screen.queryByText('Görev içerik')).not.toBeInTheDocument();
    expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(4);
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
  });

  it('honours defaultValue and works controlled', async () => {
    const Controlled = () => {
      const [id, setId] = useState('b');
      return (
        <>
          <Tabs tabs={TABS} aria-label="Proje" value={id} onChange={setId} />
          <output>{id}</output>
        </>
      );
    };
    render(<Controlled />);
    expect(screen.getByRole('tab', { name: 'Görevler' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: 'Kasa' }));
    expect(screen.getByRole('status')).toHaveTextContent('d');
  });
});
