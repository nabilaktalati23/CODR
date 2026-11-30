import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/* RC-2 phase 4 (U-1): which Vitest configuration may run the review-link API database test. Tried WITHOUT a database: it only reads the configuration files and lists test files.
   - `vitest.config.ts` (npm test / test:run): never database tests.
   - `vitest.db.config.ts` (npm run test:db, the main suite and the migration trials): every `*.db.test.ts` EXCEPT the RC-2 API test.
   - `vitest.rc2.config.ts` (rc2-run.ps1): that one test, with its own set-up, and no .env file. */
const root = process.cwd();
const API_TEST = 'src/delivery/reviewLink.api.db.test.ts';
const SETUP = 'src/test/dbRunSetup.ts';
const read = (file: string): string => readFileSync(join(root, file), 'utf8');
// only `//` comments exist in these files; a block-comment stripper would eat the `/**/` inside the globs
const code = (file: string): string => read(file).replace(/(^|[^:])\/\/.*$/gm, '$1');
const walk = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name === 'generated' ? [] : walk(`${dir}/${entry.name}`)) : [`${dir}/${entry.name}`]));
const dbTests = walk('src').filter((file) => file.endsWith('.db.test.ts')).sort();
const configs = readdirSync(root).filter((file) => /^vitest.*\.ts$/.test(file)).sort();

describe('vitest.db.config.ts (npm run test:db): everything it ran before, except the RC-2 API test', () => {
  const config = code('vitest.db.config.ts');

  it('keeps its include, its set-up and its default exclusions, and adds exactly one literal exclusion: the RC-2 API test', () => {
    expect(config).toContain("import { configDefaults, defineConfig } from 'vitest/config';");
    expect(config).toContain("include: ['src/**/*.db.test.ts']");
    expect(config).toContain("globalSetup: ['src/test/dbGlobalSetup.ts']");
    expect(config).toContain('fileParallelism: false');
    expect(config).toContain(`exclude: [...configDefaults.exclude, '${API_TEST}']`);
    expect(config).not.toContain('dbRunSetup');
  });

  it('therefore selects every database test it selected before, and only the RC-2 API test is left out', () => {
    const list = /exclude: \[([^\]]*)\]/.exec(config)![1]!;
    const literal = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
    expect(literal).toEqual([API_TEST]); // the one literal exclusion (the spread is the Vitest default)
    const selected = dbTests.filter((file) => !literal.includes(file));
    expect(dbTests).toContain(API_TEST);
    expect(selected).not.toContain(API_TEST);
    expect(selected).toEqual(dbTests.filter((file) => file !== API_TEST));
    expect(selected.length).toBe(dbTests.length - 1);
    expect(selected).toContain('src/delivery/release.db.test.ts');
    expect(selected).toContain('src/db/reviewLinkMigration.db.test.ts');
  });
});

describe('vitest.config.ts (npm test, npm run test:run): no database test at all', () => {
  it('still excludes every *.db.test.ts', () => {
    const config = code('vitest.config.ts');
    expect(config).toContain("include: ['src/**/*.test.ts']");
    expect(config).toMatch(/exclude: \[\.\.\.configDefaults\.exclude, 'src\/\*\*\/\*\.db\.test\.ts'\]/);
  });
});

describe('vitest.rc2.config.ts (rc2-run.ps1): the RC-2 API test and nothing else', () => {
  const config = code('vitest.rc2.config.ts');

  it('includes that one file, uses the per-run set-up and no .env file, and runs files one at a time', () => {
    expect(config).toContain(`include: ['${API_TEST}']`);
    expect(config).toContain(`globalSetup: ['${SETUP}']`);
    expect(config).toContain('envDir: false');
    expect(config).toContain('fileParallelism: false');
    expect(dbTests).toContain(API_TEST); // the file it includes exists
  });

  it('has no wildcard, no second include, no exclusion, no other set-up and no main-suite set-up', () => {
    expect(config).not.toMatch(/\*|dbGlobalSetup|exclude|setupFiles|projects|workspace/);
    expect([...config.matchAll(/include: \[([^\]]*)\]/g)]).toHaveLength(1);
    expect([...config.matchAll(/globalSetup: \[([^\]]*)\]/g)].map((match) => match[1])).toEqual([`'${SETUP}'`]);
  });

  it('is written so that rc2-run.ps1 can check it as plain text: its raw text (comments included) has no wildcard and does not name the main-suite set-up', () => {
    const raw = read('vitest.rc2.config.ts');
    expect(raw).not.toContain('*');
    expect(raw).not.toContain('dbGlobalSetup');
    for (const line of [`include: ['${API_TEST}'],`, `globalSetup: ['${SETUP}'],`, 'envDir: false,']) expect(raw).toContain(line);
  });
});

describe('no other way to the RC-2 API test', () => {
  it('only the two configs mention it (one excludes it, one includes it) and only the dedicated one uses dbRunSetup.ts', () => {
    expect(configs.filter((file) => code(file).includes(API_TEST))).toEqual(['vitest.db.config.ts', 'vitest.rc2.config.ts']);
    expect(configs.filter((file) => code(file).includes('dbRunSetup'))).toEqual(['vitest.rc2.config.ts']);
    expect(configs.filter((file) => code(file).includes('dbGlobalSetup'))).toEqual(['vitest.db.config.ts']);
  });

  it('no npm script starts the dedicated config or the test file, `test:db` still uses the general config, and nothing passes .env to the dedicated one', () => {
    const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['test:db']).toContain('--config vitest.db.config.ts');
    for (const [name, command] of Object.entries(scripts)) {
      expect(command, name).not.toContain('vitest.rc2.config.ts');
      expect(command, name).not.toContain('reviewLink.api.db.test.ts');
    }
  });
});
