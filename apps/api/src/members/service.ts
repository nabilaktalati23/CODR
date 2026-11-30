import { revokeAllForUser } from '../auth/sessions.js';
import type { Principal } from '../auth/principal.js';
import type { Database } from '../db/database.js';
import { isEmailUnavailable } from '../db/errors.js';
import { ApiHttpError } from '../http/errors.js';
import type { Delivery, InvitationService } from '../invitations/service.js';
import type { InviteInput, Issue } from './validation.js';

/* Everything a company's Owner/Admin does about the people of THEIR company. It all runs in the `tenant` database scope: row-level
   security shows only this company's rows, so another company's member is simply «not found» — not «forbidden», which would confirm it
   exists. The 15-member ceiling is enforced by the DATABASE (a trigger that locks the company row, so two invitations racing for the last
   seat cannot both win); this layer only turns its answer into a precise, translatable error. Every change is audited in the same
   transaction. */

export type MemberView = {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'pm' | 'developer';
  state: 'invited' | 'active' | 'disabled';
  lastLoginAt: string | null;
  createdAt: string;
};
export type MemberList = { members: MemberView[]; seats: { used: number; cap: number } };

type UserPrincipal = Extract<Principal, { kind: 'user' }>;
type Row = { id: string; name: string; email: string; role: 'owner' | 'pm' | 'developer'; state: 'invited' | 'active' | 'disabled'; lastLoginAt: Date | null; createdAt: Date };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const invalid = (issue: Issue) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [issue] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;

const view = (row: Row): MemberView => ({
  id: row.id,
  name: row.name,
  email: row.email,
  role: row.role,
  state: row.state,
  lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
});

/** What the database can answer that becomes a precise field error. The seat ceiling is the one that matters most. */
function translateDbError(error: unknown): never {
  const text = error instanceof Error ? error.message : '';
  if (text.includes('seat_cap_exceeded')) throw invalid({ field: 'seats', code: 'seat_cap_reached' });
  // ONE answer for every clash (UA-3): it never says WHO holds the address (this company, another company, a platform administrator, a disabled account)
  if (isEmailUnavailable(error)) throw invalid({ field: 'email', code: 'email_unavailable' });
  throw error;
}

export function createMemberService(deps: { db: Database; invitations: InvitationService; now: () => Date }) {
  const { db, invitations, now } = deps;

  async function list(principal: UserPrincipal): Promise<MemberList> {
    return db.run(tenant(principal), async (tx) => {
      const [users, company] = await Promise.all([tx.user.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }), tx.company.findFirst()]);
      if (!company) throw notFound();
      const members = users.map(view).sort((a, b) => Number(b.role === 'owner') - Number(a.role === 'owner')); // the Owner/Admin first, then in the order they joined
      return { members, seats: { used: users.filter((u) => u.state !== 'disabled').length, cap: company.seatCap } };
    });
  }

  /** Creates the member (state «invited», holding a seat from this moment) and e-mails the one-time link. If the person exists but the
      e-mail cannot be sent, the answer says so (`delivered: false`) and the Owner can resend. */
  async function invite(principal: UserPrincipal, input: InviteInput): Promise<{ member: MemberView; invitation: Delivery }> {
    let member: MemberView;
    try {
      member = await db.run(tenant(principal), async (tx) => {
        const created = await tx.user.create({ data: { companyId: principal.company.id, email: input.email, name: input.name, role: input.role, state: 'invited' } });
        await tx.auditLog.create({
          data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action: 'member.invited', targetKind: 'user', targetId: created.id, details: { role: input.role } },
          select: { id: true },
        });
        return view(created);
      });
    } catch (error) {
      return translateDbError(error);
    }
    const invitation = await invitations
      .issueMemberInvitation({ userId: principal.userId, companyId: principal.company.id, name: principal.name }, member.id)
      .catch((): Delivery => ({ sentTo: member.email, expiresAt: '', delivered: false }));
    return { member, invitation };
  }

  const resend = (principal: UserPrincipal, memberId: string, permit?: () => boolean): Promise<Delivery> => invitations.issueMemberInvitation({ userId: principal.userId, companyId: principal.company.id, name: principal.name }, memberId, permit);

  /** Disabling frees the seat, ends the person's sessions at once and cancels any link still waiting for them; enabling takes a seat
      again (so it is refused when the company is full) and brings the person back as «active» (or «invited» if they never activated). */
  async function setDisabled(principal: UserPrincipal, memberId: string, disabled: boolean): Promise<MemberView> {
    if (!UUID.test(memberId)) throw notFound();
    const at = now();
    let result: MemberView;
    try {
      result = await db.run(tenant(principal), async (tx) => {
        const member = await tx.user.findFirst({ where: { id: memberId } });
        if (!member) throw notFound();
        if (member.role === 'owner') throw invalid({ field: 'member', code: 'cannot_disable_owner' }); // the Owner/Admin holds the company: never disabled from inside
        if (disabled === (member.state === 'disabled')) throw invalid({ field: 'member', code: 'unchanged' });

        const next = disabled ? 'disabled' : member.passwordHash ? 'active' : 'invited';
        const updated = await tx.user.update({ where: { id: memberId }, data: { state: next } });
        if (disabled) await tx.invitation.updateMany({ where: { userId: memberId, usedAt: null }, data: { usedAt: at } });
        await tx.auditLog.create({
          data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action: disabled ? 'member.disabled' : 'member.enabled', targetKind: 'user', targetId: memberId, details: { role: member.role } },
          select: { id: true },
        });
        return view(updated);
      });
    } catch (error) {
      return translateDbError(error);
    }
    if (disabled) await revokeAllForUser(db, memberId, principal.company.id, at); // after the state is saved; even if this failed, a disabled person cannot sign in or pass the session check
    return result;
  }

  return { list, invite, resend, setDisabled };
}

export type MemberService = ReturnType<typeof createMemberService>;
