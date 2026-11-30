import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadLocalEnv } from './localEnv.js';

const NAME = 'CODR_LOCALENV_TEST_VALUE';
const folders: string[] = [];
const temp = () => {
  const folder = mkdtempSync(join(tmpdir(), 'codr-localenv-'));
  folders.push(folder);
  return folder;
};

afterEach(() => {
  delete process.env[NAME];
  vi.restoreAllMocks();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe('loadLocalEnv', () => {
  it('a missing file is normal (a hosting platform has none): it answers false, throws nothing and prints no warning', () => {
    const stderr = vi.spyOn(process.stderr, 'write');
    expect(loadLocalEnv(join(temp(), '.env'))).toBe(false);
    expect(stderr.mock.calls.filter(([text]) => String(text).includes('not found'))).toHaveLength(0);
    expect(process.env[NAME]).toBeUndefined();
  });

  it('loads the variables of an existing file', () => {
    const file = join(temp(), '.env');
    writeFileSync(file, `${NAME}=from-the-file\n`);
    expect(loadLocalEnv(file)).toBe(true);
    expect(process.env[NAME]).toBe('from-the-file');
  });

  it('never overrides a variable that is already set: the platform environment wins over the file', () => {
    const file = join(temp(), '.env');
    writeFileSync(file, `${NAME}=from-the-file\n`);
    process.env[NAME] = 'from-the-environment';
    expect(loadLocalEnv(file)).toBe(true);
    expect(process.env[NAME]).toBe('from-the-environment');
  });

  it('does not hide any other problem: a folder where the file should be is an error, not «no .env»', () => {
    expect(() => loadLocalEnv(temp())).toThrow();
  });
});
