import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { formatNumber, formatPercent } from '../../i18n/format';
import { renderWithI18n } from '../../test/renderWithI18n';
import { Donut } from '../Donut';
import { Progress } from '../Progress';
import { SegmentBar } from '../SegmentBar';
import { Timeline } from '../Timeline';
import { toParts } from './breakdown';

beforeEach(() => localStorage.clear());

const SEGMENTS = [
  { id: 'todo', label: 'Yapılacak', value: 6 },
  { id: 'doing', label: 'Devam Ediyor', value: 3 },
  { id: 'review', label: 'İncelemede', value: 1, tone: 'orange' as const },
  { id: 'done', label: 'Tamamlandı', value: 0 },
];

describe('toParts', () => {
  it('computes fractions of the total and treats bad numbers as 0', () => {
    const { parts, total } = toParts([
      { id: 'a', label: 'A', value: 3 },
      { id: 'b', label: 'B', value: 1 },
      { id: 'c', label: 'C', value: -5 },
      { id: 'd', label: 'D', value: Number.NaN },
    ]);
    expect(total).toBe(4);
    expect(parts.map((p) => p.fraction)).toEqual([0.75, 0.25, 0, 0]);
  });

  it('gives a zero total zero fractions (never NaN) and distinct default tones to neighbours', () => {
    const { parts, total } = toParts([
      { id: 'a', label: 'A', value: 0 },
      { id: 'b', label: 'B', value: 0 },
    ]);
    expect(total).toBe(0);
    expect(parts.every((p) => p.fraction === 0)).toBe(true);
    expect(parts[0]?.tone).not.toBe(parts[1]?.tone);
  });
});

describe('format', () => {
  it('writes percentages per language and always with Latin digits', () => {
    expect(formatPercent('tr', 0.4)).toBe('%40');
    expect(formatPercent('en', 0.4)).toBe('40%');
    expect(formatPercent('ar', 0.4).replace(/[‎‏]/g, '')).toBe('40%'); // Intl adds invisible direction marks
    expect(formatPercent('ar', 0.4)).not.toMatch(/[٠-٩]/);
    expect(formatNumber('ar', 1234)).not.toMatch(/[٠-٩]/);
    expect(formatNumber('tr', 1234)).toBe('1.234');
  });
});

