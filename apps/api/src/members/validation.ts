import { z } from 'zod';
import { ApiHttpError } from '../http/errors.js';

/* «Invite a member»: the rules, with the same codes the web app already translates (required, too_long, invalid_email) plus
   `invalid_role`. Two steps: zod checks the SHAPE (right types, no unknown keys, sane lengths), then the VALUES. */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const INVITABLE_ROLES = ['pm', 'developer'] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];
export type Issue = { field: string; code: string };
export type InviteInput = { name: string; email: string; role: InvitableRole };

const inviteShape = z.object({ name: z.string().max(500), email: z.string().max(500), role: z.string().max(40) }).strict();

function fail(issues: Issue[]): never {
  throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: issues });
}

export function parseInvite(body: unknown): InviteInput {
  const shape = inviteShape.safeParse(body);
  if (!shape.success) fail(shape.error.issues.map((issue) => ({ field: issue.path.join('.') || '(body)', code: issue.code })));
  const input = shape.data;
  const issues: Issue[] = [];

  const name = input.name.trim();
  if (name === '') issues.push({ field: 'name', code: 'required' });
  else if (name.length > 120) issues.push({ field: 'name', code: 'too_long' });

  const email = input.email.trim().toLowerCase();
  if (email === '') issues.push({ field: 'email', code: 'required' });
  else if (!EMAIL.test(email) || email.length > 254) issues.push({ field: 'email', code: 'invalid_email' });

  // «owner» is not invitable: a company has exactly one Owner/Admin, created by the platform administrator
  if (!(INVITABLE_ROLES as readonly string[]).includes(input.role)) issues.push({ field: 'role', code: 'invalid_role' });

  if (issues.length > 0) fail(issues);
  return { name, email, role: input.role as InvitableRole };
}
