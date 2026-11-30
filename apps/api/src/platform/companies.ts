import { revokeAllForCompany } from '../auth/sessions.js';
import type { Database, Tx } from '../db/database.js';
import { isEmailUnavailable, pgMessage } from '../db/errors.js';
import { ApiHttpError } from '../http/errors.js';
import type { CompanyInput, CompanyPatch, Issue } from './validation.js';

/* Everything a platform administrator does to companies. All of it runs in the `platform` database scope: that scope sees every
   company but only the OWNER row of each (row-level security), so staff data can never leak through here. The seat count comes from
   a database function that returns numbers only. Every change is written to the audit log in the SAME transaction. */

export type CompanyView = {
  id: string;
  name: string;
  status: 'active' | 'frozen' | 'expired';
  subscriptionStart: string;
  subscriptionEnd: string;
  seatCap: number;
  seatsUsed: number;
  owner: { name: string; email: string; state: 'invited' | 'active' | 'disabled' } | null;
  language: 'tr' | 'en' | 'ar';
  statusReason: string | null;
  statusChangedAt: string | null;
  createdAt: string;
};

type CompanyRow = {
  id: string;
  name: string;
  status: 'active' | 'frozen' | 'expired';
  subscriptionStart: Date;
  subscriptionEnd: Date;
  seatCap: number;
  language: 'tr' | 'en' | 'ar';
  statusReason: string | null;
  statusChangedAt: Date | null;
  createdAt: Date;
};
type OwnerRow = { name: string; email: string; state: 'invited' | 'active' | 'disabled' };

const day = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (value: string) => new Date(`${value}T00:00:00Z`);

function view(company: CompanyRow, owner: OwnerRow | undefined, seatsUsed: number): CompanyView {
  return {
    id: company.id,
    name: company.name,
    status: company.status,
    subscriptionStart: day(company.subscriptionStart),
    subscriptionEnd: day(company.subscriptionEnd),
    seatCap: company.seatCap,
    seatsUsed,
    owner: owner ? { name: owner.name, email: owner.email, state: owner.state } : null,
    language: company.language,
    statusReason: company.statusReason,
    statusChangedAt: company.statusChangedAt ? company.statusChangedAt.toISOString() : null,
    createdAt: day(company.createdAt),
  };
}

async function seatCounts(tx: Tx): Promise<Map<string, number>> {
  const rows = await tx.$queryRaw<Array<{ company_id: string; used: number }>>`select company_id, used from platform_seat_counts()`;
  return new Map(rows.map((row) => [row.company_id, row.used]));
}

const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const platform = (adminId: string) => ({ scope: 'platform', adminId }) as const;

/** The two things a database can answer that we turn into precise, translatable field errors. */
function translateDbError(error: unknown): never {
  // ONE answer for every clash (UA-3): it never says WHO holds the address (a user of any company, a platform administrator, a disabled account)
  if (isEmailUnavailable(error)) {
    throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'ownerEmail', code: 'email_unavailable' } satisfies Issue] });
  }
  // only what PostgreSQL said (db/errors.ts): Prisma also prints lines of OUR source in its message, which must not be mistaken for the database's answer
  if (pgMessage(error).includes('seat_cap_below_members')) {
    throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'seatCap', code: 'seat_cap_below_members' } satisfies Issue] });
  }
  throw error;
}