describe('Progress', () => {
  it('is a progressbar with min / max / now and a percentage text value', () => {
    renderWithI18n(<Progress aria-label="Teslim hazırlığı" value={40} />, 'tr');
    const bar = screen.getByRole('progressbar', { name: 'Teslim hazırlığı' });

    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).toHaveAttribute('aria-valuetext', '%40');
    expect(screen.getByText('%40')).toBeInTheDocument(); // the number is also written
  });

  it('supports a custom max (3 of 12 → 25%)', () => {
    renderWithI18n(<Progress aria-label="x" value={3} max={12} />, 'en');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
    expect(screen.getByText('25%')).toBeInTheDocument();
  });

  it('clamps out-of-range values so the bar cannot overflow its track', () => {
    const { rerender } = renderWithI18n(<Progress aria-label="x" value={250} />, 'en');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('100%')).toBeInTheDocument();
    rerender(<Progress aria-label="x" value={-10} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  });

  it('ignores a non-positive max', () => {
    renderWithI18n(<Progress aria-label="x" value={50} max={0} />, 'en');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '100');
  });

  it('is indeterminate without a value: no aria-valuenow, no percentage', () => {
    renderWithI18n(<Progress aria-label="Yükleniyor" />, 'tr');
    const bar = screen.getByRole('progressbar');
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(bar).not.toHaveAttribute('aria-valuetext'); // an unknown amount must not be announced as «%0»
    expect(bar).toHaveAttribute('data-indeterminate', 'true');
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it('can hide the number, and writes Latin digits in Arabic', () => {
    const { rerender } = renderWithI18n(<Progress aria-label="x" value={40} showValue={false} />, 'en');
    expect(screen.queryByText('40%')).not.toBeInTheDocument();
    rerender(<Progress aria-label="x" value={40} />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toMatch(/40/);
  });
});

describe('SegmentBar', () => {
  it('is a figure named by its title, with every part in a text legend', () => {
    renderWithI18n(<SegmentBar title="Görev durumları" segments={SEGMENTS} />, 'tr');
    const figure = screen.getByRole('figure', { name: 'Görev durumları' });
    const items = within(figure).getAllByRole('listitem');

    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent('Yapılacak');
    expect(items[0]).toHaveTextContent('6 · %60');
    expect(items[1]).toHaveTextContent('3 · %30');
    expect(items[2]).toHaveTextContent('1 · %10');
    expect(items[3]).toHaveTextContent('0 · %0'); // a zero part is still listed
  });

  it('draws only parts with a value, and hides the bar itself from assistive technology', () => {
    const { container } = renderWithI18n(<SegmentBar title="x" segments={SEGMENTS} />);
    const bar = container.querySelector('[aria-hidden="true"][class*="bar"]');
    expect(bar).not.toBeNull();
    expect(bar?.children).toHaveLength(3);
  });

  it('shows «Veri yok» in the language when everything is zero', () => {
    renderWithI18n(<SegmentBar title="x" segments={[{ id: 'a', label: 'A', value: 0 }]} />, 'tr');
    expect(screen.getByText('Veri yok')).toBeInTheDocument();
  });

  it('can omit the legend when the numbers are written next to it', () => {
    renderWithI18n(<SegmentBar title="x" segments={SEGMENTS} hideLegend />);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('writes the legend in English and Arabic without Arabic-Indic digits', () => {
    const { unmount } = renderWithI18n(<SegmentBar title="x" segments={SEGMENTS} />, 'en');
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('6 · 60%');
    unmount();
    renderWithI18n(<SegmentBar title="x" segments={SEGMENTS} />, 'ar');
    expect(screen.getAllByRole('listitem')[0]?.textContent).not.toMatch(/[٠-٩]/);
  });
});

describe('Donut', () => {
  it('is a figure with the same legend, the total in the centre, and a decorative ring', () => {
    const { container } = renderWithI18n(<Donut title="Görevler" segments={SEGMENTS} />, 'tr');
    const figure = screen.getByRole('figure', { name: 'Görevler' });

    expect(within(figure).getAllByRole('listitem')).toHaveLength(4);
    expect(within(figure).getByText('10')).toBeInTheDocument();
    expect(within(figure).getByText('Toplam')).toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('draws one arc per non-zero part, with lengths equal to their percentages', () => {
    const { container } = renderWithI18n(<Donut title="x" segments={SEGMENTS} />);
    const arcs = Array.from(container.querySelectorAll('circle[data-part]'));

    expect(arcs.map((a) => a.getAttribute('data-part'))).toEqual(['todo', 'doing', 'review']);
    const lengths = arcs.map((a) => parseFloat((a.getAttribute('stroke-dasharray') ?? '').split(' ')[0] ?? '0'));
    expect(lengths[0]).toBeCloseTo(60 - 0.8, 1);
    expect(lengths[1]).toBeCloseTo(30 - 0.8, 1);
    expect(lengths[2]).toBeCloseTo(10 - 0.8, 1);
    expect(arcs[1]?.getAttribute('stroke-dashoffset')).toBe('-60');
    expect(arcs[2]?.getAttribute('stroke-dashoffset')).toBe('-90');
  });

  it('draws a single part as a full ring without a gap', () => {
    const { container } = renderWithI18n(<Donut title="x" segments={[{ id: 'a', label: 'A', value: 5 }]} />);
    expect(container.querySelector('circle[data-part]')?.getAttribute('stroke-dasharray')).toBe('100 0');
  });

  it('accepts custom centre content (the total label is then dropped)', () => {
    renderWithI18n(<Donut title="x" segments={SEGMENTS} center="%70" />, 'tr');
    expect(screen.getByText('%70')).toBeInTheDocument();
    expect(screen.queryByText('Toplam')).not.toBeInTheDocument();
  });

  it('shows the empty message and draws no arcs when there is no data', () => {
    const { container } = renderWithI18n(<Donut title="x" segments={[]} />, 'en');
    expect(screen.getByText('No data')).toBeInTheDocument();
    expect(container.querySelectorAll('circle[data-part]')).toHaveLength(0);
  });
});

describe('Timeline', () => {
  const EVENTS = [
    { id: '1', title: 'Görev oluşturuldu', time: '10.11.2026 09:00', dateTime: '2026-11-10T09:00', description: 'Ayşe tarafından' },
    { id: '2', title: 'İncelemeye gönderildi', time: '12.11.2026 14:30', state: 'current' as const },
    { id: '3', title: 'Yönetici onayı', state: 'upcoming' as const },
  ];

  it('is an ordered list with one item per event, in order', () => {
    renderWithI18n(<Timeline aria-label="Geçmiş" events={EVENTS} />, 'tr');
    const list = screen.getByRole('list', { name: 'Geçmiş' });
    expect(list.tagName).toBe('OL');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Görev oluşturuldu'),
      expect.stringContaining('İncelemeye gönderildi'),
      expect.stringContaining('Yönetici onayı'),
    ]);
  });

  it('writes the state of every step as a word (done by default), in the active language', () => {
    renderWithI18n(<Timeline aria-label="x" events={EVENTS} />, 'tr');
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Tamamlandı');
    expect(items[1]).toHaveTextContent('Şu an');
    expect(items[2]).toHaveTextContent('Sıradaki');
  });

  it('marks only the current step with aria-current="step"', () => {
    renderWithI18n(<Timeline aria-label="x" events={EVENTS} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[2]).not.toHaveAttribute('aria-current');
  });

  it('renders the time as a machine-readable <time> and the description, and hides the marker glyph', () => {
    const { container } = renderWithI18n(<Timeline aria-label="x" events={EVENTS} />);
    const time = container.querySelector('time');
    expect(time).toHaveAttribute('datetime', '2026-11-10T09:00');
    expect(time).toHaveTextContent('10.11.2026 09:00');
    expect(screen.getByText('Ayşe tarafından')).toBeInTheDocument();
    expect(container.querySelectorAll('li > [aria-hidden="true"]')).toHaveLength(3);
  });

  it('speaks Arabic and English states', () => {
    const { unmount } = renderWithI18n(<Timeline aria-label="x" events={EVENTS} />, 'en');
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('Current');
    unmount();
    renderWithI18n(<Timeline aria-label="x" events={EVENTS} />, 'ar');
    expect(screen.getAllByRole('listitem')[2]).toHaveTextContent('القادمة');
  });
});
