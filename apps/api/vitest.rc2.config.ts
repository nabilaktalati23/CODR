import { defineConfig } from 'vitest/config';

// RC-2 review-link API test, and ONLY that test, on a throw-away database made for ONE run (src/test/dbRunSetup.ts builds it and drops it). The owner starts it with rc2-run.ps1,
// which makes the unique database name, asks for the confirmation and passes every value; run from apps/api (the paths below are relative to it). See apps/api/README.md.
// - it is NOT the config of `npm run test:db` (vitest.db.config.ts leaves this test out), and it never uses the set-up of the main suite (the one that rebuilds `codr_test`);
// - `envDir: false`: no .env file is read, by Vite or by Vitest;
// - without the approved name and addresses, the set-up refuses before any connection.
export default defineConfig({
  envDir: false,
  test: {
    environment: 'node',
    include: ['src/delivery/reviewLink.api.db.test.ts'],
    globalSetup: ['src/test/dbRunSetup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
