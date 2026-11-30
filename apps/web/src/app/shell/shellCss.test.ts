/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// read as plain text with Node: the test setup turns imported .module.css files into class-name maps
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const shellCss = read('./AppShell.module.css');
const blocksCss = read('../ui/blocks.module.css');

/* The rules of the shell's stylesheet that a browser would have to show us — checked on the text, because the test environment does not lay pages out.
   (The real layout was checked in Chrome at 320–1440px in Turkish, English and Arabic: the local UI audit, not part of this repository.) */
const declarations = (css: string, property: string) => [...css.matchAll(new RegExp(`(?:^|[;{\\s])${property}:\\s*([^;}]+)`, 'g'))].map((m) => m[1]!.trim());
const PX: Record<string, number> = { xs: 12, sm: 14, base: 16 };
/** the size a `font` / `font-size` declaration asks for, in px (a `--text-*` token is at least 12px by the token file) */
const sizeOf = (value: string): number | null => {
  const token = /var\(--text-(\w+)/.exec(value)?.[1];
  if (token) return PX[token] ?? 16;
  const rem = /(\d*\.?\d+)rem/.exec(value)?.[1];
  if (rem) return Number(rem) * 16;
  const px = /(\d+)px/.exec(value)?.[1];
  return px ? Number(px) : null;
};

describe('the shell stylesheet', () => {
  it('writes every letter-spacing through the tracking tokens, which are zero in Arabic (tracking breaks Arabic letter joining)', () => {
    for (const value of declarations(shellCss, 'letter-spacing')) expect(value, `letter-spacing: ${value}`).toMatch(/^(var\(--tracking-\w+\)|0|normal)$/);
  });

  it('keeps every text of the shell — and the «403» code — at 12px or more', () => {
    for (const value of [...declarations(shellCss, 'font'), ...declarations(shellCss, 'font-size')]) {
      const size = sizeOf(value);
      if (size !== null) expect(size, `font: ${value}`).toBeGreaterThanOrEqual(12);
    }
    const stateCode = /\.stateCode\s*{[^}]*}/.exec(blocksCss)?.[0] ?? '';
    expect(sizeOf(declarations(stateCode, 'font')[0] ?? '')).toBeGreaterThanOrEqual(12);
  });

  it('gives the person\'s avatar in the sidebar card a light edge, so it shows even when its colour is the sidebar\'s own', () => {
    const rule = /\.meAvatar\s*{[^}]*}/.exec(shellCss)?.[0] ?? '';
    expect(rule).toMatch(/box-shadow:\s*0 0 0 1px rgb\(255 255 255 \/ 0\.\d+\)/);
  });

  it('is a column below 900px so a short page still fills the screen, and the grid takes over from there', () => {
    expect(/\.shell\s*{[^}]*display:\s*flex;[^}]*flex-direction:\s*column/.test(shellCss)).toBe(true);
    expect(/\.main\s*{[^}]*flex:\s*1;/.test(shellCss)).toBe(true);
    expect(/@media \(min-width: 56\.25rem\)\s*{\s*\.shell\s*{[^}]*display:\s*grid/.test(shellCss)).toBe(true);
  });

  it('squeezes only the AIR of the top bar at 360px and below (every target stays 44px), including the account button', () => {
    const narrow = /@media \(max-width: 22\.5rem\)\s*{([\s\S]*?)\n}\n/.exec(shellCss)?.[1] ?? '';
    expect(narrow).toMatch(/\.topbar\s*{[^}]*gap:[^}]*padding-inline:/);
    expect(narrow).toMatch(/\.account button\s*{[^}]*padding-inline:/);
    expect(narrow).not.toMatch(/min-(width|height):/); // never smaller targets
  });

  it('writes the role label (platform and company) once, at every width — not only inside the desktop media query', () => {
    const outsideMedia = shellCss.replace(/@media[^{]*{(?:[^{}]*{[^}]*})*[^}]*}/g, '');
    expect(outsideMedia).toMatch(/\.role\s*{[^}]*text-transform:\s*uppercase/);
  });
});

describe('Arabic typography (whole app)', () => {
  const baseCss = read('../../styles/base.css');

  it('forces letter-spacing to 0 for every element under :lang(ar) — a component that wrote a literal value cannot break the letter joining', () => {
    expect(/:root:lang\(ar\) \*,\s*:root:lang\(ar\) \*::before,\s*:root:lang\(ar\) \*::after\s*{[^}]*letter-spacing:\s*0 !important/.test(baseCss)).toBe(true);
  });
});

describe('the «no access» page on a short screen', () => {
  it('shrinks its icon and spacing under 40rem of height — and says so AFTER the base rules, or the base rules would win', () => {
    const base = blocksCss.indexOf(".state[data-kind='forbidden'] .stateIcon");
    const short = blocksCss.indexOf('@media (max-height: 40rem)');
    expect(short).toBeGreaterThan(-1);
    expect(blocksCss.indexOf(".stateIcon", short)).toBeGreaterThan(short);
    expect(short).toBeGreaterThan(base);
  });
});
