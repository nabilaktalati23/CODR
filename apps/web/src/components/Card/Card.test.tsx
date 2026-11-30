import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Card } from '.';

describe('Card', () => {
  it('without a title is a plain container with its content', () => {
    render(<Card data-testid="c">gövde</Card>);
    expect(screen.getByTestId('c')).toHaveTextContent('gövde');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('with a title is a named region and the heading level is chosen by the caller (default 3)', () => {
    render(<Card title="Bütçe">x</Card>);
    expect(screen.getByRole('heading', { level: 3, name: 'Bütçe' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Bütçe' })).toBeInTheDocument();
  });

  it('supports heading levels 2 and 4', () => {
    render(
      <>
        <Card title="A" headingLevel={2}>x</Card>
        <Card title="B" headingLevel={4}>x</Card>
      </>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'A' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'B' })).toBeInTheDocument();
  });

  it('gives every card its own heading id (two cards never share one)', () => {
    render(
      <>
        <Card title="A">x</Card>
        <Card title="B">x</Card>
      </>,
    );
    const [a, b] = screen.getAllByRole('heading');
    expect(a?.id).not.toBe(b?.id);
    expect(screen.getByRole('region', { name: 'B' })).toBeInTheDocument();
  });

  it('marks the plain variant', () => {
    render(<Card plain data-testid="c">x</Card>);
    expect(screen.getByTestId('c')).toHaveAttribute('data-plain', 'true');
  });
});
