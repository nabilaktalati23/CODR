import { createHash } from 'node:crypto';
import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { checkPasswordPolicy, type PasswordService } from '../auth/password.js';
import type { Principal } from '../auth/principal.js';
import { authenticate, createSession, revokeByToken } from '../auth/sessions.js';
import { hashToken, isWellFormedToken, newToken } from '../auth/tokens.js';
import type { Mailer } from '../mail/mailer.js';
import { activationMail, memberInviteMail, resetMail, type Language } from '../mail/templates.js';
import { WindowCounter } from './limits.js';

/* One-time links: first activation, member invitation, password reset. The rules:
   - A link carries a random 256-bit token; only its SHA-256 is stored (the link itself exists ONLY in the e-mail).
   - It is valid until `expiresAt`, and works ONCE — enforced atomically in the database (two simultaneous uses: one wins).
   - Every way a link can be wrong (malformed, unknown, expired, already used, wrong kind) gives the SAME answer.
   - Sending a newer link cancels the older ones.
   - No e-mail ever contains a password. The link opens a page that lets the person choose one. */

export type InviteDeps = { db: Database; config: Config; mailer: Mailer; passwords: PasswordService; now: () => Date; resetLimiter?: WindowCounter };
export type Delivery = { sentTo: string; expiresAt: string; delivered: boolean };
export type LinkInfo = { purpose: 'activation' | 'member_invite' | 'password_reset'; kind: 'member' | 'platform_admin'; name: string; email: string; company: { name: string } | null; language: Language };

const INVALID = () => new ApiHttpError(400, 'invalid_link', 'This link is not valid or has expired.');
const UNAVAILABLE = () => new ApiHttpError(403, 'company_unavailable', 'This company account is not available. Contact your administrator.');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex');

