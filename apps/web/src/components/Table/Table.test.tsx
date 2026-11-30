import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Table } from '.';

const body = (
  <>
    <thead>
      <tr>
        <th scope="col">Görev</th>
        <th scope="col">Durum</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <th scope="row">Giriş ekranı</th>
        <td>İncelemede</td>
      </tr>
    </tbody>
  </>
);

describe('Table', () => {
  it('is a real table named by its caption, with column and row headers', () => {
    render(<Table caption="Görevler">{body}</Table>);
    expect(screen.getByRole('table', { name: 'Görevler' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getByRole('rowheader', { name: 'Giriş ekranı' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'İncelemede' })).toBeInTheDocument();
  });

  it('keeps the caption for assistive technology when it is visually hidden', () => {
    render(
      <Table caption="Görevler" hideCaption>
        {body}
      </Table>,
    );
    expect(screen.getByRole('table', { name: 'Görevler' })).toBeInTheDocument();
  });

  it('wraps the table in a focusable, named scroll region so a wide table can be scrolled by keyboard', () => {
    render(<Table caption="Görevler">{body}</Table>);
    const region = screen.getByRole('region', { name: 'Görevler' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toContainElement(screen.getByRole('table'));
  });
});
