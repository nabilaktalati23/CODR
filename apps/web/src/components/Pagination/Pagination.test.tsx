import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithI18n } from '../../test/renderWithI18n';
import { Pagination, pageItems } from '.';

beforeEach(() => localStorage.clear());

describe('pageItems', () => {
  it('shows every page when there are few', () => {
    expect(pageItems(1, 3)).toEqual([1, 2, 3]);
    expect(pageItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('keeps first, last, current and neighbours, with a gap only where 2+ pages are hidden', () => {
    expect(pageItems(1, 20)).toEqual([1, 2, 'gap', 20]);
    expect(pageItems(10, 20)).toEqual([1, 'gap', 9, 10, 11, 'gap', 20]);
    expect(pageItems(20, 20)).toEqual([1, 'gap', 19, 20]);
  });

  it('fills a one-page hole with the page itself instead of an ellipsis', () => {
    expect(pageItems(3, 20)).toEqual([1, 2, 3, 4, 'gap', 20]);
    expect(pageItems(18, 20)).toEqual([1, 'gap', 17, 18, 19, 20]);
    expect(pageItems(4, 20)).toEqual([1, 2, 3, 4, 5, 'gap', 20]);
  });
});

describe('Pagination', () => {
  it('renders nothing for a single page', () => {
    const { container } = renderWithI18n(<Pagination page={1} pageCount={1} onPageChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is a named navigation with the current page marked', () => {
    renderWithI18n(<Pagination page={2} pageCount={5} onPageChange={() => {}} />, 'tr');
    expect(screen.getByRole('navigation', { name: 'Sayfalama' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sayfa 2' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Sayfa 3' })).not.toHaveAttribute('aria-current');
  });

  it('disables previous on the first page and next on the last', () => {
    const { rerender } = renderWithI18n(<Pagination page={1} pageCount={3} onPageChange={() => {}} />, 'tr');
    expect(screen.getByRole('button', { name: 'Önceki sayfa' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sonraki sayfa' })).toBeEnabled();
    rerender(<Pagination page={3} pageCount={3} onPageChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Sonraki sayfa' })).toBeDisabled();
  });

  it('reports the chosen page, and ignores a click on the current one', async () => {
    const onPageChange = vi.fn();
    renderWithI18n(<Pagination page={2} pageCount={5} onPageChange={onPageChange} />, 'en');
    await userEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(onPageChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    await userEvent.click(screen.getByRole('button', { name: 'Page 5' }));
    expect(onPageChange.mock.calls.map((call) => call[0])).toEqual([3, 1, 5]);
  });

  it('hides the ellipsis from assistive technology and speaks Arabic', () => {
    const { container } = renderWithI18n(<Pagination page={10} pageCount={20} onPageChange={() => {}} />, 'ar');
    expect(container.querySelectorAll('li[aria-hidden="true"]')).toHaveLength(2);
    expect(screen.getByRole('navigation', { name: 'التنقل بين الصفحات' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /الصفحة 10/ })).toHaveAttribute('aria-current', 'page');
  });
});
