import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Database tests need the Docker PostgreSQL: they run with `npm run test:db` (vitest.db.config.ts), never silently skipped.
    exclude: [...configDefaults.exclude, 'src/**/*.db.test.ts'],
  },
});