export async function listCompanies(db: Database, adminId: string): Promise<CompanyView[]> {
  return db.run(platform(adminId), async (tx) => {
    const [companies, counts] = await Promise.all([tx.company.findMany({ include: { users: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 }), seatCounts(tx)]);
    return companies.map((company) => view(company, company.users[0], counts.get(company.id) ?? 0));
  });
}

export async function getCompany(db: Database, adminId: string, id: string): Promise<CompanyView> {
  if (!UUID.test(id)) throw notFound();
  return db.run(platform(adminId), async (tx) => {
    const company = await tx.company.findUnique({ where: { id }, include: { users: true } });
    if (!company) throw notFound();
    return view(company, company.users[0], (await seatCounts(tx)).get(id) ?? 0);
  });
}

export async function createCompany(db: Database, adminId: string, input: CompanyInput): Promise<CompanyView> {
  try {
    return await db.run(platform(adminId), async (tx) => {
      const company = await tx.company.create({
        data: {
          name: input.name,
          subscriptionStart: asDate(input.subscriptionStart),
          subscriptionEnd: asDate(input.subscriptionEnd),
          seatCap: input.seatCap,
          language: input.language,
          users: { create: { email: input.ownerEmail, name: input.ownerName, role: 'owner', state: 'invited' } },
        },
        include: { users: true },
      });
      await tx.auditLog.create({
        data: { actorKind: 'platform_admin', actorId: adminId, companyId: company.id, action: 'company.created', targetKind: 'company', targetId: company.id, details: { seatCap: input.seatCap, language: input.language } },
        select: { id: true },
      });
      return view(company, company.users[0], 1); // the invited Owner/Admin holds the first seat
    });
  } catch (error) {
    return translateDbError(error);
  }
}

export async function updateCompany(db: Database, adminId: string, id: string, parse: (current: { subscriptionStart: string; subscriptionEnd: string }) => CompanyPatch): Promise<CompanyView> {
  if (!UUID.test(id)) throw notFound();
  try {
    return await db.run(platform(adminId), async (tx) => {
      const current = await tx.company.findUnique({ where: { id } });
      if (!current) throw notFound();
      const patch = parse({ subscriptionStart: day(current.subscriptionStart), subscriptionEnd: day(current.subscriptionEnd) });

      const changed: string[] = [];
      if (patch.name !== undefined && patch.name !== current.name) changed.push('name');
      if (patch.seatCap !== undefined && patch.seatCap !== current.seatCap) changed.push('seatCap');
      if (patch.language !== undefined && patch.language !== current.language) changed.push('language');
      if (patch.subscriptionStart !== undefined && patch.subscriptionStart !== day(current.subscriptionStart)) changed.push('subscriptionStart');
      if (patch.subscriptionEnd !== undefined && patch.subscriptionEnd !== day(current.subscriptionEnd)) changed.push('subscriptionEnd');

      const updated = await tx.company.update({
        where: { id },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.seatCap !== undefined ? { seatCap: patch.seatCap } : {}),
          ...(patch.language !== undefined ? { language: patch.language } : {}),
          ...(patch.subscriptionStart !== undefined ? { subscriptionStart: asDate(patch.subscriptionStart) } : {}),
          ...(patch.subscriptionEnd !== undefined ? { subscriptionEnd: asDate(patch.subscriptionEnd) } : {}),
        },
        include: { users: true },
      });
      if (changed.length > 0) {
        await tx.auditLog.create({
          data: { actorKind: 'platform_admin', actorId: adminId, companyId: id, action: 'company.updated', targetKind: 'company', targetId: id, details: { changed } },
          select: { id: true },
        });
      }
      return view(updated, updated.users[0], (await seatCounts(tx)).get(id) ?? 0);
    });
  } catch (error) {
    return translateDbError(error);
  }
}

/** Freeze / mark expired / re-activate. Anything but «active» ends every session of the company at once. */
export async function changeStatus(db: Database, adminId: string, id: string, next: { status: 'active' | 'frozen' | 'expired'; reason: string | null }, now: Date): Promise<CompanyView> {
  if (!UUID.test(id)) throw notFound();
  const result = await db.run(platform(adminId), async (tx) => {
    const current = await tx.company.findUnique({ where: { id } });
    if (!current) throw notFound();
    if (current.status === next.status) throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'status', code: 'unchanged' }] });
    const updated = await tx.company.update({
      where: { id },
      data: { status: next.status, statusReason: next.reason, statusChangedAt: now },
      include: { users: true },
    });
    await tx.auditLog.create({
      data: { actorKind: 'platform_admin', actorId: adminId, companyId: id, action: 'company.status_changed', targetKind: 'company', targetId: id, details: { from: current.status, to: next.status, reason: next.reason } },
      select: { id: true },
    });
    return view(updated, updated.users[0], (await seatCounts(tx)).get(id) ?? 0);
  });
  // Sessions are ended AFTER the status is saved. Even if this step failed, every request re-checks the company status, so the
  // sessions of a frozen company are already useless; revoking just makes it permanent.
  if (next.status !== 'active') await revokeAllForCompany(db, adminId, id, now);
  return result;
}

