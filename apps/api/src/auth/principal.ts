export type UserRole = 'owner' | 'pm' | 'developer';

/** Who is making the request. Always built by the server from a verified session — never from anything the client sends. */
export type Principal =
  | {
      kind: 'user';
      sessionId: string;
      userId: string;
      role: UserRole;
      name: string;
      email: string;
      company: { id: string; name: string; language: 'tr' | 'en' | 'ar' };
    }
  | { kind: 'platform_admin'; sessionId: string; adminId: string; name: string; email: string };

/** What the browser is allowed to know about the signed-in person (no hashes, no internal state). */
export function describe(principal: Principal, csrfToken: string) {
  if (principal.kind === 'platform_admin') {
    return { kind: principal.kind, admin: { id: principal.adminId, name: principal.name, email: principal.email }, csrfToken };
  }
  return {
    kind: principal.kind,
    user: { id: principal.userId, name: principal.name, email: principal.email, role: principal.role },
    company: principal.company,
    csrfToken,
  };
}
