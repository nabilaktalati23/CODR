import { createHash } from 'node:crypto';
import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { checkPasswordPolicy, type PasswordService } from './password.js';
import type { Principal } from './principal.js';
import { authenticate, createSession, revokeAllForPlatformAdmin, revokeAllForUser, revokeByToken } from './sessions.js';
import type { LoginThrottle } from './throttle.js';

/* Login, logout, password change. The rules that make it hard to attack:
   - ONE answer for every login failure (unknown e-mail, wrong password, account not activated, disabled): «invalid_credentials».
   - The password hash is verified EVEN when the e-mail is unknown (against a dummy hash), so the time taken does not tell.
   - A company that is frozen is revealed only AFTER the right password was given (it is no secret to its own staff).
   - A new session id is issued at every login; a cookie presented at login is revoked (no session fixation).
   - Nothing about the attempt except a reason code goes into the audit log: no e-mail, no password, no IP. */

export type AuthDeps = { db: Database; config: Config; passwords: PasswordService; throttle: LoginThrottle; now: () => Date };
export type LoginMeta = { ip: string; userAgent?: string | undefined; previousToken?: string | undefined };
export type LoginResult = { principal: Principal; token: string };

const WRONG = () => new ApiHttpError(401, 'invalid_credentials', 'E-mail or password is wrong.');
const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex');

