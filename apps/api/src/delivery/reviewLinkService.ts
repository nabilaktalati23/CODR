import { newToken } from '../auth/tokens.js';
import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiHttpError } from '../http/errors.js';
import { mayManage, visible, type UserPrincipal } from '../projects/service.js';
import { UUID } from '../projects/validation.js';
import { databaseExpiry, databaseNow, recordReviewAudit } from './reviewLinkRevocation.js';
import type { ReviewLinkCreateInput } from './reviewLinkValidation.js';

/* Client review links, team side (RC-2, docs/CLIENT_REVIEW_PLAN.md §3.3, S3). Decisions of the owner, 2026-11:
   - Only the Owner/Admin and the project's own manager (`mayManage`) create, revoke or even SEE the links of a release; everybody else is refused (403), or does not see the project (404).
   - ONE open link per release. A new link revokes the open one in the SAME transaction, after taking a lock on the release row (so simultaneous creations queue up). «Open» means
     not decided and not revoked, EXPIRED LINKS INCLUDED: the unique index counts them too, so they are revoked as well. Any failure rolls everything back: the old link stays.
   - Revoking is idempotent: a link that is already revoked answers as it is, writes nothing, records nothing. A decided link cannot be revoked (the client's decision stands).
   - WHO acts comes from the session, never from a request; WHEN comes from the database clock (`clock_timestamp()`): this file never reads the application's clock.
   - The token is made here, once: 256 random bits; only its SHA-256 goes to the table; the link is shown ONCE, in the answer to the creation. Every read uses the fixed `LINK_SELECT`
     (no `token_hash`), and an audit entry never carries a token or a hash. Lost tokens are not recoverable: create a new link. */

export type ReviewLinkState = 'open' | 'expired' | 'revoked' | 'decided';
export type ReviewDecision = 'approved' | 'revision_requested' | 'rejected';
type Person = { id: string; name: string };

export type ReviewLinkView = {
  id: string;
  state: ReviewLinkState;
  createdAt: string;
  expiresAt: string;
  createdBy: Person;
  revokedAt: string | null;
  revokedBy: Person | null;
  decision: ReviewDecision | null;
  decidedAt: string | null;
  clientName: string | null;
  clientComment: string | null;
};

