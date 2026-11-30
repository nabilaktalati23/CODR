import { z } from 'zod';
import { ApiHttpError } from '../http/errors.js';
import { fail, shape, UUID } from '../projects/validation.js';

/* Client review links, team API (RC-2, docs/CLIENT_REVIEW_PLAN.md §3.3). zod checks the SHAPE (no unknown key), then the VALUES are checked by hand like everywhere else.
   - The duration is 3, 7 or 14 days (D-06) and 7 when nothing is sent. The 30-day maximum is the database's own limit, never a choice of the caller.
   - A request says nothing about WHO acts or WHEN: the actor is the signed-in person and every time is the database clock. So no body carries such a field, and an
     unknown key (`revokedById`, `expiresAt`, `token` …) is refused instead of ignored.
   - A malformed id in the path answers exactly like an unknown one (404, one text): the caller never learns which of the two it was. */

export const REVIEW_DAYS = [3, 7, 14] as const;
export type ReviewDays = (typeof REVIEW_DAYS)[number];
export const DEFAULT_REVIEW_DAYS: ReviewDays = 7;
export type ReviewLinkCreateInput = { days: ReviewDays };

const isReviewDays = (value: number): value is ReviewDays => (REVIEW_DAYS as readonly number[]).includes(value);

// an empty body (a browser client may send none) is the same as «{}»; `null` and every other type are refused by the shape
const bodyOf = (body: unknown): unknown => (body === undefined ? {} : body);

const createShape = z.object({ days: z.number().optional() }).strict();
const revokeShape = z.object({}).strict();

export function parseReviewLinkCreate(body: unknown): ReviewLinkCreateInput {
  const input = shape(createShape, bodyOf(body));
  const days = input.days ?? DEFAULT_REVIEW_DAYS;
  if (!isReviewDays(days)) return fail([{ field: 'days', code: 'invalid_days' }]);
  return { days };
}

/** Revoking takes no body: the person is the session's, the time is the database's, the link is the one in the path. */
export function parseReviewLinkRevoke(body: unknown): void {
  shape(revokeShape, bodyOf(body));
}

const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw notFound();
  return value;
};
const paramsOf = (params: unknown): Record<string, unknown> => (typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {});

/** `/projects/:id/releases/:releaseId/review-links` */
export function parseReviewLinkReleasePath(params: unknown): { projectId: string; releaseId: string } {
  const p = paramsOf(params);
  return { projectId: uuid(p.id), releaseId: uuid(p.releaseId) };
}

/** `/projects/:id/releases/:releaseId/review-links/:linkId/…` */
export function parseReviewLinkPath(params: unknown): { projectId: string; releaseId: string; linkId: string } {
  const p = paramsOf(params);
  return { ...parseReviewLinkReleasePath(p), linkId: uuid(p.linkId) };
}
