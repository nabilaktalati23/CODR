import type { Prisma } from '../generated/prisma/client.js';
import { createPrismaClient, type PrismaClient } from './client.js';

/* The ONLY door application code uses to reach the database. Every call runs inside ONE transaction whose first statement installs a
   CONTEXT (who is asking); PostgreSQL row-level security (migration `tenant_isolation`) then decides which rows exist for that
   context. The settings are transaction-local (`set_config(..., true)`), so they vanish at COMMIT/ROLLBACK and can never leak to the
   next user of a pooled connection. Anything not covered by a context sees and changes nothing. */

export type DbContext =
  /** A signed-in member of ONE company. `companyId` comes from the verified session, never from a request. */
  | { scope: 'tenant'; companyId: string }
  /** A signed-in platform administrator (manages companies; sees only company metadata and Owner accounts). */
  | { scope: 'platform'; adminId: string }
  /** Before login: may read exactly ONE account (by e-mail) and/or ONE session / invitation (by token hash). */
  | { scope: 'auth'; email?: string; tokenHash?: Uint8Array }
  /** Housekeeping: may only delete expired sessions and invitations, in every company. */
  | { scope: 'maintenance' };

export type Tx = Prisma.TransactionClient;

export type Database = {
  /** Runs `work` in one transaction under `context`. Throwing rolls everything back. */
  run<T>(context: DbContext, work: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: string, what: string): string {
  if (!UUID.test(value)) throw new TypeError(`${what} must be a UUID`);
  return value.toLowerCase();
}

type Settings = { scope: string; companyId: string; actorId: string; email: string; tokenHashHex: string };

/** Validates the context BEFORE any query is sent, and turns it into the five database settings (unused ones are set to empty,
    so a stale value can never survive). Exported for the tests. */
export function settingsFor(context: DbContext): Settings {
  const settings: Settings = { scope: context.scope, companyId: '', actorId: '', email: '', tokenHashHex: '' };
  switch (context.scope) {
    case 'tenant':
      settings.companyId = uuid(context.companyId, 'companyId');
      break;
    case 'platform':
      settings.actorId = uuid(context.adminId, 'adminId');
      break;
    case 'auth': {
      if (context.email !== undefined) {
        const email = context.email.trim().toLowerCase();
        if (email === '' || email.length > 254) throw new TypeError('email must be 1-254 characters');
        settings.email = email;
      }
      if (context.tokenHash !== undefined) {
        if (context.tokenHash.byteLength !== 32) throw new TypeError('tokenHash must be 32 bytes (a SHA-256)');
        settings.tokenHashHex = Buffer.from(context.tokenHash).toString('hex');
      }
      break;
    }
    case 'maintenance':
      break;
    default:
      throw new TypeError('unknown database scope');
  }
  return settings;
}

/** First statement of every transaction. Parameterised: no value is ever concatenated into SQL. */
export async function applyContext(tx: Tx, context: DbContext): Promise<void> {
  const s = settingsFor(context);
  await tx.$queryRaw`select
    set_config('app.scope', ${s.scope}, true),
    set_config('app.company_id', ${s.companyId}, true),
    set_config('app.actor_id', ${s.actorId}, true),
    set_config('app.lookup_email', ${s.email}, true),
    set_config('app.lookup_token_hash', ${s.tokenHashHex}, true)`;
}

export function createDatabase(connectionString: string, options: { poolMax?: number } = {}): Database {
  const prisma: PrismaClient = createPrismaClient(connectionString, options.poolMax);
  return {
    async run(context, work) {
      settingsFor(context); // fail fast on a bad context, before borrowing a connection (a rejected promise, never a sync throw)
      return prisma.$transaction(
        async (tx) => {
          await applyContext(tx, context);
          return work(tx);
        },
        { maxWait: 5_000, timeout: 15_000 },
      );
    },
    close: () => prisma.$disconnect(),
  };
}
