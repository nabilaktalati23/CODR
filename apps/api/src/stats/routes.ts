import type { FastifyInstance } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import { PERIODS, type Period, type StatsService } from './service.js';

/* The overview numbers of the company workspace. Who sees which projects is decided in the service (D-17), exactly as for the lists. */
export async function registerStatsRoutes(app: FastifyInstance, deps: { service: StatsService }): Promise<void> {
  app.get('/overview', { preHandler: app.auth.allowed('projects.read') }, async (request) => {
    const principal = request.principal;
    if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
    return deps.service.overview(principal);
  });

  app.get('/overview/approvals', { preHandler: app.auth.allowed('projects.read') }, async (request) => {
    const principal = request.principal;
    if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
    const period = (request.query as { period?: string }).period ?? 'week';
    if (!(PERIODS as readonly string[]).includes(period)) throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'period', code: 'invalid_enum_value' }] });
    return deps.service.approvals(principal, period as Period);
  });
}
