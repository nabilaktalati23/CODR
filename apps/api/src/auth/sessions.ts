import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import type { Principal } from './principal.js';
import { hashToken, isWellFormedToken, newToken } from './tokens.js';

/* Server-side sessions. The cookie carries a random token; the database keeps only its SHA-256. Every function runs inside the
   narrowest database context that can do the job (see B3): finding a session by its token needs only the `auth` scope; acting for a
   signed-in member needs that member's `tenant` scope. */

const TOUCH_EVERY_MS = 60_000; // «last seen» is written at most once a minute per session

type SessionSettings = Pick<Config, 'sessionIdleMinutes' | 'sessionMaxHours'>;
type Subject = { kind: 'user'; userId: string; companyId: string } | { kind: 'platform_admin'; adminId: string };

export async function createSession(db: Database, subject: Subject, settings: SessionSettings, meta: { userAgent?: string | undefined }, now: Date): Promise<string> {
  const { token, hash } = newToken();
  const base = {
    tokenHash: hash,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + settings.sessionMaxHours * 3_600_000),
    userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
  };
  if (subject.kind === 'user') {
    await db.run({ scope: 'tenant', companyId: subject.companyId }, (tx) => tx.session.create({ data: { ...base, companyId: subject.companyId, userId: subject.userId }, select: { id: true } }));
  } else {
    await db.run({ scope: 'platform', adminId: subject.adminId }, (tx) => tx.session.create({ data: { ...base, platformAdminId: subject.adminId }, select: { id: true } }));
  }
  return token;
}

/** The ONE place a cookie value becomes a Principal. Every failure — unknown, malformed, ended, idle, revoked, account disabled,
    company frozen — returns `null`, so a caller cannot tell the cases apart and neither can an attacker. */
export async function authenticate(db: Database, token: unknown, settings: SessionSettings, now: Date): Promise<Principal | null> {
  if (!isWellFormedToken(token)) return null;
  const tokenHash = hashToken(token);

  const session = await db.run({ scope: 'auth', tokenHash }, (tx) => tx.session.findFirst());
  if (!session || session.revokedAt || session.expiresAt <= now) return null;

  const revoke = () => db.run({ scope: 'auth', tokenHash }, (tx) => tx.session.updateMany({ data: { revokedAt: now } }));

  if (session.lastSeenAt.getTime() + settings.sessionIdleMinutes * 60_000 <= now.getTime()) {
    await revoke(); // idle for too long: the session is finished for good
    return null;
  }

  let principal: Principal | null = null;
  if (session.userId && session.companyId) {
    const found = await db.run({ scope: 'tenant', companyId: session.companyId }, async (tx) => ({
      user: await tx.user.findFirst({ where: { id: session.userId! } }),
      company: await tx.company.findFirst(),
    }));
    if (found.user && found.company && found.user.state === 'active' && found.company.status === 'active') {
      principal = {
        kind: 'user',
        sessionId: session.id,
        userId: found.user.id,
        role: found.user.role,
        name: found.user.name,
        email: found.user.email,
        company: { id: found.company.id, name: found.company.name, language: found.company.language },
      };
    }
  } else if (session.platformAdminId) {
    const admin = await db.run({ scope: 'platform', adminId: session.platformAdminId }, (tx) => tx.platformAdmin.findFirst());
    if (admin && admin.state === 'active') principal = { kind: 'platform_admin', sessionId: session.id, adminId: admin.id, name: admin.name, email: admin.email };
  }

  if (!principal) {
    await revoke(); // the account was disabled or the company frozen: end this session instead of re-checking forever
    return null;
  }
  if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
    await db.run({ scope: 'auth', tokenHash }, (tx) => tx.session.updateMany({ data: { lastSeenAt: now } }));
  }
  return principal;
}

export async function revokeByToken(db: Database, token: unknown, now: Date): Promise<void> {
  if (!isWellFormedToken(token)) return;
  const tokenHash = hashToken(token);
  await db.run({ scope: 'auth', tokenHash }, (tx) => tx.session.updateMany({ where: { revokedAt: null }, data: { revokedAt: now } }));
}

/** Sign one member out everywhere (password change, account disabled). */
export async function revokeAllForUser(db: Database, userId: string, companyId: string, now: Date): Promise<number> {
  const result = await db.run({ scope: 'tenant', companyId }, (tx) => tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } }));
  return result.count;
}

export async function revokeAllForPlatformAdmin(db: Database, adminId: string, now: Date): Promise<number> {
  const result = await db.run({ scope: 'platform', adminId }, (tx) => tx.session.updateMany({ where: { platformAdminId: adminId, revokedAt: null }, data: { revokedAt: now } }));
  return result.count;
}

/** Freezing a company ends EVERY session of its members at once (decision D-13 proposal). Platform administrators only. */
export async function revokeAllForCompany(db: Database, adminId: string, companyId: string, now: Date): Promise<number> {
  const result = await db.run({ scope: 'platform', adminId }, (tx) => tx.session.updateMany({ where: { companyId, revokedAt: null }, data: { revokedAt: now } }));
  return result.count;
}

/** Housekeeping: delete finished sessions and invitations in every company. */
export async function purgeExpired(db: Database): Promise<{ sessions: number; invitations: number }> {
  return db.run({ scope: 'maintenance' }, async (tx) => ({
    sessions: (await tx.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count,
    invitations: (await tx.invitation.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count,
  }));
}
