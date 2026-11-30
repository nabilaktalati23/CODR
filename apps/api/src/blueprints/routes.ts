import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiHttpError } from '../http/errors.js';
import type { BlueprintService } from './service.js';

/* The Blueprint catalogue and the plan of a project. Reading the catalogue is for the people who may create projects (Owner/Admin and
   PM); the plan of a project is for anybody who may SEE that project. Applying a Blueprint needs the project's manager or the Owner/Admin
   (decided per project in the service). Unsafe calls also need the Origin rule and the CSRF token (auth/plugin.ts). */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
  return principal;
}

const applyBody = z.object({ blueprintKey: z.string().min(1).max(40) }).strict();

export async function registerBlueprintRoutes(app: FastifyInstance, deps: { service: BlueprintService }): Promise<void> {
  const { service } = deps;
  const catalogue = { preHandler: app.auth.allowed('projects.create') };
  const read = { preHandler: app.auth.allowed('projects.read') };
  const params = (request: FastifyRequest) => request.params as { id: string; key: string };

  app.get('/blueprints', catalogue, async (request) => service.list(user(request)));
  app.get('/blueprints/:key', catalogue, async (request) => ({ blueprint: service.get(user(request), params(request).key) }));
  app.get('/projects/:id/plan', read, async (request) => ({ plan: await service.plan(user(request), params(request).id) }));
  app.post('/projects/:id/blueprint', read, async (request, reply) => {
    const parsed = applyBody.safeParse(request.body);
    if (!parsed.success) {
      throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', code: i.code })) });
    }
    return reply.status(201).send({ plan: await service.apply(user(request), params(request).id, parsed.data.blueprintKey) });
  });
}
