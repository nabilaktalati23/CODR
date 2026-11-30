import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/database.js';
import { ApiHttpError, parseBody } from '../http/errors.js';
import type { InvitationService } from '../invitations/service.js';
import { WindowCounter } from '../invitations/limits.js';
import { changeStatus, createCompany, getCompany, listAudit, listCompanies, overview, updateCompany } from './companies.js';
import { parseCreate, parsePatch, parseStatus } from './validation.js';

/* Platform administrator API. Every route is guarded twice: a valid session, and the policy action (`platform.*`), which no company
   role has. Writes also need the Origin + CSRF token (see auth/plugin.ts). */

const auditQuery = z.object({
  companyId: z.string().max(64).optional(),
  action: z.string().min(1).max(80).optional(),
  before: z.string().regex(/^\d{1,18}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

function adminId(request: FastifyRequest): string {
  const principal = request.principal;
  if (principal?.kind !== 'platform_admin') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard; defence in depth
  return principal.adminId;
}

export async function registerPlatformRoutes(app: FastifyInstance, deps: { db: Database; now: () => Date; invitations: InvitationService }): Promise<void> {
  const { db, now, invitations } = deps;
  const resendLimiter = new WindowCounter({ max: 1, windowMs: 60_000 }); // one resend a minute per company: no mail-bombing an Owner
  const read = { preHandler: app.auth.allowed('platform.companies.read') };
  const write = { preHandler: app.auth.allowed('platform.companies.manage') };
  const id = (request: FastifyRequest) => (request.params as { id: string }).id;

  app.get('/platform/overview', read, async (request) => overview(db, adminId(request), now()));
  app.get('/platform/companies', read, async (request) => ({ companies: await listCompanies(db, adminId(request)) }));
  app.get('/platform/companies/:id', read, async (request) => ({ company: await getCompany(db, adminId(request), id(request)) }));

  app.post('/platform/companies', write, async (request, reply) => {
    const input = parseCreate(request.body);
    const admin = adminId(request);
    const company = await createCompany(db, admin, input);
    // The company exists now. If the invitation cannot be sent, say so (delivered:false) instead of failing the whole request: the
    // administrator can resend it.
    const invitation = await invitations.issueOwnerActivation(admin, company.id).catch((error: unknown) => {
      request.log.error({ err: error }, 'owner invitation failed');
      return { sentTo: input.ownerEmail, expiresAt: null, delivered: false };
    });
    return reply.status(201).send({ company, invitation });
  });

  app.patch('/platform/companies/:id', write, async (request) => {
    const body = request.body;
    return { company: await updateCompany(db, adminId(request), id(request), (current) => parsePatch(body, current)) };
  });

  app.post('/platform/companies/:id/resend-invitation', write, async (request) => {
    const companyId = id(request);
    // only an attempt that really sends a message counts against the one-a-minute limit
    return { invitation: await invitations.issueOwnerActivation(adminId(request), companyId, () => resendLimiter.hit(companyId)) };
  });

  app.post('/platform/companies/:id/status', write, async (request) => {
    const next = parseStatus(request.body);
    return { company: await changeStatus(db, adminId(request), id(request), next, now()) };
  });

  app.get('/platform/audit', { preHandler: app.auth.allowed('platform.audit.read') }, async (request) => {
    const query = parseBody(auditQuery, request.query);
    return listAudit(db, adminId(request), query);
  });
}
