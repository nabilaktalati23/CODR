import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import type { PlanService } from './service.js';
import { parseDependencies, parseModuleAdd, parseModulePatch, parseMove, parseTaskCreate, parseTaskPatch } from './validation.js';

/* The plan editor and the publication of a plan. The role check here only says «may this role ask at all» (the catalogue of single
   modules: the people who may create projects); WHO may change WHICH project's plan is decided per project in the service (its manager
   or the Owner/Admin), and the project must still be a draft. Unsafe calls need the Origin rule and the CSRF token (auth/plugin.ts). */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
  return principal;
}

export async function registerPlanRoutes(app: FastifyInstance, deps: { service: PlanService }): Promise<void> {
  const { service } = deps;
  const catalogue = { preHandler: app.auth.allowed('projects.create') };
  const read = { preHandler: app.auth.allowed('projects.read') };
  const p = (request: FastifyRequest) => request.params as { id: string; moduleId?: string; taskId?: string };

  app.get('/modules', catalogue, async (request) => service.catalogue(user(request)));

  app.post('/projects/:id/modules', read, async (request, reply) => reply.status(201).send({ plan: await service.addModule(user(request), p(request).id, parseModuleAdd(request.body)) }));
  app.patch('/projects/:id/modules/:moduleId', read, async (request) => ({ plan: await service.updateModule(user(request), p(request).id, p(request).moduleId!, parseModulePatch(request.body)) }));
  app.post('/projects/:id/modules/:moduleId/move', read, async (request) => ({ plan: await service.moveModule(user(request), p(request).id, p(request).moduleId!, parseMove(request.body)) }));
  app.delete('/projects/:id/modules/:moduleId', read, async (request) => ({ plan: await service.removeModule(user(request), p(request).id, p(request).moduleId!) }));

  app.post('/projects/:id/modules/:moduleId/tasks', read, async (request, reply) => reply.status(201).send({ plan: await service.addTask(user(request), p(request).id, p(request).moduleId!, parseTaskCreate(request.body)) }));
  app.patch('/projects/:id/tasks/:taskId', read, async (request) => ({ plan: await service.updateTask(user(request), p(request).id, p(request).taskId!, parseTaskPatch(request.body)) }));
  app.post('/projects/:id/tasks/:taskId/move', read, async (request) => ({ plan: await service.moveTask(user(request), p(request).id, p(request).taskId!, parseMove(request.body)) }));
  app.delete('/projects/:id/tasks/:taskId', read, async (request) => ({ plan: await service.removeTask(user(request), p(request).id, p(request).taskId!) }));
  app.put('/projects/:id/tasks/:taskId/dependencies', read, async (request) => ({ plan: await service.setDependencies(user(request), p(request).id, p(request).taskId!, parseDependencies(request.body)) }));

  app.get('/projects/:id/publish-check', read, async (request) => ({ check: await service.check(user(request), p(request).id) }));
  app.post('/projects/:id/publish', read, async (request) => service.publish(user(request), p(request).id));
}
