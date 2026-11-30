import { defineConfig } from 'prisma/config';

// The CLI (migrations) connects as the ADMIN role. The running API never uses this: it connects as `codr_app` through the driver
// adapter (see src/db/client.ts). Prisma 7 does not read .env by itself: the npm scripts start it with `node --env-file=.env`.
//
// `prisma generate` (the production build, `npm run build`) opens NO connection, so a build machine has no reason to hold database credentials.
// The datasource is therefore declared only when DATABASE_ADMIN_URL is set; every command that really connects (`migrate deploy`, ...) refuses
// to run without it, so the requirement for a migration is unchanged.
const adminUrl = process.env.DATABASE_ADMIN_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  ...(adminUrl ? { datasource: { url: adminUrl } } : {}),
});
