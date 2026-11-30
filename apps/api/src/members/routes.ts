import type { FastifyInstance, FastifyRequest } from 'fastify';
import { WindowCounter } from '../invitations/limits.js';
import { ApiHttpError } from '../http/errors.js';
import type { MemberService } from './service.js';
import { parseInvite } from './validation.js';

/* The company's people. Reading is for the Owner/Admin and PMs (who build project teams); a developer sees the team of their own projects through the project, not
   this list (D-44). Inviting, resending and disabling are for the Owner/Admin only
   (the role check is `members.invite` / `members.disable` in auth/policy.ts, and every unsafe call also needs the Origin rule and the
   CSRF token). A platform administrator has no business here: they see companies, never the people inside. */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard; defence in depth
  return principal;
}

export async function registerMemberRoutes(app: FastifyInstance, deps: { service: MemberService }): Promise<void> {
  const { service } = deps;
  const resendLimiter = new WindowCounter({ max: 1, windowMs: 60_000 }); // one resend a minute per member: no mail-bombing someone
  const read = { preHandler: app.auth.allowed('members.list') };
  const invite = { preHandler: app.auth.allowed('members.invite') };
  const manage = { preHandler: app.auth.allowed('members.disable') };
  const id = (request: FastifyRequest) => (request.params as { id: string }).id;

  app.get('/members', read, async (request) => service.list(user(request)));

  app.post('/members', invite, async (request, reply) => {
    const result = await service.invite(user(request), parseInvite(request.body));
    return reply.status(201).send(result);
  });

  app.post('/members/:id/resend-invitation', invite, async (request) => {
    const memberId = id(request);
    // only an attempt that really sends a message counts against the one-a-minute limit
    return { invitation: await service.resend(user(request), memberId, () => resendLimiter.hit(`${user(request).company.id}:${memberId}`)) };
  });

  app.post('/members/:id/disable', manage, async (request) => ({ member: await service.setDisabled(user(request), id(request), true) }));
  app.post('/members/:id/enable', manage, async (request) => ({ member: await service.setDisabled(user(request), id(request), false) }));
}