export function createInvitationService(deps: InviteDeps) {
  const { db, config, mailer, passwords, now } = deps;
  const resetLimiter = deps.resetLimiter ?? new WindowCounter({ max: 3, windowMs: 60 * 60_000 });
  const settings = { sessionIdleMinutes: config.sessionIdleMinutes, sessionMaxHours: config.sessionMaxHours };
  const link = (page: 'activate' | 'reset-password', token: string) => `${config.appOrigin}/${page}#token=${token}`; // after «#»: never sent to a server, never in a Referer

  /** The invitation row for a presented token, or null for EVERY kind of problem. */
  async function findValid(token: unknown) {
    if (!isWellFormedToken(token)) return null;
    const invitation = await db.run({ scope: 'auth', tokenHash: hashToken(token) }, (tx) => tx.invitation.findFirst());
    if (!invitation || invitation.usedAt || invitation.expiresAt <= now()) return null;
    return invitation;
  }

  async function deliver(audit: { actorKind: 'platform_admin' | 'user' | 'system'; actorId: string | null; companyId: string | null; purpose: string }, send: () => Promise<void>, ctx: Parameters<Database['run']>[0]): Promise<boolean> {
    let delivered = true;
    try {
      await send();
    } catch {
      delivered = false;
    }
    await db.run(ctx, (tx) =>
      tx.auditLog.create({
        data: { actorKind: audit.actorKind, actorId: audit.actorId, companyId: audit.companyId, action: delivered ? 'invitation.sent' : 'invitation.delivery_failed', targetKind: 'invitation', details: { purpose: audit.purpose } },
        select: { id: true },
      }),
    );
    return delivered;
  }

  /** Platform administrator: (re)send the activation link of a company's first Owner/Admin. */
  /** `permit` is asked only AFTER every check passed, right before a message would be sent: a refused attempt must not use up the allowance. */
  async function issueOwnerActivation(adminId: string, companyId: string, permit?: () => boolean): Promise<Delivery> {
    if (!UUID.test(companyId)) throw new ApiHttpError(404, 'not_found', 'Not found.');
    const at = now();
    const ctx = { scope: 'platform', adminId } as const;
    const issued = await db.run(ctx, async (tx) => {
      const company = await tx.company.findUnique({ where: { id: companyId } });
      if (!company) throw new ApiHttpError(404, 'not_found', 'Not found.');
      const owner = await tx.user.findFirst({ where: { companyId, role: 'owner' } });
      if (!owner) throw new ApiHttpError(404, 'not_found', 'Not found.');
      if (owner.state !== 'invited') throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'owner', code: 'already_active' }] });
      if (company.status !== 'active') throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'status', code: 'company_not_active' }] });

      if (permit && !permit()) throw new ApiHttpError(429, 'too_many_attempts', 'Wait a minute before sending it again.', { headers: { 'Retry-After': '60' } });
      await tx.invitation.updateMany({ where: { userId: owner.id, purpose: 'activation', usedAt: null }, data: { usedAt: at } }); // older links stop working
      const { token, hash } = newToken();
      const expiresAt = new Date(at.getTime() + config.inviteTtlHours * 3_600_000);
      await tx.invitation.create({ data: { tokenHash: hash, purpose: 'activation', companyId, userId: owner.id, createdAt: at, expiresAt }, select: { id: true } });
      return { token, expiresAt, company, owner };
    });

    const delivered = await deliver(
      { actorKind: 'platform_admin', actorId: adminId, companyId, purpose: 'activation' },
      () => mailer.send(activationMail(issued.company.language, issued.owner.email, { name: issued.owner.name, company: issued.company.name, link: link('activate', issued.token), ttlHours: config.inviteTtlHours })),
      ctx,
    );
    return { sentTo: issued.owner.email, expiresAt: issued.expiresAt.toISOString(), delivered };
  }

  /** A company's Owner/Admin: (re)send the one-time link of an invited PM / developer. Only the people still waiting for it, only in the
      caller's own company (row-level security makes anybody else's member «not found»), only while the company is active. */
  async function issueMemberInvitation(actor: { userId: string; companyId: string; name: string }, memberId: string, permit?: () => boolean): Promise<Delivery> {
    if (!UUID.test(memberId)) throw new ApiHttpError(404, 'not_found', 'Not found.');
    const at = now();
    const ctx = { scope: 'tenant', companyId: actor.companyId } as const;
    const issued = await db.run(ctx, async (tx) => {
      const member = await tx.user.findFirst({ where: { id: memberId } });
      if (!member || member.role === 'owner') throw new ApiHttpError(404, 'not_found', 'Not found.');
      const company = await tx.company.findFirst();
      if (!company) throw new ApiHttpError(404, 'not_found', 'Not found.');
      if (member.state !== 'invited') throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'member', code: 'already_active' }] });
      if (company.status !== 'active') throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'status', code: 'company_not_active' }] });

      if (permit && !permit()) throw new ApiHttpError(429, 'too_many_attempts', 'Wait a minute before sending it again.', { headers: { 'Retry-After': '60' } });
      await tx.invitation.updateMany({ where: { userId: member.id, purpose: 'member_invite', usedAt: null }, data: { usedAt: at } }); // older links stop working
      const { token, hash } = newToken();
      const expiresAt = new Date(at.getTime() + config.inviteTtlHours * 3_600_000);
      await tx.invitation.create({ data: { tokenHash: hash, purpose: 'member_invite', companyId: actor.companyId, userId: member.id, createdAt: at, expiresAt }, select: { id: true } });
      return { token, expiresAt, company, member };
    });

    const delivered = await deliver(
      { actorKind: 'user', actorId: actor.userId, companyId: actor.companyId, purpose: 'member_invite' },
      () => mailer.send(memberInviteMail(issued.company.language, issued.member.email, { name: issued.member.name, company: issued.company.name, inviter: actor.name, role: issued.member.role === 'developer' ? 'developer' : 'pm', link: link('activate', issued.token), ttlHours: config.inviteTtlHours })),
      ctx,
    );
    return { sentTo: issued.member.email, expiresAt: issued.expiresAt.toISOString(), delivered };
  }

  /** What the page behind a link needs to show («Hello Ayşe, choose a password for Atlas»). Only the holder of the token can ask. */
  async function describeLink(token: unknown): Promise<LinkInfo> {
    const invitation = await findValid(token);
    if (!invitation) throw INVALID();
    if (invitation.userId && invitation.companyId) {
      const found = await db.run({ scope: 'tenant', companyId: invitation.companyId }, async (tx) => ({ user: await tx.user.findFirst({ where: { id: invitation.userId! } }), company: await tx.company.findFirst() }));
      if (!found.user || !found.company || !suitable(invitation.purpose, found.user.state)) throw INVALID();
      if (found.company.status !== 'active') throw UNAVAILABLE();
      return { purpose: invitation.purpose, kind: 'member', name: found.user.name, email: found.user.email, company: { name: found.company.name }, language: found.company.language };
    }
    if (invitation.platformAdminId) {
      const admin = await db.run({ scope: 'platform', adminId: invitation.platformAdminId }, (tx) => tx.platformAdmin.findFirst());
      if (!admin || !suitable(invitation.purpose, admin.state)) throw INVALID();
      return { purpose: invitation.purpose, kind: 'platform_admin', name: admin.name, email: admin.email, company: null, language: 'en' };
    }
    throw INVALID();
  }

  /** An activation link needs an account that is still waiting; a reset link needs one that is active. */
  function suitable(purpose: string, state: string): boolean {
    return purpose === 'password_reset' ? state === 'active' : state === 'invited';
  }

  function checkNewPassword(password: string, who: { email: string; name: string }): void {
    const issues = checkPasswordPolicy(password, who);
    if (issues.length > 0) throw new ApiHttpError(400, 'validation_failed', 'The password does not meet the rules.', { fields: issues.map((code) => ({ field: 'password', code })) });
  }

  /** The person chose a password from an activation / member-invitation link: the account becomes active and they are signed in. */
  async function activate(token: unknown, password: string, meta: { userAgent?: string | undefined; previousToken?: string | undefined }): Promise<{ principal: Principal; token: string }> {
    const invitation = await findValid(token);
    if (!invitation || !invitation.userId || !invitation.companyId || (invitation.purpose !== 'activation' && invitation.purpose !== 'member_invite')) throw INVALID();
    const { userId, companyId } = invitation;
    const tenant = { scope: 'tenant', companyId } as const;

    const found = await db.run(tenant, async (tx) => ({ user: await tx.user.findFirst({ where: { id: userId } }), company: await tx.company.findFirst() }));
    if (!found.user || !found.company || found.user.state !== 'invited') throw INVALID();
    if (found.company.status !== 'active') throw UNAVAILABLE();
    checkNewPassword(password, found.user); // before the (expensive) hash and before the link is spent: a weak password can be retried
    const hash = await passwords.hash(password);

    const at = now();
    await db.run(tenant, async (tx) => {
      const spent = await tx.invitation.updateMany({ where: { id: invitation.id, usedAt: null }, data: { usedAt: at } });
      if (spent.count !== 1) throw INVALID(); // somebody used it a moment ago: exactly one wins
      await tx.invitation.updateMany({ where: { userId, usedAt: null, purpose: { in: ['activation', 'member_invite'] } }, data: { usedAt: at } });
      await tx.user.update({ where: { id: userId }, data: { passwordHash: hash, state: 'active', lastLoginAt: at }, select: { id: true } });
      await tx.auditLog.create({ data: { actorKind: 'user', actorId: userId, companyId, action: 'auth.activated', details: { purpose: invitation.purpose } }, select: { id: true } });
    });

    await revokeByToken(db, meta.previousToken, at);
    const sessionToken = await createSession(db, { kind: 'user', userId, companyId }, settings, meta, at);
    const principal = await authenticate(db, sessionToken, settings, at);
    if (!principal) throw new ApiHttpError(500, 'internal_error', 'Something went wrong on our side.');
    return { principal, token: sessionToken };
  }

  /** «I forgot my password». The caller answers immediately and identically; this runs afterwards, so neither the answer nor its
      timing says whether the address exists. Only an ACTIVE account of an ACTIVE company gets a link; at most 3 per hour per address. */
  async function sendReset(email: string, area: 'member' | 'platform'): Promise<void> {
    const address = email.trim().toLowerCase();
    if (!resetLimiter.hit(`${area}:${fingerprint(address)}`)) return;
    const at = now();
    const expiresAt = new Date(at.getTime() + config.resetTtlMinutes * 60_000);
    const { token, hash } = newToken();

    if (area === 'member') {
      const user = await db.run({ scope: 'auth', email: address }, (tx) => tx.user.findFirst());
      if (!user || user.state !== 'active') return;
      const tenant = { scope: 'tenant', companyId: user.companyId } as const;
      const company = await db.run(tenant, async (tx) => {
        const current = await tx.company.findFirst();
        if (!current || current.status !== 'active') return null;
        await tx.invitation.updateMany({ where: { userId: user.id, purpose: 'password_reset', usedAt: null }, data: { usedAt: at } });
        await tx.invitation.create({ data: { tokenHash: hash, purpose: 'password_reset', companyId: user.companyId, userId: user.id, createdAt: at, expiresAt }, select: { id: true } });
        await tx.auditLog.create({ data: { actorKind: 'user', actorId: user.id, companyId: user.companyId, action: 'auth.password_reset_requested' }, select: { id: true } });
        return current;
      });
      if (!company) return;
      await deliver({ actorKind: 'user', actorId: user.id, companyId: user.companyId, purpose: 'password_reset' }, () => mailer.send(resetMail(company.language, user.email, { name: user.name, link: link('reset-password', token), ttlMinutes: config.resetTtlMinutes })), tenant);
      return;
    }

    const admin = await db.run({ scope: 'auth', email: address }, (tx) => tx.platformAdmin.findFirst());
    if (!admin || admin.state !== 'active') return;
    const ctx = { scope: 'platform', adminId: admin.id } as const;
    await db.run(ctx, async (tx) => {
      await tx.invitation.updateMany({ where: { platformAdminId: admin.id, purpose: 'password_reset', usedAt: null }, data: { usedAt: at } });
      await tx.invitation.create({ data: { tokenHash: hash, purpose: 'password_reset', platformAdminId: admin.id, createdAt: at, expiresAt }, select: { id: true } });
      await tx.auditLog.create({ data: { actorKind: 'platform_admin', actorId: admin.id, action: 'auth.password_reset_requested' }, select: { id: true } });
    });
    await deliver({ actorKind: 'platform_admin', actorId: admin.id, companyId: null, purpose: 'password_reset' }, () => mailer.send(resetMail('en', admin.email, { name: admin.name, link: link('reset-password', token), ttlMinutes: config.resetTtlMinutes })), ctx);
  }

  /** The person chose a new password from a reset link: it is set, EVERY session of theirs ends, and they sign in again by hand. */
  async function confirmReset(token: unknown, password: string): Promise<void> {
    const invitation = await findValid(token);
    if (!invitation || invitation.purpose !== 'password_reset') throw INVALID();
    const at = now();

    if (invitation.userId && invitation.companyId) {
      const { userId, companyId } = invitation;
      const tenant = { scope: 'tenant', companyId } as const;
      const found = await db.run(tenant, async (tx) => ({ user: await tx.user.findFirst({ where: { id: userId } }), company: await tx.company.findFirst() }));
      if (!found.user || !found.company || found.user.state !== 'active') throw INVALID();
      if (found.company.status !== 'active') throw UNAVAILABLE();
      checkNewPassword(password, found.user);
      const hash = await passwords.hash(password);
      await db.run(tenant, async (tx) => {
        const spent = await tx.invitation.updateMany({ where: { id: invitation.id, usedAt: null }, data: { usedAt: at } });
        if (spent.count !== 1) throw INVALID();
        await tx.invitation.updateMany({ where: { userId, usedAt: null, purpose: 'password_reset' }, data: { usedAt: at } });
        await tx.user.update({ where: { id: userId }, data: { passwordHash: hash }, select: { id: true } });
        await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: at } });
        await tx.auditLog.create({ data: { actorKind: 'user', actorId: userId, companyId, action: 'auth.password_reset' }, select: { id: true } });
      });
      return;
    }

    if (invitation.platformAdminId) {
      const adminId = invitation.platformAdminId;
      const ctx = { scope: 'platform', adminId } as const;
      const admin = await db.run(ctx, (tx) => tx.platformAdmin.findFirst());
      if (!admin || admin.state !== 'active') throw INVALID();
      checkNewPassword(password, admin);
      const hash = await passwords.hash(password);
      await db.run(ctx, async (tx) => {
        const spent = await tx.invitation.updateMany({ where: { id: invitation.id, usedAt: null }, data: { usedAt: at } });
        if (spent.count !== 1) throw INVALID();
        await tx.invitation.updateMany({ where: { platformAdminId: adminId, usedAt: null, purpose: 'password_reset' }, data: { usedAt: at } });
        await tx.platformAdmin.update({ where: { id: adminId }, data: { passwordHash: hash }, select: { id: true } });
        await tx.session.updateMany({ where: { platformAdminId: adminId, revokedAt: null }, data: { revokedAt: at } });
        await tx.auditLog.create({ data: { actorKind: 'platform_admin', actorId: adminId, action: 'auth.password_reset' }, select: { id: true } });
      });
      return;
    }
    throw INVALID();
  }

  return { issueOwnerActivation, issueMemberInvitation, describeLink, activate, sendReset, confirmReset };
}

export type InvitationService = ReturnType<typeof createInvitationService>;
