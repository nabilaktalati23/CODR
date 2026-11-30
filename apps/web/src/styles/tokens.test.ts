import { describe, expect, it } from 'vitest';
import landingTokens from '../../../../prototypes/landing/css/tokens.css?raw';
import appTokens from './tokens.css?raw';

/* "Same tokens as P1" (roadmap F2): every custom property of the web app must equal the landing page's, selector by selector. */
function customProperties(css: string): Record<string, Record<string, string>> {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks: Record<string, Record<string, string>> = {};
  for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? '').trim();
    const body = match[2] ?? '';
    const props: Record<string, string> = {};
    for (const decl of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      props[decl[1] ?? ''] = (decl[2] ?? '').replace(/\s+/g, ' ').trim();
    }
    if (Object.keys(props).length) blocks[selector] = props;
  }
  return blocks;
}

describe('design tokens', () => {
  const landing = customProperties(landingTokens);
  const app = customProperties(appTokens);

  it('parses a meaningful token set (guards against an empty comparison)', () => {
    const total = Object.values(landing).reduce((n, props) => n + Object.keys(props).length, 0);
    expect(total).toBeGreaterThan(60);
    expect(Object.keys(landing)).toEqual([':root', ':root:lang(ar)']);
  });

  it('are identical to the landing page (same selectors, same custom properties, same values)', () => {
    expect(app).toEqual(landing);
  });

  it('carry the four Şantiye core colours', () => {
    const root = app[':root'] ?? {};
    expect(root['--petrol']).toBe('#0E3B3F');
    expect(root['--orange']).toBe('#FF6A13');
    expect(root['--concrete']).toBe('#E7EAE8');
    expect(root['--bg']).toBe('#F8F9F7');
  });

  it('zero every letter-spacing token for Arabic (tracking breaks letter joining)', () => {
    const ar = app[':root:lang(ar)'] ?? {};
    expect(ar['--tracking-caps']).toBe('0');
    expect(ar['--tracking-wide']).toBe('0');
    expect(ar['--tracking-tight']).toBe('0');
  });
});
