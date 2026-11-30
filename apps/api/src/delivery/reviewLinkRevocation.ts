import type { Tx } from '../db/database.js';
import { Prisma } from '../generated/prisma/client.js';

/* The small pieces of the review-link code that must NOT import the project or member services: it is a leaf. `reviewLinkService.ts` imports `projects/service.ts`
   (for `mayManage` and `visible`), so the services that lose a person (the member list, a project's team) can only call a module that imports neither of them.
   - THE CLOCK. The database's `clock_timestamp()` is the only source of time of a review link (expiry, revocation, state). Nothing here, nor in the service,
     asks the application for the time: a skewed or injected application clock can never make a link live longer, or die sooner, than the database says.
   - THE AUDIT. `review_link.created / replaced / revoked`: the actor is the signed-in person, the references are ids, the times are the database's. A token or a hash is
     never written: the keys are checked, and `details` can only hold plain values. (`review_link.decided` is written by the database function itself.)
   - THE LOSS OF A PERSON. When the person who created links is disabled, or leaves a project's team, their open links are revoked in the same transaction as that change.
     DEFERRED (RC-2, docs/CLIENT_REVIEW_PLAN.md): nothing calls `revokeOpenLinksCreatedBy` yet. The two call sites (`members/service.ts` setDisabled, `projects/service.ts` removeMember)
     wait for their own review and approval. Changing a project's manager alone never revokes a link. */

/** The database clock, cut to the millisecond like the columns and like the functions `review_link_open` / `review_link_decide`. */
export async function databaseNow(tx: Tx): Promise<Date> {
  const rows = await tx.$queryRaw<Array<{ now: Date }>>(Prisma.sql`SELECT date_trunc('milliseconds', clock_timestamp()) AS "now"`);
  const now = rows[0]?.now;
  if (!(now instanceof Date)) throw new Error('the database clock could not be read');
  return now;
}

/** The database clock and the end of a link of `days` days, both computed by the database in one statement. */
export async function databaseExpiry(tx: Tx, days: number): Promise<{ now: Date; expiresAt: Date }> {
  const rows = await tx.$queryRaw<Array<{ now: Date; expiresAt: Date }>>(
    Prisma.sql`SELECT c."t" AS "now", c."t" + make_interval(days => ${days}::int) AS "expiresAt" FROM (SELECT date_trunc('milliseconds', clock_timestamp()) AS "t") AS c`,
  );
  const row = rows[0];
  if (!row || !(row.now instanceof Date) || !(row.expiresAt instanceof Date)) throw new Error('the database clock could not be read');
  return { now: row.now, expiresAt: row.expiresAt };
}

export type ReviewAuditAction = 'review_link.created' | 'review_link.replaced' | 'review_link.revoked';
export type AuditActor = { userId: string; companyId: string };
export type AuditDetails = Record<string, string | number | null>;
const SECRET_KEY = /token|hash/i;

export async function recordReviewAudit(tx: Tx, actor: AuditActor, action: ReviewAuditAction, projectId: string, details: AuditDetails): Promise<void> {
  if (Object.keys(details).some((key) => SECRET_KEY.test(key))) throw new TypeError('an audit entry of a review link never carries a token or a hash');
  await tx.auditLog.create({ data: { actorKind: 'user', actorId: actor.userId, companyId: actor.companyId, action, targetKind: 'project', targetId: projectId, details }, select: { id: true } });
}

export type RevokeByCreator = {
  companyId: string;
  /** whose links: the person who was disabled, or who left the team */
  createdById: string;
  /** only the links of this project (a person removed from ONE project's team); every project of the company when left out (a person disabled) */
  projectId?: string;
  /** who made the change: the signed-in person of the request, never the person it is about */
  actorId: string;
  reason: 'creator_disabled' | 'creator_removed_from_project';
};

/** Revokes every OPEN link (expired ones included: they hold the «one open link» index too) created by that person. Returns how many it revoked. A link somebody decided or
    revoked a moment ago is left alone and not recorded twice. */
export async function revokeOpenLinksCreatedBy(tx: Tx, input: RevokeByCreator): Promise<number> {
  const open = await tx.reviewLink.findMany({
    where: { companyId: input.companyId, createdById: input.createdById, ...(input.projectId === undefined ? {} : { projectId: input.projectId }), decidedAt: null, revokedAt: null },
    select: { id: true, projectId: true, releaseId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (open.length === 0) return 0;
  const at = await databaseNow(tx);
  let revoked = 0;
  for (const link of open) {
    const done = await tx.reviewLink.updateMany({ where: { id: link.id, decidedAt: null, revokedAt: null }, data: { revokedAt: at, revokedById: input.actorId } });
    if (done.count === 0) continue;
    revoked += 1;
    await recordReviewAudit(tx, { userId: input.actorId, companyId: input.companyId }, 'review_link.revoked', link.projectId, { releaseId: link.releaseId, linkId: link.id, reason: input.reason, at: at.toISOString() });
  }
  return revoked;
}
