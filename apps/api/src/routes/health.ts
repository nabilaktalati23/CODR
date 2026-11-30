import type { FastifyPluginAsync } from 'fastify';

/* Liveness only: «the process answers». It reveals nothing about versions, paths or dependencies. A readiness check that
   also asks the database arrives with B2.

   It is the ONE route outside the rate limit (`rateLimit: false` is per route: no other path and no other method is affected; Fastify's automatic HEAD twin of this
   GET route carries the same setting). A platform's health probe must never be answered 429 because somebody else spent the shared budget of the address it
   comes from: that budget (600 a minute for every route that has no limit of its own) is the same one /health used to draw on. The handler touches nothing.

   An unlimited probe must not be able to fill the log either. `logLevel: 'warn'` is per route: the two lines Fastify writes for EVERY request, «incoming request» and
   «request completed» (both `info`), are not written for this route, while a warning or an error raised on it still is. It is deliberately not 'silent', which would hide
   errors too. Every other route and the application's own log are untouched. */
export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', { logLevel: 'warn', config: { rateLimit: false } }, async () => ({ status: 'ok' }));
};
