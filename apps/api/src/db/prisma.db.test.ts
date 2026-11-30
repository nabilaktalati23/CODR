import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from './database.js';

/* The Prisma client, reached ONLY through `createDatabase().run(context, …)`, connected as the LIMITED application role, against the
   real PostgreSQL: proves the generated client, the pg adapter, the contexts and the database rules work together. */

let db: Database;
beforeAll(() => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL missing: run `npm run test:db`');
  db = createDatabase(url);
});
afterAll(async () => {
  await db.close();
});

const email = () => `p-${randomUUID()}@test.example`;
const platform = () => ({ scope: 'platform' as const, adminId: randomUUID() });
const dates = { subscriptionStart: new Date('2026-01-01'), subscriptionEnd: new Date('2027-01-01') };

describe('Prisma client as the application role', () => {
  it('creates a company with its first Owner/Admin (platform scope) and reads it back with the right types', async () => {
    const created = await db.run(platform(), (tx) =>
      tx.company.create({
        data: {
          name: 'Atlas Yazılım',
          subscriptionStart: new Date('2026-01-15'),
          subscriptionEnd: new Date('2027-01-15'),
          seatCap: 12,
          language: 'tr',
          users: { create: { email: email(), name: 'Ayşe Tan', role: 'owner' } },
        },
        include: { users: true },
      }),
    );

    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.status).toBe('active');
    expect(created.seatCap).toBe(12);
    expect(created.subscriptionStart.toISOString().slice(0, 10)).toBe('2026-01-15');
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.users[0]).toMatchObject({ role: 'owner', state: 'invited', passwordHash: null, name: 'Ayşe Tan' });
  });

  it('keeps Unicode names (Turkish and Arabic) intact', async () => {
    const created = await db.run(platform(), (tx) => tx.company.create({ data: { name: 'Şişli Yazılım · شركة النيل', ...dates, seatCap: 3, language: 'ar' } }));
    const read = await db.run(platform(), (tx) => tx.company.findUniqueOrThrow({ where: { id: created.id } }));
    expect(read.name).toBe('Şişli Yazılım · شركة النيل');
    expect(read.language).toBe('ar');
  });

  it('lets the database rules reach the API: seat cap, cap range, e-mail, dates', async () => {
    const company = await db.run(platform(), (tx) =>
      tx.company.create({ data: { name: 'Tiny', ...dates, seatCap: 1, language: 'en' }, select: { id: true } }),
    );
    const tenant = { scope: 'tenant' as const, companyId: company.id };
    await db.run(tenant, (tx) => tx.user.create({ data: { companyId: company.id, email: email(), name: 'One', role: 'owner' } }));

    await expect(db.run(tenant, (tx) => tx.user.create({ data: { companyId: company.id, email: email(), name: 'Two', role: 'pm' } }))).rejects.toThrow(/seat_cap_exceeded/);
    await expect(db.run(platform(), (tx) => tx.company.create({ data: { name: 'Huge', ...dates, seatCap: 16, language: 'tr' } }))).rejects.toThrow(/companies_seat_cap_range/);
    await expect(
      db.run(platform(), (tx) => tx.company.create({ data: { name: 'Backwards', subscriptionStart: new Date('2027-01-01'), subscriptionEnd: new Date('2026-01-01'), seatCap: 3, language: 'tr' } })),
    ).rejects.toThrow(/companies_subscription_order/);
    await expect(
      db.run(tenant, (tx) => tx.user.create({ data: { companyId: company.id, email: 'UPPER@TEST.EXAMPLE', name: 'x', role: 'developer', state: 'disabled' } })),
    ).rejects.toThrow(/users_email_format/);
  });

  it('stores binary token hashes (Bytes) and enforces their uniqueness', async () => {
    const company = await db.run(platform(), (tx) => tx.company.create({ data: { name: 'Sess', ...dates, seatCap: 3, language: 'tr' }, select: { id: true } }));
    const tenant = { scope: 'tenant' as const, companyId: company.id };
    const user = await db.run(tenant, (tx) => tx.user.create({ data: { companyId: company.id, email: email(), name: 'S', role: 'owner' } }));
    const tokenHash = randomBytes(32);
    const data = { tokenHash, companyId: company.id, userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) };

    const session = await db.run(tenant, (tx) => tx.session.create({ data }));
    expect(Buffer.from(session.tokenHash).equals(tokenHash)).toBe(true);
    await expect(db.run(tenant, (tx) => tx.session.create({ data }))).rejects.toThrow();
    await expect(db.run(tenant, (tx) => tx.session.create({ data: { ...data, tokenHash: randomBytes(20) } }))).rejects.toThrow(/sessions_token_hash_len/);
  });

  it('appends audit entries with JSON details and a BigInt id, and cannot rewrite them', async () => {
    const company = await db.run(platform(), (tx) => tx.company.create({ data: { name: 'Audited', ...dates, seatCap: 3, language: 'tr' }, select: { id: true } }));
    const tenant = { scope: 'tenant' as const, companyId: company.id };
    const entry = await db.run(tenant, (tx) =>
      tx.auditLog.create({ data: { actorKind: 'system', companyId: company.id, action: 'company.created', targetKind: 'company', details: { seatCap: 12, language: 'tr' } } }),
    );
    expect(typeof entry.id).toBe('bigint');
    expect(entry.details).toEqual({ seatCap: 12, language: 'tr' });

    await expect(db.run(tenant, (tx) => tx.auditLog.update({ where: { id: entry.id }, data: { action: 'tampered' } }))).rejects.toThrow();
    await expect(db.run(tenant, (tx) => tx.auditLog.delete({ where: { id: entry.id } }))).rejects.toThrow();
  });

  it('finds a session by its token hash in the auth scope (the way every request will be authenticated)', async () => {
    const company = await db.run(platform(), (tx) => tx.company.create({ data: { name: 'Lookup', ...dates, seatCap: 3, language: 'tr' }, select: { id: true } }));
    const tenant = { scope: 'tenant' as const, companyId: company.id };
    const user = await db.run(tenant, (tx) => tx.user.create({ data: { companyId: company.id, email: email(), name: 'L', role: 'owner' } }));
    const tokenHash = createHash('sha256').update(`token-${randomUUID()}`).digest();
    await db.run(tenant, (tx) => tx.session.create({ data: { tokenHash, companyId: company.id, userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) } }));

    const found = await db.run({ scope: 'auth', tokenHash }, (tx) => tx.session.findMany());
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ companyId: company.id, userId: user.id });
    expect(await db.run({ scope: 'auth', tokenHash: randomBytes(32) }, (tx) => tx.session.findMany())).toHaveLength(0);
  });
});
