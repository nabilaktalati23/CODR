import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import type { ReviewLinkService } from './reviewLinkService.js';
import { parseReviewLinkCreate, parseReviewLinkPath, parseReviewLinkReleasePath, parseReviewLinkRevoke } from './reviewLinkValidation.js';

/* Client review links, team API (RC-2, docs/CLIENT_REVIEW_PLAN.md §3.3). «projects.read» only says «may ask»: who may create, revoke or even see the links of a release is decided
   in the service, project by project (the Owner/Admin, or the project's own manager). Unsafe calls also need the Origin rule and the CSRF token (auth/plugin.ts).
   - The ids of the path and the body are checked before the service is called; nothing the person sends decides WHO acts or WHEN.
   - Every answer is `Cache-Control: no-store` (also set for the whole API in app.ts; said again here because the creation answer holds the link, shown ONCE).
   - Only the answer to the creation carries the link and its token. A list and a revocation never do. */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
  return principal;
}
const noStore = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store');

export async function registerReviewLinkRoutes(app: FastifyInstance, deps: { service: ReviewLinkService }): Promise<void> {
  const { service } = deps;
  const guard = { preHandler: app.auth.allowed('projects.read') };
  const base = '/projects/:id/releases/:releaseId/review-links';

  app.post(base, guard, async (request, reply) => {
    const { projectId, releaseId } = parseReviewLinkReleasePath(request.params);
    const input = parseReviewLinkCreate(request.body);
    const created = await service.create(user(request), projectId, releaseId, input);
    return noStore(reply).status(201).send(created);
  });

  app.get(base, guard, async (request, reply) => {
    const { projectId, releaseId } = parseReviewLinkReleasePath(request.params);
    return noStore(reply).send(await service.list(user(request), projectId, releaseId));
  });

  app.post(`${base}/:linkId/revoke`, guard, async (request, reply) => {
    const { projectId, releaseId, linkId } = parseReviewLinkPath(request.params);
    parseReviewLinkRevoke(request.body);
    return noStore(reply).send(await service.revoke(user(request), projectId, releaseId, linkId));
  });
}
