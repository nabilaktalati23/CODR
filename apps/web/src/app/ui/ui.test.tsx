import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n';
import { PageHead, Panel, StatCard } from './blocks';
import Icon from './Icon';
import Logo from './Logo';
import RouterButtonLink from './RouterButtonLink';

const wrap = (node: React.ReactNode) => render(<I18nProvider>{node}</I18nProvider>);

describe('Logo (docs/design-decisions.md §1.4: four square tiles C · O · D · R)', () => {
  it('is ONE image named «CODR»; the four letters are decoration', () => {
    wrap(<Logo />);
    const mark = screen.getByRole('img', { name: 'CODR' });
    const tiles = Array.from(mark.children);
    expect(tiles.map((t) => t.textContent)).toEqual(['C', 'O', 'D', 'R']);
    expect(tiles.every((t) => t.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('has a light and a dark-surface variant (same four tiles)', () => {
    wrap(
      <>
        <Logo />
        <Logo tone="dark" size="lg" />
      </>,
    );
    const marks = screen.getAllByRole('img', { name: 'CODR' });
    expect(marks).toHaveLength(2);
    expect(marks[1]).toHaveAttribute('data-tone', 'dark');
    expect(marks[1]).toHaveAttribute('data-size', 'lg');
  });
});

describe('Icon', () => {
  it('is decorative (hidden from assistive technology) and sized as asked', () => {
    const { container } = render(<Icon name="grid" size={20} />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '20');
    expect(svg.querySelectorAll('path').length).toBe(4); // the four squares of «grid»
  });
});

describe('PageHead', () => {
  it('renders one h1, the lead, the badge and the actions', () => {
    wrap(<PageHead title="Şirketler" lead="Açıklama" badge={<span>AKTİF</span>} actions={<button type="button">Yenile</button>} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Şirketler' })).toBeInTheDocument();
    expect(screen.getByText('Açıklama')).toBeInTheDocument();
    expect(screen.getByText('AKTİF')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yenile' })).toBeInTheDocument();
  });

  it('leaves out the lead and the actions when there are none', () => {
    const { container } = wrap(<PageHead title="Sadece başlık" />);
    expect(container.querySelectorAll('p')).toHaveLength(0);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('Panel', () => {
  it('is a named region: its heading is its accessible name, its content is inside', () => {
    wrap(
      <Panel title="Özet" icon="building" aside="3 kayıt">
        <p>içerik</p>
      </Panel>,
    );
    const region = screen.getByRole('region', { name: 'Özet' });
    expect(within(region).getByRole('heading', { level: 2, name: 'Özet' })).toBeInTheDocument();
    expect(within(region).getByText('içerik')).toBeInTheDocument();
    expect(within(region).getByText('3 kayıt')).toBeInTheDocument();
  });

  it('gives two panels on one page two different names (no id clash)', () => {
    wrap(
      <>
        <Panel title="Bir">
          <p>a</p>
        </Panel>
        <Panel title="İki">
          <p>b</p>
        </Panel>
      </>,
    );
    expect(screen.getByRole('region', { name: 'Bir' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'İki' })).toBeInTheDocument();
  });
});

describe('StatCard', () => {
  it('names the card by its label and writes the figure, the unit and the note as text', () => {
    wrap(
      <StatCard label="Koltuk" value="9" unit="/ 20" note="Not">
        <span>alt öğe</span>
      </StatCard>,
    );
    const card = screen.getByRole('region', { name: 'Koltuk' });
    expect(card.textContent).toMatch(/9\s*\/ 20/);
    expect(within(card).getByText('Not')).toBeInTheDocument();
    expect(within(card).getByText('alt öğe')).toBeInTheDocument();
  });

  it('works without a unit or a note', () => {
    wrap(<StatCard label="Şirketler" value="4" />);
    expect(screen.getByRole('region', { name: 'Şirketler' })).toHaveTextContent('4');
  });
});

describe('RouterButtonLink', () => {
  const setup = () => {
    const router = createMemoryRouter([{ path: '/', element: <RouterButtonLink href="/ileri">İleri</RouterButtonLink> }, { path: '/ileri', element: <p>burası ileri</p> }], { initialEntries: ['/'] });
    render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
    );
    return router;
  };

  it('is a real link with the address, and a plain click moves inside the app', async () => {
    const router = setup();
    const link = screen.getByRole('link', { name: 'İleri' });
    expect(link).toHaveAttribute('href', '/ileri');
    await userEvent.setup().click(link);
    expect(router.state.location.pathname).toBe('/ileri');
    expect(screen.getByText('burası ileri')).toBeInTheDocument();
  });

  it.each([['Control'], ['Meta'], ['Shift'], ['Alt']])('leaves a click with %s alone (open in a new tab / window must keep working)', async (key) => {
    const router = setup();
    const user = userEvent.setup();
    await user.keyboard(`{${key}>}`);
    await user.click(screen.getByRole('link', { name: 'İleri' }));
    await user.keyboard(`{/${key}}`);
    expect(router.state.location.pathname).toBe('/');
  });
});
