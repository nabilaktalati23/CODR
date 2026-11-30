import type { Principal } from './principal.js';

/* WHO may do WHAT. The database already guarantees that nobody reaches another company's rows (RLS); this is the second question:
   inside their own company, may THIS role do THIS action? Actions are added together with the features that need them.
   Decisions recorded in decisions.md: D-12 — the Owner/Admin invites the PM and the developers; the platform administrator
   manages companies and sees nothing inside them. */

export const ACTIONS = [
  'company.read',
  'members.list',
  'members.invite',
  'members.disable',
  'audit.read',
  'clients.read',
  'clients.manage',
  'projects.read',
  'projects.create',
  'review.queue',
  'platform.companies.read',
  'platform.companies.manage',
  'platform.audit.read',
] as const;
export type Action = (typeof ACTIONS)[number];

const BY_ROLE: Record<'owner' | 'pm' | 'developer', readonly Action[]> = {
  // «projects.read» only says «may ask»: WHICH projects a person sees (the Owner all, a PM theirs, a developer where they are a member) and who
  // may change one (the Owner or its manager) are decided per project in projects/service.ts (docs/decisions.md D-17, D-18).
  owner: ['company.read', 'members.list', 'members.invite', 'members.disable', 'audit.read', 'clients.read', 'clients.manage', 'projects.read', 'projects.create', 'review.queue'],
  pm: ['company.read', 'members.list', 'clients.read', 'clients.manage', 'projects.read', 'projects.create', 'review.queue'],
  // a developer works inside the projects they belong to (a project shows its own team); the company-wide list of people, with e-mails and sign-in
  // times, is for those who build teams — the Owner/Admin and PMs (owner decision 2026-11-11, docs/decisions.md D-44)
  developer: ['company.read', 'projects.read'],
};

const PLATFORM: readonly Action[] = ['platform.companies.read', 'platform.companies.manage', 'platform.audit.read'];

export function can(principal: Principal, action: Action): boolean {
  if (principal.kind === 'platform_admin') return PLATFORM.includes(action);
  return BY_ROLE[principal.role].includes(action);
}
