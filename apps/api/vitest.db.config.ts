import { configDefaults, defineConfig } from 'vitest/config';

// Database tests: run against the REAL PostgreSQL from docker-compose (`npm run db:up` first). They never skip silently:
// if the database is unreachable the run FAILS. A throw-away database `codr_test` is rebuilt from the migrations each run.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.db.test.ts'],
    // RC-2: the review-link API test builds a database of its OWN for every run (src/test/dbRunSetup.ts) and runs only through vitest.rc2.config.ts (rc2-run.ps1).
    // It is left out here so that this suite never picks it up. Everything else keeps the default exclusions.
    exclude: [...configDefaults.exclude, 'src/delivery/reviewLink.api.db.test.ts'],
    globalSetup: ['src/test/dbGlobalSetup.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 120_000,
  },
});
