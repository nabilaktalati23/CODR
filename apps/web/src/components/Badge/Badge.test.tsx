import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { AREAS, AreaTag } from '../AreaTag';
import { StatusBadge, STATUS_TONE, TASK_STATUSES } from '../StatusBadge';
import { Badge } from '.';

beforeEach(() => {
  localStorage.clear();
});

describe('Badge', () => {
  it('shows its text, neutral by default, and is not interactive', () => {
    renderWithI18n(<Badge>Taslak</Badge>);
    const badge = screen.getByText('Taslak');

    expect(badge).toHaveAttribute('data-tone', 'neutral');
    expect(badge.tagName).toBe('SPAN');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(['neutral', 'orange', 'ok', 'warn', 'bad', 'info'] as const)('exposes the %s tone', (tone) => {
    renderWithI18n(<Badge tone={tone}>x</Badge>);
    expect(screen.getByText('x')).toHaveAttribute('data-tone', tone);
  });

  it('passes native attributes through (id, title, data-*)', () => {
    renderWithI18n(
      <Badge id="b1" title="ipucu" data-testid="rozet">
        Y
      </Badge>,
    );
    expect(screen.getByTestId('rozet')).toHaveAttribute('id', 'b1');
    expect(screen.getByTestId('rozet')).toHaveAttribute('title', 'ipucu');
  });
});

describe('StatusBadge', () => {
  it('knows the four task states of the product, in workflow order', () => {
    expect([...TASK_STATUSES]).toEqual(['todo', 'inProgress', 'inReview', 'done']);
  });

  it('maps each state to a fixed tone: To do neutral · In progress info · In review ORANGE · Done ok', () => {
    expect(STATUS_TONE).toEqual({ todo: 'neutral', inProgress: 'info', inReview: 'orange', done: 'ok' });
  });

  it.each([
    ['tr', ['Yapılacak', 'Devam Ediyor', 'İncelemede', 'Tamamlandı']],
    ['en', ['To do', 'In progress', 'In review', 'Done']],
    ['ar', ['للتنفيذ', 'قيد التنفيذ', 'قيد المراجعة', 'مكتملة']],
  ] as const)('writes the states in %s (text always present, never colour alone)', (locale, labels) => {
    renderWithI18n(
      <>
        {TASK_STATUSES.map((status) => (
          <StatusBadge key={status} status={status} />
        ))}
      </>,
      locale,
    );
    TASK_STATUSES.forEach((status, index) => {
      const badge = screen.getByText(labels[index] ?? '');
      expect(badge).toHaveAttribute('data-status', status);
      expect(badge).toHaveAttribute('data-tone', STATUS_TONE[status]);
    });
  });
});

describe('AreaTag', () => {
  it('knows the four technical areas', () => {
    expect([...AREAS]).toEqual(['fe', 'be', 'db', 'ts']);
  });

  it.each([
    ['tr', ['Frontend', 'Backend', 'Veritabanı', 'Test']],
    ['en', ['Frontend', 'Backend', 'Database', 'Testing']],
    ['ar', ['الواجهة', 'الخادم', 'قاعدة البيانات', 'الاختبار']],
  ] as const)('always shows the name of the area in %s', (locale, labels) => {
    renderWithI18n(
      <>
        {AREAS.map((area) => (
          <AreaTag key={area} area={area} />
        ))}
      </>,
      locale,
    );
    AREAS.forEach((area, index) => {
      expect(screen.getByText(labels[index] ?? '')).toHaveAttribute('data-area', area);
    });
  });

  it('draws the coloured square as decoration only (hidden from assistive technology)', () => {
    renderWithI18n(<AreaTag area="be" />);
    const tag = screen.getByText('Backend');
    expect(tag.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});