export type Overview = {
  companies: { total: number; active: number; frozen: number; expired: number };
  seats: { used: number; capacity: number };
  ownersNotActivated: number;
  endingSoon: Array<{ id: string; name: string; subscriptionEnd: string; daysLeft: number }>;
};

/** KPIs for the first screen: counts by status, seats, owners that never activated, and active subscriptions ending within 30 days. */
export async function overview(db: Database, adminId: string, now: Date): Promise<Overview> {
  const companies = await listCompanies(db, adminId);
  const today = now.toISOString().slice(0, 10);
  const daysBetween = (end: string) => Math.round((asDate(end).getTime() - asDate(today).getTime()) / 86_400_000);
  const count = (status: CompanyView['status']) => companies.filter((c) => c.status === status).length;
  return {
    companies: { total: companies.length, active: count('active'), frozen: count('frozen'), expired: count('expired') },
    seats: { used: companies.reduce((sum, c) => sum + c.seatsUsed, 0), capacity: companies.reduce((sum, c) => sum + c.seatCap, 0) },
    ownersNotActivated: companies.filter((c) => c.owner?.state === 'invited').length,
    endingSoon: companies
      .filter((c) => c.status === 'active' && daysBetween(c.subscriptionEnd) >= 0 && daysBetween(c.subscriptionEnd) <= 30)
      .sort((a, b) => (a.subscriptionEnd < b.subscriptionEnd ? -1 : 1))
      .slice(0, 10)
      .map((c) => ({ id: c.id, name: c.name, subscriptionEnd: c.subscriptionEnd, daysLeft: daysBetween(c.subscriptionEnd) })),
  };
}

/* What the platform administrator may read in the audit log: the companies themselves, their people's accounts, invitations and sign-ins. What happens INSIDE a
   company's work (clients, projects, plans, tasks, delivery, releases) is never listed here: the platform sees companies, never what is inside them (auth/policy.ts).
   A CLOSED list on purpose — an action that a future feature starts writing stays invisible to the platform until someone adds it here deliberately. It is also
   the list the platform's audit page knows how to put into words (web: auditText.ts). */
export const PLATFORM_AUDIT_ACTIONS = [
  'company.created',
  'company.updated',
  'company.status_changed',
  'member.invited',
  'member.disabled',
  'member.enabled',
  'invitation.sent',
  'invitation.delivery_failed',
  'auth.login',
  'auth.login_failed',
  'auth.login_blocked',
  'auth.logout',
  'auth.activated',
  'auth.password_reset_requested',
  'auth.password_reset',
  'auth.password_changed',
  'deny',
] as const;

export type AuditItem = { id: string; at: string; actorKind: string; actorId: string | null; companyId: string | null; action: string; targetKind: string | null; targetId: string | null; details: unknown };

export async function listAudit(db: Database, adminId: string, filters: { companyId?: string; action?: string; before?: string; limit: number }): Promise<{ items: AuditItem[]; nextBefore: string | null }> {
  if (filters.companyId !== undefined && !UUID.test(filters.companyId)) return { items: [], nextBefore: null };
  if (filters.action !== undefined && !(PLATFORM_AUDIT_ACTIONS as readonly string[]).includes(filters.action)) return { items: [], nextBefore: null }; // not an action the platform may read
  const rows = await db.run(platform(adminId), (tx) =>
    tx.auditLog.findMany({
      where: {
        ...(filters.companyId ? { companyId: filters.companyId } : {}),
        action: filters.action ?? { in: [...PLATFORM_AUDIT_ACTIONS] },
        ...(filters.before ? { id: { lt: BigInt(filters.before) } } : {}),
      },
      orderBy: { id: 'desc' },
      take: filters.limit + 1,
    }),
  );
  const page = rows.slice(0, filters.limit);
  return {
    items: page.map((row) => ({ id: row.id.toString(), at: row.at.toISOString(), actorKind: row.actorKind, actorId: row.actorId, companyId: row.companyId, action: row.action, targetKind: row.targetKind, targetId: row.targetId, details: row.details })),
    nextBefore: rows.length > filters.limit ? page[page.length - 1]!.id.toString() : null,
  };
}
