import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import type { ProjectService } from './service.js';
import { parseClientCreate, parseClientPatch, parseMemberAdd, parseProjectCreate, parseProjectPatch, parseStatusFilter } from './validation.js';

/* Clients and projects of the signed-in person's own company. The role check here only says «may this role ask at all»; WHICH project a
   person sees and whether they may change it is decided per project in the service. Every unsafe call also needs the Origin rule and the
   CSRF token (auth/plugin.ts). A platform administrator has no business here: they see companies, never what happens inside. */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard; defence in depth
  return principal;
}

export async function registerProjectRoutes(app: FastifyInstance, deps: { service: ProjectService }): Promise<void> {
  const { service } = deps;
  const readClients = { preHandler: app.auth.allowed('clients.read') };
  const manageClients = { preHandler: app.auth.allowed('clients.manage') };
  const read = { preHandler: app.auth.allowed('projects.read') };
  const create = { preHandler: app.auth.allowed('projects.create') };
  const params = (request: FastifyRequest) => request.params as { id: string; userId?: string };

  app.get('/clients', readClients, async (request) => service.listClients(user(request)));
  app.post('/clients', manageClients, async (request, reply) => reply.status(201).send({ client: await service.createClient(user(request), parseClientCreate(request.body)) }));
  app.patch('/clients/:id', manageClients, async (request) => ({ client: await service.updateClient(user(request), params(request).id, parseClientPatch(request.body)) }));

  app.get('/projects', read, async (request) => service.list(user(request), parseStatusFilter(request.query)));
  app.post('/projects', create, async (request, reply) => reply.status(201).send({ project: await service.create(user(request), parseProjectCreate(request.body)) }));
  app.get('/projects/:id', read, async (request) => ({ project: await service.get(user(request), params(request).id) }));
  // changing a project is for its manager or the Owner/Admin: the service decides, per project
  app.patch('/projects/:id', read, async (request) => ({ project: await service.update(user(request), params(request).id, parseProjectPatch(request.body)) }));
  app.post('/projects/:id/archive', read, async (request) => ({ project: await service.setArchived(user(request), params(request).id, true) }));
  app.post('/projects/:id/reopen', read, async (request) => ({ project: await service.setArchived(user(request), params(request).id, false) }));
  app.post('/projects/:id/members', read, async (request, reply) => reply.status(201).send({ project: await service.addMember(user(request), params(request).id, parseMemberAdd(request.body).userId) }));
  app.delete('/projects/:id/members/:userId', read, async (request) => ({ project: await service.removeMember(user(request), params(request).id, params(request).userId ?? '') }));
}
