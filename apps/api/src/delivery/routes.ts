import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import type { DeliveryService } from './service.js';
import { parseItemCreate, parseItemPatch } from './validation.js';

/* «Teslimat Merkezi»: a project's delivery checklist and its readiness. «projects.read» only says «may ask»; who may change an item is decided
   per project in the service. Unsafe calls also need the Origin rule and the CSRF token. */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
  return principal;
}

export async function registerDeliveryRoutes(app: FastifyInstance, deps: { service: DeliveryService }): Promise<void> {
  const { service } = deps;
  const read = { preHandler: app.auth.allowed('projects.read') };
  const p = (request: FastifyRequest) => request.params as { id: string; itemId: string };

  app.get('/projects/:id/delivery', read, async (request) => service.get(user(request), p(request).id));
  app.post('/projects/:id/delivery/items', read, async (request, reply) => reply.status(201).send(await service.add(user(request), p(request).id, parseItemCreate(request.body))));
  app.patch('/projects/:id/delivery/items/:itemId', read, async (request) => service.update(user(request), p(request).id, p(request).itemId, parseItemPatch(request.body)));
  app.delete('/projects/:id/delivery/items/:itemId', read, async (request) => service.remove(user(request), p(request).id, p(request).itemId));
}