export function createAuthService(deps: AuthDeps) {
  const { db, config, passwords, throttle, now } = deps;
  const settings = { sessionIdleMinutes: config.sessionIdleMinutes, sessionMaxHours: config.sessionMaxHours };

  function guard(key: string): void {
    const state = throttle.check(key);
    if (!state.allowed) {
      throw new ApiHttpError(429, 'too_many_attempts', 'Too many failed attempts. Try again later.', { headers: { 'Retry-After': String(state.retryAfterSeconds) } });
    }
  }

  async function failedAudit(area: 'member' | 'platform' | 'unified', reason = 'invalid_credentials'): Promise<void> {
    // `createMany`: a plain INSERT with no RETURNING (the `auth` scope may append company-less entries but not read them back).
    await db.run({ scope: 'auth' }, (tx) => tx.auditLog.createMany({ data: [{ actorKind: 'system', action: 'auth.login_failed', details: { area, reason } }] }));
  }

  async function loginMember(email: string, password: string, meta: LoginMeta): Promise<LoginResult> {
    const address = email.trim().toLowerCase();
    const key = `member:${fingerprint(address)}:${meta.ip}`;
    guard(key);

    const user = await db.run({ scope: 'auth', email: address }, (tx) => tx.user.findFirst());
    const stored = user?.passwordHash ?? passwords.dummyHash; // always do the expensive check, found or not
    const passwordOk = await passwords.verify(stored, password);
    if (!user || !passwordOk || user.state !== 'active' || !user.passwordHash) {
      throttle.failure(key);
      await failedAudit('member');
      throw WRONG();
    }

    const tenant = { scope: 'tenant', companyId: user.companyId } as const;
    const company = await db.run(tenant, (tx) => tx.company.findFirst());
    if (!company || company.status !== 'active') {
      await db.run(tenant, (tx) => tx.auditLog.create({ data: { actorKind: 'user', actorId: user.id, companyId: user.companyId, action: 'auth.login_blocked', details: { reason: `company_${company?.status ?? 'missing'}` } }, select: { id: true } }));
      throw new ApiHttpError(403, 'company_unavailable', 'This company account is not available. Contact your administrator.');
    }

    throttle.success(key);
    await revokeByToken(db, meta.previousToken, now());
    const token = await createSession(db, { kind: 'user', userId: user.id, companyId: user.companyId }, settings, meta, now());
    await db.run(tenant, async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now() }, select: { id: true } });
      await tx.auditLog.create({ data: { actorKind: 'user', actorId: user.id, companyId: user.companyId, action: 'auth.login', details: { area: 'member' } }, select: { id: true } });
    });
    const principal = await authenticate(db, token, settings, now());
    if (!principal) throw new ApiHttpError(500, 'internal_error', 'Something went wrong on our side.');
    return { principal, token };
  }

  async function loginPlatform(email: string, password: string, meta: LoginMeta): Promise<LoginResult> {
    const address = email.trim().toLowerCase();
    const key = `platform:${fingerprint(address)}:${meta.ip}`;
    guard(key);

    const admin = await db.run({ scope: 'auth', email: address }, (tx) => tx.platformAdmin.findFirst());
    const passwordOk = await passwords.verify(admin?.passwordHash ?? passwords.dummyHash, password);
    if (!admin || !passwordOk || admin.state !== 'active' || !admin.passwordHash) {
      throttle.failure(key);
      await failedAudit('platform');
      throw WRONG();
    }

    throttle.success(key);
    await revokeByToken(db, meta.previousToken, now());
    const token = await createSession(db, { kind: 'platform_admin', adminId: admin.id }, settings, meta, now());
    await db.run({ scope: 'platform', adminId: admin.id }, async (tx) => {
      await tx.platformAdmin.update({ where: { id: admin.id }, data: { lastLoginAt: now() }, select: { id: true } });
      await tx.auditLog.create({ data: { actorKind: 'platform_admin', actorId: admin.id, action: 'auth.login', details: { area: 'platform' } }, select: { id: true } });
    });
    const principal = await authenticate(db, token, settings, now());
    if (!principal) throw new ApiHttpError(500, 'internal_error', 'Something went wrong on our side.');
    return { principal, token };
  }

  /* UA-1 — ONE door for every kind of account (company Owner / PM / Developer, and the platform administrator). The server finds out who the
     person is; the browser never says which door it is knocking at. The old doors above stay exactly as they are until the web app has moved.
     - The e-mail is looked up in BOTH tables and BOTH hashes are verified on every attempt (the unknown side against the dummy hash), so neither
       the answer nor the time says which table holds the address, or whether it is in any.
     - The password decides which account is meant. Valid for neither → «invalid_credentials». Valid for BOTH tables (the same e-mail in both, which
       UA-3 will prevent) → also «invalid_credentials», and nobody is signed in: the server never picks one of two accounts. The audit reason
       «ambiguous_account» tells the operator, the client never sees it.
     - Everything after that is the same as the old doors: a frozen / expired company is revealed only after the right password and gets no session;
       a session id is issued at every sign-in and a cookie presented is revoked (no session fixation). */
  async function signIn(email: string, password: string, meta: LoginMeta): Promise<LoginResult & { space: 'company' | 'platform' }> {
    const address = email.trim().toLowerCase();
    const key = `signin:${fingerprint(address)}:${meta.ip}`;
    guard(key);

    const [user, admin] = await Promise.all([
      db.run({ scope: 'auth', email: address }, (tx) => tx.user.findFirst()),
      db.run({ scope: 'auth', email: address }, (tx) => tx.platformAdmin.findFirst()),
    ]);
    const [memberMatches, adminMatches] = await Promise.all([
      passwords.verify(user?.passwordHash ?? passwords.dummyHash, password),
      passwords.verify(admin?.passwordHash ?? passwords.dummyHash, password),
    ]);
    const member = user && memberMatches && user.state === 'active' && user.passwordHash ? user : null;
    const platformAdmin = admin && adminMatches && admin.state === 'active' && admin.passwordHash ? admin : null;
    if (!member === !platformAdmin) {
      // neither account accepts this password, or both do: the same answer, no session
      throttle.failure(key);
      await failedAudit('unified', member ? 'ambiguous_account' : 'invalid_credentials');
      throw WRONG();
    }

    if (member) {
      const tenant = { scope: 'tenant', companyId: member.companyId } as const;
      const company = await db.run(tenant, (tx) => tx.company.findFirst());
      if (!company || company.status !== 'active') {
        await db.run(tenant, (tx) => tx.auditLog.create({ data: { actorKind: 'user', actorId: member.id, companyId: member.companyId, action: 'auth.login_blocked', details: { reason: `company_${company?.status ?? 'missing'}` } }, select: { id: true } }));
        throw new ApiHttpError(403, 'company_unavailable', 'This company account is not available. Contact your administrator.');
      }

      throttle.success(key);
      await revokeByToken(db, meta.previousToken, now());
      const token = await createSession(db, { kind: 'user', userId: member.id, companyId: member.companyId }, settings, meta, now());
      await db.run(tenant, async (tx) => {
        await tx.user.update({ where: { id: member.id }, data: { lastLoginAt: now() }, select: { id: true } });
        await tx.auditLog.create({ data: { actorKind: 'user', actorId: member.id, companyId: member.companyId, action: 'auth.login', details: { area: 'member', via: 'sign_in' } }, select: { id: true } });
      });
      const principal = await authenticate(db, token, settings, now());
      if (!principal) throw new ApiHttpError(500, 'internal_error', 'Something went wrong on our side.');
      return { principal, token, space: 'company' };
    }

    const adminId = platformAdmin!.id;
    throttle.success(key);
    await revokeByToken(db, meta.previousToken, now());
    const token = await createSession(db, { kind: 'platform_admin', adminId }, settings, meta, now());
    await db.run({ scope: 'platform', adminId }, async (tx) => {
      await tx.platformAdmin.update({ where: { id: adminId }, data: { lastLoginAt: now() }, select: { id: true } });
      await tx.auditLog.create({ data: { actorKind: 'platform_admin', actorId: adminId, action: 'auth.login', details: { area: 'platform', via: 'sign_in' } }, select: { id: true } });
    });
    const principal = await authenticate(db, token, settings, now());
    if (!principal) throw new ApiHttpError(500, 'internal_error', 'Something went wrong on our side.');
    return { principal, token, space: 'platform' };
  }

  async function logout(principal: Principal, token: string): Promise<void> {
    await revokeByToken(db, token, now());
    if (principal.kind === 'user') {
      await db.run({ scope: 'tenant', companyId: principal.company.id }, (tx) => tx.auditLog.create({ data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action: 'auth.logout' }, select: { id: true } }));
    } else {
      await db.run({ scope: 'platform', adminId: principal.adminId }, (tx) => tx.auditLog.create({ data: { actorKind: 'platform_admin', actorId: principal.adminId, action: 'auth.logout' }, select: { id: true } }));
    }
  }

  /** Verifies the current password, applies the policy, stores the new hash, signs the person out EVERYWHERE and returns a fresh
      session for this browser. */
  async function changePassword(principal: Principal, currentPassword: string, newPassword: string, meta: LoginMeta): Promise<LoginResult> {
    const id = principal.kind === 'user' ? principal.userId : principal.adminId;
    const key = `password:${id}:${meta.ip}`;
    guard(key);

    const stored =
      principal.kind === 'user'
        ? (await db.run({ scope: 'tenant', companyId: principal.company.id }, (tx) => tx.user.findFirst({ where: { id } })))?.passwordHash
        : (await db.run({ scope: 'platform', adminId: principal.adminId }, (tx) => tx.platformAdmin.findFirst()))?.passwordHash;
    if (!stored || !(await passwords.verify(stored, currentPassword))) {
      throttle.failure(key);
      throw new ApiHttpError(401, 'invalid_credentials', 'The current password is wrong.');
    }
    throttle.success(key);

    const issues = checkPasswordPolicy(newPassword, { email: principal.email, name: principal.name });
    if (issues.length > 0) {
      throw new ApiHttpError(400, 'validation_failed', 'The new password does not meet the rules.', { fields: issues.map((code) => ({ field: 'newPassword', code })) });
    }
    if (newPassword.normalize('NFKC') === currentPassword.normalize('NFKC')) {
      throw new ApiHttpError(400, 'validation_failed', 'The new password does not meet the rules.', { fields: [{ field: 'newPassword', code: 'same_as_current' }] });
    }

    const hash = await passwords.hash(newPassword);
    if (principal.kind === 'user') {
      const tenant = { scope: 'tenant', companyId: principal.company.id } as const;
      await db.run(tenant, async (tx) => {
        await tx.user.update({ where: { id }, data: { passwordHash: hash }, select: { id: true } });
        await tx.auditLog.create({ data: { actorKind: 'user', actorId: id, companyId: principal.company.id, action: 'auth.password_changed' }, select: { id: true } });
      });
      await revokeAllForUser(db, id, principal.company.id, now());
      const token = await createSession(db, { kind: 'user', userId: id, companyId: principal.company.id }, settings, meta, now());
      const fresh = await authenticate(db, token, settings, now());
      if (!fresh) throw new ApiHttpError(500, 'internal_error', 'Something went wrong on our side.');
      return { principal: fresh, token };
    }
    await db.run({ scope: 'platform', adminId: principal.adminId }, async (tx) => {
      await tx.platformAdmin.update({ where: { id }, data: { passwordHash: hash }, select: { id: true } });
      await tx.auditLog.create({ data: { actorKind: 'platform_admin', actorId: id, action: 'auth.password_changed' }, select: { id: true } });
    });
    await revokeAllForPlatformAdmin(db, id, now());
    const token = await createSession(db, { kind: 'platform_admin', adminId: id }, settings, meta, now());
    const fresh = await authenticate(db, token, settings, now());
    if (!fresh) throw new ApiHttpError(500, 'internal_error', 'Something went wrong on our side.');
    return { principal: fresh, token };
  }

  return { loginMember, loginPlatform, signIn, logout, changePassword, authenticate: (token: unknown) => authenticate(db, token, settings, now()) };
}

export type AuthService = ReturnType<typeof createAuthService>;
