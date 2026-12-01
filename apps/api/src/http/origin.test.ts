import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { originAllowed } from './origin.js';

const DB = 'postgresql://stub:stub@127.0.0.1:5432/stub';
const ON = { appOrigin: 'https://codr-71y.pages.dev', previewOriginSuffix: '.codr-71y.pages.dev' };
const OFF = { appOrigin: 'https://codr-71y.pages.dev', previewOriginSuffix: undefined };

describe('originAllowed: the exact web origin, and only with the opt-in the project\'s own preview hosts', () => {
  it('APP_ORIGIN itself is always accepted, character for character', () => {
    expect(originAllowed('https://codr-71y.pages.dev', ON)).toBe(true);
    expect(originAllowed('https://codr-71y.pages.dev', OFF)).toBe(true);
  });

  it.each(['https://3f9c2a1b.codr-71y.pages.dev', 'https://main.codr-71y.pages.dev', 'https://feature-x-1.codr-71y.pages.dev', 'https://a.codr-71y.pages.dev'])('with the opt-in, the preview host %s is accepted', (origin) => {
    expect(originAllowed(origin, ON)).toBe(true);
  });

  it.each(['https://3f9c2a1b.codr-71y.pages.dev', 'https://main.codr-71y.pages.dev'])('WITHOUT the opt-in, %s is refused (the default is exactly one origin)', (origin) => {
    expect(originAllowed(origin, OFF)).toBe(false);
  });

  it.each([
    ['no Origin header at all', undefined],
    ['an empty Origin', ''],
    ['the literal null (sandboxed pages)', 'null'],
    ['http instead of https', 'http://3f9c.codr-71y.pages.dev'],
    ['a deeper subdomain', 'https://a.b.codr-71y.pages.dev'],
    ['an empty label', 'https://.codr-71y.pages.dev'],
    ['a label that starts with a dash', 'https://-a.codr-71y.pages.dev'],
    ['a label that ends with a dash', 'https://a-.codr-71y.pages.dev'],
    ['a label with an underscore', 'https://a_b.codr-71y.pages.dev'],
    ['an upper-case label', 'https://ABC.codr-71y.pages.dev'],
    ['a label of 64 characters', `https://${'a'.repeat(64)}.codr-71y.pages.dev`],
    ['another Pages project', 'https://evil.pages.dev'],
    ['the shared suffix itself', 'https://pages.dev'],
    ['our host inside another domain', 'https://codr-71y.pages.dev.evil.example'],
    ['a host that merely ends like ours', 'https://evilcodr-71y.pages.dev'],
    ['a port', 'https://x.codr-71y.pages.dev:8443'],
    ['a path', 'https://x.codr-71y.pages.dev/'],
    ['a trailing slash on the main origin', 'https://codr-71y.pages.dev/'],
    ['a userinfo trick', 'https://codr-71y.pages.dev@evil.example'],
    ['a different scheme', 'ftp://x.codr-71y.pages.dev'],
    ['a look-alike (letter l for the digit 1)', 'https://x.codr-7ly.pages.dev'],
    ['the suffix with nothing in front', 'https://.codr-71y.pages.dev'],
  ])('refused even with the opt-in: %s', (_label, origin) => {
    expect(originAllowed(origin, ON)).toBe(false);
  });
});

describe('the opt-in end to end through the configuration', () => {
  it('APP_PREVIEW_ORIGINS=true on https://codr-71y.pages.dev accepts previews of that project and nothing else', () => {
    const config = loadConfig({ DATABASE_URL: DB, APP_ORIGIN: 'https://codr-71y.pages.dev', APP_PREVIEW_ORIGINS: 'true' });
    expect(originAllowed('https://7652c346.codr-71y.pages.dev', config)).toBe(true);
    expect(originAllowed('https://codr-71y.pages.dev', config)).toBe(true);
    expect(originAllowed('https://other-project.pages.dev', config)).toBe(false);
    expect(originAllowed('https://7652c346.codr-7ly.pages.dev', config)).toBe(false);
  });

  it('left off (the default), only APP_ORIGIN works', () => {
    const config = loadConfig({ DATABASE_URL: DB, APP_ORIGIN: 'https://codr-71y.pages.dev' });
    expect(originAllowed('https://7652c346.codr-71y.pages.dev', config)).toBe(false);
    expect(originAllowed('https://codr-71y.pages.dev', config)).toBe(true);
  });
});
