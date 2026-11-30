import { describe, expect, it } from 'vitest';
import { AVATAR_TOKENS } from '../components/Avatar';
import tokensCss from './tokens.css?raw';

/* Colour pairs the primitives rely on, computed from the real token values (WCAG 2.x relative luminance).
   Text must reach 4.5:1. Disabled controls are exempt by rule, and are not listed. */
function hexOf(name: string): string {
  const match = tokensCss.match(new RegExp(`${name.replace(/[-]/g, '\\-')}:\\s*(#[0-9A-Fa-f]{6})\\b`));
  if (!match?.[1]) throw new Error(`token ${name} has no hex value in tokens.css`);
  return match[1];
}
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function ratio(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const pair = (fg: string, bg: string) => ratio(fg.startsWith('#') ? fg : hexOf(fg), bg.startsWith('#') ? bg : hexOf(bg));

describe('non-text contrast of chart colours (WCAG 1.4.11: at least 3:1 against what they sit on)', () => {
  const TONES = ['--petrol', '--ok', '--warn-text', '--bad', '--info', '--muted']; // exactly the fills in Chart/breakdown.ts
  it('the plain --warn colour is below 3:1 on the Concrete track (why charts use --warn-text)', () => {
    expect(pair('--warn', '--concrete')).toBeLessThan(3);
  });
  it.each(TONES.map((t) => [t]))('%s on the white card', (token) => {
    expect(pair(token, '--paper')).toBeGreaterThanOrEqual(3);
  });
  it.each(TONES.map((t) => [t]))('%s on the Concrete track', (token) => {
    expect(pair(token, '--concrete')).toBeGreaterThanOrEqual(3);
  });
  it('Orange is documented as BELOW 3:1 on white, which is why every chart part also has a text legend with numbers', () => {
    expect(pair('--orange', '--paper')).toBeLessThan(3);
  });
});

describe('colour contrast of the primitives (computed from tokens.css)', () => {
  it.each([
    ['neutral badge', '--ink-2', '--concrete'],
    ['orange badge', '--orange-text', '--orange-soft'],
    ['ok badge', '--ok-text', '--ok-bg'],
    ['warn badge', '--warn-text', '--warn-bg'],
    ['bad badge', '--bad-text', '--bad-bg'],
    ['info badge', '--info-text', '--info-bg'],
    ['area tag text', '--ink-2', '--concrete'],
    ['field text', '--ink', '--paper'],
    ['placeholder and hint', '--muted', '--paper'],
    ['hint on the page', '--muted', '--bg'],
    ['error text on the page', '--bad-text', '--bg'],
    ['error text on white', '--bad-text', '--paper'],
    ['outline / ghost button label', '--petrol', '--bg'],
    ['outline button on hover', '#FFFFFF', '--petrol'],
    ['primary button label (Ink on Orange)', '--ink', '--orange'],
    ['tooltip text', '#FFFFFF', '--p9'],
    ['toast glyph on ok', '#FFFFFF', '--ok-text'],
    ['toast glyph on warn', '#FFFFFF', '--warn-text'],
    ['toast glyph on bad', '#FFFFFF', '--bad-text'],
    ['toast glyph on info/neutral', '#FFFFFF', '--petrol'],
    ['toast text', '--ink', '--paper'],
    ['menu danger item', '--bad-text', '--paper'],
    ['menu danger item (hover/focus)', '--bad-text', '--concrete'],
    ['menu item', '--ink', '--concrete'],
  ])('%s is at least 4.5:1', (_label, fg, bg) => {
    expect(pair(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(AVATAR_TOKENS.map((token) => [token]))('white initials on avatar colour %s are at least 4.5:1', (token) => {
    expect(pair('#FFFFFF', token)).toBeGreaterThanOrEqual(4.5);
  });

  it('documents the rule that white on Orange FAILS (so an Orange fill always carries an Ink label)', () => {
    expect(pair('#FFFFFF', '--orange')).toBeLessThan(4.5);
    expect(pair('--ink', '--orange')).toBeGreaterThan(6);
  });

  it('keeps the decorative --faint colour below the text threshold (it must never carry text that matters)', () => {
    expect(pair('--faint', '--paper')).toBeLessThan(4.5);
  });
});
