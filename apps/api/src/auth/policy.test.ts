import { describe, expect, it } from 'vitest';
import { ACTIONS, can, type Action } from './policy.js';
import type { Principal, UserRole } from './principal.js';

const user = (role: UserRole): Principal => ({
  kind: 'user',
  sessionId: 's',
  userId: 'u',
  role,
  name: 'N',
  email: 'n@x.example',
  company: { id: 'c', name: 'C', language: 'tr' },
});
const admin: Principal = { kind: 'platform_admin', sessionId: 's', adminId: 'a', name: 'P', email: 'p@x.example' };
const allowed = (principal: Principal) => ACTIONS.filter((action) => can(principal, action));

describe('role policy', () => {
  it('the Owner/Admin runs the company: invites, disables, reads the audit log', () => {
    expect(allowed(user('owner'))).toEqual<Action[]>(['company.read', 'members.list', 'members.invite', 'members.disable', 'audit.read', 'clients.read', 'clients.manage', 'projects.read', 'projects.create', 'review.queue']);
  });

  it('a PM works with clients and projects but manages no people; a developer only reads projects', () => {
    expect(allowed(user('pm'))).toEqual<Action[]>(['company.read', 'members.list', 'clients.read', 'clients.manage', 'projects.read', 'projects.create', 'review.queue']);
    expect(allowed(user('developer'))).toEqual<Action[]>(['company.read', 'projects.read']); // no company-wide people list for a developer (D-44)
    for (const role of ['pm', 'developer'] as const) {
      expect(can(user(role), 'members.invite')).toBe(false);
      expect(can(user(role), 'members.disable')).toBe(false);
      expect(can(user(role), 'audit.read')).toBe(false);
    }
    // client records are the agency's business, not the developers'
    expect(can(user('developer'), 'clients.read')).toBe(false);
    expect(can(user('developer'), 'clients.manage')).toBe(false);
    expect(can(user('developer'), 'projects.create')).toBe(false);
    expect(can(user('developer'), 'review.queue')).toBe(false); // the review queue is the manager's, never a developer's
  });

  it('the platform administrator manages companies and sees NOTHING inside one', () => {
    expect(allowed(admin)).toEqual<Action[]>(['platform.companies.read', 'platform.companies.manage', 'platform.audit.read']);
    for (const inside of ['company.read', 'members.list', 'members.invite', 'audit.read', 'clients.read', 'clients.manage', 'projects.read', 'projects.create', 'review.queue'] as const) expect(can(admin, inside), inside).toBe(false);
  });

  it('no company role can use a platform action', () => {
    for (const role of ['owner', 'pm', 'developer'] as const) {
      for (const action of ['platform.companies.read', 'platform.companies.manage', 'platform.audit.read'] as const) expect(can(user(role), action), `${role} ${action}`).toBe(false);
    }
  });

  it('is a CLOSED list: every action is known to at least one kind of principal', () => {
    for (const action of ACTIONS) expect([user('owner'), user('pm'), user('developer'), admin].some((p) => can(p, action)), action).toBe(true);
  });
});
