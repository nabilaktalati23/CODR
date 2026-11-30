import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import type { TaskService } from './service.js';
import { parseMoveInput } from './validation.js';

/* The tasks of a published plan as a board, and the moves between states. «projects.read» only says «may ask»: whether the project is
   visible, who may make which move, and whether the board is open are decided per project and per task in the service.
   Unsafe calls need the Origin rule and the CSRF token (auth/plugin.ts). */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
  return principal;
}

export async function registerTaskRoutes(app: FastifyInstance, deps: { service: TaskService }): Promise<void> {
  const { service } = deps;
  const read = { preHandler: app.auth.allowed('projects.read') };
  const p = (request: FastifyRequest) => request.params as { id: string; taskId: string };

  app.get('/projects/:id/tasks', read, async (request) => ({ board: await service.board(user(request), p(request).id) }));
  app.post('/projects/:id/tasks/:taskId/status', read, async (request) => ({ board: await service.move(user(request), p(request).id, p(request).taskId, parseMoveInput(request.body)) }));
}
