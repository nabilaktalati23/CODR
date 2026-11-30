import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/* UNSCOPED client over the pg driver adapter, connected as the LIMITED role (`codr_app`). Used only by `database.ts` (which wraps every
   call in a context) and by tests. Application code must go through `createDatabase()`: with no context, row-level security makes
   this role see and change nothing. Keep the connection string out of logs and error messages. */
export function createPrismaClient(connectionString: string, poolMax?: number): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, ...(poolMax ? { max: poolMax } : {}) }) });
}

export type { PrismaClient };