/** The ONLY columns a read of `review_links` asks for: no `token_hash`, no company, project or release id. */
export const LINK_SELECT = {
  id: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
  decision: true,
  decidedAt: true,
  clientName: true,
  clientComment: true,
  createdBy: { select: { id: true, name: true } },
  revokedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.ReviewLinkSelect;
export type LinkRow = Prisma.ReviewLinkGetPayload<{ select: typeof LINK_SELECT }>;
export const LIST_LIMIT = 50;

/** The state, judged with the DATABASE's time: a link is open only while `expires_at` is still after it (the same test the public page's functions make). */
export function stateOf(row: { revokedAt: Date | null; decidedAt: Date | null; expiresAt: Date }, databaseTime: Date): ReviewLinkState {
  if (row.decidedAt !== null) return 'decided';
  if (row.revokedAt !== null) return 'revoked';
  return row.expiresAt.getTime() > databaseTime.getTime() ? 'open' : 'expired';
}

/** Built field by field: whatever else a row might carry (a hash, an id of the company) can never reach an answer. */
export function viewOf(row: LinkRow, databaseTime: Date): ReviewLinkView {
  return {
    id: row.id,
    state: stateOf(row, databaseTime),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    createdBy: { id: row.createdBy.id, name: row.createdBy.name },
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    revokedBy: row.revokedBy ? { id: row.revokedBy.id, name: row.revokedBy.name } : null,
    decision: row.decision,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    clientName: row.clientName,
    clientComment: row.clientComment,
  };
}

/** After «#»: never sent to a server, never in a Referer (the same rule as the invitation links). */
export const reviewUrl = (appOrigin: string, token: string): string => `${appOrigin}/review#token=${token}`;

const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;

/** The answers of the database's own rules (the trigger `enforce_review_link_rules`) as the API says them. What a correct service never causes (a bad transition, a second open link
    after the lock, a row-level-security refusal) is NOT translated: it is a bug and must surface as one. A unique violation carries no database message (see db/errors.ts). */
export function translate(error: unknown): never {
  if (error instanceof ApiHttpError) throw error;
  const text = pgMessage(error);
  if (text.includes('release_not_published')) throw invalid('release', 'not_published');
  if (text.includes('release_decided')) throw invalid('release', 'decided');
  if (text.includes('release_closed')) throw invalid('project', 'release_closed');
  if (text.includes('review_link_creator_not_allowed')) throw forbidden();
  if (text.includes('review_link_immutable')) throw invalid('link', 'already_decided');
  throw error;
}

export function createReviewLinkService(deps: { db: Database; appOrigin: string }) {
  const { db, appOrigin } = deps;

  const checked = (...ids: string[]) => {
    if (ids.some((id) => !UUID.test(id))) throw notFound();
  };
  async function visibleProject(tx: Tx, principal: UserPrincipal, id: string) {
    const row = await tx.project.findFirst({ where: { id, ...visible(principal) }, select: { id: true, status: true, managerId: true } });
    if (!row) throw notFound();
    return row;
  }
  /** The project is visible to this person AND they may manage it; the release belongs to it. The order is the rule: not visible = 404, visible but not allowed = 403. */
  async function authorised(tx: Tx, principal: UserPrincipal, projectId: string, releaseId: string) {
    checked(projectId, releaseId);
    const project = await visibleProject(tx, principal, projectId);
    if (!mayManage(principal, project)) throw forbidden();
    const release = await tx.release.findFirst({ where: { id: releaseId, projectId }, select: { id: true, state: true } });
    if (!release) throw notFound();
    return { project, release };
  }
  const actorOf = (principal: UserPrincipal) => ({ userId: principal.userId, companyId: principal.company.id });
  const readLink = (tx: Tx, where: { id: string; releaseId: string; projectId: string }) => tx.reviewLink.findFirst({ where, select: LINK_SELECT });

  /** Creates the link; the previous open one (expired or not) is revoked first, in the same transaction. The token is in the answer ONCE. */
  async function create(principal: UserPrincipal, projectId: string, releaseId: string, input: ReviewLinkCreateInput): Promise<{ link: ReviewLinkView; url: string }> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const { project, release } = await authorised(tx, principal, projectId, releaseId);
        if (release.state !== 'published') throw invalid('release', 'not_published');
        if (project.status !== 'active') throw invalid('project', 'release_closed');
        // simultaneous creations for this release queue up here; the partial unique index stays the safety net behind the lock
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "releases" WHERE "id" = ${releaseId}::uuid FOR NO KEY UPDATE`);
        if (await tx.reviewLink.findFirst({ where: { releaseId, decidedAt: { not: null } }, select: { id: true } })) throw invalid('release', 'decided');
        const { now, expiresAt } = await databaseExpiry(tx, input.days);
        const open = await tx.reviewLink.findMany({ where: { releaseId, projectId, decidedAt: null, revokedAt: null }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
        const replaced: string[] = [];
        for (const previous of open) {
          const done = await tx.reviewLink.updateMany({ where: { id: previous.id, decidedAt: null, revokedAt: null }, data: { revokedAt: now, revokedById: principal.userId } });
          if (done.count === 1) replaced.push(previous.id);
        }
        const { token, hash } = newToken();
        const created = await tx.reviewLink.create({ data: { companyId: principal.company.id, projectId, releaseId, tokenHash: hash, createdById: principal.userId, expiresAt }, select: LINK_SELECT });
        for (const previousId of replaced) {
          await recordReviewAudit(tx, actorOf(principal), 'review_link.replaced', projectId, { releaseId, oldLinkId: previousId, newLinkId: created.id, at: now.toISOString() });
        }
        await recordReviewAudit(tx, actorOf(principal), 'review_link.created', projectId, { releaseId, linkId: created.id, days: input.days, expiresAt: expiresAt.toISOString() });
        return { link: viewOf(created, now), url: reviewUrl(appOrigin, token) };
      });
    } catch (error) {
      return translate(error);
    }
  }

  /** The links of a release, newest first, with their state judged by the database clock. No token, no hash. */
  async function list(principal: UserPrincipal, projectId: string, releaseId: string): Promise<{ links: ReviewLinkView[] }> {
    return db.run(tenant(principal), async (tx) => {
      await authorised(tx, principal, projectId, releaseId);
      const now = await databaseNow(tx);
      const rows = await tx.reviewLink.findMany({ where: { releaseId, projectId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: LIST_LIMIT, select: LINK_SELECT });
      return { links: rows.map((row) => viewOf(row, now)) };
    });
  }

  /** Revokes a link. Idempotent. The person who revokes is the signed-in one; the link is looked up with the release AND the project of the path, so an id from another
      release, project or company finds nothing. An archived project may still have its links revoked (a safety action). */
  async function revoke(principal: UserPrincipal, projectId: string, releaseId: string, linkId: string): Promise<{ link: ReviewLinkView }> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        await authorised(tx, principal, projectId, releaseId);
        checked(linkId);
        const where = { id: linkId, releaseId, projectId };
        const found = await readLink(tx, where);
        if (!found) throw notFound();
        const now = await databaseNow(tx);
        if (found.decidedAt !== null) throw invalid('link', 'already_decided');
        if (found.revokedAt !== null) return { link: viewOf(found, now) };
        const done = await tx.reviewLink.updateMany({ where: { ...where, decidedAt: null, revokedAt: null }, data: { revokedAt: now, revokedById: principal.userId } });
        if (done.count === 1) {
          await recordReviewAudit(tx, actorOf(principal), 'review_link.revoked', projectId, { releaseId, linkId, reason: 'manual', at: now.toISOString() });
        }
        // 0 rows: somebody decided or revoked it between the read and the write; say what it is now
        const current = await readLink(tx, where);
        if (!current) throw notFound();
        if (done.count === 0 && current.decidedAt !== null) throw invalid('link', 'already_decided');
        return { link: viewOf(current, now) };
      });
    } catch (error) {
      return translate(error);
    }
  }

  return { create, list, revoke };
}

export type ReviewLinkService = ReturnType<typeof createReviewLinkService>;
