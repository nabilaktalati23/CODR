import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { describe } from '../auth/principal.js';
import { csrfTokenFor } from '../auth/tokens.js';
import type { Background } from '../http/background.js';
import { parseBody } from '../http/errors.js';
import type { InvitationService } from './service.js';

/* The public side of one-time links. None of these needs a session (the person has none yet); each is protected by the Origin rule,
   a per-IP limit, the unguessable 256-bit token, and the identical «invalid_link» answer for every problem with a link. */

const tokenQuery = z.object({ token: z.string().min(1).max(200) });
const activateBody = z.object({ token: z.string().min(1).max(200), password: z.string().min(1).max(512) }).strict();
const resetRequestBody = z.object({ email: z.string().min(3).max(254) }).strict();
const resetConfirmBody = activateBody;

export async function registerInvitationRoutes(app: FastifyInstance, deps: { service: InvitationService; background: Background }): Promise<void> {
  const { service, background } = deps;
  const kit = app.auth;
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

  // What the page behind the link shows. The token is in the query here only because a GET has no body; the page reads it from the
  // address «#fragment» (never sent over the network) and the API's Referrer-Policy is `no-referrer`.
  app.get('/auth/invitation', limit(30), async (request) => {
    const { token } = parseBody(tokenQuery, request.query);
    return service.describeLink(token);
  });

  app.post('/auth/activate', limit(10), async (request, reply) => {
    const body = parseBody(activateBody, request.body);
    const { principal, token } = await service.activate(body.token, body.password, { userAgent: request.headers['user-agent'], previousToken: request.cookies[kit.cookieName] });
    kit.setSessionCookie(reply, token);
    return describe(principal, csrfTokenFor(token));
  });

  // The answer never depends on the e-mail: same status, same body, same moment. The real work happens afterwards.
  const reset = (area: 'member' | 'platform') => async (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    const body = parseBody(resetRequestBody, request.body);
    background.run(
      () => service.sendReset(body.email, area),
      (error) => request.log.error({ err: error }, 'password reset request failed'),
    );
    return reply.status(202).send({ status: 'accepted' });
  };
  app.post('/auth/password-reset/request', limit(10), reset('member'));
  app.post('/platform/auth/password-reset/request', limit(10), reset('platform'));

  app.post('/auth/password-reset/confirm', limit(10), async (request) => {
    const body = parseBody(resetConfirmBody, request.body);
    await service.confirmReset(body.token, body.password);
    return { status: 'password_changed' };
  });
}
