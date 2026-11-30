import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

/* Shared building blocks of the Client Review Link database tests (RC-1). Only the *.db.test.ts files use it, on the throw-away `codr_test` that
   `npm run test:db` rebuilds under the database target guard (src/test/dbTargetGuard.ts). Nothing here connects by itself. */

export function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: run the database tests with the approved invocation (apps/api/README.md, «Database tests»)`);
  return value;
}

export const SNAPSHOT = { tasks: [{ title: 'Giriş ekranı', approvedAt: '2026-11-08' }], requirements: [], files: ['rapor.pdf'] };

export type PgError = { code?: string; constraint?: string; message: string };

export type Ctx = { scope?: string; company?: string; actor?: string; email?: string; tokenHex?: string };

/** Runs `work` as the LIMITED application role inside a transaction under `ctx`, then ALWAYS rolls back (the data stays intact). */
export async function asApp<T>(app: Pool, ctx: Ctx, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await app.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.scope', $1, true), set_config('app.company_id', $2, true), set_config('app.actor_id', $3, true),
              set_config('app.lookup_email', $4, true), set_config('app.lookup_token_hash', $5, true)`,
      [ctx.scope ?? '', ctx.company ?? '', ctx.actor ?? '', ctx.email ?? '', ctx.tokenHex ?? ''],
    );
    return await work(client);
  } finally {
    await client.query('rollback').catch(() => undefined);
    client.release();
  }
}
export const tenant = (company: string): Ctx => ({ scope: 'tenant', company });

/** Runs the same kind of transaction as the ADMIN (the owner of the tables: triggers and CHECKs apply, RLS does not) and ALWAYS rolls back. */
export async function adminTx<T>(admin: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await admin.connect();
  try {
    await client.query('begin');
    return await work(client);
  } finally {
    await client.query('rollback').catch(() => undefined);
    client.release();
  }
}

/** A refused statement aborts the whole transaction; a savepoint lets one test try several refusals in a row. Returns the error the database raised. */
export async function refused(c: PoolClient, sql: string, params: unknown[] = []): Promise<PgError> {
  await c.query('savepoint attempt');
  try {
    await c.query(sql, params);
  } catch (error) {
    await c.query('rollback to savepoint attempt');
    return error as PgError;
  }
  throw new Error(`the database accepted a statement it must refuse: ${sql.slice(0, 120)}`);
}

/** The same for a statement outside a transaction (one pool or client, autocommit). */
export async function refusedAlone(work: Promise<unknown>): Promise<PgError> {
  try {
    await work;
  } catch (error) {
    return error as PgError;
  }
  throw new Error('the database accepted a statement it must refuse');
}

export type World = {
  id: string;
  name: string;
  owner: string;
  pm: string; // manages every project below
  other: string; // another PM: manages nothing
  dev: string;
  live: string; // active project
  second: string; // active project
  archived: string; // archived project that has a PUBLISHED release (published before the archiving)
  archivedRelease: string;
  withDraft: string; // active project whose only release is a DRAFT
  draftRelease: string;
};

/** A company with an Owner, two PMs and a developer, and projects in every state a review link meets. Built by the admin (the owner of the tables). */
export async function createWorld(admin: Pool, letter: string): Promise<World> {
  const name = `RL ${letter} ${randomUUID().slice(0, 6)}`;
  const id = (await admin.query<{ id: string }>(`insert into companies (name, subscription_start, subscription_end, seat_cap, language) values ($1, '2026-11-01', '2027-11-01', 15, 'ar') returning id`, [name])).rows[0]!.id;
  const person = async (role: string) =>
    (await admin.query<{ id: string }>(`insert into users (company_id, email, name, role, state, password_hash) values ($1, $2, $3, $4::user_role, 'active', 'x') returning id`, [id, `rl-${randomUUID()}@test.example`, role, role])).rows[0]!.id;
  const owner = await person('owner');
  const pm = await person('pm');
  const other = await person('pm');
  const dev = await person('developer');
  const project = async (key: string) => (await admin.query<{ id: string }>(`insert into projects (company_id, key, name, manager_id, created_by_id) values ($1, $2, 'P', $3, $3) returning id`, [id, key, pm])).rows[0]!.id;
  const live = await project(`${letter}${letter}L`);
  const second = await project(`${letter}${letter}S`);
  const archived = await project(`${letter}${letter}X`);
  const withDraft = await project(`${letter}${letter}D`);
  await admin.query(`update projects set status = 'active', published_at = now() where id = any($1::uuid[])`, [[live, second, archived, withDraft]]);
  const world: World = { id, name, owner, pm, other, dev, live, second, archived, archivedRelease: '', withDraft, draftRelease: '' };
  world.archivedRelease = (await publishRelease(admin, world, archived)).id;
  await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [archived]);
  world.draftRelease = (await admin.query<{ id: string }>(`insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'Taslak', $3) returning id`, [id, withDraft, pm])).rows[0]!.id;
  return world;
}

/** A draft release, then published by the project's manager: the database numbers it (v1.0, v1.1 …). The project must have no other draft. */
export async function publishRelease(admin: Pool, w: World, project: string): Promise<{ id: string; minor: number }> {
  const id = (await admin.query<{ id: string }>(`insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'Sürüm', $3) returning id`, [w.id, project, w.pm])).rows[0]!.id;
  const minor = (await admin.query<{ minor: number }>(`update releases set state = 'published', snapshot = $2::jsonb, published_by_id = $3, published_at = now() where id = $1 returning minor`, [id, JSON.stringify(SNAPSHOT), w.pm])).rows[0]!.minor;
  return { id, minor };
}

/** A review link inserted by the ADMIN (so a fixture can have a past `created_at`, which the application role may never write). `expiresAt` and `createdAt`
    are SQL expressions written by the tests themselves, never data from outside. */
export async function adminLink(
  admin: Pool | PoolClient,
  w: World,
  release: string,
  o: { project?: string; by?: string; hash?: Buffer; createdAt?: string; expiresAt?: string } = {},
): Promise<{ id: string; hash: Buffer }> {
  const hash = o.hash ?? randomBytes(32);
  const created = o.createdAt === undefined ? '' : ', created_at';
  const createdValue = o.createdAt === undefined ? '' : `, ${o.createdAt}`;
  // a Pool and a PoolClient both have the same `query`; TypeScript cannot call a union of two overload sets, hence the cast
  const { rows } = await (admin as Pool).query<{ id: string }>(
    `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at${created}) values ($1, $2, $3, $4, $5, ${o.expiresAt ?? "now() + interval '7 days'"}${createdValue}) returning id`,
    [w.id, o.project ?? w.live, release, hash, o.by ?? w.pm],
  );
  return { id: rows[0]!.id, hash };
}

/** The `Run` function of src/db/privilegeAudit.ts for one pool or client. */
export const runOn =
  (db: Pool | PoolClient) =>
  async (sql: string, params?: unknown[]): Promise<Array<Record<string, unknown>>> =>
    (await (db as Pool).query(sql, params)).rows as Array<Record<string, unknown>>;
