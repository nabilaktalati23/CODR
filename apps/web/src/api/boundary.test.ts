import { describe, expect, it } from 'vitest';

/* Architecture rule (roadmap F5): no screen or component reads the fixtures directly — only `src/api` does. When the real backend
   arrives, replacing `src/api` is then the only change. These tests read the source files and fail if the rule is broken. */
const sources = import.meta.glob(['../**/*.ts', '../**/*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

// this test lives in src/api, so paths are relative to it: './x' = src/api/x, '../demo/x' = src/demo/x
const inApi = (path: string) => path.startsWith('./') || path.startsWith('../api/');
const inDemo = (path: string) => path.startsWith('../demo/');
const files = Object.entries(sources).filter(([path]) => !path.includes('.test.'));

describe('demo data boundary', () => {
  it('scans a meaningful number of source files (guard against an empty glob)', () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it('lets only src/api import src/demo', () => {
    const offenders = files
      .filter(([path]) => !inApi(path) && !inDemo(path))
      .filter(([, code]) => /from\s+['"][^'"]*\/demo\/|import\(['"][^'"]*\/demo\//.test(code))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  // A login function legitimately takes a `password` argument; what must never exist is a password FIELD in the data the app keeps
  // or shows (accounts are activated from a one-time link, and only a hash lives in the database).
  const isShapeFile = (path: string) => /(^|\/)types\.ts$/.test(path);

  it('keeps the data shapes and the demo data free of any password field', () => {
    const offenders = files
      .filter(([path]) => isShapeFile(path) || inDemo(path))
      .filter(([, code]) => /\bpassword\b\s*[:?]/i.test(code))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it('scans the shape files it claims to (a rule that checks nothing would pass forever)', () => {
    expect(files.filter(([path]) => isShapeFile(path)).length).toBeGreaterThanOrEqual(2); // the real one and the demo one
  });
});
