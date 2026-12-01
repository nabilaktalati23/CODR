import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

/* H2: the production build generates the Prisma client with NO database and NO credentials, and nothing changes for a migration. No database is touched here:
   the config file is only loaded, and the scripts and the schema are only read. */

const here = (path: string) => new URL(`../${path}`, import.meta.url);
const pkg = JSON.parse(readFileSync(here('package.json'), 'utf8')) as { scripts: Record<string, string>; dependencies: Record<string, string> };

const FAKE = 'postgresql://admin_user:fake-admin-password-123@127.0.0.1:5432/codr_nowhere';
const saved = process.env.DATABASE_ADMIN_URL;
type PrismaConfig = { schema: string; migrations: { path: string }; datasource?: { url: string } };

async function configWith(value: string | undefined): Promise<PrismaConfig> {
  if (value === undefined) delete process.env.DATABASE_ADMIN_URL;
  else process.env.DATABASE_ADMIN_URL = value;
  vi.resetModules(); // the file reads the variable when it is loaded
  return ((await import(fileURLToPath(here('prisma.config.ts')))) as { default: PrismaConfig }).default;
}

afterEach(() => {
  if (saved === undefined) delete process.env.DATABASE_ADMIN_URL;
  else process.env.DATABASE_ADMIN_URL = saved;
});

describe('Prisma in the production build', () => {
  it('the build is `prisma generate`, and the CLI and the client are PRODUCTION dependencies (a production install has no dev tools)', () => {
    expect(pkg.scripts.build).toBe('prisma generate');
    expect(pkg.dependencies.prisma).toBeDefined();
    expect(pkg.dependencies['@prisma/client']).toBeDefined();
  });

  it('the existing migration and generation scripts are unchanged', () => {
    expect(pkg.scripts['db:migrate']).toBe('node --env-file=.env node_modules/prisma/build/index.js migrate deploy');
    expect(pkg.scripts['db:generate']).toBe('prisma generate');
  });

  it('without DATABASE_ADMIN_URL the config still loads (generate opens no connection): no datasource is declared, schema and migrations are as before', async () => {
    const config = await configWith(undefined);
    expect(config.datasource).toBeUndefined();
    expect(config.schema).toBe('prisma/schema.prisma');
    expect(config.migrations.path).toBe('prisma/migrations');
  });

  it('an EMPTY DATABASE_ADMIN_URL counts as missing (it is never passed on as an address)', async () => {
    expect((await configWith('')).datasource).toBeUndefined();
  });

  it('with DATABASE_ADMIN_URL the datasource is declared exactly as before, so a migration connects with it', async () => {
    const config = await configWith(FAKE);
    expect(config.datasource).toEqual({ url: FAKE });
    expect(config.schema).toBe('prisma/schema.prisma');
    expect(config.migrations.path).toBe('prisma/migrations');
  });

  it('the client is written to src/generated/prisma (git-ignored, built at deploy time), and the schema never holds a database address', () => {
    const schema = readFileSync(here('prisma/schema.prisma'), 'utf8');
    expect(schema).toMatch(/generator client \{[^}]*provider\s*=\s*"prisma-client"[^}]*output\s*=\s*"\.\.\/src\/generated\/prisma"/);
    expect(schema).not.toMatch(/datasource db \{[^}]*\burl\b/);
  });

  it('every source file that imports the generated client reaches the folder the schema writes it to, so `npm run build` is all the application needs before it starts (the two paths cannot drift apart unseen)', () => {
    const schema = readFileSync(here('prisma/schema.prisma'), 'utf8');
    const output = /output\s*=\s*"([^"]+)"/.exec(schema)?.[1];
    expect(output).toBeDefined();
    const outputDir = resolve(dirname(fileURLToPath(here('prisma/schema.prisma'))), output!);
    const sourceFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = resolve(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'generated' ? [] : sourceFiles(path);
        return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
      });
    const imports = sourceFiles(fileURLToPath(here('src'))).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/from '(\.[^']*generated\/prisma[^']*)'/g)].map((match) => ({ file, resolved: resolve(dirname(file), match[1]!) })),
    );
    expect(imports.length).toBeGreaterThan(3); // the services, the database layer and the review-link code
    for (const { file, resolved } of imports) {
      expect(resolved.startsWith(outputDir + sep), file).toBe(true); // inside the generated folder…
      expect(resolved.slice(outputDir.length + 1), file).toBe('client.js'); // …and the entry file the generator writes (client.ts, imported as .js)
    }
  });
});
