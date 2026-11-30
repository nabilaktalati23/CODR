import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import type { ReleaseService } from './releaseService.js';
import { parsePublish, parseReleaseCreate, parseReleasePatch } from './releaseValidation.js';

/* Releases (RV-01b): «projects.read» only says «may ask»; who may prepare or publish is decided per project in the service (D-42). */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
  return principal;
}

export async function registerReleaseRoutes(app: FastifyInstance, deps: { service: ReleaseService }): Promise<void> {
  const { service } = deps;
  const read = { preHandler: app.auth.allowed('projects.read') };
  const p = (request: FastifyRequest) => request.params as { id: string; releaseId: string };

  app.get('/projects/:id/releases', read, async (request) => service.list(user(request), p(request).id));
  app.post('/projects/:id/releases', read, async (request, reply) => reply.status(201).send(await service.createDraft(user(request), p(request).id, parseReleaseCreate(request.body))));
  app.get('/projects/:id/releases/:releaseId', read, async (request) => service.get(user(request), p(request).id, p(request).releaseId));
  app.patch('/projects/:id/releases/:releaseId', read, async (request) => service.updateDraft(user(request), p(request).id, p(request).releaseId, parseReleasePatch(request.body)));
  app.delete('/projects/:id/releases/:releaseId', read, async (request) => service.discardDraft(user(request), p(request).id, p(request).releaseId));
  app.post('/projects/:id/releases/:releaseId/publish', read, async (request) => service.publish(user(request), p(request).id, p(request).releaseId, parsePublish(request.body).fileIds));
}
